// Skycord ranks API — a Cloudflare Worker. Free, no credit card, globally fast, no server to maintain.
//
// It stores the rank registry in a KV namespace and lets ONLY the owner (who knows ADMIN_KEY) assign
// ranks + unique UIDs. Everyone else can only read. UID uniqueness is enforced server-side.
//
// SETUP (dashboard, ~10 min) — see server/SETUP.md for the click-by-click version:
//   1. dash.cloudflare.com -> Workers & Pages -> Create -> Worker -> name it (e.g. skycord-ranks) -> Deploy
//   2. Workers & Pages -> KV -> Create a namespace called RANKS
//   3. Your Worker -> Settings -> Bindings -> add a KV binding: variable name RANKS -> that namespace
//   4. Your Worker -> Settings -> Variables and Secrets -> add a SECRET named ADMIN_KEY (a long random password)
//   5. Your Worker -> Edit code -> paste THIS file -> Deploy
//   6. Test: open https://<your-worker>.workers.dev/ranks  -> should return JSON
//
// ENDPOINTS:
//   GET  /ranks                 -> { ranks, users }                 (public, read-only)
//   GET  /uid/check?uid=NAME     -> { uid, available }              (public)
//   POST /assign  {adminKey,userId,rank,uid?}  -> assigns (unique UID enforced)   (owner only)
//   POST /remove  {adminKey,userId}            -> removes                          (owner only)
//   GET  /banned?hwid=HASH      -> { banned }                                     (public, clients check it)
//   POST /hwid/ban   {adminKey,userId?|hwid?,reason?} -> ban a device             (owner only)
//   POST /hwid/unban {adminKey,userId?|hwid?}         -> unban a device           (owner only)
//   POST /hwid/list  {adminKey}                -> { bans:[{hwid,userId,reason,at}] } (owner only)
//   POST /rank    {adminKey,id,label?,color?,glow?,priority?,delete?} -> edit a tier (owner only)
//   GET  /state                 -> {motd?,poll?,giveaway?,countdown?,accent?}  (public, clients poll it)
//   POST /poll/vote     {userId,opt}      -> vote once in the current poll       (public)
//   POST /giveaway/join {userId}          -> enter the current giveaway once      (public)
//   POST /motd      {adminKey,text,emoji?,color?,link?} | {clear}                 (owner) sticky banner
//   POST /poll      {adminKey,q,opts[]} | {close} | {clear}                       (owner) live poll
//   POST /giveaway  {adminKey,prize} | {draw} | {clear}                           (owner) raffle + draw
//   POST /countdown {adminKey,label,target,color?,confetti?} | {clear}            (owner) live countdown
//   POST /accent    {adminKey,color} | {clear}                                    (owner) push UI accent
//   GET  /event                 -> current broadcast event or {}          (public, clients poll it)
//   POST /event   {adminKey,type,data?,ttl?,target?} -> broadcast an on-screen event (owner only)
//                 type: confetti|snow|fireworks|matrix|emoji|hearts|stars|flash|rainbow|invert|pulse|
//                       shake|announce|bigtext|marquee|image|toast|clear; data:{text,title,emoji,color,url,dur}

const DEFAULT = {
    ranks: {
        owner: { label: "OWNER", color: "#f0888a", glow: true, priority: 100 },
        dev: { label: "DEV", color: "#f2a9bc", glow: true, priority: 95 },
        admin: { label: "ADMIN", color: "#e8c478", glow: true, priority: 90 },
        premium: { label: "PREMIUM", color: "#b69cf0", glow: true, priority: 60 },
        supporter: { label: "SUPPORTER", color: "#80d09c", glow: false, priority: 40 },
        member: { label: "MEMBER", color: "#9dbfea", glow: false, priority: 10 }
    },
    users: {}
};

const CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Content-Type": "application/json",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff"
};
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: CORS });

