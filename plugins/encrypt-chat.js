// Encrypted Messages: end-to-end encrypt your messages with a shared password (AES-256-GCM).
// Anyone with the same password set in this plugin sees the real text; everyone else sees only ciphertext.
// Nothing is sent anywhere except the normal Discord message. All crypto is done locally with Web Crypto.
window.Skycord.definePlugin({
    id: "encrypt-chat",
    name: "Encrypted Messages",
    description: "End-to-end encrypt messages with a shared password (AES-256-GCM). Only people with the same password can read them.",
    author: "Skycord",
    version: "1.0.0",
    category: "Privacy & Safety",
    enabledByDefault: false,
    webpack: false,

    start(api) {
        const MARK = "🔒BCENC1:";          // lock + marker; the rest is base64url(salt|iv|ciphertext)
        const RE = /🔒BCENC1:([A-Za-z0-9_-]{24,})/;
        const enc = new TextEncoder(), dec = new TextDecoder();
        const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const unb64u = s => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; const b = atob(s); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
        const subtle = window.crypto && window.crypto.subtle;
        if (!subtle) { api.log("Web Crypto not available"); return; }

        const keyCache = new Map();
        async function deriveKey(pass, salt) {
            const ck = pass + ":" + b64u(salt);
            if (keyCache.has(ck)) return keyCache.get(ck);
            const base = await subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveKey"]);
            const key = await subtle.deriveKey({ name: "PBKDF2", salt, iterations: 150000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
            if (keyCache.size >= 80) keyCache.delete(keyCache.keys().next().value);
            keyCache.set(ck, key);
            return key;
        }
        async function encrypt(text, pass) {
            const salt = crypto.getRandomValues(new Uint8Array(16));
            const iv = crypto.getRandomValues(new Uint8Array(12));
            const key = await deriveKey(pass, salt);
            const ct = await subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(text));
            const out = new Uint8Array(16 + 12 + ct.byteLength);
            out.set(salt, 0); out.set(iv, 16); out.set(new Uint8Array(ct), 28);
            return MARK + b64u(out);
        }
        async function decrypt(payload, pass) {
            const raw = unb64u(payload);
            const salt = raw.slice(0, 16), iv = raw.slice(16, 28), ct = raw.slice(28);
            const key = await deriveKey(pass, salt);
            const pt = await subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
            return dec.decode(pt);
        }
        this.__encrypt = encrypt; this.__decrypt = decrypt;

        // ---- outgoing ----
        api.messages.onSend((msg, ctx) => {
            if (ctx.edit || typeof msg.content !== "string" || !msg.content) return;
            const pass = String(api.settings.get("password", ""));
            let explicit = false;
            let doIt = api.settings.get("auto", false) && !!pass;
            let content = msg.content;
            if (/^#enc\s/i.test(content)) { explicit = true; doIt = true; content = content.replace(/^#enc\s+/i, ""); }
            else if (/^#clear\s/i.test(content)) { msg.content = content.replace(/^#clear\s+/i, ""); return msg; }
            if (!doIt || !content) return;
            if (!pass) {
                if (explicit) api.toast("Encrypted Messages: set a password first — message NOT sent in plaintext!", "#f23f42", 3200);
                return false;
            }
            return (async () => {
                try {
                    const encStr = await encrypt(content, pass);
                    if (encStr.length > 2000) {
                        api.toast("Encrypted message exceeds 2000 chars (" + encStr.length + ") — shorten it before sending.", "#f0b232", 3200);
                        return false;
                    }
                    msg.content = encStr;
                } catch (e) {
                    api.log("encrypt failed: " + (e && e.message || e));
                    api.toast("Encryption failed — message cancelled for safety.", "#f23f42", 2600);
                    return false;
                }
                return msg;
            })();
        }, 35);

        // ---- incoming: React-safe CSS ::after decryption (never mutates React sibling nodes) ----
        api.addStyle(`
            [data-bc-enc="shown"]{font-size:0!important;line-height:0!important}
            [data-bc-enc="shown"]::after{
                content:"🔓 " attr(data-bc-dec);
                display:inline-block;margin-top:2px;padding:4px 8px;border-radius:6px;
                font-size:1rem;line-height:1.375rem;white-space:pre-wrap;word-break:break-word;
                color:var(--text-default,#dbdee1);background:rgba(157,191,234,.1);box-shadow:inset 2px 0 0 #9dbfea;
            }`);
        const decoded = new Map(); // `${pass}|${payload}` -> plaintext | null (null = wrong password)
        const scan = () => {
            if (document.hidden) return;
            const pass = String(api.settings.get("password", ""));
            if (!pass) return;
            for (const el of document.querySelectorAll('[id^="message-content-"]')) {
                const m = RE.exec(el.textContent || "");
                if (!m) continue;
                const payload = m[1];
                const dKey = pass + "|" + payload;
                if (decoded.has(dKey)) {
                    const val = decoded.get(dKey);
                    if (val !== null && val !== undefined && el.getAttribute("data-bc-dec") !== val) {
                        el.setAttribute("data-bc-dec", val);
                        el.setAttribute("data-bc-enc", "shown");
                    }
                    continue;
                }
                decoded.set(dKey, null); // marks in-flight / failed so wrong password never loops
                if (decoded.size > 500) decoded.delete(decoded.keys().next().value);
                decrypt(payload, pass).then(pt => {
                    decoded.set(dKey, pt);
                    if (el.isConnected) {
                        el.setAttribute("data-bc-dec", pt);
                        el.setAttribute("data-bc-enc", "shown");
                    }
                }).catch(() => { decoded.set(dKey, null); });
            }
        };
        this.__onPassChange = () => {
            decoded.clear();
            keyCache.clear();
            for (const el of document.querySelectorAll('[data-bc-enc]')) { el.removeAttribute("data-bc-enc"); el.removeAttribute("data-bc-dec"); }
            scan();
        };
        api.dom.observe(scan, { throttle: 600 });
        api.cleanup(() => {
            this.__encrypt = null; this.__decrypt = null; this.__onPassChange = null;
            decoded.clear(); keyCache.clear();
            for (const el of document.querySelectorAll('[data-bc-enc]')) { el.removeAttribute("data-bc-enc"); el.removeAttribute("data-bc-dec"); }
        });
    },

    options(api) {
        const out = api.ui.note("");
        const test = api.ui.input("", async v => {
            const p = String(api.settings.get("password", ""));
            if (!v || !p) { out.textContent = ""; return; }
            if (!this.__encrypt) { out.textContent = "Enable the Encrypted Messages plugin to run a live test."; return; }
            try { const c = await this.__encrypt(v, p); const back = await this.__decrypt(c.split(":")[1], p); out.textContent = "OK — sends as: " + c.slice(0, 40) + "… (decrypts to: " + back + ")"; }
            catch (e) { out.textContent = "error: " + e.message; }
        }, "type to test");
        test.style.width = "220px";
        let passDeb = 0;
        return [
            api.ui.note("Shared password (everyone in the conversation must set the SAME password to read each other):"),
            api.ui.input(api.settings.get("password", ""), v => {
                clearTimeout(passDeb);
                passDeb = setTimeout(() => { api.settings.set("password", v); if (this.__onPassChange) this.__onPassChange(); }, 250);
            }, "a strong shared password", "password"),
            api.ui.row("Encrypt ALL my messages", api.ui.toggle(api.settings.get("auto", false), v => api.settings.set("auto", v))),
            api.ui.note("Or encrypt one message by starting it with “#enc ” (and “#clear ” sends one in the clear while auto is on)."),
            api.ui.row("Test", test), out,
            api.ui.note("Encryption is end-to-end and local. Note: encrypted messages can't contain working mentions or attachments, and the recipient needs Skycord + this password to read them.")
        ];
    }
});
