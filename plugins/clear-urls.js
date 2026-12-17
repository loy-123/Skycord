// Clear URLs: removes tracking parameters (utm_*, fbclid, si=, igsh=, …) from links in messages you send or edit.
// Works on the outgoing HTTP request (POST/PATCH /channels/<id>/messages), so it does not depend on Discord's modules.
window.Skycord.definePlugin({
    id: "clear-urls",
    name: "Clear URLs",
    description: "Strips tracking junk (utm_*, fbclid, YouTube/Spotify si=, Instagram igsh=, …) from links before your message is sent.",
    author: "Skycord",
    version: "1.0.0",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const GLOBAL = [/^utm_/i, /^(fbclid|gclid|gclsrc|dclid|msclkid|yclid|twclid|ttclid|li_fat_id|wbraid|gbraid|mc_cid|mc_eid|_hsenc|_hsmi|__hssc|__hstc|__hsfp|hsCtaTracking|oly_anon_id|oly_enc_id|vero_id|mkt_tok|igshid|igsh|ref_src|ref_url|spm|scm|trk|trkCampaign|sc_cid|s_cid|cmpid|campaign_id|ad_id|adset_id)$/i];
        const PER_HOST = [
            [/(^|\.)(youtube\.com|youtu\.be|music\.youtube\.com)$/i, /^(si|feature|pp|embeds_referring_euri|source_ve_path)$/i],
            [/(^|\.)spotify\.com$/i, /^(si|context|pt|pi|nd|_branch_match_id|_branch_referrer)$/i],
            [/(^|\.)(twitter\.com|x\.com|fxtwitter\.com|vxtwitter\.com)$/i, /^(s|t|ref_src|ref_url)$/i],
            [/(^|\.)instagram\.com$/i, /^(igsh|igshid|utm_source)$/i],
            [/(^|\.)(tiktok\.com)$/i, /^(_r|_t|is_from_webapp|sender_device|sender_web_id|share_app_id|share_item_id|share_link_id|social_sharing|tt_from|u_code|user_id|web_id|is_copy_url)$/i],
            [/(^|\.)reddit\.com$/i, /^(share_id|utm_name|rdt|correlation_id|ref|ref_campaign|ref_source)$/i],
            [/(^|\.)(amazon\.[a-z.]+)$/i, /^(ref|ref_|pf_rd_[a-z]+|pd_rd_[a-z]+|linkCode|tag|content-id|crid|sprefix|qid|sr|dib|dib_tag|keywords)$/i],
            [/(^|\.)(aliexpress\.[a-z.]+)$/i, /^(spm|scm|algo_[a-z]+|aff_[a-z]+|sk|gatewayAdapt|_randl_[a-z]+|pdp_[a-z_]+)$/i],
            [/(^|\.)facebook\.com$/i, /^(mibextid|rdid|share_url|sfnsn|__tn__|__cft__\[0\])$/i]
        ];
        let cleaned = 0;

        const cleanUrl = raw => {
            let u;
            try { u = new URL(raw); } catch { return raw; }
            if (!u.search) return raw;
            const host = u.hostname;
            const extra = PER_HOST.filter(([h]) => h.test(host)).map(([, p]) => p);
            const rawPairs = u.search.slice(1).split("&");
            const kept = [];
            let changed = false;
            for (const pair of rawPairs) {
                if (!pair) continue;
                const eq = pair.indexOf("=");
                let key = eq >= 0 ? pair.slice(0, eq) : pair;
                try { key = decodeURIComponent(key); } catch { }
                if (GLOBAL.some(r => r.test(key)) || extra.some(r => r.test(key))) changed = true;
                else kept.push(pair);
            }
            if (!changed) return raw;
            cleaned++;
            let out = u.origin + u.pathname + (kept.length ? "?" + kept.join("&") : "") + u.hash;
            // keep the exact form of a bare domain the user typed (no forced trailing "/")
            if (!/^[a-z]+:\/\/[^/?#]+\//i.test(raw) && u.pathname === "/") out = out.replace(/^([a-z]+:\/\/[^/?#]+)\//i, "$1");
            return out;
        };
        // skip text inside `code` and ```code blocks```
        const cleanText = text => {
            if (typeof text !== "string" || !/https?:\/\//i.test(text)) return text;
            return text.split(/(```[\s\S]*?```|`[^`\n]*`)/).map((part, i) => i % 2 ? part
                : part.replace(/https?:\/\/[^\s<>"'`]+/gi, m => {
                    const trail = /[)\].,!?:;]+$/.exec(m);  // punctuation right after a link is not part of it
                    const core = trail ? m.slice(0, -trail[0].length) : m;
                    return cleanUrl(core) + (trail ? trail[0] : "");
                })).join("");
        };
        api.messages.onSend(msg => {
            if (!msg || typeof msg.content !== "string") return;
            const c = cleanText(msg.content);
            if (c !== msg.content) {
                msg.content = c;
                return msg;
            }
        }, 5);

        this.__count = () => cleaned;
        window.Skycord.clearUrl = cleanText;
        api.cleanup(() => { this.__count = null; delete window.Skycord.clearUrl; });
    },

    options(api) {
        const n = typeof this.__count === "function" ? this.__count() : 0;
        return [api.ui.note("Cleaned " + n + " link(s) this session. Test in the console (Ctrl+Shift+I): Skycord.clearUrl(\"https://youtu.be/abc?si=xyz\")")];
    }
});