const te = new TextEncoder();
async function sha256Hex(str) {
    const buf = await crypto.subtle.digest("SHA-256", te.encode(String(str || "")));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
}
async function timingSafeEq(a, b) {
    if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
    const [ha, hb] = await Promise.all([
        crypto.subtle.digest("SHA-256", te.encode(a)),
        crypto.subtle.digest("SHA-256", te.encode(b))
    ]);
    const ua = new Uint8Array(ha), ub = new Uint8Array(hb);
    if (typeof crypto.subtle.timingSafeEqual === "function") {
        try { return crypto.subtle.timingSafeEqual(ua, ub); } catch { }
    }
    let diff = 0;
    for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
    return diff === 0;
}
function safeHexColor(val, fallback) {
    const s = String(val || "").trim();
    if (!s) return fallback;
    return /^#?[0-9a-fA-F]{6}$/.test(s) ? s.replace(/^#?/, "#") : fallback;
}
async function readJsonBody(req, maxBytes = 16384) {
    const raw = await req.text();
    if (raw.length > maxBytes) throw new Error("too_large");
    return JSON.parse(raw);
}
const ipHits = new Map();
function checkRate(ip, bucket, limit, windowMs) {
    const now = Date.now();
    const key = bucket + ":" + (ip || "unknown");
    let rec = ipHits.get(key);
    if (!rec || now > rec.reset) rec = { n: 0, reset: now + windowMs };
    rec.n++;
    ipHits.set(key, rec);
    if (ipHits.size > 4000) {
        for (const [k, v] of ipHits) { if (now > v.reset) ipHits.delete(k); }
    }
    return rec.n <= limit;
}
async function verifyOrClaimUser(env, uid, rawToken) {
    const tok = String(rawToken || "").trim();
    if (!/^[a-f0-9]{32,128}$/i.test(tok)) return { ok: false, status: 401, error: "Update Skycord to authenticate this action" };
    const tokHash = await sha256Hex("skycord-own:" + uid + ":" + tok.toLowerCase());
    const key = "own:" + uid;
    let stored = null;
    try { stored = await env.RANKS.get(key); } catch { }
    if (!stored) {
        try { await env.RANKS.put(key, tokHash); } catch { }
        return { ok: true, claimed: true };
    }
    const match = await timingSafeEq(stored, tokHash);
    if (!match) return { ok: false, status: 403, error: "This Discord user ID is bound to another Skycord install" };
    return { ok: true };
}

const publicPoll = p => {
    if (!p || typeof p !== "object") return p;
    const { votes, ...rest } = p;
    return rest;
};
const nextRev = p => Math.max(Date.now(), Number((p && p.rev) || 0) + 1);
const recountPoll = p => {
    if (!p || !Array.isArray(p.opts)) return p;
    if (p.votes && typeof p.votes === "object") {
        for (const o of p.opts) o.n = 0;
        for (const v of Object.values(p.votes)) {
            const idx = typeof v === "number" ? v : Number(v && v.o);
            if (Number.isInteger(idx) && p.opts[idx]) p.opts[idx].n++;
        }
    }
    return p;
};

async function load(env) {
    try { const s = await env.RANKS.get("registry"); if (s) return JSON.parse(s); } catch { }
    return JSON.parse(JSON.stringify(DEFAULT));
}
const save = (env, reg) => env.RANKS.put("registry", JSON.stringify(reg));
const uidTaken = (reg, uid, exceptId) =>
    Object.entries(reg.users).some(([id, u]) => id !== exceptId && String(u.uid || "").toLowerCase() === String(uid).toLowerCase());

const VALID_BADGES = new Set([
    "staff", "partner", "hypesquad_events",
    "bravery", "brilliance", "balance",
    "bravery_lgbtq", "brilliance_lgbtq", "balance_lgbtq",
    "bughunter_1", "bughunter_2", "developer",
    "early_supporter", "nitro",
    "boosting_1", "boosting_2", "boosting_3", "boosting_4", "boosting_5",
    "boosting_6", "boosting_7", "boosting_8", "boosting_9",
    "certified_moderator", "hypesquad_bravery", "hypesquad_brilliance", "hypesquad_balance",
    "bug_hunter_1", "bug_hunter_2", "active_developer", "early_developer",
    "boost_1", "boost_2", "boost_3", "boost_6", "boost_9", "boost_12", "boost_15", "boost_18", "boost_24",
    "pomelo", "quest", "orb", "wumpus"
]);
const HANDLE_RE = /^[a-zA-Z0-9_.]{1,24}$/;
async function loadCustomProfiles(env) {
    try { const s = await env.RANKS.get("cp:registry"); if (s) return JSON.parse(s); } catch { }
    return {};
}
const saveCustomProfiles = (env, cp) => env.RANKS.put("cp:registry", JSON.stringify(cp));
const handleOwner = (cp, handle) => {
    const low = String(handle || "").toLowerCase();
    if (!low) return null;
    for (const [id, p] of Object.entries(cp)) {
        if (p && String(p.handle || "").toLowerCase() === low) return id;
    }
    return null;
};

