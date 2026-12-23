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
        member: { label: "SKY MEMBER", color: "#9dbfea", glow: false, priority: 10 }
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
const rrHot = new Map(); // In-isolate hot cache for instant Read Receipts (eliminates Cloudflare KV edge read lag)
function mergeReadersMaps(a, b) {
    const out = {};
    const apply = src => {
        if (!src || typeof src !== "object") return;
        for (const [uid, rec] of Object.entries(src)) {
            if (!rec || !/^\d{15,22}$/.test(String(rec.messageId || ""))) continue;
            const prev = out[uid];
            if (!prev) { out[uid] = rec; continue; }
            try {
                const bn = BigInt(rec.messageId), bp = BigInt(prev.messageId);
                if (bn > bp || (bn === bp && Number(rec.at || 0) > Number(prev.at || 0))) out[uid] = rec;
            } catch {
                if (Number(rec.at || 0) > Number(prev.at || 0)) out[uid] = rec;
            }
        }
    };
    apply(a);
    apply(b);
    return out;
}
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

function nextFreeUid(reg) {
    const takenNums = new Set();
    const takenStrs = new Set();
    for (const u of Object.values((reg && reg.users) || {})) {
        const s = String((u && u.uid) || "").trim();
        if (!s) continue;
        takenStrs.add(s.toLowerCase());
        if (/^\d+$/.test(s)) takenNums.add(parseInt(s, 10));
    }
    let n = 1;
    while (takenNums.has(n) || takenStrs.has(String(n))) n++;
    return String(n);
}

function ensureMemberRank(reg) {
    if (!reg.ranks || typeof reg.ranks !== "object") reg.ranks = JSON.parse(JSON.stringify(DEFAULT.ranks));
    if (!reg.users || typeof reg.users !== "object") reg.users = {};
    if (!reg.ranks.member) {
        reg.ranks.member = { label: "SKY MEMBER", color: "#9dbfea", glow: false, priority: 10 };
    }
}

