// Chat Region Flags: displays an automatic country flag next to opt-in Skycord users' usernames
// strictly inside server & DM chats (never on profiles, member lists, or sidebars).
// Country codes come automatically from Cloudflare edge region via Skycord's ranks worker — no manual picker.
let refreshChatFlags = null;
let syncMyFlagShare = null;

window.Skycord.definePlugin({
    id: "chat-flags",
    name: "Chat Region Flags",
    description: "Shows automatic opt-in Skycord region flags next to usernames in server & DM chats only (never on profiles; no manual flag picker).",
    author: "Skycord",
    version: "1.0.0",
    category: "Chat",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const NS = "http://www.w3.org/2000/svg";

        // ---------- crisp inline SVG flag generator (works natively on Windows, zero external requests/CSP) ----------
        const h2 = (a, b) => `<rect width="24" height="8" fill="${a}"/><rect y="8" width="24" height="8" fill="${b}"/>`;
        const h3 = (a, b, c) => `<rect width="24" height="5.34" fill="${a}"/><rect y="5.33" width="24" height="5.34" fill="${b}"/><rect y="10.66" width="24" height="5.34" fill="${c}"/>`;
        const v3 = (a, b, c) => `<rect width="8" height="16" fill="${a}"/><rect x="8" width="8" height="16" fill="${b}"/><rect x="16" width="8" height="16" fill="${c}"/>`;
        const nordic = (bg, cross, inner) =>
            `<rect width="24" height="16" fill="${bg}"/>` +
            `<rect x="6.5" width="3.6" height="16" fill="${cross}"/><rect y="6.2" width="24" height="3.6" fill="${cross}"/>` +
            (inner ? `<rect x="7.5" width="1.6" height="16" fill="${inner}"/><rect y="7.2" width="24" height="1.6" fill="${inner}"/>` : "");

        const FLAG_BODY = {
            PL: h2("#fff", "#dc143c"),
            ID: h2("#ce1126", "#fff"),
            MC: h2("#ce1126", "#fff"),
            UA: h2("#0057b7", "#ffd700"),
            DE: h3("#111", "#dd0000", "#ffce00"),
            NL: h3("#ae1c28", "#fff", "#21468b"),
            LU: h3("#ed2939", "#fff", "#00a1de"),
            RU: h3("#fff", "#0039a6", "#d52b1e"),
            AT: h3("#ed2939", "#fff", "#ed2939"),
            HU: h3("#cd2a3e", "#fff", "#436f4d"),
            BG: h3("#fff", "#00966e", "#d62612"),
            EE: h3("#0072ce", "#111", "#fff"),
            LT: h3("#fdb913", "#006a44", "#c1272d"),
            LV: `<rect width="24" height="16" fill="#9e3039"/><rect y="6.4" width="24" height="3.2" fill="#fff"/>`,
            ES: `<rect width="24" height="16" fill="#aa151b"/><rect y="4" width="24" height="8" fill="#f1bf00"/>`,
            FR: v3("#002395", "#fff", "#ed2939"),
            IT: v3("#009246", "#fff", "#ce2b37"),
            BE: v3("#111", "#fae042", "#ed2939"),
            IE: v3("#169b62", "#fff", "#ff883e"),
            RO: v3("#002b7f", "#fcd116", "#ce1126"),
            PT: `<rect width="9.5" height="16" fill="#006600"/><rect x="9.5" width="14.5" height="16" fill="#ff0000"/><circle cx="9.5" cy="8" r="2.7" fill="#ffcc00"/>`,
            SE: nordic("#006aa7", "#fecc00"),
            DK: nordic("#c60c30", "#fff"),
            FI: nordic("#fff", "#003580"),
            NO: nordic("#ba0c2f", "#fff", "#00205b"),
            IS: nordic("#02529c", "#fff", "#dc1e35"),
            CH: `<rect width="24" height="16" fill="#d52b1e"/><rect x="10.2" y="3.5" width="3.6" height="9" fill="#fff"/><rect x="7.5" y="6.2" width="9" height="3.6" fill="#fff"/>`,
            CZ: `${h2("#fff", "#d7141a")}<polygon points="0,0 11,8 0,16" fill="#11457e"/>`,
            SK: `${h3("#fff", "#0b4ea2", "#ee1c25")}<rect x="5" y="4.5" width="4.2" height="5.5" rx="1.6" fill="#ee1c25" stroke="#fff" stroke-width=".6"/>`,
            HR: `${h3("#ff0000", "#fff", "#171796")}<rect x="9.8" y="5" width="4.4" height="5.2" rx="1" fill="#ff0000" stroke="#fff" stroke-width=".6"/>`,
            RS: `${h3("#c6363c", "#0c4076", "#fff")}<rect x="6" y="4.8" width="3.4" height="5" rx="1" fill="#c6363c" stroke="#f5c400" stroke-width=".6"/>`,
            SI: `${h3("#fff", "#005da4", "#ed1c24")}<rect x="4.5" y="3.5" width="3.2" height="3.6" rx=".9" fill="#005da4" stroke="#fff" stroke-width=".5"/>`,
            GR: `<rect width="24" height="16" fill="#0d5eaf"/><rect y="1.8" width="24" height="1.8" fill="#fff"/><rect y="5.4" width="24" height="1.8" fill="#fff"/><rect y="9" width="24" height="1.8" fill="#fff"/><rect y="12.6" width="24" height="1.8" fill="#fff"/><rect width="9.5" height="9" fill="#0d5eaf"/><rect x="3.9" width="1.7" height="9" fill="#fff"/><rect y="3.6" width="9.5" height="1.7" fill="#fff"/>`,
            TR: `<rect width="24" height="16" fill="#e30a17"/><circle cx="10.2" cy="8" r="4" fill="#fff"/><circle cx="11.3" cy="8" r="3.2" fill="#e30a17"/><circle cx="14.5" cy="8" r="1.15" fill="#fff"/>`,
            US: `<rect width="24" height="16" fill="#b22234"/><rect y="1.8" width="24" height="1.4" fill="#fff"/><rect y="4.4" width="24" height="1.4" fill="#fff"/><rect y="7" width="24" height="1.4" fill="#fff"/><rect y="9.6" width="24" height="1.4" fill="#fff"/><rect y="12.2" width="24" height="1.4" fill="#fff"/><rect y="14.6" width="24" height="1.4" fill="#fff"/><rect width="10.5" height="8.6" fill="#3c3b6e"/>`,
            GB: `<rect width="24" height="16" fill="#012169"/><path d="M0 0L24 16M24 0L0 16" stroke="#fff" stroke-width="3.2"/><path d="M0 0L24 16M24 0L0 16" stroke="#c8102e" stroke-width="1.5"/><rect x="9.6" width="4.8" height="16" fill="#fff"/><rect y="5.6" width="24" height="4.8" fill="#fff"/><rect x="10.6" width="2.8" height="16" fill="#c8102e"/><rect y="6.6" width="24" height="2.8" fill="#c8102e"/>`,
            CA: `<rect width="6" height="16" fill="#ff0000"/><rect x="6" width="12" height="16" fill="#fff"/><rect x="18" width="6" height="16" fill="#ff0000"/><polygon points="12,3.8 13.1,6.8 15.2,6.2 14.1,8.6 15.2,9.8 12.6,10 12.6,12.2 11.4,12.2 11.4,10 8.8,9.8 9.9,8.6 8.8,6.2 10.9,6.8" fill="#ff0000"/>`,
            BR: `<rect width="24" height="16" fill="#009c3b"/><polygon points="12,2 21.5,8 12,14 2.5,8" fill="#ffdf00"/><circle cx="12" cy="8" r="3.2" fill="#002776"/>`,
            MX: `${v3("#006847", "#fff", "#ce1126")}<circle cx="12" cy="8" r="2.1" fill="#8b5a2b"/>`,
            AR: `${h3("#74acdf", "#fff", "#74acdf")}<circle cx="12" cy="8" r="1.7" fill="#f6b40e"/>`,
            CL: `${h2("#fff", "#d52b1e")}<rect width="8.5" height="8" fill="#0039a6"/><circle cx="4.2" cy="4" r="1.5" fill="#fff"/>`,
            CO: `<rect width="24" height="8" fill="#fcd116"/><rect y="8" width="24" height="4" fill="#003893"/><rect y="12" width="24" height="4" fill="#ce1126"/>`,
            PE: v3("#d91023", "#fff", "#d91023"),
            AU: `<rect width="24" height="16" fill="#00008b"/><rect width="11" height="8" fill="#012169"/><path d="M0 0L11 8M11 0L0 8" stroke="#fff" stroke-width="1.6"/><rect x="4.5" width="2" height="8" fill="#fff"/><rect y="3" width="11" height="2" fill="#fff"/><rect x="4.9" width="1.2" height="8" fill="#c8102e"/><rect y="3.4" width="11" height="1.2" fill="#c8102e"/><circle cx="18" cy="5" r="1" fill="#fff"/><circle cx="19.5" cy="9" r="1" fill="#fff"/><circle cx="16.5" cy="11.5" r="1" fill="#fff"/><circle cx="5.5" cy="12" r="1.3" fill="#fff"/>`,
            NZ: `<rect width="24" height="16" fill="#00247d"/><rect width="11" height="8" fill="#012169"/><rect x="4.5" width="2" height="8" fill="#fff"/><rect y="3" width="11" height="2" fill="#fff"/><rect x="4.9" width="1.2" height="8" fill="#cc142b"/><rect y="3.4" width="11" height="1.2" fill="#cc142b"/><circle cx="18" cy="4.5" r="1" fill="#cc142b"/><circle cx="19.8" cy="8" r="1" fill="#cc142b"/><circle cx="17.5" cy="12" r="1.1" fill="#cc142b"/>`,
            JP: `<rect width="24" height="16" fill="#fff"/><circle cx="12" cy="8" r="4.5" fill="#bc002d"/>`,
            KR: `<rect width="24" height="16" fill="#fff"/><circle cx="12" cy="8" r="3.8" fill="#cd2e3a"/><path d="M8.2 8a3.8 3.8 0 0 0 7.6 0a1.9 1.9 0 0 1-3.8 0a1.9 1.9 0 0 0-3.8 0z" fill="#0047a0"/>`,
            CN: `<rect width="24" height="16" fill="#de2910"/><circle cx="5.2" cy="4.6" r="1.8" fill="#ffde00"/><circle cx="8.8" cy="2.6" r=".65" fill="#ffde00"/><circle cx="9.8" cy="4.4" r=".65" fill="#ffde00"/><circle cx="9.6" cy="6.4" r=".65" fill="#ffde00"/><circle cx="8.4" cy="7.8" r=".65" fill="#ffde00"/>`,
            TW: `<rect width="24" height="16" fill="#fe0000"/><rect width="12" height="8" fill="#000095"/><circle cx="6" cy="4" r="2.1" fill="#fff"/>`,
            IN: `${h3("#ff9933", "#fff", "#138808")}<circle cx="12" cy="8" r="1.8" fill="none" stroke="#000080" stroke-width=".7"/>`,
            VN: `<rect width="24" height="16" fill="#da251d"/><polygon points="12,3.8 13.1,7.1 16.5,7.1 13.7,9.1 14.8,12.4 12,10.4 9.2,12.4 10.3,9.1 7.5,7.1 10.9,7.1" fill="#ffff00"/>`,
            TH: `<rect width="24" height="16" fill="#a51931"/><rect y="2.6" width="24" height="10.8" fill="#f4f5f8"/><rect y="5.2" width="24" height="5.6" fill="#2d2a4a"/>`,
            PH: `${h2("#0038a8", "#ce1126")}<polygon points="0,0 10.5,8 0,16" fill="#fff"/><circle cx="3.8" cy="8" r="1.6" fill="#fcd116"/>`,
            SG: `${h2("#ef3340", "#fff")}<circle cx="5.2" cy="4" r="2.2" fill="#fff"/><circle cx="6" cy="4" r="1.8" fill="#ef3340"/>`,
            MY: `<rect width="24" height="16" fill="#cc0001"/><rect y="2.3" width="24" height="2" fill="#fff"/><rect y="6.3" width="24" height="2" fill="#fff"/><rect y="10.3" width="24" height="2" fill="#fff"/><rect y="14.2" width="24" height="1.8" fill="#fff"/><rect width="11.5" height="8.5" fill="#010066"/><circle cx="5" cy="4.2" r="2.2" fill="#ffcc00"/><circle cx="5.8" cy="4.2" r="1.7" fill="#010066"/>`,
            IL: `<rect width="24" height="16" fill="#fff"/><rect y="2" width="24" height="2" fill="#0038b8"/><rect y="12" width="24" height="2" fill="#0038b8"/><polygon points="12,5.3 14.4,9.5 9.6,9.5" fill="none" stroke="#0038b8" stroke-width=".9"/><polygon points="12,10.7 14.4,6.5 9.6,6.5" fill="none" stroke="#0038b8" stroke-width=".9"/>`,
            AE: `${h3("#00732f", "#fff", "#111")}<rect width="6.2" height="16" fill="#ff0000"/>`,
            SA: `<rect width="24" height="16" fill="#006c35"/><rect x="6" y="6.8" width="12" height="1.6" rx=".8" fill="#fff"/><rect x="7" y="10.2" width="10" height="1" rx=".5" fill="#fff"/>`,
            ZA: `<rect width="24" height="8" fill="#e03c31"/><rect y="8" width="24" height="8" fill="#001489"/><path d="M0 0L10 8L0 16M10 8H24" fill="none" stroke="#fff" stroke-width="4.2"/><path d="M0 0L10 8L0 16M10 8H24" fill="none" stroke="#007749" stroke-width="2.6"/><polygon points="0,2.5 6.8,8 0,13.5" fill="#111"/>`,
            EG: `${h3("#ce1126", "#fff", "#111")}<circle cx="12" cy="8" r="1.4" fill="#c09300"/>`,
            NG: v3("#008751", "#fff", "#008751"),
            MA: `<rect width="24" height="16" fill="#c1272d"/><circle cx="12" cy="8" r="2.4" fill="none" stroke="#006233" stroke-width="1"/>`,
            BY: `<rect width="24" height="10.8" fill="#c8313e"/><rect y="10.8" width="24" height="5.2" fill="#4aa657"/><rect width="3.5" height="16" fill="#fff"/>`
        };

        let regionDisplay = null;
        try {
            if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
                regionDisplay = new Intl.DisplayNames(["en"], { type: "region" });
            }
        } catch { }
        const countryLabel = cc => {
            try {
                const name = regionDisplay && regionDisplay.of(cc);
                if (name && name !== cc) return `${name} (${cc})`;
            } catch { }
            return cc;
        };

        api.addStyle(`
.sc-chat-flag{
    display:inline-flex;align-items:center;justify-content:center;
    vertical-align:middle;margin-left:4px;margin-right:1px;
    line-height:1;flex:0 0 auto;pointer-events:auto;
    transform:translateY(-1px);
}
.sc-chat-flag svg{
    width:var(--sc-flag-w,15px);height:var(--sc-flag-h,10.5px);
    border-radius:2px;display:block;
    box-shadow:0 0 0 1px rgba(255,255,255,.14),0 1px 2px rgba(0,0,0,.45);
}
.sc-chat-flag-iso{
    font-size:9px;font-weight:700;letter-spacing:.04em;
    padding:1px 4px;border-radius:3px;
    background:rgba(255,255,255,.1);color:rgba(235,240,248,.9);
    border:1px solid rgba(255,255,255,.15);
    font-family:ui-monospace,Consolas,monospace;
}
`);

        function applySizeVar() {
            const sz = String(api.settings.get("size", "normal"));
            const w = sz === "compact" ? "13px" : "15px";
            const hgt = sz === "compact" ? "9px" : "10.5px";
            document.documentElement.style.setProperty("--sc-flag-w", w);
            document.documentElement.style.setProperty("--sc-flag-h", hgt);
        }

        function buildFlagNode(cc) {
            const wrap = document.createElement("span");
            wrap.className = "sc-chat-flag";
            wrap.setAttribute("data-sc-flag", "1");
            wrap.setAttribute("data-sc-cc", cc);
            wrap.title = "Region: " + countryLabel(cc);
            const body = FLAG_BODY[cc];
            if (body) {
                const svg = document.createElementNS(NS, "svg");
                svg.setAttribute("viewBox", "0 0 24 16");
                svg.setAttribute("aria-label", countryLabel(cc));
                svg.innerHTML = body;
                wrap.append(svg);
            } else {
                const iso = document.createElement("span");
                iso.className = "sc-chat-flag-iso";
                iso.textContent = cc;
                wrap.append(iso);
            }
            return wrap;
        }

        // ---------- resolve chat message author ID (STRICTLY chat rows only) ----------
        let MS = null, SC = null, US = null;
        function getStores() {
            if (!api.stores || typeof api.stores.get !== "function") return;
            if (!MS) MS = api.stores.get("MessageStore");
            if (!SC) SC = api.stores.get("SelectedChannelStore");
            if (!US) US = api.stores.get("UserStore");
        }

        function resolveChatAuthorId(el) {
            try {
                const row = el.closest && el.closest('[id^="chat-messages-"]');
                if (!row) return null;
                // Strictly chat messages only — never profiles, popouts, modals, or member sidebars
                if (el.closest('[class*="userPopout"], [class*="userProfile"], [class*="profilePanel"], [class*="member_"], [class*="membersWrap_"]')) {
                    return null;
                }
                const rep = el.closest('[class*="repliedMessage_"], [class*="threadMessageAccessory_"]');
                if (rep && !api.settings.get("showInReplies", false)) return null;

                // Fast path: reuse author ID already resolved by Skycord core on chat usernames
                if (!rep && typeof el.__bcAuthor === "string" && /^\d{15,22}$/.test(el.__bcAuthor)) {
                    return el.__bcAuthor;
                }

                const m = /chat-messages-(?:(\d+)-)?(\d+)/.exec(row.id);
                if (!m) return null;
                getStores();
                const cid = m[1] || (SC && SC.getChannelId && SC.getChannelId());
                const msg = MS && MS.getMessage && MS.getMessage(cid, m[2]);
                if (!msg) return null;
                if (rep) {
                    const ref = msg.messageReference;
                    const rmsg = msg.referenced_message || (ref && MS && MS.getMessage && MS.getMessage(ref.channel_id || cid, ref.message_id));
                    return (rmsg && rmsg.author && rmsg.author.id) || null;
                }
                return (msg.author && msg.author.id) || null;
            } catch {
                return null;
            }
        }

        function getCountriesMap() {
            const d = window.__skycordRanks || {};
            return (d && typeof d.countries === "object" && d.countries) ? d.countries : {};
        }

        function clearAllFlags() {
            for (const f of document.querySelectorAll('[data-sc-flag="1"]')) f.remove();
            for (const el of document.querySelectorAll('[id^="chat-messages-"] [class*="username_"]')) {
                delete el.__scFlagRowId;
                delete el.__scFlagCc;
                delete el.__scFlagEl;
            }
        }

        function scan(force) {
            if (document.hidden) return;
            if (api.settings.get("showInChat", true) === false) {
                clearAllFlags();
                return;
            }
            const countries = getCountriesMap();
            const els = document.querySelectorAll('[id^="chat-messages-"] [class*="username_"]');
            for (const el of els) {
                const row = el.closest('[id^="chat-messages-"]');
                const rowId = row ? row.id : "";
                if (!force && el.__scFlagRowId === rowId && (!el.__scFlagEl || el.__scFlagEl.isConnected)) {
                    const uidCheck = el.__scFlagUid;
                    const curCc = uidCheck ? (countries[uidCheck] || "") : "";
                    if (curCc === (el.__scFlagCc || "")) continue;
                }

                const uid = resolveChatAuthorId(el);
                const rawCc = uid && typeof countries[uid] === "string" ? countries[uid].toUpperCase() : "";
                const cc = (/^[A-Z]{2}$/.test(rawCc) && rawCc !== "XX" && rawCc !== "T1") ? rawCc : "";

                el.__scFlagRowId = rowId;
                el.__scFlagUid = uid || "";

                if (el.__scFlagCc === cc && el.__scFlagEl && el.__scFlagEl.isConnected) continue;
                if (el.__scFlagEl && el.__scFlagEl.parentNode) el.__scFlagEl.remove();
                el.__scFlagEl = null;
                el.__scFlagCc = cc;

                if (!cc) continue;
                const badge = buildFlagNode(cc);
                el.__scFlagEl = badge;
                try {
                    el.insertAdjacentElement("afterend", badge);
                } catch { }
            }
        }

        const sendCmd = c => {
            if (typeof api.command === "function") api.command(c);
            else console.log("[skycord] cmd:" + c);
        };

        function reportMyShareState(shareEnabled) {
            try {
                getStores();
                const me = US && US.getCurrentUser && US.getCurrentUser();
                if (!me || !me.id) return;
                const p = {
                    userId: me.id,
                    username: me.username || null,
                    globalName: me.globalName || null,
                    avatar: me.avatar || null,
                    shareCountry: !!shareEnabled
                };
                sendCmd("ranks:seen:" + JSON.stringify(p));
            } catch { }
        }

        syncMyFlagShare = shareEnabled => {
            reportMyShareState(shareEnabled);
            setTimeout(() => sendCmd("ranks:refresh"), 900);
        };

        refreshChatFlags = () => {
            applySizeVar();
            scan(true);
        };

        applySizeVar();
        api.on(window, "skycord-ranks", () => scan(true));
        api.dom.observe(() => { try { scan(false); } catch { } }, { throttle: 550 });

        // Sync current opt-in state shortly after startup once Discord stores are ready
        const initTimer = setTimeout(() => {
            reportMyShareState(api.settings.get("shareMyFlag", true) !== false);
            scan(true);
        }, 1800);

        api.cleanup(() => {
            clearTimeout(initTimer);
            clearAllFlags();
            // When user turns the plugin OFF, stop sharing their own flag as well
            reportMyShareState(false);
            document.documentElement.style.removeProperty("--sc-flag-w");
            document.documentElement.style.removeProperty("--sc-flag-h");
            refreshChatFlags = null;
            syncMyFlagShare = null;
        });
    },

    options(api) {
        return [
            api.ui.row("Show region flags next to usernames in chats (servers & DMs)",
                api.ui.toggle(api.settings.get("showInChat", true), v => {
                    api.settings.set("showInChat", v);
                    if (refreshChatFlags) refreshChatFlags();
                })),
            api.ui.row("Share my own automatic region flag with other Skycord users",
                api.ui.toggle(api.settings.get("shareMyFlag", true), v => {
                    api.settings.set("shareMyFlag", v);
                    if (syncMyFlagShare) syncMyFlagShare(v);
                })),
            api.ui.row("Also show flag on replied-to message previews",
                api.ui.toggle(api.settings.get("showInReplies", false), v => {
                    api.settings.set("showInReplies", v);
                    if (refreshChatFlags) refreshChatFlags();
                })),
            api.ui.row("Flag size",
                api.ui.select([
                    ["compact", "Compact (13px)"],
                    ["normal", "Normal (15px)"]
                ], String(api.settings.get("size", "normal")), v => {
                    api.settings.set("size", v);
                    if (refreshChatFlags) refreshChatFlags();
                })),
            api.ui.note("Flags appear strictly next to usernames inside server and DM chat messages — never on profiles or sidebars. Country codes are detected automatically by your Cloudflare Worker for opt-in Skycord users (cannot be picked manually; turning the plugin off removes all flags and stops sharing yours).")
        ];
    }
});