export default {
    async fetch(req, env) {
        if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
        const url = new URL(req.url);
        const clientIp = req.headers.get("CF-Connecting-IP") || "unknown";
        let _reg = null;
        const getReg = () => _reg || (_reg = load(env));

        // ---- public reads ----
        if (req.method === "GET" && url.pathname === "/ranks") {
            // also return the set of active Skycord users (self-registered via /seen, auto-expiring)
            // plus client-sided custom profiles (unique handles + badges)
            const [reg, customProfiles] = await Promise.all([getReg(), loadCustomProfiles(env)]);
            const skycord = [];
            const countries = {};
            try {
                let c, pages = 0;
                do {
                    const l = await env.RANKS.list({ prefix: "p:", cursor: c });
                    for (const k of (l.keys || [])) {
                        const uid = k.name.slice(2);
                        skycord.push(uid);
                        const cc = k.metadata && typeof k.metadata.c === "string" ? k.metadata.c.toUpperCase() : "";
                        if (/^[A-Z]{2}$/.test(cc) && cc !== "XX" && cc !== "T1") countries[uid] = cc;
                    }
                    c = l.list_complete ? null : l.cursor;
                } while (c && ++pages < 20);
            } catch { }
            return json(Object.assign({}, reg, { skycord, beecord: skycord, customProfiles, countries }));
        }
        if (req.method === "GET" && url.pathname === "/handle/check") {
            const raw = (url.searchParams.get("handle") || "").trim();
            const caller = (url.searchParams.get("userId") || "").trim();
            if (!HANDLE_RE.test(raw) || raw.includes("..")) return json({ handle: raw, valid: false, available: false });
            const cp = await loadCustomProfiles(env);
            const owner = handleOwner(cp, raw);
            const available = !owner || (!!caller && owner === caller);
            const prof = owner ? cp[owner] : null;
            return json({ handle: raw, normalized: raw.toLowerCase(), valid: true, available, owner: owner || null, discordTag: (prof && prof.discordTag) || null });
        }
        if (req.method === "GET" && url.pathname === "/uid/check") {
            const reg = await getReg();
            const uid = (url.searchParams.get("uid") || "").trim();
            return json({ uid, available: !!uid && !uidTaken(reg, uid, null) });
        }
        // current broadcast event (confetti / announcement / …); clients poll this. Empty when none/expired.
        if (req.method === "GET" && url.pathname === "/event") {
            try { const s = await env.RANKS.get("event"); if (s) { const e = JSON.parse(s); if (!e.expires || Date.now() <= e.expires) return json(e); } } catch { }
            return json({});
        }
        // persistent owner-controlled state the client renders: message of the day, poll, giveaway,
        // countdown, pushed accent colour. Clients poll this and render whatever is present.
        if (req.method === "GET" && url.pathname === "/state") {
            const out = {};
            for (const k of ["motd", "poll", "giveaway", "countdown", "accent"]) {
                try {
                    const s = await env.RANKS.get(k);
                    if (!s) continue;
                    const v = JSON.parse(s);
                    if (k === "poll" && v) {
                        if (v.open && v.endsAt && Date.now() >= Number(v.endsAt)) {
                            v.open = false;
                            v.rev = nextRev(v);
                            try { await env.RANKS.put("poll", JSON.stringify(v)); } catch { }
                        }
                        out[k] = publicPoll(recountPoll(v));
                        continue;
                    }
                    out[k] = v;
                } catch { }
            }
            return json(out);
        }

        // ---- presence: a Skycord client registers its OWN user id + profile (no admin key; cosmetic). ----
        // p:<id> = recently-active set (14d, timestamp in metadata); a:<id> = ever-seen (permanent, "downloads");
        // u:<id> = {username, globalName, avatar} so the admin can show profiles instead of raw ids.
        if (req.method === "POST" && url.pathname === "/seen") {
            if (!checkRate(clientIp, "pub", 45, 60000)) return json({ error: "rate limited" }, 429);
            let body; try { body = await readJsonBody(req, 4096); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const id = String(body.userId || "").trim();
            if (!/^\d{15,22}$/.test(id)) return json({ error: "invalid userId" }, 400);
            const auth = await verifyOrClaimUser(env, id, body.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const prof = {};
            if (body.username) prof.username = String(body.username).slice(0, 40);
            if (body.globalName) prof.globalName = String(body.globalName).slice(0, 40);
            if (body.avatar) prof.avatar = String(body.avatar).slice(0, 64);
            const profJson = Object.keys(prof).length ? JSON.stringify(prof) : "";
            const hwid = String(body.hwid || "").toLowerCase();
            const validHwid = /^[a-f0-9]{16,64}$/.test(hwid);

            const cfRaw = String((req.cf && req.cf.country) || req.headers.get("CF-IPCountry") || "").toUpperCase();
            const cfCountry = (/^[A-Z]{2}$/.test(cfRaw) && cfRaw !== "XX" && cfRaw !== "T1") ? cfRaw : "";
            const shareCountry = body.shareCountry !== false;
            const pMeta = { t: Date.now() };
            if (shareCountry && cfCountry) pMeta.c = cfCountry;

            // Read existing metadata once in parallel and only write keys that changed (cuts KV writes ~80%)
            const [hasA, prevU, existingHw] = await Promise.all([
                env.RANKS.get("a:" + id).catch(() => null),
                profJson ? env.RANKS.get("u:" + id).catch(() => null) : Promise.resolve(null),
                validHwid ? env.RANKS.get("hw:" + id).catch(() => null) : Promise.resolve(null)
            ]);
            const writes = [env.RANKS.put("p:" + id, "1", { expirationTtl: 1209600, metadata: pMeta }).catch(() => { })];
            if (!hasA) writes.push(env.RANKS.put("a:" + id, "1").catch(() => { }));
            if (profJson && prevU !== profJson) writes.push(env.RANKS.put("u:" + id, profJson).catch(() => { }));

            if (validHwid) {
                let existingBanned = false;
                if (existingHw && existingHw !== hwid) {
                    try { existingBanned = (await env.RANKS.get("ban:" + existingHw)) !== null; } catch { }
                }
                if (!existingBanned && existingHw !== hwid) {
                    writes.push(env.RANKS.put("hw:" + id, hwid).catch(() => { }));
                    writes.push(env.RANKS.put("hu:" + hwid, id).catch(() => { }));
                }
                await Promise.all(writes);
                let banned = existingBanned;
                if (!banned) { try { banned = (await env.RANKS.get("ban:" + hwid)) !== null; } catch { } }
                return json({ ok: true, banned, country: pMeta.c || "" });
            }
            await Promise.all(writes);
            return json({ ok: true, country: pMeta.c || "" });
        }

        // ---- public HWID ban check: a client asks whether THIS machine is banned (no admin key) ----
        if (req.method === "GET" && url.pathname === "/banned") {
            if (!checkRate(clientIp, "ban", 30, 60000)) return json({ error: "rate limited" }, 429);
            const hwid = (url.searchParams.get("hwid") || "").toLowerCase();
            if (!/^[a-f0-9]{16,64}$/.test(hwid)) return json({ banned: false });
            try { const s = await env.RANKS.get("ban:" + hwid); if (s) { const b = JSON.parse(s); return json({ banned: true, reason: String(b.reason || "") }); } } catch { }
            return json({ banned: false });
        }

        // ---- public interactions: vote in a poll / join a giveaway (bound per-user; one per user) ----
        if (req.method === "POST" && url.pathname === "/poll/vote") {
            if (!checkRate(clientIp, "pub", 45, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const uid = String(b.userId || ""); const opt = Number(b.opt);
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "bad user" }, 400);
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const s = await env.RANKS.get("poll"); if (!s) return json({ error: "no poll" }, 404);
            const poll = JSON.parse(s);
            if (!poll.open || (poll.endsAt && Date.now() >= Number(poll.endsAt))) {
                if (poll.open) { poll.open = false; poll.rev = nextRev(poll); try { await env.RANKS.put("poll", JSON.stringify(poll)); } catch { } }
                return json({ error: "closed", poll: publicPoll(recountPoll(poll)) }, 409);
            }
            if (!Number.isInteger(opt) || opt < 0 || opt >= poll.opts.length) return json({ error: "bad option" }, 400);
            if (!poll.votes || typeof poll.votes !== "object") poll.votes = {};
            const entry = poll.votes[uid];
            let prevOpt = null, changes = 0;
            if (entry !== undefined && entry !== null) {
                if (typeof entry === "number") prevOpt = entry;
                else if (typeof entry === "object") { prevOpt = Number(entry.o); changes = Number(entry.c || 0); }
                if (!Number.isInteger(prevOpt)) prevOpt = null;
            }
            if (prevOpt === null) {
                poll.votes[uid] = { o: opt, c: 0 };
                recountPoll(poll);
                poll.rev = nextRev(poll);
                await env.RANKS.put("poll", JSON.stringify(poll));
            } else if (prevOpt !== opt) {
                if (changes >= 3) return json({ error: "vote change limit reached", poll: publicPoll(recountPoll(poll)) }, 409);
                poll.votes[uid] = { o: opt, c: changes + 1 };
                recountPoll(poll);
                poll.rev = nextRev(poll);
                await env.RANKS.put("poll", JSON.stringify(poll));
            }
            return json({ ok: true, poll: publicPoll(recountPoll(poll)) });
        }
        if (req.method === "POST" && url.pathname === "/giveaway/join") {
            if (!checkRate(clientIp, "pub", 45, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const uid = String(b.userId || "");
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "bad user" }, 400);
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const s = await env.RANKS.get("giveaway"); if (!s) return json({ error: "none" }, 404);
            const g = JSON.parse(s);
            if (!g.open) return json({ error: "closed" }, 409);
            const jk = "gj:" + g.id + ":" + uid;
            const prev = await env.RANKS.get(jk);
            if (prev === null) { g.entries = (g.entries || 0) + 1; await env.RANKS.put(jk, "1", { expirationTtl: 2592000 }); await env.RANKS.put("giveaway", JSON.stringify(g)); }
            return json({ ok: true, entries: g.entries || 0 });
        }

        if (req.method === "POST" && url.pathname === "/profile/save") {
            if (!checkRate(clientIp, "pub", 45, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 12288); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const uid = String(b.userId || "").trim();
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const cp = await loadCustomProfiles(env);
            const handleRaw = typeof b.handle === "string" ? b.handle.trim().replace(/^@+/, "") : "";
            if (handleRaw && (!HANDLE_RE.test(handleRaw) || handleRaw.includes(".."))) {
                return json({ error: "Username must be 1-24 chars (letters, numbers, _ or ., no '..')" }, 400);
            }
            if (handleRaw) {
                const owner = handleOwner(cp, handleRaw);
                if (owner && owner !== uid) {
                    return json({ error: "Username \"" + handleRaw + "\" is already taken" }, 409);
                }
            }
            const badges = [...new Set((Array.isArray(b.badges) ? b.badges : []).map(x => String(x || "").trim()).filter(x => VALID_BADGES.has(x)))].slice(0, 25);
            let decoration = null;
            if (b.decoration && typeof b.decoration === "object") {
                const asset = String(b.decoration.asset || "").trim();
                const skuId = String(b.decoration.skuId || b.decoration.sku_id || "").trim();
                const dname = String(b.decoration.name || "").trim().slice(0, 64);
                if (/^[a-zA-Z0-9_.-]{4,96}$/.test(asset) && (!skuId || /^\d{1,25}$/.test(skuId))) {
                    decoration = { asset, skuId: skuId || "0", name: dname };
                }
            }
            let nameplate = null;
            if (b.nameplate && typeof b.nameplate === "object") {
                const asset = String(b.nameplate.asset || "").trim();
                const skuId = String(b.nameplate.skuId || b.nameplate.sku_id || "").trim();
                const palette = String(b.nameplate.palette || "none").trim().slice(0, 24);
                const label = String(b.nameplate.label || b.nameplate.name || "").trim().slice(0, 64);
                if (/^[a-zA-Z0-9_./-]{4,128}$/.test(asset) && !asset.includes("..") && (!skuId || /^\d{1,25}$/.test(skuId))) {
                    nameplate = { asset, skuId: skuId || "0", palette: /^[a-z_]+$/.test(palette) ? palette : "none", label };
                }
            }
            let profileEffect = null;
            if (b.profileEffect && typeof b.profileEffect === "object") {
                const skuId = String(b.profileEffect.skuId || b.profileEffect.sku_id || b.profileEffect.id || "").trim();
                const ename = String(b.profileEffect.name || b.profileEffect.title || "").trim().slice(0, 64);
                if (/^\d{1,25}$/.test(skuId)) {
                    profileEffect = { skuId, id: skuId, name: ename };
                }
            }
            let profileFrame = null;
            if (b.profileFrame && typeof b.profileFrame === "object") {
                const asset = String(b.profileFrame.asset || "").trim();
                const skuId = String(b.profileFrame.skuId || b.profileFrame.sku_id || "").trim();
                const fname = String(b.profileFrame.name || "").trim().slice(0, 64);
                const validAsset = /^[a-zA-Z0-9_./-]{4,128}$/.test(asset) && !asset.includes("..");
                const validSku = /^\d{1,25}$/.test(skuId) && skuId !== "0";
                if ((validAsset && (!skuId || /^\d{1,25}$/.test(skuId))) || (validSku && (!asset || validAsset))) {
                    profileFrame = { asset: validAsset ? asset : "", skuId: validSku ? skuId : "0", name: fname };
                }
            }
            let themeColors = null;
            if (Array.isArray(b.themeColors) && b.themeColors.length === 2) {
                const c0 = Number(b.themeColors[0]), c1 = Number(b.themeColors[1]);
                if (Number.isInteger(c0) && Number.isInteger(c1) && c0 >= 0 && c0 <= 0xffffff && c1 >= 0 && c1 <= 0xffffff) {
                    themeColors = [c0, c1];
                }
            }
            const discordTag = typeof b.discordTag === "string" ? b.discordTag.trim().slice(0, 42) : "";
            if (!handleRaw && !badges.length && !decoration && !nameplate && !profileEffect && !profileFrame && !themeColors) delete cp[uid];
            else cp[uid] = {
                handle: handleRaw || "",
                ...(discordTag ? { discordTag } : {}),
                badges,
                ...(decoration ? { decoration } : {}),
                ...(nameplate ? { nameplate } : {}),
                ...(profileEffect ? { profileEffect } : {}),
                ...(profileFrame ? { profileFrame } : {}),
                ...(themeColors ? { themeColors } : {}),
                updatedAt: Date.now()
            };
            await saveCustomProfiles(env, cp);
            return json({ ok: true, profile: cp[uid] || null, customProfiles: cp });
        }

        // ---- owner-only writes ----
        if (req.method === "POST") {
            if (!checkRate(clientIp, "adm_fail_chk", 1000, 1)) return json({ error: "rate limited" }, 429);
            let body;
            try { body = await readJsonBody(req, 65536); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const authHdr = String(req.headers.get("Authorization") || "");
            const bearer = /^Bearer\s+(.+)$/i.exec(authHdr);
            const suppliedKey = bearer ? bearer[1].trim() : String(body.adminKey || "");
            const failRec = ipHits.get("admfail:" + clientIp);
            if (failRec && Date.now() <= failRec.reset && failRec.n >= 10) return json({ error: "too many failed admin attempts" }, 429);
            if (!env.ADMIN_KEY || !(await timingSafeEq(suppliedKey, String(env.ADMIN_KEY)))) {
                checkRate(clientIp, "admfail", 10, 5 * 60 * 1000);
                return json({ error: "unauthorized" }, 401);
            }

            if (url.pathname === "/profile/reset-auth") {
                const userId = String(body.userId || "").trim();
                if (!/^\d{15,22}$/.test(userId)) return json({ error: "invalid userId" }, 400);
                try { await env.RANKS.delete("own:" + userId); } catch { }
                return json({ ok: true, userId });
            }

            if (url.pathname === "/stats") {
                let total = 0, active = 0, activeNow = 0; const cutoff = Date.now() - 15 * 60 * 1000;
                try { let c; do { const l = await env.RANKS.list({ prefix: "a:", cursor: c }); total += (l.keys || []).length; c = l.list_complete ? null : l.cursor; } while (c); } catch { }
                try { let c; do { const l = await env.RANKS.list({ prefix: "p:", cursor: c }); for (const k of (l.keys || [])) { active++; const t = k.metadata && k.metadata.t; if (t && t > cutoff) activeNow++; } c = l.list_complete ? null : l.cursor; } while (c); } catch { }
                return json({ total, active, activeNow });
            }
            if (url.pathname === "/profiles") {
                const ids = (Array.isArray(body.ids) ? body.ids : []).map(s => String(s).trim()).filter(s => /^\d{15,22}$/.test(s)).slice(0, 300);
                const out = {};
                await Promise.all(ids.map(async id => { try { const s = await env.RANKS.get("u:" + id); if (s) out[id] = JSON.parse(s); } catch { } }));
                return json(out);
            }

            if (url.pathname === "/assign") {
                const reg = await getReg();
                const userId = String(body.userId || "").trim();
                if (!/^\d{15,22}$/.test(userId)) return json({ error: "invalid userId" }, 400);
                const rank = String(body.rank || "member");
                if (!reg.ranks[rank]) return json({ error: "unknown rank" }, 400);
                const uid = body.uid ? String(body.uid).trim() : null;
                if (uid && uidTaken(reg, uid, userId)) return json({ error: "uid already taken" }, 409);
                reg.users[userId] = Object.assign({ rank }, uid ? { uid } : {});
                await save(env, reg);
                return json({ ok: true, userId, entry: reg.users[userId] });
            }
            if (url.pathname === "/remove") {
                const reg = await getReg();
                const userId = String(body.userId || "").trim();
                delete reg.users[userId];
                await save(env, reg);
                return json({ ok: true, userId });
            }
            // ---- HWID bans (owner-only). Ban by Discord id (resolved to the device's hwid) or a raw hwid. ----
            if (url.pathname === "/hwid/ban") {
                let hwid = String(body.hwid || "").toLowerCase().trim();
                const userId = String(body.userId || "").trim();
                if (!hwid && /^\d{15,22}$/.test(userId)) { try { hwid = String((await env.RANKS.get("hw:" + userId)) || "").toLowerCase(); } catch { } }
                if (!/^[a-f0-9]{16,64}$/.test(hwid)) return json({ error: "no hwid — the user must have opened Skycord at least once, or paste a raw HWID" }, 400);
                let who = userId; if (!who) { try { who = (await env.RANKS.get("hu:" + hwid)) || ""; } catch { } }
                const rec = { hwid, userId: who, reason: String(body.reason || "").slice(0, 200), at: Date.now() };
                await env.RANKS.put("ban:" + hwid, JSON.stringify(rec));
                return json({ ok: true, ban: rec });
            }
            if (url.pathname === "/hwid/unban") {
                let hwid = String(body.hwid || "").toLowerCase().trim();
                const userId = String(body.userId || "").trim();
                if (!hwid && /^\d{15,22}$/.test(userId)) { try { hwid = String((await env.RANKS.get("hw:" + userId)) || "").toLowerCase(); } catch { } }
                if (!/^[a-f0-9]{16,64}$/.test(hwid)) return json({ error: "no hwid to unban" }, 400);
                try { await env.RANKS.delete("ban:" + hwid); } catch { }
                return json({ ok: true, hwid });
            }
            if (url.pathname === "/hwid/list") {
                const keys = [];
                try { let c; do { const l = await env.RANKS.list({ prefix: "ban:", cursor: c }); for (const k of (l.keys || [])) keys.push(k.name); c = l.list_complete ? null : l.cursor; } while (c); } catch { }
                const vals = await Promise.all(keys.map(k => env.RANKS.get(k).then(s => s ? JSON.parse(s) : null).catch(() => null)));
                const out = vals.filter(Boolean).sort((a, b) => (b.at || 0) - (a.at || 0));
                return json({ bans: out });
            }
            if (url.pathname === "/motd") {
                if (body.clear) { try { await env.RANKS.delete("motd"); } catch { } return json({ ok: true, cleared: true }); }
                const text = String(body.text || "").slice(0, 300);
                if (!text) return json({ error: "empty" }, 400);
                const motd = { id: Date.now(), text, emoji: String(body.emoji || "").slice(0, 16), color: safeHexColor(body.color, ""), link: (/^https?:\/\//.test(body.link || "") ? String(body.link).slice(0, 300) : ""), at: Date.now() };
                await env.RANKS.put("motd", JSON.stringify(motd)); return json({ ok: true, motd });
            }
            if (url.pathname === "/poll") {
                if (body.clear) { try { await env.RANKS.delete("poll"); } catch { } return json({ ok: true, cleared: true }); }
                if (body.close) { const s = await env.RANKS.get("poll"); if (!s) return json({ error: "none" }, 404); const p = JSON.parse(s); p.open = false; p.rev = nextRev(p); await env.RANKS.put("poll", JSON.stringify(p)); return json({ ok: true, poll: publicPoll(recountPoll(p)) }); }
                const q = String(body.q || "").slice(0, 200);
                const opts = (Array.isArray(body.opts) ? body.opts : []).map(o => String(o).slice(0, 80)).filter(Boolean).slice(0, 6);
                if (!q || opts.length < 2) return json({ error: "need a question and 2+ options" }, 400);
                const now = Date.now();
                const mins = Number(body.durationMin || 0);
                const rawEnds = Number(body.endsAt || 0);
                const endsAt = mins > 0
                    ? now + Math.min(43200, Math.max(1, mins)) * 60000
                    : (rawEnds > now ? Math.min(now + 43200 * 60000, rawEnds) : 0);
                const poll = { id: now, rev: now, q, opts: opts.map(t => ({ t, n: 0 })), votes: {}, at: now, open: true };
                if (endsAt > now) poll.endsAt = endsAt;
                await env.RANKS.put("poll", JSON.stringify(poll)); return json({ ok: true, poll: publicPoll(poll) });
            }
            if (url.pathname === "/giveaway") {
                if (body.clear) { try { await env.RANKS.delete("giveaway"); } catch { } return json({ ok: true, cleared: true }); }
                if (body.draw) {
                    const s = await env.RANKS.get("giveaway"); if (!s) return json({ error: "none" }, 404);
                    const g = JSON.parse(s); const entrants = [];
                    try { let c; do { const l = await env.RANKS.list({ prefix: "gj:" + g.id + ":", cursor: c }); for (const k of (l.keys || [])) entrants.push(k.name.split(":").pop()); c = l.list_complete ? null : l.cursor; } while (c); } catch { }
                    if (!entrants.length) return json({ error: "no entries" }, 400);
                    g.winner = entrants[Math.floor(Math.random() * entrants.length)]; g.open = false; g.drawnAt = Date.now();
                    await env.RANKS.put("giveaway", JSON.stringify(g)); return json({ ok: true, winner: g.winner, entries: entrants.length });
                }
                const prize = String(body.prize || "").slice(0, 120);
                if (!prize) return json({ error: "need a prize" }, 400);
                const g = { id: Date.now(), prize, at: Date.now(), open: true, entries: 0 };
                await env.RANKS.put("giveaway", JSON.stringify(g)); return json({ ok: true, giveaway: g });
            }
            if (url.pathname === "/countdown") {
                if (body.clear) { try { await env.RANKS.delete("countdown"); } catch { } return json({ ok: true, cleared: true }); }
                const target = Number(body.target);
                if (!isFinite(target) || target <= 0) return json({ error: "bad target" }, 400);
                const cd = { id: Date.now(), label: String(body.label || "").slice(0, 120), target, color: safeHexColor(body.color, ""), confetti: !!body.confetti };
                await env.RANKS.put("countdown", JSON.stringify(cd)); return json({ ok: true, countdown: cd });
            }
            if (url.pathname === "/accent") {
                if (body.clear) { try { await env.RANKS.delete("accent"); } catch { } return json({ ok: true, cleared: true }); }
                const color = String(body.color || "");
                if (!/^#?[0-9a-fA-F]{6}$/.test(color)) return json({ error: "bad color" }, 400);
                await env.RANKS.put("accent", JSON.stringify({ color: color.replace(/^#?/, "#"), at: Date.now() })); return json({ ok: true });
            }
            if (url.pathname === "/event") {
                const type = String(body.type || "").trim();
                const ALLOWED = ["confetti", "snow", "fireworks", "matrix", "emoji", "hearts", "stars", "flash", "rainbow", "invert", "pulse", "shake", "announce", "bigtext", "marquee", "image", "toast", "clear"];
                if (!ALLOWED.includes(type)) return json({ error: "unknown event type" }, 400);
                if (type === "clear") { try { await env.RANKS.delete("event"); } catch { } return json({ ok: true, cleared: true }); }
                const ttl = Math.min(600, Math.max(5, Number(body.ttl) || 45));   // seconds the event stays "fresh" for polling clients
                const src = (body.data && typeof body.data === "object") ? body.data : {};
                const data = {};
                if (typeof src.text === "string") data.text = src.text.slice(0, 500);
                if (typeof src.title === "string") data.title = src.title.slice(0, 120);
                if (typeof src.emoji === "string") data.emoji = src.emoji.slice(0, 40);
                if (typeof src.color === "string") { const sc = safeHexColor(src.color, ""); if (sc) data.color = sc; }
                if (typeof src.url === "string" && /^https:\/\//i.test(src.url)) data.url = src.url.slice(0, 500);
                if (src.dur != null) { const dn = Number(src.dur); if (isFinite(dn)) data.dur = Math.min(60, Math.max(1, dn)); }
                const target = (body.target && /^\d{15,22}$/.test(String(body.target))) ? String(body.target) : null;
                const event = { id: Date.now(), type, data, target, at: Date.now(), expires: Date.now() + ttl * 1000 };
                try { await env.RANKS.put("event", JSON.stringify(event), { expirationTtl: Math.max(60, ttl + 60) }); } catch { }
                return json({ ok: true, event });
            }
            if (url.pathname === "/rank") {
                const reg = await getReg();
                const id = String(body.id || "").trim();
                if (!id) return json({ error: "missing rank id" }, 400);
                if (body.delete) delete reg.ranks[id];
                else reg.ranks[id] = { label: String(body.label || id.toUpperCase()).slice(0, 32), color: safeHexColor(body.color, "#9dbfea"), glow: !!body.glow, priority: Number(body.priority) || 10 };
                await save(env, reg);
                return json({ ok: true, ranks: reg.ranks });
            }
        }
        return json({ error: "not found" }, 404);
    }
};