async function autoRegisterUser(env, reg, userId) {
    if (!/^\d{15,22}$/.test(userId)) return false;
    ensureMemberRank(reg);
    if (reg.users[userId]) return false;
    // Respect explicit owner removal via /remove
    try { if ((await env.RANKS.get("rm:" + userId)) !== null) return false; } catch { }
    reg.users[userId] = { rank: "member", uid: nextFreeUid(reg) };
    return true;
}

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
            // Auto-backfill any active Skycord users who don't yet have a member rank + UID
            try {
                let regDirty = false;
                for (const uid of skycord) {
                    if (!reg.users || !reg.users[uid]) {
                        if (await autoRegisterUser(env, reg, uid)) regDirty = true;
                    }
                }
                if (regDirty) await save(env, reg);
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

            // Auto-assign SKY MEMBER rank + next free unique UID on first launch so new users appear in Admin Panel immediately
            try {
                const reg = await getReg();
                if (!reg.users || !reg.users[id]) {
                    if (await autoRegisterUser(env, reg, id)) {
                        writes.push(save(env, reg).catch(() => { }));
                    }
                }
            } catch { }

            let existingBanned = false;
            if (validHwid) {
                if (existingHw && existingHw !== hwid) {
                    try { existingBanned = (await env.RANKS.get("ban:" + existingHw)) !== null; } catch { }
                }
                if (!existingBanned && existingHw !== hwid) {
                    writes.push(env.RANKS.put("hw:" + id, hwid).catch(() => { }));
                    writes.push(env.RANKS.put("hu:" + hwid, id).catch(() => { }));
                }
                if (!existingBanned) {
                    try {
                        const hlRaw = await env.RANKS.get("hl:" + hwid);
                        const hl = hlRaw ? JSON.parse(hlRaw) : [];
                        const arr = Array.isArray(hl) ? hl.filter(x => /^\d{15,22}$/.test(String(x))) : [];
                        if (!arr.includes(id)) {
                            arr.push(id);
                            writes.push(env.RANKS.put("hl:" + hwid, JSON.stringify(arr.slice(-30))).catch(() => { }));
                        }
                    } catch { }
                }
            }

            // Record salted IP hash (privacy-preserving — raw IP never stored) for alt-account verification across PCs/reinstalls
            if (clientIp && clientIp !== "unknown") {
                try {
                    const ipHash = (await sha256Hex("skycord-ip:" + String(env.ADMIN_KEY || "sc") + ":" + clientIp)).slice(0, 16);
                    const prevIp = await env.RANKS.get("ip:" + id).catch(() => null);
                    if (prevIp !== ipHash) {
                        writes.push(env.RANKS.put("ip:" + id, ipHash).catch(() => { }));
                    }
                    const ilRaw = await env.RANKS.get("il:" + ipHash).catch(() => null);
                    const il = ilRaw ? JSON.parse(ilRaw) : [];
                    const iarr = Array.isArray(il) ? il.filter(x => /^\d{15,22}$/.test(String(x))) : [];
                    if (!iarr.includes(id)) {
                        iarr.push(id);
                        writes.push(env.RANKS.put("il:" + ipHash, JSON.stringify(iarr.slice(-30))).catch(() => { }));
                    }
                } catch { }
            }

            if (validHwid) {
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

        // ---- Skycord Chess: PvP matches, bot-rated games & Worldwide ELO Leaderboard ----
        if (url.pathname.startsWith("/chess/")) {
            const START_ELO = 400;
            const MAX_RATED_ELO_DIFF = 150;
            const loadLb = async () => {
                try { const s = await env.RANKS.get("chess:lb"); if (s) { const o = JSON.parse(s); if (o && typeof o === "object") return o; } } catch { }
                return {};
            };
            const saveLb = async lb => {
                // Keep top 500 active players by ELO + recency so KV stays tiny & fast
                const entries = Object.entries(lb);
                if (entries.length > 500) {
                    entries.sort((a, b) => (b[1].elo || START_ELO) - (a[1].elo || START_ELO) || (b[1].updated || 0) - (a[1].updated || 0));
                    lb = Object.fromEntries(entries.slice(0, 500));
                }
                await env.RANKS.put("chess:lb", JSON.stringify(lb));
            };
            const ensurePlayer = (lb, info, cc) => {
                const uid = String(info.userId || "");
                const cur = lb[uid] || { userId: uid, username: "Player", globalName: "", avatar: "", country: "", elo: START_ELO, bestElo: START_ELO, wins: 0, losses: 0, draws: 0, streak: 0, updated: 0 };
                if (info.username) cur.username = String(info.username).slice(0, 40);
                if (info.globalName !== undefined) cur.globalName = String(info.globalName || "").slice(0, 40);
                if (info.avatar !== undefined) cur.avatar = String(info.avatar || "").slice(0, 64);
                if (cc) cur.country = cc;
                cur.updated = Date.now();
                lb[uid] = cur;
                return cur;
            };
            const tierK = elo => (elo < 1200 ? 32 : (elo < 1800 ? 24 : (elo < 2100 ? 16 : 10)));
            const calcDelta = (myElo, oppElo, score) => {
                const expected = 1 / (1 + Math.pow(10, (oppElo - myElo) / 400));
                const k = Math.min(tierK(myElo), tierK(oppElo));
                return Math.round(k * (score - expected));
            };
            const applyResult = (p, delta, outcome) => {
                p.elo = Math.max(100, Math.min(3500, (p.elo || START_ELO) + delta));
                if (p.elo > (p.bestElo || START_ELO)) p.bestElo = p.elo;
                if (outcome === "win") { p.wins = (p.wins || 0) + 1; p.streak = (p.streak || 0) >= 0 ? (p.streak || 0) + 1 : 1; }
                else if (outcome === "loss") { p.losses = (p.losses || 0) + 1; p.streak = (p.streak || 0) <= 0 ? (p.streak || 0) - 1 : -1; }
                else { p.draws = (p.draws || 0) + 1; }
                p.updated = Date.now();
            };
            const cfRaw = String((req.cf && req.cf.country) || req.headers.get("CF-IPCountry") || "").toUpperCase();
            const cfCC = (/^[A-Z]{2}$/.test(cfRaw) && cfRaw !== "XX" && cfRaw !== "T1") ? cfRaw : "";
            const VALID_MODES = {
                "1+0":  { tc: 60,   inc: 0,  cat: "bullet",    label: "Bullet 1+0" },
                "1+1":  { tc: 60,   inc: 1,  cat: "bullet",    label: "Bullet 1+1" },
                "2+1":  { tc: 120,  inc: 1,  cat: "bullet",    label: "Bullet 2+1" },
                "3+0":  { tc: 180,  inc: 0,  cat: "blitz",     label: "Blitz 3+0" },
                "3+2":  { tc: 180,  inc: 2,  cat: "blitz",     label: "Blitz 3+2" },
                "5+0":  { tc: 300,  inc: 0,  cat: "blitz",     label: "Blitz 5+0" },
                "5+3":  { tc: 300,  inc: 3,  cat: "blitz",     label: "Blitz 5+3" },
                "10+0": { tc: 600,  inc: 0,  cat: "rapid",     label: "Rapid 10+0" },
                "15+10":{ tc: 900,  inc: 10, cat: "rapid",     label: "Rapid 15+10" },
                "30+0": { tc: 1800, inc: 0,  cat: "rapid",     label: "Rapid 30+0" },
                "0+0":  { tc: 0,    inc: 0,  cat: "unlimited", label: "Unlimited" }
            };
            const resolveMode = b => {
                const key = String((b && b.modeKey) || "").trim();
                if (VALID_MODES[key]) return Object.assign({ key }, VALID_MODES[key]);
                const rawTc = Number(b && b.timeControl);
                const rawInc = Math.max(0, Math.min(30, Math.round(Number(b && b.increment) || 0)));
                const fallbackKey = `${Number.isFinite(rawTc) ? Math.round(rawTc / 60) : 5}+${rawInc}`;
                if (VALID_MODES[fallbackKey]) return Object.assign({ key: fallbackKey }, VALID_MODES[fallbackKey]);
                return Object.assign({ key: "5+0" }, VALID_MODES["5+0"]);
            };
            const cleanCode = raw => {
                const c = String(raw || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 12);
                return /^SKY-[A-Z0-9]{4}$/.test(c) ? c : "";
            };
            const makeCode = () => {
                const alpha = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
                const bytes = new Uint8Array(4);
                crypto.getRandomValues(bytes);
                let s = "SKY-";
                for (let i = 0; i < 4; i++) s += alpha[bytes[i] % alpha.length];
                return s;
            };
            const settlePvpElo = async game => {
                if (!game || game.eloSettled || !game.white || !game.black || !game.result) return;
                if (game.white.userId === game.black.userId) {
                    game.rated = false;
                    game.unratedReason = "Self match (unrated)";
                    game.eloSettled = true;
                    game.eloDelta = { w: 0, b: 0 };
                    return;
                }
                const lb = await loadLb();
                const wp = ensurePlayer(lb, game.white, game.white.country || "");
                const bp = ensurePlayer(lb, game.black, game.black.country || "");
                const wElo = wp.elo || START_ELO;
                const bElo = bp.elo || START_ELO;
                const eloGap = Math.abs(wElo - bElo);
                game.eloGap = eloGap;
                // Max rated ELO gap is 150: duels/matches over 150 ELO apart are unrated (0 ELO gained or lost)
                if (eloGap > MAX_RATED_ELO_DIFF) {
                    game.rated = false;
                    game.unratedReason = `Unrated — ELO diff ${eloGap} exceeds max ${MAX_RATED_ELO_DIFF} (+0 ELO)`;
                    game.white.elo = wElo;
                    game.black.elo = bElo;
                    game.eloDelta = { w: 0, b: 0 };
                    game.eloSettled = true;
                    return;
                }
                const wScore = game.result === "white" ? 1 : (game.result === "draw" ? 0.5 : 0);
                const bScore = 1 - wScore;
                const dW = calcDelta(wElo, bElo, wScore);
                const dB = calcDelta(bElo, wElo, bScore);
                applyResult(wp, dW, wScore === 1 ? "win" : (wScore === 0.5 ? "draw" : "loss"));
                applyResult(bp, dB, bScore === 1 ? "win" : (bScore === 0.5 ? "draw" : "loss"));
                game.rated = true;
                game.unratedReason = "";
                game.white.elo = wp.elo;
                game.black.elo = bp.elo;
                game.eloDelta = { w: dW, b: dB };
                game.eloSettled = true;
                await saveLb(lb);
            };

            if (req.method === "POST" && url.pathname === "/chess/register") {
                if (!checkRate(clientIp, "chess_w", 30, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const lb = await loadLb();
                const existed = !!lb[uid];
                const p = ensurePlayer(lb, b, cfCC);
                if (!existed || b.username || b.globalName || b.avatar) await saveLb(lb);
                return json({ ok: true, player: p });
            }

            if (req.method === "GET" && url.pathname === "/chess/leaderboard") {
                if (!checkRate(clientIp, "chess_r", 90, 60000)) return json({ error: "rate limited" }, 429);
                const meId = String(url.searchParams.get("userId") || "").trim();
                const lb = await loadLb();
                const sorted = Object.values(lb).sort((a, b) => (b.elo || START_ELO) - (a.elo || START_ELO) || (b.wins || 0) - (a.wins || 0));
                const top = sorted.slice(0, 100).map((p, idx) => ({
                    rank: idx + 1,
                    userId: p.userId,
                    username: p.username || "Player",
                    globalName: p.globalName || "",
                    avatar: p.avatar || "",
                    country: p.country || "",
                    elo: p.elo || START_ELO,
                    bestElo: p.bestElo || p.elo || START_ELO,
                    wins: p.wins || 0,
                    losses: p.losses || 0,
                    draws: p.draws || 0,
                    streak: p.streak || 0
                }));
                let me = null;
                const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
                if (/^\d{15,22}$/.test(meId)) {
                    const idx = sorted.findIndex(p => p.userId === meId);
                    if (idx >= 0) {
                        const rec = sorted[idx];
                        const nextResetAt = rec.lastResetAt ? (rec.lastResetAt + WEEK_MS) : 0;
                        me = Object.assign({ rank: idx + 1, nextResetAt }, rec);
                    } else {
                        me = { rank: null, userId: meId, elo: START_ELO, bestElo: START_ELO, wins: 0, losses: 0, draws: 0, streak: 0, nextResetAt: 0 };
                    }
                }
                return json({ ok: true, leaderboard: top, total: sorted.length, me });
            }

            if (req.method === "GET" && url.pathname === "/chess/open") {
                if (!checkRate(clientIp, "chess_r", 90, 60000)) return json({ error: "rate limited" }, 429);
                const games = [];
                try {
                    const l = await env.RANKS.list({ prefix: "chess:g:", limit: 25 });
                    const now = Date.now();
                    for (const k of (l.keys || [])) {
                        const m = k.metadata;
                        if (m && m.status === "waiting" && m.created && (now - m.created) < 20 * 60 * 1000) {
                            games.push({ code: k.name.slice(8), host: m.host || "Player", elo: m.elo || START_ELO, tc: m.tc || 0, inc: m.inc || 0, modeLabel: m.modeLabel || (m.tc ? `${Math.round(m.tc / 60)}+0` : "Unlimited"), created: m.created });
                        }
                    }
                    games.sort((a, b) => b.created - a.created);
                } catch { }
                return json({ ok: true, games: games.slice(0, 12) });
            }

            if (req.method === "GET" && url.pathname === "/chess/game") {
                if (!checkRate(clientIp, "chess_poll", 180, 60000)) return json({ error: "rate limited" }, 429);
                const code = cleanCode(url.searchParams.get("code"));
                if (!code) return json({ error: "invalid code" }, 400);
                const raw = await env.RANKS.get("chess:g:" + code);
                if (!raw) return json({ error: "game not found" }, 404);
                try { return json({ ok: true, game: JSON.parse(raw) }); } catch { return json({ error: "corrupt game" }, 500); }
            }

            if (req.method === "POST" && url.pathname === "/chess/create") {
                if (!checkRate(clientIp, "chess_w", 30, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const lb = await loadLb();
                const p = ensurePlayer(lb, b, cfCC);
                const md = resolveMode(b);
                const tc = md.tc;
                const inc = md.inc;
                const wantColor = b.color === "black" ? "black" : (b.color === "random" ? (Math.random() < 0.5 ? "white" : "black") : "white");
                const code = makeCode();
                const seat = { userId: uid, username: p.username, globalName: p.globalName, avatar: p.avatar, country: p.country || cfCC, elo: p.elo };
                const now = Date.now();
                const game = {
                    code,
                    timeControl: tc,
                    increment: inc,
                    modeKey: md.key,
                    modeCat: md.cat,
                    modeLabel: md.label,
                    created: now,
                    updated: now,
                    status: "waiting",
                    white: wantColor === "white" ? seat : null,
                    black: wantColor === "black" ? seat : null,
                    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
                    moves: [],
                    lastMove: null,
                    wTime: tc * 1000,
                    bTime: tc * 1000,
                    turnSince: 0,
                    drawOffer: null,
                    result: null,
                    reason: null,
                    eloDelta: null,
                    eloSettled: false
                };
                await env.RANKS.put("chess:g:" + code, JSON.stringify(game), {
                    expirationTtl: 86400,
                    metadata: { status: "waiting", host: seat.globalName || seat.username, elo: seat.elo, tc, inc, modeLabel: md.label, created: now }
                });
                return json({ ok: true, game });
            }

            if (req.method === "POST" && url.pathname === "/chess/join") {
                if (!checkRate(clientIp, "chess_w", 30, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                const code = cleanCode(b.code);
                if (!/^\d{15,22}$/.test(uid) || !code) return json({ error: "invalid request" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const raw = await env.RANKS.get("chess:g:" + code);
                if (!raw) return json({ error: "Game not found or expired" }, 404);
                const game = JSON.parse(raw);
                if (game.white && game.white.userId === uid) return json({ ok: true, game });
                if (game.black && game.black.userId === uid) return json({ ok: true, game });
                if (game.status !== "waiting") return json({ error: "Game already full" }, 409);
                const lb = await loadLb();
                const p = ensurePlayer(lb, b, cfCC);
                const seat = { userId: uid, username: p.username, globalName: p.globalName, avatar: p.avatar, country: p.country || cfCC, elo: p.elo };
                if (!game.white) game.white = seat;
                else if (!game.black) game.black = seat;
                else return json({ error: "Game already full" }, 409);
                game.status = "playing";
                game.turnSince = Date.now();
                const joinGap = Math.abs((game.white.elo || START_ELO) - (game.black.elo || START_ELO));
                game.eloGap = joinGap;
                game.rated = joinGap <= MAX_RATED_ELO_DIFF;
                game.unratedReason = game.rated ? "" : `Unrated — ELO diff ${joinGap} exceeds max ${MAX_RATED_ELO_DIFF} (+0 ELO)`;
                game.updated = Date.now();
                await env.RANKS.put("chess:g:" + code, JSON.stringify(game), {
                    expirationTtl: 86400,
                    metadata: { status: "playing", created: game.created }
                });
                // Clear matching duel from joiner's inbox if present
                try {
                    const ibRaw = await env.RANKS.get("chess:inbox:" + uid);
                    if (ibRaw) {
                        const arr = JSON.parse(ibRaw);
                        if (Array.isArray(arr)) {
                            const next = arr.filter(x => x && x.code !== code);
                            if (next.length !== arr.length) await env.RANKS.put("chess:inbox:" + uid, JSON.stringify(next), { expirationTtl: 600 });
                        }
                    }
                } catch { }
                return json({ ok: true, game });
            }

            if (req.method === "POST" && url.pathname === "/chess/move") {
                if (!checkRate(clientIp, "chess_m", 120, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 8192); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                const code = cleanCode(b.code);
                if (!/^\d{15,22}$/.test(uid) || !code) return json({ error: "invalid request" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const raw = await env.RANKS.get("chess:g:" + code);
                if (!raw) return json({ error: "Game not found" }, 404);
                const game = JSON.parse(raw);
                if (game.status !== "playing") return json({ error: "Game not active", game }, 409);
                const turnColor = (String(game.fen || "").split(" ")[1] === "b") ? "black" : "white";
                const expectedSeat = turnColor === "white" ? game.white : game.black;
                if (!expectedSeat || expectedSeat.userId !== uid) return json({ error: "Not your turn", game }, 409);
                const nextFen = String(b.fen || "").trim();
                if (!nextFen || nextFen.length > 140 || nextFen.split(" ").length < 4) return json({ error: "Invalid FEN" }, 400);

                const now = Date.now();
                if (game.timeControl > 0 && game.turnSince > 0) {
                    const elapsed = Math.max(0, now - game.turnSince);
                    const incMs = Math.max(0, Number(game.increment || 0)) * 1000;
                    if (turnColor === "white") game.wTime = Math.max(0, game.wTime - elapsed) + incMs;
                    else game.bTime = Math.max(0, game.bTime - elapsed) + incMs;
                }
                game.fen = nextFen;
                game.moves.push({
                    san: String(b.san || "").slice(0, 16),
                    from: Number(b.from),
                    to: Number(b.to),
                    by: turnColor === "white" ? "w" : "b",
                    t: now
                });
                if (game.moves.length > 500) game.moves = game.moves.slice(-500);
                game.lastMove = { from: Number(b.from), to: Number(b.to) };
                game.turnSince = now;
                game.drawOffer = null;
                game.updated = now;

                if (b.status === "finished" && ["white", "black", "draw"].includes(b.result)) {
                    game.status = "finished";
                    game.result = b.result;
                    game.reason = String(b.reason || "Checkmate").slice(0, 48);
                    await settlePvpElo(game);
                }
                await env.RANKS.put("chess:g:" + code, JSON.stringify(game), {
                    expirationTtl: 86400,
                    metadata: { status: game.status, created: game.created }
                });
                return json({ ok: true, game });
            }

            if (req.method === "POST" && url.pathname === "/chess/action") {
                if (!checkRate(clientIp, "chess_w", 45, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                const code = cleanCode(b.code);
                const action = String(b.action || "");
                if (!/^\d{15,22}$/.test(uid) || !code) return json({ error: "invalid request" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const raw = await env.RANKS.get("chess:g:" + code);
                if (!raw) return json({ error: "Game not found" }, 404);
                const game = JSON.parse(raw);
                const isW = game.white && game.white.userId === uid;
                const isB = game.black && game.black.userId === uid;
                if (!isW && !isB) return json({ error: "Not in game" }, 403);
                if (game.status !== "playing") return json({ ok: true, game });
                const now = Date.now();
                if (action === "resign") {
                    game.status = "finished";
                    game.result = isW ? "black" : "white";
                    game.reason = "Resignation";
                    await settlePvpElo(game);
                } else if (action === "offer_draw") {
                    game.drawOffer = isW ? "white" : "black";
                } else if (action === "decline_draw") {
                    game.drawOffer = null;
                } else if (action === "accept_draw" && game.drawOffer && game.drawOffer !== (isW ? "white" : "black")) {
                    game.status = "finished";
                    game.result = "draw";
                    game.reason = "Mutual Agreement";
                    game.drawOffer = null;
                    await settlePvpElo(game);
                } else if (action === "timeout" && game.timeControl > 0 && game.turnSince > 0) {
                    const turnColor = (String(game.fen || "").split(" ")[1] === "b") ? "black" : "white";
                    const elapsed = Math.max(0, now - game.turnSince);
                    const rem = (turnColor === "white" ? game.wTime : game.bTime) - elapsed;
                    if (rem <= 1500) {
                        if (turnColor === "white") game.wTime = 0; else game.bTime = 0;
                        game.status = "finished";
                        game.result = turnColor === "white" ? "black" : "white";
                        game.reason = "Timeout";
                        await settlePvpElo(game);
                    }
                }
                game.updated = now;
                await env.RANKS.put("chess:g:" + code, JSON.stringify(game), {
                    expirationTtl: 86400,
                    metadata: { status: game.status, created: game.created }
                });
                return json({ ok: true, game });
            }

            if (req.method === "POST" && url.pathname === "/chess/bot-result") {
                // Bots are unrated practice only — ELO is strictly competitive PvP
                return json({ ok: true, unrated: true, delta: 0 });
            }

            if (req.method === "POST" && url.pathname === "/chess/prefs") {
                if (!checkRate(clientIp, "chess_w", 30, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 2048); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const allowDuels = b.allowDuels !== false;
                await env.RANKS.put("chess:prefs:" + uid, JSON.stringify({ allowDuels, updated: Date.now() }));
                if (!allowDuels) { try { await env.RANKS.delete("chess:inbox:" + uid); } catch { } }
                return json({ ok: true, allowDuels });
            }

            if (req.method === "GET" && url.pathname === "/chess/inbox") {
                if (!checkRate(clientIp, "chess_r", 90, 60000)) return json({ error: "rate limited" }, 429);
                const uid = String(url.searchParams.get("userId") || "").trim();
                if (!/^\d{15,22}$/.test(uid)) return json({ ok: true, duels: [] });
                try {
                    const prRaw = await env.RANKS.get("chess:prefs:" + uid);
                    if (prRaw) {
                        const pr = JSON.parse(prRaw);
                        if (pr && pr.allowDuels === false) return json({ ok: true, duels: [], allowDuels: false });
                    }
                    const raw = await env.RANKS.get("chess:inbox:" + uid);
                    if (!raw) return json({ ok: true, duels: [], allowDuels: true });
                    const now = Date.now();
                    const arr = JSON.parse(raw);
                    const fresh = (Array.isArray(arr) ? arr : []).filter(d => d && d.code && d.expiresAt > now);
                    return json({ ok: true, duels: fresh, allowDuels: true });
                } catch { return json({ ok: true, duels: [] }); }
            }

            if (req.method === "POST" && url.pathname === "/chess/duel-decline") {
                if (!checkRate(clientIp, "chess_w", 40, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 2048); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                const code = cleanCode(b.code);
                if (!/^\d{15,22}$/.test(uid) || !code) return json({ error: "invalid request" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                try {
                    const raw = await env.RANKS.get("chess:inbox:" + uid);
                    if (raw) {
                        const arr = JSON.parse(raw);
                        if (Array.isArray(arr)) {
                            const next = arr.filter(x => x && x.code !== code);
                            await env.RANKS.put("chess:inbox:" + uid, JSON.stringify(next), { expirationTtl: 600 });
                        }
                    }
                } catch { }
                return json({ ok: true });
            }

            if (req.method === "POST" && url.pathname === "/chess/duel") {
                if (!checkRate(clientIp, "chess_w", 20, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                const rawTarget = String(b.target || "").trim().replace(/^@+/, "");
                if (!/^\d{15,22}$/.test(uid) || !rawTarget) return json({ error: "Enter a Skycord username or @handle" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);

                const DUEL_CD_MS = 5 * 60 * 1000;
                const now = Date.now();
                // Enforce 5-minute cooldown per sender
                try {
                    const cdRaw = await env.RANKS.get("chess:cd:" + uid);
                    if (cdRaw) {
                        const cd = JSON.parse(cdRaw);
                        if (cd && cd.until > now) {
                            const remS = Math.ceil((cd.until - now) / 1000);
                            const m = Math.floor(remS / 60), s = remS % 60;
                            return json({ ok: false, error: `Duel cooldown: wait ${m}m ${String(s).padStart(2, "0")}s`, nextDuelAt: cd.until }, 429);
                        }
                    }
                } catch { }

                // Resolve Skycord target by Discord ID, Custom Profile @handle, Leaderboard name, or active u:<id> profile
                let targetId = "";
                let targetLabel = rawTarget;
                const low = rawTarget.toLowerCase();
                const [cp, lb] = await Promise.all([loadCustomProfiles(env), loadLb()]);
                if (/^\d{15,22}$/.test(rawTarget)) {
                    targetId = rawTarget;
                } else {
                    const hOwner = handleOwner(cp, rawTarget);
                    if (hOwner) {
                        targetId = hOwner;
                        targetLabel = "@" + ((cp[hOwner] && cp[hOwner].handle) || rawTarget);
                    }
                }
                if (!targetId) {
                    for (const [id, rec] of Object.entries(lb)) {
                        if (!rec) continue;
                        if (String(rec.username || "").toLowerCase() === low || String(rec.globalName || "").toLowerCase() === low) {
                            targetId = id;
                            targetLabel = rec.globalName || rec.username || rawTarget;
                            break;
                        }
                    }
                }
                if (!targetId) {
                    try {
                        const l = await env.RANKS.list({ prefix: "u:", limit: 120 });
                        const vals = await Promise.all((l.keys || []).map(k => env.RANKS.get(k.name).then(s => s ? { id: k.name.slice(2), u: JSON.parse(s) } : null).catch(() => null)));
                        for (const item of vals) {
                            if (!item || !item.u) continue;
                            if (String(item.u.username || "").toLowerCase() === low || String(item.u.globalName || "").toLowerCase() === low) {
                                targetId = item.id;
                                targetLabel = item.u.globalName || item.u.username || rawTarget;
                                break;
                            }
                        }
                    } catch { }
                }
                if (!targetId) return json({ error: `Skycord user "${rawTarget}" not found` }, 404);
                if (targetId === uid) return json({ error: "You cannot duel yourself" }, 400);

                // Respect target's "Allow Duel Requests" setting
                try {
                    const prRaw = await env.RANKS.get("chess:prefs:" + targetId);
                    if (prRaw) {
                        const pr = JSON.parse(prRaw);
                        if (pr && pr.allowDuels === false) {
                            return json({ error: `${targetLabel} has Chess duel requests turned off` }, 403);
                        }
                    }
                } catch { }

                const p = ensurePlayer(lb, b, cfCC);
                const md = resolveMode(b);
                const tc = md.tc;
                const inc = md.inc;
                const wantColor = b.color === "black" ? "black" : (b.color === "random" ? (Math.random() < 0.5 ? "white" : "black") : "white");
                const code = makeCode();
                const seat = { userId: uid, username: p.username, globalName: p.globalName, avatar: p.avatar, country: p.country || cfCC, elo: p.elo };
                const game = {
                    code,
                    timeControl: tc,
                    increment: inc,
                    modeKey: md.key,
                    modeCat: md.cat,
                    modeLabel: md.label,
                    created: now,
                    updated: now,
                    status: "waiting",
                    duelTarget: targetId,
                    white: wantColor === "white" ? seat : null,
                    black: wantColor === "black" ? seat : null,
                    fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
                    moves: [],
                    lastMove: null,
                    wTime: tc * 1000,
                    bTime: tc * 1000,
                    turnSince: 0,
                    drawOffer: null,
                    result: null,
                    reason: null,
                    eloDelta: null,
                    eloSettled: false
                };

                let inbox = [];
                try {
                    const ibRaw = await env.RANKS.get("chess:inbox:" + targetId);
                    if (ibRaw) {
                        const parsed = JSON.parse(ibRaw);
                        if (Array.isArray(parsed)) inbox = parsed.filter(d => d && d.expiresAt > now && d.fromId !== uid);
                    }
                } catch { }
                inbox.unshift({
                    code,
                    fromId: uid,
                    fromName: seat.globalName || seat.username || "Skycord Player",
                    fromAvatar: seat.avatar || "",
                    fromElo: seat.elo || START_ELO,
                    tc,
                    inc,
                    modeKey: md.key,
                    modeCat: md.cat,
                    modeLabel: md.label,
                    createdAt: now,
                    expiresAt: now + DUEL_CD_MS
                });
                if (inbox.length > 5) inbox = inbox.slice(0, 5);

                const nextDuelAt = now + DUEL_CD_MS;
                await Promise.all([
                    env.RANKS.put("chess:g:" + code, JSON.stringify(game), {
                        expirationTtl: 86400,
                        metadata: { status: "duel", host: seat.globalName || seat.username, elo: seat.elo, tc, inc, modeLabel: md.label, created: now }
                    }),
                    env.RANKS.put("chess:inbox:" + targetId, JSON.stringify(inbox), { expirationTtl: 600 }),
                    env.RANKS.put("chess:cd:" + uid, JSON.stringify({ at: now, until: nextDuelAt }), { expirationTtl: 300 })
                ]);
                return json({ ok: true, game, targetName: targetLabel, nextDuelAt });
            }

            if (req.method === "POST" && url.pathname === "/chess/reset-elo") {
                if (!checkRate(clientIp, "chess_w", 10, 60000)) return json({ error: "rate limited" }, 429);
                let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
                const uid = String(b.userId || "").trim();
                if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
                const auth = await verifyOrClaimUser(env, uid, b.authToken);
                if (!auth.ok) return json({ error: auth.error }, auth.status);
                const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
                const now = Date.now();
                const lb = await loadLb();
                const p = ensurePlayer(lb, b, cfCC);
                if (p.lastResetAt && (now - p.lastResetAt) < WEEK_MS) {
                    const remMs = WEEK_MS - (now - p.lastResetAt);
                    const days = Math.floor(remMs / 86400000);
                    const hrs = Math.ceil((remMs % 86400000) / 3600000);
                    return json({ ok: false, error: `Reset available in ${days}d ${hrs}h`, nextResetAt: p.lastResetAt + WEEK_MS }, 429);
                }
                p.elo = START_ELO;
                p.bestElo = START_ELO;
                p.wins = 0;
                p.losses = 0;
                p.draws = 0;
                p.streak = 0;
                p.lastResetAt = now;
                p.updated = now;
                await saveLb(lb);
                return json({ ok: true, elo: START_ELO, nextResetAt: now + WEEK_MS, player: p });
            }

            return json({ error: "unknown chess route" }, 404);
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

        // ---- Skycord Social: Read Receipts & Media Save Alerts (Skycord-to-Skycord) ----
        if (req.method === "GET" && url.pathname === "/social/read") {
            if (!checkRate(clientIp, "pub_rr", 360, 60000)) return json({ error: "rate limited" }, 429);
            const cid = String(url.searchParams.get("channelId") || "").trim();
            if (!/^\d{15,22}$/.test(cid)) return json({ error: "bad channelId" }, 400);
            let kvReaders = {};
            try { const s = await env.RANKS.get("rr:" + cid); if (s) kvReaders = JSON.parse(s) || {}; } catch { }
            const readers = mergeReadersMaps(kvReaders, rrHot.get(cid));
            if (Object.keys(readers).length) rrHot.set(cid, readers);
            return json({ ok: true, channelId: cid, readers });
        }
        if (req.method === "POST" && url.pathname === "/social/read") {
            if (!checkRate(clientIp, "pub_rrw", 240, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const uid = String(b.userId || "").trim();
            const cid = String(b.channelId || "").trim();
            const mid = String(b.messageId || "").trim();
            if (!/^\d{15,22}$/.test(uid) || !/^\d{15,22}$/.test(cid) || !/^\d{15,22}$/.test(mid)) {
                return json({ error: "invalid ids" }, 400);
            }
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            let kvReaders = {};
            try { const s = await env.RANKS.get("rr:" + cid); if (s) kvReaders = JSON.parse(s) || {}; } catch { }
            let readers = mergeReadersMaps(kvReaders, rrHot.get(cid));
            const prev = readers[uid];
            let shouldUpdate = true;
            if (prev && /^\d{15,22}$/.test(String(prev.messageId || ""))) {
                try {
                    if (BigInt(mid) < BigInt(prev.messageId)) shouldUpdate = false;
                } catch { }
            }
            if (shouldUpdate) {
                const uname = String(b.username || "").trim().slice(0, 40);
                const av = typeof b.avatar === "string" && /^https:\/\/cdn\.discordapp\.com\//i.test(b.avatar) ? b.avatar.slice(0, 260) : "";
                readers[uid] = { messageId: mid, username: uname || uid, avatar: av, at: Date.now() };
                // Keep most recent 30 readers per channel
                const entries = Object.entries(readers).sort((a, b2) => (b2[1].at || 0) - (a[1].at || 0)).slice(0, 30);
                readers = Object.fromEntries(entries);
                rrHot.set(cid, readers);
                if (rrHot.size > 1000) {
                    const firstKey = rrHot.keys().next().value;
                    if (firstKey) rrHot.delete(firstKey);
                }
                try { await env.RANKS.put("rr:" + cid, JSON.stringify(readers), { expirationTtl: 1209600 }); } catch { }
            }
            return json({ ok: true, channelId: cid, readers });
        }
        if (req.method === "POST" && url.pathname === "/social/media-log") {
            if (!checkRate(clientIp, "pub", 90, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 6144); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const actorId = String(b.userId || "").trim();
            const targetId = String(b.targetUserId || "").trim();
            if (!/^\d{15,22}$/.test(actorId) || !/^\d{15,22}$/.test(targetId)) return json({ error: "invalid user ids" }, 400);
            if (actorId === targetId) return json({ ok: true, ignored: true });
            const auth = await verifyOrClaimUser(env, actorId, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const ALLOWED_KINDS = new Set(["image", "video", "avatar", "banner", "file"]);
            const ALLOWED_ACTIONS = new Set(["saved", "copied", "opened", "downloaded"]);
            const kind = ALLOWED_KINDS.has(String(b.kind || "")) ? String(b.kind) : "image";
            const action = ALLOWED_ACTIONS.has(String(b.action || "")) ? String(b.action) : "saved";
            const actorName = String(b.actorName || "").trim().slice(0, 48) || actorId;
            const actorAvatar = typeof b.actorAvatar === "string" && /^https:\/\/cdn\.discordapp\.com\//i.test(b.actorAvatar) ? b.actorAvatar.slice(0, 260) : "";
            const fileName = String(b.fileName || "").trim().slice(0, 120);
            const channelId = /^\d{15,22}$/.test(String(b.channelId || "")) ? String(b.channelId) : "";
            const channelName = String(b.channelName || "").trim().slice(0, 64);
            const mediaUrl = typeof b.url === "string" && /^https:\/\/(?:cdn|media)\.discord(?:app)?\.(?:com|net)\//i.test(b.url) ? b.url.slice(0, 500) : "";
            let logs = [];
            try { const s = await env.RANKS.get("ml:" + targetId); if (s) logs = JSON.parse(s) || []; } catch { }
            if (!Array.isArray(logs)) logs = [];
            const now = Date.now();
            // Deduplicate rapid duplicate clicks for the same media within 15s
            const dup = logs.find(x => x && x.actorId === actorId && x.kind === kind && (x.url === mediaUrl || (fileName && x.fileName === fileName)) && (now - Number(x.at || 0)) < 15000);
            if (!dup) {
                logs.unshift({
                    id: now.toString(36) + "-" + Math.random().toString(36).slice(2, 7),
                    actorId,
                    actorName,
                    actorAvatar,
                    kind,
                    action,
                    fileName,
                    channelId,
                    channelName,
                    url: mediaUrl,
                    at: now
                });
                logs = logs.slice(0, 80);
                try { await env.RANKS.put("ml:" + targetId, JSON.stringify(logs), { expirationTtl: 2592000 }); } catch { }
            }
            return json({ ok: true });
        }
        if (req.method === "POST" && url.pathname === "/social/media-logs") {
            if (!checkRate(clientIp, "pub", 120, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const uid = String(b.userId || "").trim();
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            if (b.clear) {
                try { await env.RANKS.delete("ml:" + uid); } catch { }
                return json({ ok: true, logs: [] });
            }
            let logs = [];
            try { const s = await env.RANKS.get("ml:" + uid); if (s) logs = JSON.parse(s) || []; } catch { }
            if (!Array.isArray(logs)) logs = [];
            if (b.removeId) {
                const rid = String(b.removeId);
                logs = logs.filter(x => x && String(x.id) !== rid);
                try { await env.RANKS.put("ml:" + uid, JSON.stringify(logs), { expirationTtl: 2592000 }); } catch { }
                return json({ ok: true, logs, total: logs.length });
            }
            const since = Number(b.since || 0);
            const out = since > 0 ? logs.filter(x => Number(x && x.at || 0) > since) : logs;
            return json({ ok: true, logs: out, total: logs.length });
        }

        // ---- Rich Presence Image & Animated GIF Hosting (Cloudflare Edge -> 100% compatible with Discord's media proxy) ----
        if ((req.method === "GET" || req.method === "HEAD") && url.pathname.startsWith("/rpc/img/")) {
            const fname = url.pathname.slice(9).trim();
            const fm = /^([a-zA-Z0-9_-]{8,40})\.(png|jpe?g|gif|webp)$/i.exec(fname);
            if (!fm) return new Response("Not found", { status: 404 });
            const key = "rpcimg:" + fm[1];
            const ext = fm[2].toLowerCase();
            const ct = ext === "gif" ? "image/gif" : ext === "webp" ? "image/webp" : (ext === "jpg" || ext === "jpeg") ? "image/jpeg" : "image/png";
            try {
                const buf = await env.RANKS.get(key, { type: "arrayBuffer" });
                if (!buf || !buf.byteLength) return new Response("Not found", { status: 404 });
                const hdrs = {
                    "Content-Type": ct,
                    "Content-Length": String(buf.byteLength),
                    "Cache-Control": "public, max-age=31536000, immutable",
                    "Access-Control-Allow-Origin": "*",
                    "X-Content-Type-Options": "nosniff"
                };
                return new Response(req.method === "HEAD" ? null : buf, { status: 200, headers: hdrs });
            } catch {
                return new Response("Error", { status: 500 });
            }
        }
        if (req.method === "POST" && url.pathname === "/rpc/upload") {
            if (!checkRate(clientIp, "rpc_up", 25, 60000)) return json({ error: "rate limited" }, 429);
            try {
                const buf = await req.arrayBuffer();
                if (!buf || !buf.byteLength) return json({ error: "empty file" }, 400);
                if (buf.byteLength > 10 * 1024 * 1024) return json({ error: "File too large (max 10 MB)" }, 413);
                const u8 = new Uint8Array(buf);
                // Validate real image/GIF magic bytes
                let ext = "";
                if (u8.length >= 6 && u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38) ext = "gif";
                else if (u8.length >= 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) ext = "png";
                else if (u8.length >= 3 && u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) ext = "jpg";
                else if (u8.length >= 12 && u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x45 && u8[10] === 0x42 && u8[11] === 0x50) ext = "webp";
                if (!ext) return json({ error: "Unsupported format (only PNG, JPG, GIF, WEBP)" }, 400);
                // Deterministic content-hash ID so identical uploads reuse storage
                const hBuf = await crypto.subtle.digest("SHA-256", buf);
                const id = [...new Uint8Array(hBuf)].slice(0, 12).map(b => b.toString(16).padStart(2, "0")).join("");
                await env.RANKS.put("rpcimg:" + id, buf, { expirationTtl: 7776000 });
                const imgUrl = url.origin + "/rpc/img/" + id + "." + ext;
                return json({ ok: true, url: imgUrl, ext, size: buf.byteLength });
            } catch (e) {
                return json({ error: (e && e.message) || "upload failed" }, 500);
            }
        }

        // ---- Cross-Device Cloud Sync (PC <-> Mobile: DM Folders, Plugin Config & Logs) ----
        const sanitizeSyncConfig = (cfg, prevCfg, isMobile) => {
            if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return null;
            const enabled = Object.assign({}, (cfg.enabled && typeof cfg.enabled === "object" && !Array.isArray(cfg.enabled)) ? cfg.enabled : {});
            if (isMobile && prevCfg && prevCfg.enabled && Object.prototype.hasOwnProperty.call(prevCfg.enabled, "spotify")) {
                enabled.spotify = prevCfg.enabled.spotify;
            }
            const out = {
                enabled,
                settings: {},
                themes: Array.isArray(cfg.themes) ? cfg.themes.filter(x => typeof x === "string").slice(0, 30) : [],
                favorites: Array.isArray(cfg.favorites) ? cfg.favorites.filter(x => typeof x === "string").slice(0, 60) : [],
                flags: (cfg.flags && typeof cfg.flags === "object" && !Array.isArray(cfg.flags)) ? cfg.flags : {}
            };
            if (cfg.settings && typeof cfg.settings === "object") {
                for (const [k, v] of Object.entries(cfg.settings)) {
                    if (k === "passcode-lock") continue; // never sync local lock PIN/hash
                    if (k === "spotify" && isMobile) continue; // preserve desktop Spotify settings
                    if (k === "encrypt-chat" && v && typeof v === "object") {
                        const c = Object.assign({}, v);
                        delete c.password;
                        out.settings[k] = c;
                    } else if (k === "dm-folders" && v && typeof v === "object") {
                        const c = Object.assign({}, v);
                        delete c.foldersByAccount; // authoritative folders live in sync.folders
                        delete c.folders;
                        out.settings[k] = c;
                    } else {
                        out.settings[k] = v;
                    }
                }
            }
            if (isMobile && prevCfg && prevCfg.settings && prevCfg.settings.spotify !== undefined) {
                out.settings.spotify = prevCfg.settings.spotify;
            }
            return out;
        };
        const mergeSyncLogs = (prev, next, deletedSet, clearedAt) => {
            const out = { servers: [], dms: [], friends: [] };
            const del = deletedSet || new Set();
            const clr = clearedAt || {};
            for (const cat of ["servers", "dms", "friends"]) {
                const map = new Map();
                const minTs = Number(clr[cat] || 0);
                const add = arr => {
                    if (!Array.isArray(arr)) return;
                    for (const item of arr) {
                        if (!item || typeof item !== "object" || !item.id) continue;
                        const id = String(item.id).slice(0, 80);
                        if (del.has(id)) continue;
                        const ts = Number(item.deleted || item.ts || item.at || 0);
                        if (minTs > 0 && ts > 0 && ts < minTs) continue;
                        const copy = Object.assign({}, item, { id });
                        if (typeof copy.content === "string" && copy.content.length > 2000) copy.content = copy.content.slice(0, 2000);
                        if (typeof copy.text === "string" && copy.text.length > 1000) copy.text = copy.text.slice(0, 1000);
                        map.set(id, copy);
                    }
                };
                add(prev && prev[cat]);
                add(next && next[cat]);
                out[cat] = [...map.values()]
                    .sort((a, b) => Number(b.deleted || b.ts || b.at || 0) - Number(a.deleted || a.ts || a.at || 0))
                    .slice(0, 250);
            }
            return out;
        };

        if (req.method === "POST" && url.pathname === "/sync/push") {
            if (!checkRate(clientIp, "sync_push", 60, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 786432); } catch (e) { return json({ error: e && e.message === "too_large" ? "payload too large" : "bad json" }, e && e.message === "too_large" ? 413 : 400); }
            const uid = String(b.userId || "").trim();
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            let cur = {};
            try { const raw = await env.RANKS.get("sync:" + uid); if (raw) cur = JSON.parse(raw) || {}; } catch { }
            const now = Date.now();
            const devId = String(b.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
            const isMobile = !!b.isMobile;
            const next = Object.assign({}, cur);
            const upsertDevice = (recObj, id, rawName, rawPlatform) => {
                const cid = String(id || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
                if (!cid) return;
                const cleanName = String(rawName || "")
                    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "")
                    .replace(/[\r\n\t]+/g, " ")
                    .trim()
                    .slice(0, 48) || (rawPlatform === "ios" ? "iPhone" : rawPlatform === "android" ? "Android Phone" : "Desktop PC");
                const plat = ["android", "ios", "windows", "macos", "linux"].includes(String(rawPlatform || "").toLowerCase())
                    ? String(rawPlatform).toLowerCase()
                    : (isMobile ? "android" : "windows");
                const list = Array.isArray(recObj.devices) ? recObj.devices.filter(x => x && x.id).slice(0, 20) : [];
                const idx = list.findIndex(x => String(x.id) === cid);
                if (idx >= 0) {
                    list[idx] = { id: cid, name: cleanName, platform: plat, linkedAt: Number(list[idx].linkedAt || now), lastSeen: now };
                } else {
                    list.unshift({ id: cid, name: cleanName, platform: plat, linkedAt: now, lastSeen: now });
                }
                list.sort((a, b) => Number(b.lastSeen || 0) - Number(a.lastSeen || 0));
                recObj.devices = list.slice(0, 12);
            };
            if (devId) upsertDevice(next, devId, b.deviceName, b.platform || (isMobile ? "android" : "windows"));

            if (b.config !== undefined) {
                const cleanCfg = sanitizeSyncConfig(b.config, cur.config, isMobile);
                if (cleanCfg) {
                    next.config = cleanCfg;
                    next.configAt = now;
                    next.configBy = devId;
                }
            }
            if (b.folders !== undefined && b.folders && typeof b.folders === "object") {
                const sanitizeMeta = rawMeta => {
                    const out = {};
                    if (!rawMeta || typeof rawMeta !== "object") return out;
                    let n = 0;
                    for (const [cid, info] of Object.entries(rawMeta)) {
                        if (n >= 400) break;
                        if (!/^\d{15,22}$/.test(cid) || !info || typeof info !== "object") continue;
                        const name = String(info.name || "").trim().slice(0, 80);
                        const avatar = /^https?:\/\//i.test(String(info.avatar || "")) ? String(info.avatar).slice(0, 260) : "";
                        const recipientId = /^\d{15,22}$/.test(String(info.recipientId || "")) ? String(info.recipientId) : "";
                        if (!name && !recipientId) continue;
                        out[cid] = { name, avatar, recipientId, isGroup: !!info.isGroup };
                        n++;
                    }
                    return out;
                };
                const prevMeta = (cur.folders && cur.folders.meta && typeof cur.folders.meta === "object") ? Object.assign({}, cur.folders.meta) : {};
                const nextMeta = Object.assign(prevMeta, sanitizeMeta(b.folders.meta));
                if (Array.isArray(b.folders)) {
                    const prevMap = (cur.folders && cur.folders.byAccount && typeof cur.folders.byAccount === "object") ? Object.assign({}, cur.folders.byAccount) : {};
                    prevMap[uid] = b.folders.slice(0, 60);
                    next.folders = { version: 2, byAccount: prevMap, meta: nextMeta };
                    next.foldersAt = now;
                    next.foldersBy = devId;
                } else if (b.folders.byAccount && typeof b.folders.byAccount === "object") {
                    const prevMap = (cur.folders && cur.folders.byAccount && typeof cur.folders.byAccount === "object") ? Object.assign({}, cur.folders.byAccount) : {};
                    for (const [accId, list] of Object.entries(b.folders.byAccount)) {
                        if (/^\d{15,22}$/.test(accId) && Array.isArray(list)) prevMap[accId] = list.slice(0, 60);
                    }
                    next.folders = { version: 2, byAccount: prevMap, meta: nextMeta };
                    next.foldersAt = now;
                    next.foldersBy = devId;
                }
            }
            const hasLogOp = (b.logs !== undefined && b.logs && typeof b.logs === "object") || !!b.removeLogId || (Array.isArray(b.removeLogIds) && b.removeLogIds.length > 0) || !!b.clearLogCat;
            if (hasLogOp) {
                const delList = Array.isArray(cur.deletedLogIds) ? cur.deletedLogIds.map(String) : [];
                const delSet = new Set(delList);
                const addDel = id => {
                    const s = String(id || "").trim().slice(0, 80);
                    if (s && !delSet.has(s)) { delSet.add(s); delList.push(s); }
                };
                if (b.removeLogId) addDel(b.removeLogId);
                if (Array.isArray(b.removeLogIds)) for (const id of b.removeLogIds.slice(0, 100)) addDel(id);

                const clr = Object.assign({ servers: 0, dms: 0, friends: 0 }, (cur.clearedLogAt && typeof cur.clearedLogAt === "object") ? cur.clearedLogAt : {});
                if (b.clearLogCat) {
                    const cat = String(b.clearLogCat);
                    if (cat === "all") { clr.servers = now; clr.dms = now; clr.friends = now; }
                    else if (cat === "servers" || cat === "dms" || cat === "friends") clr[cat] = now;
                }

                next.logs = mergeSyncLogs(cur.logs, b.logs || null, delSet, clr);
                if (b.clearLogCat) {
                    const cat = String(b.clearLogCat);
                    if (cat === "all") next.logs = { servers: [], dms: [], friends: [] };
                    else if (next.logs[cat]) next.logs[cat] = [];
                }
                next.deletedLogIds = delList.slice(-500);
                next.clearedLogAt = clr;
                next.logsAt = now;
                next.logsBy = devId;
            }
            next.updatedAt = now;
            try { await env.RANKS.put("sync:" + uid, JSON.stringify(next), { expirationTtl: 15552000 }); }
            catch (e) { return json({ error: "kv save failed" }, 500); }
            return json({
                ok: true,
                updatedAt: next.updatedAt,
                configAt: Number(next.configAt || 0),
                foldersAt: Number(next.foldersAt || 0),
                logsAt: Number(next.logsAt || 0)
            });
        }

        if (req.method === "POST" && url.pathname === "/sync/pull") {
            if (!checkRate(clientIp, "sync_pull", 120, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
            const uid = String(b.userId || "").trim();
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            let cur = null;
            try { const raw = await env.RANKS.get("sync:" + uid); if (raw) cur = JSON.parse(raw); } catch { }
            return json({
                ok: true,
                config: (cur && cur.config) || null,
                folders: (cur && cur.folders) || null,
                logs: (cur && cur.logs) || { servers: [], dms: [], friends: [] },
                deletedLogIds: (cur && Array.isArray(cur.deletedLogIds)) ? cur.deletedLogIds : [],
                clearedLogAt: (cur && cur.clearedLogAt && typeof cur.clearedLogAt === "object") ? cur.clearedLogAt : { servers: 0, dms: 0, friends: 0 },
                configAt: Number((cur && cur.configAt) || (cur && cur.updatedAt) || 0),
                foldersAt: Number((cur && cur.foldersAt) || (cur && cur.updatedAt) || 0),
                logsAt: Number((cur && cur.logsAt) || (cur && cur.updatedAt) || 0),
                configBy: String((cur && cur.configBy) || ""),
                foldersBy: String((cur && cur.foldersBy) || ""),
                logsBy: String((cur && cur.logsBy) || ""),
                devices: Array.isArray(cur && cur.devices) ? cur.devices.map(d => ({
                    id: String(d.id || ""),
                    name: String(d.name || "Device"),
                    platform: String(d.platform || "unknown"),
                    linkedAt: Number(d.linkedAt || 0),
                    lastSeen: Number(d.lastSeen || 0)
                })) : [],
                updatedAt: Number((cur && cur.updatedAt) || 0)
            });
        }

        if (req.method === "POST" && url.pathname === "/sync/devices") {
            if (!checkRate(clientIp, "sync_dev", 40, 60000)) return json({ error: "rate limited" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
            const uid = String(b.userId || "").trim();
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
            const auth = await verifyOrClaimUser(env, uid, b.authToken);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            let cur = {};
            try { const raw = await env.RANKS.get("sync:" + uid); if (raw) cur = JSON.parse(raw) || {}; } catch { }
            let devices = Array.isArray(cur.devices) ? cur.devices.filter(x => x && x.id) : [];
            if (b.removeDeviceId) {
                const rid = String(b.removeDeviceId).trim();
                devices = devices.filter(x => String(x.id) !== rid);
                cur.devices = devices;
                try { await env.RANKS.put("sync:" + uid, JSON.stringify(cur), { expirationTtl: 15552000 }); } catch { }
            }
            return json({
                ok: true,
                devices: devices.map(d => ({
                    id: String(d.id || ""),
                    name: String(d.name || "Device"),
                    platform: String(d.platform || "unknown"),
                    linkedAt: Number(d.linkedAt || 0),
                    lastSeen: Number(d.lastSeen || 0)
                }))
            });
        }

        if (req.method === "POST" && url.pathname === "/sync/pair-create") {
            if (!checkRate(clientIp, "pair_mk", 12, 600000)) return json({ error: "Too many codes created, wait a few minutes" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
            const uid = String(b.userId || "").trim();
            const tok = String(b.authToken || "").trim();
            if (!/^\d{15,22}$/.test(uid)) return json({ error: "invalid userId" }, 400);
            const auth = await verifyOrClaimUser(env, uid, tok);
            if (!auth.ok) return json({ error: auth.error }, auth.status);
            const rand = new Uint32Array(1);
            crypto.getRandomValues(rand);
            const code = String(100000 + (rand[0] % 900000));
            try {
                await env.RANKS.put("pair:" + code, JSON.stringify({ userId: uid, authToken: tok, at: Date.now() }), { expirationTtl: 600 });
            } catch { return json({ error: "Failed to generate code" }, 500); }
            let devices = [];
            try {
                const raw = await env.RANKS.get("sync:" + uid);
                const cur = raw ? JSON.parse(raw) : null;
                if (cur && Array.isArray(cur.devices)) {
                    devices = cur.devices.map(d => ({
                        id: String(d.id || ""),
                        name: String(d.name || "Device"),
                        platform: String(d.platform || "unknown"),
                        linkedAt: Number(d.linkedAt || 0),
                        lastSeen: Number(d.lastSeen || 0)
                    }));
                }
            } catch { }
            return json({ ok: true, code, expiresIn: 600, devices });
        }

        if (req.method === "POST" && url.pathname === "/sync/pair-claim") {
            if (!checkRate(clientIp, "pair_claim", 10, 600000)) return json({ error: "Too many attempts, try again in 10 min" }, 429);
            let b; try { b = await readJsonBody(req, 4096); } catch { return json({ error: "bad json" }, 400); }
            const code = String(b.code || "").replace(/\D/g, "").trim();
            if (!/^\d{6}$/.test(code)) return json({ error: "Enter the 6-digit code from PC Skycord" }, 400);
            let rec = null;
            try { const raw = await env.RANKS.get("pair:" + code); if (raw) rec = JSON.parse(raw); } catch { }
            if (!rec || !rec.userId || !rec.authToken) return json({ error: "Code invalid or expired (valid 10 min)" }, 404);
            const reqUid = String(b.userId || "").trim();
            if (/^\d{15,22}$/.test(reqUid) && reqUid !== String(rec.userId)) {
                return json({ error: "Sign in to the same Discord account as on your PC first" }, 403);
            }
            try { await env.RANKS.delete("pair:" + code); } catch { }
            let sync = null;
            try { const raw = await env.RANKS.get("sync:" + rec.userId); if (raw) sync = JSON.parse(raw); } catch { }
            // Register this linked phone immediately by model/device name (strictly NO IP stored)
            const devId = String(b.deviceId || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
            if (devId) {
                const now = Date.now();
                const plat = ["android", "ios"].includes(String(b.platform || "").toLowerCase()) ? String(b.platform).toLowerCase() : "android";
                const devName = String(b.deviceName || "")
                    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, "")
                    .replace(/[\r\n\t]+/g, " ")
                    .trim()
                    .slice(0, 48) || (plat === "ios" ? "iPhone" : "Android Phone");
                const nextSync = Object.assign({}, sync || {});
                const list = Array.isArray(nextSync.devices) ? nextSync.devices.filter(x => x && x.id) : [];
                const idx = list.findIndex(x => String(x.id) === devId);
                if (idx >= 0) list[idx] = { id: devId, name: devName, platform: plat, linkedAt: Number(list[idx].linkedAt || now), lastSeen: now };
                else list.unshift({ id: devId, name: devName, platform: plat, linkedAt: now, lastSeen: now });
                nextSync.devices = list.slice(0, 12);
                sync = nextSync;
                try { await env.RANKS.put("sync:" + rec.userId, JSON.stringify(nextSync), { expirationTtl: 15552000 }); } catch { }
            }
            return json({ ok: true, userId: rec.userId, authToken: rec.authToken, sync: sync || null });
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
            if (url.pathname === "/accounts") {
                // Multi-signal alt verification: groups accounts by shared HWID (same PC), shared salted IP-hash (same network),
                // plus last-seen timestamp & country metadata so the owner can verify alts with 100% certainty.
                const hwids = {};
                const groupSets = {};
                const ipHashes = {};
                const ipSets = {};
                const meta = {};
                const addLink = (uid, hw) => {
                    if (!/^\d{15,22}$/.test(uid) || !/^[a-f0-9]{16,64}$/.test(hw)) return;
                    hwids[uid] = hw;
                    if (!groupSets[hw]) groupSets[hw] = new Set();
                    groupSets[hw].add(uid);
                };
                const addIpLink = (uid, ih) => {
                    if (!/^\d{15,22}$/.test(uid) || !/^[a-f0-9]{8,32}$/.test(ih)) return;
                    ipHashes[uid] = ih;
                    if (!ipSets[ih]) ipSets[ih] = new Set();
                    ipSets[ih].add(uid);
                };
                try {
                    const hwKeys = [];
                    let c, pages = 0;
                    do {
                        const l = await env.RANKS.list({ prefix: "hw:", cursor: c });
                        for (const k of (l.keys || [])) hwKeys.push(k.name);
                        c = l.list_complete ? null : l.cursor;
                    } while (c && ++pages < 10);
                    await Promise.all(hwKeys.slice(0, 400).map(async k => {
                        try {
                            const uid = k.slice(3);
                            const hw = String((await env.RANKS.get(k)) || "").toLowerCase().trim();
                            addLink(uid, hw);
                        } catch { }
                    }));
                } catch { }
                try {
                    const hlKeys = [];
                    let c, pages = 0;
                    do {
                        const l = await env.RANKS.list({ prefix: "hl:", cursor: c });
                        for (const k of (l.keys || [])) hlKeys.push(k.name);
                        c = l.list_complete ? null : l.cursor;
                    } while (c && ++pages < 10);
                    await Promise.all(hlKeys.slice(0, 400).map(async k => {
                        try {
                            const hw = k.slice(3).toLowerCase().trim();
                            const raw = await env.RANKS.get(k);
                            const arr = raw ? JSON.parse(raw) : [];
                            if (Array.isArray(arr)) for (const uid of arr) addLink(String(uid).trim(), hw);
                        } catch { }
                    }));
                } catch { }
                try {
                    const ipKeys = [];
                    let c, pages = 0;
                    do {
                        const l = await env.RANKS.list({ prefix: "ip:", cursor: c });
                        for (const k of (l.keys || [])) ipKeys.push(k.name);
                        c = l.list_complete ? null : l.cursor;
                    } while (c && ++pages < 10);
                    await Promise.all(ipKeys.slice(0, 400).map(async k => {
                        try {
                            const uid = k.slice(3);
                            const ih = String((await env.RANKS.get(k)) || "").toLowerCase().trim();
                            addIpLink(uid, ih);
                        } catch { }
                    }));
                } catch { }
                try {
                    const ilKeys = [];
                    let c, pages = 0;
                    do {
                        const l = await env.RANKS.list({ prefix: "il:", cursor: c });
                        for (const k of (l.keys || [])) ilKeys.push(k.name);
                        c = l.list_complete ? null : l.cursor;
                    } while (c && ++pages < 10);
                    await Promise.all(ilKeys.slice(0, 400).map(async k => {
                        try {
                            const ih = k.slice(3).toLowerCase().trim();
                            const raw = await env.RANKS.get(k);
                            const arr = raw ? JSON.parse(raw) : [];
                            if (Array.isArray(arr)) for (const uid of arr) addIpLink(String(uid).trim(), ih);
                        } catch { }
                    }));
                } catch { }
                try {
                    let c, pages = 0;
                    do {
                        const l = await env.RANKS.list({ prefix: "p:", cursor: c });
                        for (const k of (l.keys || [])) {
                            const uid = k.name.slice(2);
                            if (/^\d{15,22}$/.test(uid)) {
                                const m = k.metadata || {};
                                meta[uid] = { lastSeen: Number(m.t || 0), country: String(m.c || "").toUpperCase() };
                            }
                        }
                        c = l.list_complete ? null : l.cursor;
                    } while (c && ++pages < 10);
                } catch { }

                const groups = {};
                const ipGroups = {};
                const allIds = new Set();
                for (const [hw, set] of Object.entries(groupSets)) {
                    const list = [...set];
                    if (list.length) {
                        groups[hw] = list;
                        for (const uid of list) allIds.add(uid);
                    }
                }
                for (const [ih, set] of Object.entries(ipSets)) {
                    const list = [...set];
                    if (list.length) {
                        ipGroups[ih] = list;
                        for (const uid of list) allIds.add(uid);
                    }
                }
                let manualLinks = {};
                try {
                    const mlRaw = await env.RANKS.get("acct:links");
                    if (mlRaw) {
                        const parsed = JSON.parse(mlRaw);
                        if (parsed && typeof parsed === "object") manualLinks = parsed;
                    }
                } catch { }
                for (const [a, m] of Object.entries(manualLinks)) {
                    if (/^\d{15,22}$/.test(a)) allIds.add(a);
                    if (/^\d{15,22}$/.test(String(m || ""))) allIds.add(String(m));
                }
                const profiles = {};
                await Promise.all([...allIds].slice(0, 400).map(async uid => {
                    try { const s = await env.RANKS.get("u:" + uid); if (s) profiles[uid] = JSON.parse(s); } catch { }
                }));
                return json({ hwids, groups, ipHashes, ipGroups, meta, manualLinks, profiles });
            }
            if (url.pathname === "/accounts/link") {
                const altId = String(body.altId || "").trim();
                const mainId = String(body.mainId || "").trim();
                if (!/^\d{15,22}$/.test(altId) || !/^\d{15,22}$/.test(mainId) || altId === mainId) {
                    return json({ error: "invalid altId or mainId" }, 400);
                }
                let links = {};
                try { const raw = await env.RANKS.get("acct:links"); if (raw) links = JSON.parse(raw) || {}; } catch { }
                links[altId] = mainId;
                await env.RANKS.put("acct:links", JSON.stringify(links));
                return json({ ok: true, manualLinks: links });
            }
            if (url.pathname === "/accounts/unlink") {
                const altId = String(body.altId || "").trim();
                if (!/^\d{15,22}$/.test(altId)) return json({ error: "invalid altId" }, 400);
                let links = {};
                try { const raw = await env.RANKS.get("acct:links"); if (raw) links = JSON.parse(raw) || {}; } catch { }
                delete links[altId];
                await env.RANKS.put("acct:links", JSON.stringify(links));
                return json({ ok: true, manualLinks: links });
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
                try { await env.RANKS.delete("rm:" + userId); } catch { }
                return json({ ok: true, userId, entry: reg.users[userId] });
            }
            if (url.pathname === "/remove") {
                const reg = await getReg();
                const userId = String(body.userId || "").trim();
                delete reg.users[userId];
                await save(env, reg);
                if (/^\d{15,22}$/.test(userId)) { try { await env.RANKS.put("rm:" + userId, "1"); } catch { } }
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
