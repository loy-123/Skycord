/**
 * Auto-Translator Plugin for Skycord
 * Two-way translator (outgoing + incoming) with ONE icon next to Auto Bot
 * and ONE clean, high-contrast unified window containing all options.
 */
window.Skycord.definePlugin({
    id: "auto-translator",
    name: "Auto-Translator",
    version: "1.5.0",
    description: "Two-way inline translator next to Auto Bot: translates your sent messages, others' messages, your own messages in any chosen language, and auto-detects the other person's language per DM.",
    author: "Skycord",
    category: "Chat",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        for (const el of document.querySelectorAll('[data-bc-at], .bc-at-chatbtn, #bc-at-popover')) {
            el.remove();
        }
        document.body.removeAttribute("data-bc-at-in");
        document.body.removeAttribute("data-bc-at-own");

        const POPULAR_CODES = ["auto", "en", "pl", "tl", "fr", "ru", "es", "de", "uk", "it", "pt", "nl", "ja", "ko", "zh-CN"];
        const LANGUAGES = [
            ["auto", "Auto Detect"],
            ["af", "Afrikaans"], ["sq", "Albanian"], ["am", "Amharic"], ["ar", "Arabic"],
            ["hy", "Armenian"], ["as", "Assamese"], ["ay", "Aymara"], ["az", "Azerbaijani"],
            ["bm", "Bambara"], ["eu", "Basque"], ["be", "Belarusian"], ["bn", "Bengali"],
            ["bho", "Bhojpuri"], ["bs", "Bosnian"], ["bg", "Bulgarian"], ["ca", "Catalan"],
            ["ceb", "Cebuano"], ["ny", "Chichewa"], ["zh-CN", "Chinese (Simplified)"],
            ["zh-TW", "Chinese (Traditional)"], ["co", "Corsican"], ["hr", "Croatian"],
            ["cs", "Czech"], ["da", "Danish"], ["dv", "Dhivehi"], ["doi", "Dogri"],
            ["nl", "Dutch"], ["en", "English"], ["eo", "Esperanto"], ["et", "Estonian"],
            ["ee", "Ewe"], ["fi", "Finnish"], ["fr", "French"],
            ["fy", "Frisian"], ["gl", "Galician"], ["ka", "Georgian"], ["de", "German"],
            ["el", "Greek"], ["gn", "Guarani"], ["gu", "Gujarati"], ["ht", "Haitian Creole"],
            ["ha", "Hausa"], ["haw", "Hawaiian"], ["iw", "Hebrew"], ["hi", "Hindi"],
            ["hmn", "Hmong"], ["hu", "Hungarian"], ["is", "Icelandic"], ["ig", "Igbo"],
            ["ilo", "Ilocano"], ["id", "Indonesian"], ["ga", "Irish"], ["it", "Italian"],
            ["ja", "Japanese"], ["jw", "Javanese"], ["kn", "Kannada"], ["kk", "Kazakh"],
            ["km", "Khmer"], ["rw", "Kinyarwanda"], ["gom", "Konkani"], ["ko", "Korean"],
            ["kri", "Krio"], ["ku", "Kurdish (Kurmanji)"], ["ckb", "Kurdish (Sorani)"],
            ["ky", "Kyrgyz"], ["lo", "Lao"], ["la", "Latin"], ["lv", "Latvian"],
            ["ln", "Lingala"], ["lt", "Lithuanian"], ["lg", "Luganda"], ["lb", "Luxembourgish"],
            ["mk", "Macedonian"], ["mai", "Maithili"], ["mg", "Malagasy"], ["ms", "Malay"],
            ["ml", "Malayalam"], ["mt", "Maltese"], ["mi", "Maori"], ["mr", "Marathi"],
            ["mni-Mtei", "Meiteilon (Manipuri)"], ["lus", "Mizo"], ["mn", "Mongolian"],
            ["my", "Myanmar (Burmese)"], ["ne", "Nepali"], ["no", "Norwegian"],
            ["or", "Odia (Oriya)"], ["om", "Oromo"], ["ps", "Pashto"], ["fa", "Persian"],
            ["pl", "Polish"], ["pt", "Portuguese"], ["pa", "Punjabi"], ["qu", "Quechua"],
            ["ro", "Romanian"], ["ru", "Russian"], ["sm", "Samoan"], ["sa", "Sanskrit"],
            ["gd", "Scots Gaelic"], ["nso", "Sepedi"], ["sr", "Serbian"], ["st", "Sesotho"],
            ["sn", "Shona"], ["sd", "Sindhi"], ["si", "Sinhala"], ["sk", "Slovak"],
            ["sl", "Slovenian"], ["so", "Somali"], ["es", "Spanish"], ["su", "Sundanese"],
            ["sw", "Swahili"], ["sv", "Swedish"], ["tl", "Tagalog (Philippines)"], ["tg", "Tajik"], ["ta", "Tamil"],
            ["tt", "Tatar"], ["te", "Telugu"], ["th", "Thai"], ["ti", "Tigrinya"],
            ["ts", "Tsonga"], ["tr", "Turkish"], ["tk", "Turkmen"], ["ak", "Twi"],
            ["uk", "Ukrainian"], ["ur", "Urdu"], ["ug", "Uyghur"], ["uz", "Uzbek"],
            ["vi", "Vietnamese"], ["cy", "Welsh"], ["xh", "Xhosa"], ["yi", "Yiddish"],
            ["yo", "Yoruba"], ["zu", "Zulu"]
        ];
        const LANG_MAP = new Map(LANGUAGES);
        const TARGET_LANGUAGES = LANGUAGES.filter(([c]) => c !== "auto");

        const ORDERED_SOURCE = [
            ["-", "\u2500\u2500 Popular \u2500\u2500"],
            ...POPULAR_CODES.map(c => [c, LANG_MAP.get(c)]),
            ["-", "\u2500\u2500 All Languages \u2500\u2500"],
            ...LANGUAGES.filter(([c]) => !POPULAR_CODES.includes(c))
        ];
        const ORDERED_TARGET = [
            ["-", "\u2500\u2500 Popular \u2500\u2500"],
            ...POPULAR_CODES.filter(c => c !== "auto").map(c => [c, LANG_MAP.get(c)]),
            ["-", "\u2500\u2500 All Languages \u2500\u2500"],
            ...TARGET_LANGUAGES.filter(([c]) => !POPULAR_CODES.includes(c))
        ];
        const ORDERED_INCOMING = [
            ["smart", "Smart Match (My Language)"],
            ...ORDERED_TARGET
        ];

        const DEFAULT_PRESETS = [
            ["auto", "en"],
            ["pl", "en"],
            ["fr", "en"],
            ["en", "ru"],
            ["en", "pl"]
        ];

        const SLANG_PHRASES = [
            { re: /\bno\s+cap\b/gi, sub: "genuinely", langs: ["en"] },
            { re: /\bon\s+god\b/gi, sub: "I swear", langs: ["en"] },
            { re: /\bfor\s+real\b/gi, sub: "truly", langs: ["en"] },
            { re: /\block\s+in\b/gi, sub: "focus seriously", langs: ["en"] },
            { re: /\blocked\s+in\b/gi, sub: "deeply focused", langs: ["en"] },
            { re: /\bmy\s+bad\b/gi, sub: "my mistake", langs: ["en"] },
            { re: /\bon\s+my\s+way\b/gi, sub: "coming right now", langs: ["en"] },
            { re: /\bright\s+now\b/gi, sub: "currently", langs: ["en"] },
            { re: /\bbez\s+kitu\b/gi, sub: "naprawdę", langs: ["pl"] },
            { re: /\bw\s+og[oó]le\b/gi, sub: "w ogóle", langs: ["pl"] },
            { re: /\bco\s+nie\b/gi, sub: "prawda", langs: ["pl"] },
            { re: /\bje\s+sais\s+pas\b/gi, sub: "je ne sais pas", langs: ["fr"] },
            { re: /\bj['’]?en\s+peux\s+plus\b/gi, sub: "j'en peux plus", langs: ["fr"] },
            { re: /\bне\s+пон\b/gi, sub: "не понятно", langs: ["ru"] },
            { re: /\bпо\s+факту\b/gi, sub: "на самом деле", langs: ["ru"] },
            { re: /\bno\s+manches\b/gi, sub: "en serio", langs: ["es"] },
            { re: /\bsana\s+all\b/gi, sub: "sana lahat", langs: ["tl"] },
            { re: /\bdi\s+ko\b/gi, sub: "hindi ko", langs: ["tl"] },
            { re: /\bdi\s+na\b/gi, sub: "hindi na", langs: ["tl"] },
            { re: /\bdi\s+ba\b/gi, sub: "hindi ba", langs: ["tl"] },
            { re: /\bdi\s+pa\b/gi, sub: "hindi pa", langs: ["tl"] },
            { re: /\bdi\s+mo\b/gi, sub: "hindi mo", langs: ["tl"] },
            { re: /\bwag\s+na\b/gi, sub: "huwag na", langs: ["tl"] }
        ];

        const SLANG_WORDS = {
            univ: {
                idk: "I don't know", imo: "in my opinion", imho: "in my opinion",
                tbh: "to be honest", tbf: "to be fair", ngl: "not gonna lie",
                fr: "for real", frfr: "for real", lowk: "slightly", lowkey: "slightly",
                highk: "very much", highkey: "very much", ong: "honestly",
                wdym: "what do you mean", wym: "what do you mean", wyd: "what are you doing", wya: "where are you",
                wru: "where are you", hbu: "how about you", wbu: "what about you",
                omw: "on my way", brb: "be right back", bbl: "be back later",
                gtg: "got to go", g2g: "got to go", ttyl: "talk to you later",
                smh: "shaking my head", rn: "right now", af: "extremely", asf: "extremely",
                ts: "this", pmo: "annoys me", sybau: "be quiet", icl: "I cannot lie",
                fyi: "for your information", irl: "in real life", bffr: "be serious",
                nocap: "truly", cooked: "finished", goated: "the greatest",
                mid: "mediocre", rizz: "charisma", sus: "suspicious",
                gg: "good game", wp: "well played", glhf: "good luck have fun",
                ez: "easy", inting: "playing recklessly", griefing: "sabotaging",
                cringe: "awkward", delulu: "delusional", yapping: "talking too much",
                yap: "ramble", bruh: "brother", dawg: "friend", homie: "close friend",
                np: "no problem", ty: "thank you", tysm: "thank you so much", thx: "thanks",
                thnks: "thanks", yw: "you're welcome", mb: "my bad", sry: "sorry",
                srry: "sorry", pls: "please", plz: "please", ik: "I know", ikr: "I know right",
                ofc: "of course", obv: "obviously", btw: "by the way", nvm: "never mind",
                dw: "don't worry", fomo: "fear of missing out", yolo: "you only live once",
                goat: "greatest", afk: "away from keyboard", ily: "I love you",
                ilysm: "I love you so much", stfu: "shut up", gtfo: "get out",
                wtf: "what the heck", wth: "what the hell", lmfao: "laughing hard",
                lmao: "laughing hard", rofl: "laughing hard", smth: "something",
                sth: "something", abt: "about", bcz: "because", cuz: "because",
                coz: "because", tho: "though", altho: "although", prolly: "probably",
                prob: "probably", defs: "definitely", totes: "totally", tmr: "tomorrow",
                tmrw: "tomorrow", yday: "yesterday", gn: "good night", gm: "good morning",
                gl: "good luck", hf: "have fun", deadass: "seriously", finna: "about to",
                gonna: "going to", wanna: "want to", gotta: "have to", kinda: "kind of",
                sorta: "sort of", outta: "out of", lemme: "let me", gimme: "give me",
                yall: "you all", "y'all": "you all", iykyk: "if you know you know",
                tldr: "summary", fwiw: "for what it is worth", afaik: "as far as I know",
                iirc: "if I recall correctly", wb: "welcome back", hmu: "message me",
                lfg: "looking for group", tilted: "frustrated", tryhard: "sweaty player",
                noob: "beginner", mald: "furious", malding: "getting furious",
                poggers: "awesome", pog: "awesome", copium: "wishful thinking",
                hopium: "false hope", valid: "understandable", vibing: "relaxing"
            },
            en: {
                u: "you", ur: "your", r: "are", y: "why", k: "okay", kk: "okay",
                cap: "lie", bet: "okay", bro: "brother", fam: "friend", diff: "difference",
                nerf: "weaken", buff: "strengthen", carried: "helped win",
                clutch: "decisive play", choke: "fail under pressure", salty: "bitter",
                sweat: "try hard", sweated: "tried hard", ratio: "outvoted",
                w: "win", l: "loss", slayed: "did amazing", slay: "do great",
                bc: "because", acc: "actually", act: "actually", fs: "for sure",
                hy: "hell yes", gd: "good"
            },
            pl: {
                zw: "zaraz wracam", jj: "już jestem", nwm: "nie wiem", nw: "nie wiem",
                wgl: "w ogóle", wg: "według", wsm: "w sumie", cb: "ciebie", tb: "tobie",
                sb: "sobie", kc: "kocham cię", bd: "będzie", bnd: "będzie",
                mg: "mogę", mz: "może", nmg: "nie mogę", dzk: "dziękuję",
                dzieki: "dziękuję", dzięki: "dziękuję", plis: "proszę", sorki: "przepraszam",
                srk: "przepraszam", pzdr: "pozdrawiam", pzd: "pozdrawiam", nmzc: "nie ma za co",
                siema: "cześć", siemka: "cześć", siemanko: "cześć", elo: "cześć",
                eluwina: "cześć", nara: "na razie", naura: "na razie",
                mordo: "przyjacielu", mordeczko: "przyjacielu", ziom: "kolego",
                ziomek: "kolego", ziomki: "znajomi", byku: "przyjacielu",
                wariacie: "przyjacielu", beka: "śmieszne", spoko: "w porządku",
                spoczko: "w porządku", git: "świetnie", gituwa: "świetnie",
                gitara: "świetnie", sztos: "genialne", kox: "rewelacyjne",
                petarda: "świetne", kozak: "świetny", miazga: "niesamowite",
                lipa: "słabo", kaszana: "źle", masakra: "okropnie", rel: "prawda",
                baza: "racja", odklejka: "szaleństwo", ogarniam: "rozumiem",
                ogar: "spokój", przypał: "problem", hajs: "pieniądze",
                fura: "samochód", kminić: "myśleć", kminic: "myśleć",
                rozkmina: "przemyślenie", czaisz: "rozumiesz", czaje: "rozumiem",
                jprdl: "kurczę", btw: "przy okazji", nq: "na pewno"
            },
            fr: {
                mdr: "haha", mdrrr: "haha", ptdr: "haha", tkt: "t'inquiète",
                pk: "pourquoi", pq: "pourquoi", pcq: "parce que", pck: "parce que",
                jsp: "je ne sais pas", jpp: "j'en peux plus", jsuis: "je suis",
                chui: "je suis", wsh: "salut", wesh: "salut", flemme: "la paresse",
                frr: "frère", frero: "frère", bg: "beau gosse", chelou: "bizarre",
                ouf: "fou", meuf: "fille", mec: "gars", keum: "gars", reuf: "frère",
                vénère: "énervé", venere: "énervé", seum: "déception",
                balek: "je m'en fiche", blc: "je m'en fiche", osef: "on s'en fiche",
                stp: "s'il te plaît", svp: "s'il vous plaît", dsl: "désolé",
                mrc: "merci", tt: "tout", tjrs: "toujours", tjs: "toujours",
                bcp: "beaucoup", auj: "aujourd'hui", qd: "quand", grave: "vraiment",
                ptn: "zut"
            },
            ru: {
                хз: "не знаю", спс: "спасибо", пж: "пожалуйста", плз: "пожалуйста",
                норм: "нормально", имба: "невероятно круто", кринж: "стыдно",
                жиза: "жизненно", пон: "понятно", бро: "брат", чел: "парень",
                кста: "кстати", мб: "может быть", хд: "хаха", лол: "хаха",
                кек: "смешно", го: "давай пойдём", афк: "отошёл",
                тильт: "раздражение", изи: "легко", рил: "реально",
                краш: "симпатия", вайб: "атмосфера", чиллить: "отдыхать",
                чилл: "отдых", рофл: "шутка", забей: "забудь"
            },
            es: {
                q: "que", xq: "porque", pq: "porque", tqm: "te quiero mucho",
                ntp: "no te preocupes", nms: "no manches", wey: "amigo",
                guey: "amigo", chido: "genial", pana: "amigo", neta: "verdad"
            },
            de: {
                ka: "keine Ahnung", kp: "kein Plan", nh: "nicht",
                digga: "Bruder", brudi: "Bruder", ehre: "Ehre", moin: "hallo"
            },
            tl: {
                bkt: "bakit", pano: "paano", kelan: "kailan", ngaun: "ngayon",
                nmn: "naman", lng: "lang", kse: "kasi", kc: "kasi",
                tlga: "talaga", grbe: "grabe", pde: "pwede", pwd: "pwede",
                cge: "sige", sge: "sige", gege: "sige", wla: "wala",
                nde: "hindi", hnd: "hindi", hinde: "hindi", wag: "huwag",
                diko: "hindi ko", dko: "hindi ko", dimo: "hindi mo",
                aq: "ako", sya: "siya", kmi: "kami", sla: "sila",
                dto: "dito", dun: "doon", jan: "diyan", dyan: "diyan",
                gsto: "gusto", ayw: "ayaw", alm: "alam", tpos: "tapos",
                sympre: "siyempre", syempre: "siyempre", ingt: "ingat",
                mhl: "mahal", tlog: "tulog", knti: "kaunti", konti: "kaunti",
                kamusta: "kumusta", musta: "kumusta",
                omsim: "mismo", dehins: "hindi", deins: "hindi",
                lodi: "idolo", petmalu: "malupit", werpa: "lakas",
                sanaol: "sana lahat", charot: "biro lang", char: "biro lang",
                awit: "ang sakit", umay: "nakakasawa", jowa: "kasintahan",
                beshie: "kaibigan", besh: "kaibigan", pre: "pare",
                tol: "kapatid", utol: "kapatid", hayst: "hay naku",
                hays: "hay naku", astig: "ang galing", lupet: "ang galing",
                angas: "ang galing", lutang: "wala sa sarili", gagi: "loko"
            }
        };

        const EN_CONTRACTIONS = {
            im: "I'm", ive: "I've", id: "I'd", dont: "don't", doesnt: "doesn't",
            didnt: "didn't", cant: "can't", couldnt: "couldn't", wouldnt: "wouldn't",
            shouldnt: "shouldn't", wont: "won't", isnt: "isn't", arent: "aren't",
            wasnt: "wasn't", werent: "weren't", havent: "haven't", hasnt: "hasn't",
            hadnt: "hadn't", youre: "you're", theyre: "they're", thats: "that's",
            whats: "what's", hows: "how's", wheres: "where's", whos: "who's",
            theres: "there's", heres: "here's", lets: "let's", i: "I",
            u: "you", ur: "your", r: "are", pls: "please", plz: "please",
            thx: "thanks", sry: "sorry", srry: "sorry", bc: "because", bcz: "because",
            cuz: "because", smth: "something", sth: "something", abt: "about",
            tho: "though", tmr: "tomorrow", tmrw: "tomorrow", gonna: "going to",
            wanna: "want to", gotta: "have to", lemme: "let me", gimme: "give me",
            yall: "you all"
        };

        const SETTINGS = {
            get: (k, d) => api.settings.get(k, d),
            set: (k, v) => api.settings.set(k, v)
        };

        const cache = new Map();
        const MAX_CACHE = 220;
        let reqSeq = 0;
        const pending = new Map();
        let bridgeAlive = null;
        let lastBridgeFailAt = 0;
        let warnedRestart = false;
        let chatBtn = null;
        let chatDot = null;
        let popover = null;

        const savedTranslations = new Map(); // `${mid}:${dir}:${tl}:${sig}` -> string | null (null = skipped/same-lang)
        const MAX_SAVED_TRANSLATIONS = 700;
        const MAX_SCAN_MESSAGES = 24;
        const SAVE_STORAGE_KEY = "skycord_at_saved_v2";
        const PEER_STORAGE_KEY = "skycord_at_peers_v1";
        let saveFlushTimer = null;
        let peerFlushTimer = null;
        try {
            const rawSaved = sessionStorage.getItem(SAVE_STORAGE_KEY);
            if (rawSaved) {
                const parsed = JSON.parse(rawSaved);
                if (Array.isArray(parsed)) {
                    for (const [k, v] of parsed.slice(-300)) savedTranslations.set(k, v);
                }
            }
        } catch { }
        const channelPeerLang = new Map(); // channelId -> { lang, ts }
        const peerDetectPending = new Map(); // channelId -> Promise<string|null>
        try {
            const rawPeers = sessionStorage.getItem(PEER_STORAGE_KEY);
            if (rawPeers) {
                const parsed = JSON.parse(rawPeers);
                if (Array.isArray(parsed)) {
                    for (const [k, v] of parsed.slice(-120)) {
                        if (k && v && v.lang) channelPeerLang.set(String(k), v);
                    }
                }
            }
        } catch { }

        const inQueue = [];
        const queuedKeys = new Set();
        let activeIn = 0;
        const MAX_ACTIVE_IN = 2;
        let outgoingInFlight = 0;
        let cachedMyId = "";
        let lastChannelId = "";
        let listObserver = null;
        let observedList = null;
        let observedScroller = null;
        let scrollScanTimer = null;
        const trackedTimers = new Set();
        const addTimer = (fn, ms) => {
            const id = setTimeout(() => { trackedTimers.delete(id); fn(); }, ms);
            trackedTimers.add(id);
            return id;
        };

        const baseLang = code => {
            const c = String(code || "").toLowerCase();
            if (c === "he") return "iw";
            if (c === "nb" || c === "nn") return "no";
            if (c === "fil" || c.startsWith("fil-") || c === "tagalog") return "tl";
            if (c.startsWith("zh")) return c;
            return c.split("-")[0];
        };

        const normalizeLangCode = code => {
            if (!code) return null;
            const raw = String(code).trim();
            if (!raw || raw.toLowerCase() === "auto" || raw.toLowerCase() === "und") return null;
            if (LANG_MAP.has(raw) && raw !== "auto") return raw;
            const low = raw.toLowerCase();
            if (low === "he") return "iw";
            if (low === "nb" || low === "nn") return "no";
            if (low === "fil" || low.startsWith("fil-") || low === "tagalog") return "tl";
            if (low === "zh" || low === "zh-hans" || low === "zh-cn") return "zh-CN";
            if (low === "zh-hant" || low === "zh-tw" || low === "zh-hk") return "zh-TW";
            if (LANG_MAP.has(low) && low !== "auto") return low;
            const b = low.split("-")[0];
            if (LANG_MAP.has(b) && b !== "auto") return b;
            return null;
        };

        const langName = code => {
            if (code === "smart") return "Smart Match";
            return LANG_MAP.get(code) || String(code || "").toUpperCase();
        };
        const shortCode = code => (code === "auto" ? "AUTO" : String(code || "").split("-")[0].toUpperCase());

        function getCurrentChannelId() {
            try {
                const SC = api.stores && api.stores.get && api.stores.get("SelectedChannelStore");
                const cid = SC && SC.getChannelId && SC.getChannelId();
                if (cid) return String(cid);
            } catch { }
            const m = /\/channels\/[^/]+\/(\d+)/.exec(location.pathname || "");
            return m ? m[1] : "";
        }

        function resolveIncomingTarget() {
            const pref = SETTINGS.get("incomingTarget", "smart") || "smart";
            if (pref !== "smart") return pref;
            const sl = SETTINGS.get("sourceLang", "auto") || "auto";
            const tl = SETTINGS.get("targetLang", "en") || "en";
            return sl !== "auto" ? sl : tl;
        }

        function resolveOwnTarget() {
            const pref = SETTINGS.get("ownTarget", "smart") || "smart";
            if (pref !== "smart") return pref;
            return resolveIncomingTarget();
        }

        function resolveOutgoingTarget(cid) {
            if (SETTINGS.get("autoMatchPeer", false)) {
                const chId = String(cid || getCurrentChannelId() || "");
                const peer = chId && channelPeerLang.get(chId);
                if (peer && peer.lang) return peer.lang;
            }
            return SETTINGS.get("targetLang", "en") || "en";
        }

        function flushPeerStorage() {
            clearTimeout(peerFlushTimer);
            peerFlushTimer = setTimeout(() => {
                try {
                    const entries = [...channelPeerLang.entries()].slice(-120);
                    sessionStorage.setItem(PEER_STORAGE_KEY, JSON.stringify(entries));
                } catch { }
            }, 600);
        }

        function recordPeerLang(cid, rawLang, silent) {
            const chId = String(cid || "");
            const lang = normalizeLangCode(rawLang);
            if (!chId || !lang) return null;
            const prev = channelPeerLang.get(chId);
            const changed = !prev || prev.lang !== lang;
            channelPeerLang.set(chId, { lang, ts: Date.now() });
            if (channelPeerLang.size > 150) channelPeerLang.delete(channelPeerLang.keys().next().value);
            flushPeerStorage();
            if (changed && chId === getCurrentChannelId()) {
                paintChatBtn();
                syncPopoverAutoUI();
                if (!silent && SETTINGS.get("autoMatchPeer", false) && SETTINGS.get("enabled", false)) {
                    notify(`Auto-Detect: Replying in ${langName(lang)} (${shortCode(lang)})`, "#4ade80");
                }
            }
            return lang;
        }

        function stripNonText(s) {
            return String(s || "")
                .replace(/```[\s\S]*?```|`[^`]+`|https?:\/\/[^\s<>]+|<a?:\w+:\d+>|<@!?\d+>|<#\d+>|<@&\d+>/gi, " ")
                .replace(/\s+/g, " ")
                .trim();
        }

        function getRecentPeerSample(cid) {
            const chId = String(cid || getCurrentChannelId() || "");
            if (!chId) return "";
            const myId = getMyUserId();
            const snippets = [];
            try {
                const MS = api.stores && api.stores.get && api.stores.get("MessageStore");
                const col = MS && MS.getMessages && MS.getMessages(chId);
                const arr = col ? (Array.isArray(col._array) ? col._array : (typeof col.toArray === "function" ? col.toArray() : [])) : [];
                for (let i = arr.length - 1; i >= 0 && snippets.length < 3; i--) {
                    const m = arr[i];
                    if (!m || (m.type !== 0 && m.type !== 19) || typeof m.content !== "string") continue;
                    const aid = m.author && m.author.id ? String(m.author.id) : "";
                    if (myId && aid && aid === myId) continue;
                    if (m.author && m.author.bot) continue;
                    const clean = stripNonText(m.content);
                    if (clean.length >= 2 && /\p{L}{2,}/u.test(clean)) snippets.push(clean);
                }
            } catch { }
            if (!snippets.length && chId === getCurrentChannelId()) {
                const nodes = [...document.querySelectorAll(`li[id^="chat-messages-${chId}-"]`)];
                for (let i = nodes.length - 1; i >= 0 && snippets.length < 3; i--) {
                    const li = nodes[i];
                    const m = /^chat-messages-(\d+)-(\d+)$/.exec(li.id || "");
                    if (!m) continue;
                    let isSelf = false;
                    try {
                        const MS = api.stores && api.stores.get && api.stores.get("MessageStore");
                        const stored = MS && MS.getMessage && MS.getMessage(m[1], m[2]);
                        if (stored && stored.author && ((myId && String(stored.author.id) === myId) || stored.author.bot)) isSelf = true;
                    } catch { }
                    if (isSelf) continue;
                    const c = li.querySelector('[id^="message-content-"]');
                    const clean = stripNonText(c ? c.textContent : "");
                    if (clean.length >= 2 && /\p{L}{2,}/u.test(clean)) snippets.push(clean);
                }
            }
            if (!snippets.length) return "";
            // Favor the newest meaningful message first; join up to ~220 chars for accuracy
            let out = snippets[0];
            for (let i = 1; i < snippets.length && out.length < 140; i++) {
                out += " . " + snippets[i];
            }
            return out.slice(0, 240);
        }

        async function detectLanguageOfText(sample) {
            const q = stripNonText(sample);
            if (!q || !/\p{L}{2,}/u.test(q)) return null;
            // Fast local script shortcut for unambiguous non-Latin scripts
            if (/[\u3040-\u30ff]/.test(q) && !/[a-zа-яё]/i.test(q)) return "ja";
            if (/[\uac00-\ud7af]/.test(q) && !/[a-zа-яё]/i.test(q)) return "ko";
            if (/[\u4e00-\u9fff]/.test(q) && !/[\u3040-\u30ff\uac00-\ud7af a-z]/i.test(q)) return "zh-CN";
            if (/[ąćęłńóśźż]/i.test(q) && !/[а-яё]/i.test(q)) return "pl";

            let res = { ok: false };
            const retryBridge = bridgeAlive !== false || (Date.now() - lastBridgeFailAt > 10000);
            if (retryBridge) {
                res = await sendBridgeCmd({ q, sl: "auto", tl: "en", detectOnly: true, skipMisspelled: false }, 3500);
            }
            if (!res.ok) {
                res = await translateDirectFallback(q, "auto", "en");
            }
            if (res && res.ok && res.detectedSrc) {
                return normalizeLangCode(res.detectedSrc);
            }
            return null;
        }

        function detectChannelPeerLang(cid, force, announce) {
            const chId = String(cid || getCurrentChannelId() || "");
            if (!chId) return Promise.resolve(null);
            if (!force) {
                const cached = channelPeerLang.get(chId);
                if (cached && cached.lang && (Date.now() - cached.ts < 120000)) {
                    return Promise.resolve(cached.lang);
                }
            }
            if (peerDetectPending.has(chId)) return peerDetectPending.get(chId);
            const p = (async () => {
                const sample = getRecentPeerSample(chId);
                if (!sample) return channelPeerLang.get(chId)?.lang || null;
                const lang = await detectLanguageOfText(sample);
                if (lang) return recordPeerLang(chId, lang, !announce);
                return channelPeerLang.get(chId)?.lang || null;
            })().finally(() => { peerDetectPending.delete(chId); });
            peerDetectPending.set(chId, p);
            return p;
        }

        function notify(msg, color) {
            try { api.toast?.(msg, color || "#7eb6ff"); } catch { }
        }

        function getMyUserId() {
            if (cachedMyId) return cachedMyId;
            try {
                const US = api.stores && api.stores.get && api.stores.get("UserStore");
                const me = US && US.getCurrentUser && US.getCurrentUser();
                if (me && me.id) { cachedMyId = String(me.id); return cachedMyId; }
            } catch { }
            try {
                const AS = api.stores && api.stores.get && api.stores.get("AuthenticationStore");
                const id = AS && AS.getId && AS.getId();
                if (id) { cachedMyId = String(id); return cachedMyId; }
            } catch { }
            return "";
        }

        let cachedSlangRaw = null, cachedSlangMap = Object.create(null);
        function parseCustomSlang() {
            const raw = String(SETTINGS.get("customSlang", "") || "");
            if (raw === cachedSlangRaw) return cachedSlangMap;
            cachedSlangRaw = raw;
            const map = Object.create(null);
            for (const line of raw.split(/\r?\n/)) {
                const idx = line.indexOf("=");
                if (idx <= 0) continue;
                const k = line.slice(0, idx).trim().toLowerCase();
                const v = line.slice(idx + 1).trim();
                if (k && v) map[k] = v;
            }
            cachedSlangMap = map;
            return map;
        }

        function inferSlangHint(text, sourceLang) {
            if (sourceLang && sourceLang !== "auto") return baseLang(sourceLang);
            if (/[а-яё]/i.test(text)) return "ru";
            if (/[ąćęłńóśźż]/i.test(text) || /\b(zw|jj|nwm|wgl|mordo|ziom|siema|beka|dzk|nmzc|naura)\b/i.test(text)) return "pl";
            if (/\b(kumusta|kamusta|musta|salamat|talaga|tlga|bakit|bkt|paano|pano|hindi|nde|hnd|ngayon|ngaun|naman|nmn|kasi|kse|sige|cge|sge|ingat|pwede|pde|gusto|gsto|charot|sanaol|awit|omsim|dehins|grabe|tara|walang|meron)\b/i.test(text)) return "tl";
            if (/\b(mdr|ptdr|jsp|jpp|tkt|wsh|wesh|chelou|flemme|bcp)\b/i.test(text)) return "fr";
            if (/\b(tqm|ntp|xq|nms|wey|chido)\b/i.test(text)) return "es";
            if (/\b(digga|brudi|moin|ehre)\b/i.test(text)) return "de";
            return "en";
        }

        const RE_CONS_5 = /[bcdfghjklmnpqrstvwxz]{6,}/i;
        const RE_CONS_6 = /[bcdfghjklmnpqrstvwxz]{7,}/i;
        function looksUnrecognizedOrTypo(word, langHint) {
            if (!word || word.length <= 1) return false;
            if (/\p{L}/u.test(word) && /\d/.test(word)) return true;
            if (/[_.\/\\@#$%^&*=+|~]/.test(word)) return true;
            if (/(\p{L})\1{2,}/iu.test(word)) return true;
            if (/^[a-z]+[A-Z][a-z]+[A-Z]/.test(word)) return true;
            const useSix = (langHint === "pl" || langHint === "cs" || langHint === "sk" || langHint === "hr");
            return (useSix ? RE_CONS_6 : RE_CONS_5).test(word);
        }

        function expandSlangAndMask(text, opts) {
            const { sourceLang, expandSlang, skipUnrecognized, properGrammar } = opts;
            const customSlang = expandSlang ? parseCustomSlang() : Object.create(null);
            const langHint = inferSlangHint(text, sourceLang);
            const placeholders = [];
            const hold = orig => {
                const key = `__X${placeholders.length}__`;
                placeholders.push({ key, orig });
                return key;
            };

            let work = String(text || "");
            work = work.replace(/```[\s\S]*?```|`[^`]+`|https?:\/\/[^\s<>]+|<a?:\w+:\d+>|<@!?\d+>|<#\d+>|<@&\d+>|@(?:everyone|here)|(?<!\w)(?::3+|:\)+|:D+|:\(+|:\/+|<3+|;\)+|\^\^+|T_T|o_O|XD+|xdd+)(?!\w)/gi, m => hold(m));

            let leadPrefix = "";
            const prefixMatch = work.match(/^(!(?:burn|b)(?:\s+\d+[smhd]?)?\s+|;(?:spoiler|sp)\s+)/i);
            if (prefixMatch) {
                leadPrefix = prefixMatch[1];
                work = work.slice(leadPrefix.length);
            }

            if (expandSlang) {
                const srcBase = baseLang(sourceLang);
                for (const item of SLANG_PHRASES) {
                    if ((sourceLang !== "auto" && item.langs.includes(srcBase)) || (sourceLang === "auto" && item.langs.includes(langHint))) {
                        work = work.replace(item.re, m =>
                            /^[A-ZĄĆĘŁŃÓŚŹŻА-ЯЁ]/.test(m)
                                ? item.sub.charAt(0).toUpperCase() + item.sub.slice(1)
                                : item.sub
                        );
                    }
                }
            }

            const scopedDict = SLANG_WORDS[langHint] || Object.create(null);
            const parts = work.split(/(\s+)/);
            for (let i = 0; i < parts.length; i++) {
                const tok = parts[i];
                if (!tok || /^\s+$/.test(tok) || /^__X\d+__$/i.test(tok)) continue;

                const m = /^([^\p{L}\p{N}]*)(.+?)([^\p{L}\p{N}]*)$/u.exec(tok);
                if (!m) continue;
                const [, pre, core, post] = m;
                if (!core || /^__X\d+__$/i.test(core)) continue;
                const lower = core.toLowerCase();

                let replaced = null;
                if (expandSlang) {
                    if (customSlang[lower]) replaced = customSlang[lower];
                    else if (scopedDict[lower]) replaced = scopedDict[lower];
                    else if (SLANG_WORDS.univ[lower]) replaced = SLANG_WORDS.univ[lower];
                    else if (langHint === "en" && SLANG_WORDS.en[lower]) replaced = SLANG_WORDS.en[lower];
                }

                if (!replaced && properGrammar && langHint === "en" && EN_CONTRACTIONS[lower]) {
                    replaced = EN_CONTRACTIONS[lower];
                }

                if (replaced) {
                    const styled = (core[0] && core[0] === core[0].toUpperCase() && core[0] !== core[0].toLowerCase() && core !== core.toUpperCase())
                        ? replaced.charAt(0).toUpperCase() + replaced.slice(1)
                        : replaced;
                    parts[i] = pre + styled + post;
                    continue;
                }

                if (skipUnrecognized && looksUnrecognizedOrTypo(core, langHint)) {
                    parts[i] = pre + hold(core) + post;
                }
            }

            let masked = parts.join("");
            if (properGrammar) {
                masked = masked.replace(/\s{2,}/g, " ").trim();
                masked = masked.replace(/^([^\p{L}_]*)(\p{L})/u, (all, lead, ch) => {
                    if (/^__X\d+__/i.test(masked.slice(lead.length))) return all;
                    return lead + ch.toUpperCase();
                });
            }

            return { leadPrefix, maskedText: masked, placeholders };
        }

        function polishTargetGrammar(text, targetLang) {
            let s = String(text || "").trim();
            if (!s) return s;
            s = s.replace(/\s+([,.!?;:])/g, "$1").replace(/([,.!?;:])([^\s\d,.!?;:'"\])])/g, "$1 $2");
            s = s.replace(/,{2,}/g, ",").replace(/\s{2,}/g, " ").trim();

            if (String(targetLang || "").toLowerCase() === "en") {
                s = s.replace(/\b(i)(?='(?:m|ve|d|ll)\b|\b)/gi, (m, p, off) => {
                    const near = s.slice(Math.max(0, off - 4), off + 4);
                    return /__X\d/i.test(near) ? m : "I";
                });
            }

            s = s.replace(/(^|[.!?]\s+)(__X\d+__\s+)?(\p{L})/gu, (full, sep, tok, ch) => {
                return sep + (tok || "") + ch.toUpperCase();
            });

            if (!/[.!?…]$/.test(s) && !/__X\d+__$/.test(s)) {
                if (/^(?:who|what|where|when|why|how|can|could|would|should|will|did|do|does|are|is|am|have|has|czy|co|kiedy|gdzie|dlaczego|czemu|jak|kto|kim|czym|pouvez|est-ce|pourquoi|comment|quand|qui|que|combien|кто|что|где|когда|почему|зачем|как|ли|ano|sino|saan|kailan|bakit|paano|ilan|magkano|alin|kumusta|kamusta)\b/i.test(s)) {
                    s += "?";
                }
            }
            return s;
        }

        function unmaskText(text, placeholders, leadPrefix) {
            let out = String(text || "");
            for (const { key, orig } of placeholders) {
                const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
                out = out.replace(new RegExp(esc, "gi"), orig);
            }
            return (leadPrefix || "") + out.trim();
        }

        function sendBridgeCmd(payload, timeoutMs) {
            return new Promise(resolve => {
                const reqId = `tr_${++reqSeq}_${Date.now()}`;
                const timer = setTimeout(() => {
                    pending.delete(reqId);
                    resolve({ ok: false, timeout: true });
                }, timeoutMs);
                pending.set(reqId, { resolve, timer });
                try {
                    if (typeof api.command === "function") api.command("bc:translate:" + JSON.stringify(Object.assign({ reqId }, payload)));
                    else console.log("[skycord] cmd:bc:translate:" + JSON.stringify(Object.assign({ reqId }, payload)));
                } catch {
                    clearTimeout(timer);
                    pending.delete(reqId);
                    resolve({ ok: false });
                }
            });
        }

        async function translateDirectFallback(q, sl, tl) {
            const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
            const t = ac ? setTimeout(() => ac.abort(), 1400) : null;
            try {
                const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}&q=${encodeURIComponent(q)}`;
                const res = await fetch(url, { cache: "no-store", signal: ac ? ac.signal : undefined });
                if (!res.ok) return { ok: false };
                const data = await res.json();
                if (Array.isArray(data) && data.length) {
                    if (typeof data[0] === "string") return { ok: true, text: data.join(""), detectedSrc: sl };
                    if (Array.isArray(data[0])) return { ok: true, text: String(data[0][0] || ""), detectedSrc: String(data[0][1] || sl) };
                }
            } catch { }
            finally { if (t) clearTimeout(t); }
            return { ok: false };
        }

        const RE_FOREIGN_DIACRITICS = /[ąćęłńóśźżàâçéèêëîïôùûüÿñáíóúäöüßа-яё\u3040-\u30ff\uac00-\ud7af\u4e00-\u9fff]/i;
        const RE_NON_EN_WORDS = /\b(?:nie|tak|jest|siema|elo|spoko|kurwa|czemu|gdzie|kiedy|teraz|bardzo|bonjour|salut|merci|oui|pourquoi|avec|dans|hola|gracias|porque|bueno|hallo|danke|nicht|aber|bitte|kumusta|kamusta|salamat|talaga|bakit|paano|hindi|ngayon|walang|meron|naman|kasi|sige|ingat|tara|charot|sanaol|awit|omsim|dehins|pwede|sobrang|syempre|mahal)\b/i;
        const RE_EN_WORDS = /\b(?:the|and|for|that|this|with|you|are|have|not|but|from|they|what|your|can|will|was|it's|don't|i'm|cant|dont|yeah|nah|hello|thanks|please|really|going|know|think|want|make|when|where|why|how|who|been|were|would|could|should|about|there|their|here|some|more|very|much|too|get|got|did|does|doing|still|never|always|only|even|need|feel|said|tell|told)\b/gi;
        const RE_PL_WORDS = /\b(?:nie|tak|jest|się|sie|ale|jak|coś|cos|teraz|bardzo|tylko|jeszcze|już|juz|może|moze|wiem|masz|mam|cześć|czesc|siema|elo|spoko|dzieki|dzięki)\b/i;
        const RE_FR_WORDS = /\b(?:je|tu|il|elle|nous|vous|ils|est|sont|pas|que|qui|dans|pour|avec|mais|tout|plus|oui|non|merci|salut|bonjour|mdr|ptdr|tkt)\b/i;
        const RE_ES_WORDS = /\b(?:que|para|con|por|como|pero|todo|esto|esta|hola|gracias|bueno|bien|muy|porque|donde|cuando)\b/i;
        const RE_DE_WORDS = /\b(?:und|der|die|das|ich|nicht|ist|mit|auf|für|aber|auch|noch|wie|was|hallo|danke|nein|bitte)\b/i;
        const RE_TL_WORDS = /\b(?:kumusta|kamusta|musta|salamat|talaga|bakit|paano|saan|kailan|hindi|ngayon|bukas|kahapon|walang|wala|meron|mayroon|ayaw|naman|kasi|tapos|sige|ingat|tara|charot|sanaol|awit|omsim|dehins|pwede|sobrang|syempre|mahal|ako|ikaw|siya|tayo|kami|kayo|sila|dito|diyan|doon|natin|namin|niya|nila)\b/i;

        function looksAlreadyTargetLang(text, tl) {
            const target = baseLang(tl);
            if (!text || !target) return false;
            if (target === "pl") return (/[ąćęłńóśźż]/i.test(text) || RE_PL_WORDS.test(text)) && !/[а-яё\u3040-\u30ff\uac00-\ud7af]/i.test(text);
            if (target === "ru") return /[а-яё]/i.test(text) && !/[a-z]/i.test(text);
            if (target === "ja") return /[\u3040-\u30ff]/.test(text) && !/[a-zа-яё]/i.test(text);
            if (target === "ko") return /[\uac00-\ud7af]/.test(text) && !/[a-zа-яё]/i.test(text);
            if (target === "en") {
                if (RE_FOREIGN_DIACRITICS.test(text) || RE_NON_EN_WORDS.test(text)) return false;
                const hits = text.match(RE_EN_WORDS);
                const wordCount = text.trim().split(/\s+/).length;
                return !!(hits && (hits.length >= 2 || (wordCount <= 3 && hits.length >= 2) || (wordCount <= 2 && hits.length >= 1)));
            }
            if (target === "fr") return (/[àâçéèêëîïôùûüœ]/i.test(text) || RE_FR_WORDS.test(text)) && !/[ąćęłńóśźżа-яё]/i.test(text);
            if (target === "es") return (/[ñ¿¡]/i.test(text) || RE_ES_WORDS.test(text)) && !/[ąćęłńóśźżа-яё]/i.test(text);
            if (target === "de") return (/[äöüß]/i.test(text) || RE_DE_WORDS.test(text)) && !/[ąćęłńóśźżа-яё]/i.test(text);
            if (target === "tl") return RE_TL_WORDS.test(text) && !/[ąćęłńóśźżа-яё\u3040-\u30ff\uac00-\ud7af]/i.test(text);
            return false;
        }

        async function translateText(rawText, overrideSl, overrideTl, opts) {
            const raw = String(rawText || "");
            if (!raw.trim() || /^\s*\/\S+/.test(raw)) return { ok: false, text: raw };

            const isOutgoing = !!(opts && opts.isOutgoing);
            const sl = (overrideSl || SETTINGS.get("sourceLang", "auto") || "auto").trim() || "auto";
            const tl = (overrideTl || resolveOutgoingTarget() || "en").trim() || "en";
            // For outgoing messages, NEVER skip via local regex heuristic (which mis-skips loanwords like "bro"/"ok");
            // let the real translator detect the language when sl === "auto".
            if ((sl !== "auto" && baseLang(sl) === baseLang(tl)) || (!isOutgoing && sl === "auto" && looksAlreadyTargetLang(raw, tl))) {
                return { ok: true, text: raw, detectedSrc: sl === "auto" ? tl : sl, unchanged: true };
            }

            const expandSlang = SETTINGS.get("expandSlang", true) !== false;
            const skipUnrecognized = SETTINGS.get("skipUnrecognized", true) !== false;
            const properGrammar = SETTINGS.get("properGrammar", true) !== false;
            const cacheKey = `${sl}|${tl}|${expandSlang ? 1 : 0}|${skipUnrecognized ? 1 : 0}|${properGrammar ? 1 : 0}|${raw}`;
            if (cache.has(cacheKey)) {
                return cache.get(cacheKey);
            }

            const prep = expandSlangAndMask(raw, {
                sourceLang: sl,
                expandSlang,
                skipUnrecognized,
                properGrammar
            });

            const strippedOnlyPlaceholders = prep.maskedText.replace(/__X\d+__/gi, "").replace(/[^\p{L}]/gu, "").trim();
            if (!strippedOnlyPlaceholders) {
                return { ok: true, text: raw, detectedSrc: sl, unchanged: true };
            }

            const bridgeTimeout = isOutgoing ? 5000 : 4000;
            const attemptTranslate = async (useSpellMask) => {
                const retryBridge = bridgeAlive !== false || (Date.now() - lastBridgeFailAt > 10000);
                if (!retryBridge) {
                    const direct = await translateDirectFallback(prep.maskedText, sl, tl);
                    if (!direct.ok && !warnedRestart) {
                        warnedRestart = true;
                        notify("Auto-Translator: Quit Discord from tray & reopen once to activate", "#f0b232");
                    }
                    return direct;
                }
                let r = await sendBridgeCmd({ q: prep.maskedText, sl, tl, skipMisspelled: useSpellMask }, bridgeTimeout);
                if (r.ok) {
                    if (bridgeAlive !== true) { bridgeAlive = true; updatePopoverBridgeUI(); }
                    return r;
                }
                if (r.timeout) {
                    const direct = await translateDirectFallback(prep.maskedText, sl, tl);
                    if (direct.ok) return direct;
                    // Only mark bridge dead if a lightweight ping also fails
                    if (bridgeAlive === null) probeBridge();
                }
                return r;
            };

            // Never pass skipMisspelled=true to the bridge: Google's spell-tag masking turns common typos & shorthand
            // (e.g. "ur" -> "your") into untranslated placeholders ("ur na wika"). Real non-words/handles are already
            // protected locally in expandSlangAndMask() above.
            let res = await attemptTranslate(false);
            if ((!res || !res.ok) && isOutgoing) {
                res = await attemptTranslate(false);
            }

            if (!res || !res.ok || !res.text) {
                return { ok: false, text: raw };
            }

            const detected = String(res.detectedSrc || sl).toLowerCase();
            if (baseLang(detected) === baseLang(tl)) {
                return { ok: true, text: raw, detectedSrc: detected, unchanged: true };
            }

            let finalOut = res.text;
            if (properGrammar) {
                finalOut = polishTargetGrammar(finalOut, tl);
            }
            finalOut = unmaskText(finalOut, prep.placeholders, prep.leadPrefix);
            const result = { ok: true, text: finalOut || raw, detectedSrc: detected };

            if (cache.size >= MAX_CACHE) {
                cache.delete(cache.keys().next().value);
            }
            cache.set(cacheKey, result);
            return result;
        }

        function probeBridge() {
            return sendBridgeCmd({ ping: true }, 1200).then(r => {
                if (r && r.pong) bridgeAlive = true;
                else { bridgeAlive = false; lastBridgeFailAt = Date.now(); }
                updatePopoverBridgeUI();
                return bridgeAlive;
            });
        }

        function updatePopoverBridgeUI() {
            if (!popover) return;
            const warn = popover.querySelector("#bc-at-warn");
            const foot = popover.querySelector("#bc-at-foot-st");
            if (warn) warn.classList.toggle("hidden", bridgeAlive !== false);
            if (foot) foot.textContent = bridgeAlive === true ? "Connected" : (bridgeAlive === false ? "Restart Discord required" : "Connecting...");
        }

        // ---------- Optimized Inline Translation (Incoming + Optional Own) + Flux DM-Switch Tracking ----------
        function wantAnyInline() {
            if (!SETTINGS.get("enabled", false)) return false;
            return (SETTINGS.get("translateIncoming", true) !== false) || !!SETTINGS.get("translateOwn", false);
        }

        function syncIncomingBodyAttr() {
            const on = !!SETTINGS.get("enabled", false);
            const inActive = on && (SETTINGS.get("translateIncoming", true) !== false);
            const ownActive = on && !!SETTINGS.get("translateOwn", false);
            const hasIn = document.body.getAttribute("data-bc-at-in") === "1";
            if (inActive && !hasIn) document.body.setAttribute("data-bc-at-in", "1");
            else if (!inActive && hasIn) document.body.removeAttribute("data-bc-at-in");
            const hasOwn = document.body.getAttribute("data-bc-at-own") === "1";
            if (ownActive && !hasOwn) document.body.setAttribute("data-bc-at-own", "1");
            else if (!ownActive && hasOwn) document.body.removeAttribute("data-bc-at-own");
        }

        function saveTranslation(key, val) {
            if (savedTranslations.size >= MAX_SAVED_TRANSLATIONS) {
                savedTranslations.delete(savedTranslations.keys().next().value);
            }
            savedTranslations.set(key, val);
            clearTimeout(saveFlushTimer);
            saveFlushTimer = setTimeout(() => {
                try {
                    const entries = [...savedTranslations.entries()].slice(-300);
                    sessionStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(entries));
                } catch { }
            }, 800);
        }

        function textSig(s) {
            const t = String(s || "").trim();
            return t.length + ":" + t.slice(0, 20);
        }

        function pruneDisconnectedQueue() {
            for (let i = inQueue.length - 1; i >= 0; i--) {
                const j = inQueue[i];
                if (!j.contentEl || !j.contentEl.isConnected) {
                    queuedKeys.delete(j.key);
                    inQueue.splice(i, 1);
                }
            }
        }

        function pumpInQueue() {
            if (!wantAnyInline()) {
                inQueue.length = 0;
                queuedKeys.clear();
                return;
            }
            // Give outgoing message translations priority so sending never lags or competes for rate limits
            if (outgoingInFlight > 0) return;
            while (activeIn < MAX_ACTIVE_IN && inQueue.length) {
                const job = inQueue.shift();
                queuedKeys.delete(job.key);
                if (!job.contentEl || !job.contentEl.isConnected) continue;
                activeIn++;
                translateText(job.text, "auto", job.targetLang, { isOutgoing: false }).then(res => {
                    if (!res || !res.ok) return; // Keep eligible for retry on transient errors
                    // Feed detected incoming peer language straight into Auto-Detect with 0 extra network calls
                    if (!job.isMine && job.cid && res.detectedSrc && res.detectedSrc !== "auto") {
                        recordPeerLang(job.cid, res.detectedSrc, true);
                    }
                    if (res.unchanged || !res.text || res.text.trim().toLowerCase() === job.text.trim().toLowerCase()) {
                        saveTranslation(job.key, null);
                        return;
                    }
                    const srcBadge = res.detectedSrc && res.detectedSrc !== "auto" ? `${shortCode(res.detectedSrc)} \u00b7 ` : "";
                    const outStr = srcBadge + res.text;
                    saveTranslation(job.key, outStr);
                    if (job.contentEl && job.contentEl.isConnected) {
                        job.contentEl.setAttribute(job.isMine ? "data-bc-tr-own" : "data-bc-tr", outStr);
                    }
                }).catch(() => { }).finally(() => {
                    activeIn = Math.max(0, activeIn - 1);
                    if (inQueue.length && outgoingInFlight === 0) pumpInQueue();
                });
            }
        }

        function handleMessageNode(li, prioritize) {
            if (!li || !li.id) return;
            const m = /^chat-messages-(\d+)-(\d+)$/.exec(li.id);
            if (!m) return;
            const cid = m[1], mid = m[2];
            const contentEl = li.querySelector('[id^="message-content-"]');
            if (!contentEl) return;

            const myId = getMyUserId();
            if (!myId) return; // Wait until UserStore / AuthenticationStore loads

            const MS = api.stores && api.stores.get && api.stores.get("MessageStore");
            let msgText = "";
            let authorId = "";
            let isBot = false;
            let skipMsg = false;
            let hasStored = false;
            try {
                const stored = MS && MS.getMessage && MS.getMessage(cid, mid);
                if (stored) {
                    hasStored = true;
                    authorId = stored.author && stored.author.id ? String(stored.author.id) : "";
                    isBot = !!(stored.author && stored.author.bot);
                    if ((stored.type !== 0 && stored.type !== 19) || typeof stored.content !== "string" || !stored.content.trim()) {
                        skipMsg = true;
                    } else {
                        msgText = stored.content;
                    }
                }
            } catch { }

            if (skipMsg) return;
            // If MessageStore is available but hasn't hydrated this message yet, wait rather than misclassifying own vs incoming
            if (MS && typeof MS.getMessage === "function" && !hasStored) return;

            const isMine = !!(myId && authorId && authorId === myId);
            const wantIn = SETTINGS.get("translateIncoming", true) !== false;
            const wantOwn = !!SETTINGS.get("translateOwn", false);
            if (isMine && !wantOwn) return;
            if (!isMine && !wantIn) return;

            if (!msgText) {
                if (li.querySelector('[class*="systemMessage_"], [class*="iconContainer_"]')) return;
                msgText = (contentEl.textContent || "").trim();
            }
            if (!msgText || msgText.length < 2 || msgText.length > 1200) return;

            const targetLang = isMine ? resolveOwnTarget() : resolveIncomingTarget();
            const attrName = isMine ? "data-bc-tr-own" : "data-bc-tr";
            const key = `${mid}:${isMine ? "own" : "in"}:${targetLang}:${textSig(msgText)}`;

            // Instant synchronous apply if this exact message text was already translated/checked
            if (savedTranslations.has(key)) {
                const saved = savedTranslations.get(key);
                if (saved && contentEl.getAttribute(attrName) !== saved) {
                    contentEl.setAttribute(attrName, saved);
                }
                return;
            }

            if (queuedKeys.has(key)) return;

            if (looksAlreadyTargetLang(msgText, targetLang)) {
                saveTranslation(key, null);
                if (!isMine && !isBot && msgText.trim().split(/\s+/).length >= 2) {
                    recordPeerLang(cid, targetLang, true);
                }
                return;
            }

            queuedKeys.add(key);
            const job = { key, cid, mid, isMine, contentEl, text: msgText, targetLang };
            if (prioritize) inQueue.unshift(job);
            else inQueue.push(job);
            if (inQueue.length > MAX_SCAN_MESSAGES + 12) {
                const dropped = inQueue.pop();
                if (dropped) queuedKeys.delete(dropped.key);
            }
        }

        function scanLast20() {
            syncIncomingBodyAttr();
            if (!wantAnyInline()) return;
            const list = observedList && observedList.isConnected
                ? observedList
                : document.querySelector('[data-list-id="chat-messages"]');
            const nodes = list
                ? [...list.children].filter(el => el.id && el.id.startsWith("chat-messages-"))
                : [...document.querySelectorAll('li[id^="chat-messages-"]')];
            if (!nodes.length) return;

            // Translate visible viewport messages + latest messages so scrolling up also catches up cleanly
            const vh = window.innerHeight || 900;
            const picked = [];
            const seenSet = new Set();
            for (let i = nodes.length - 1; i >= 0 && picked.length < MAX_SCAN_MESSAGES; i--) {
                const el = nodes[i];
                const r = el.getBoundingClientRect();
                if (r.bottom >= -150 && r.top <= vh + 150) {
                    picked.push(el);
                    seenSet.add(el);
                }
            }
            for (let i = nodes.length - 1; i >= Math.max(0, nodes.length - MAX_SCAN_MESSAGES) && picked.length < MAX_SCAN_MESSAGES; i--) {
                if (!seenSet.has(nodes[i])) picked.push(nodes[i]);
            }
            for (const el of picked) {
                handleMessageNode(el, false);
            }
            pumpInQueue();
        }

        const onScrollerScroll = () => {
            if (!wantAnyInline()) return;
            clearTimeout(scrollScanTimer);
            scrollScanTimer = setTimeout(scanLast20, 220);
        };

        function attachListObserver(force) {
            if (!wantAnyInline()) {
                if (listObserver) { listObserver.disconnect(); listObserver = null; observedList = null; }
                if (observedScroller) { observedScroller.removeEventListener("scroll", onScrollerScroll); observedScroller = null; }
                return;
            }
            const listEl = document.querySelector('[data-list-id="chat-messages"]') ||
                (() => { const li = document.querySelector('li[id^="chat-messages-"]'); return li && li.parentElement; })();
            if (!listEl || !listEl.isConnected) return;
            if (!force && observedList === listEl && listObserver) return;

            if (listObserver) listObserver.disconnect();
            observedList = listEl;
            const sc = listEl.closest('[class*="scroller_"], [class*="scrollerBase_"]');
            if (sc !== observedScroller) {
                if (observedScroller) observedScroller.removeEventListener("scroll", onScrollerScroll);
                observedScroller = sc;
                if (observedScroller) observedScroller.addEventListener("scroll", onScrollerScroll, { passive: true });
            }
            listObserver = new MutationObserver(mutations => {
                if (!wantAnyInline()) return;
                let queuedAny = false;
                for (const mut of mutations) {
                    for (const node of mut.addedNodes) {
                        if (!node || node.nodeType !== 1) continue;
                        if (node.tagName === "LI" && node.id && node.id.startsWith("chat-messages-")) {
                            handleMessageNode(node, true);
                            queuedAny = true;
                        } else if (node.querySelectorAll) {
                            const nested = node.querySelectorAll('li[id^="chat-messages-"]');
                            for (const li of nested) { handleMessageNode(li, true); queuedAny = true; }
                        }
                    }
                }
                if (queuedAny) pumpInQueue();
            });
            listObserver.observe(listEl, { childList: true });
            scanLast20();
        }

        function retranslateVisibleIncoming(scope) {
            const doIn = !scope || scope === "all" || scope === "in";
            const doOwn = !scope || scope === "all" || scope === "own";
            if (doIn) {
                for (const el of document.querySelectorAll('[id^="message-content-"][data-bc-tr]')) el.removeAttribute("data-bc-tr");
            }
            if (doOwn) {
                for (const el of document.querySelectorAll('[id^="message-content-"][data-bc-tr-own]')) el.removeAttribute("data-bc-tr-own");
            }
            inQueue.length = 0;
            queuedKeys.clear();
            if (!scope || scope === "all") {
                savedTranslations.clear();
                try { sessionStorage.removeItem(SAVE_STORAGE_KEY); } catch { }
            } else {
                const tag = ":" + scope + ":";
                for (const k of [...savedTranslations.keys()]) {
                    if (k.includes(tag)) savedTranslations.delete(k);
                }
            }
            attachListObserver(false);
            scanLast20();
        }

        function onChannelChanged(newCid) {
            const cid = String(newCid || getCurrentChannelId() || "");
            if (cid) lastChannelId = cid;
            pruneDisconnectedQueue();
            paintChatBtn();
            syncPopoverAutoUI();
            if (SETTINGS.get("enabled", false)) {
                // Staggered scans handle Discord's async React hydration when switching DMs
                addTimer(() => { attachListObserver(false); scanLast20(); }, 70);
                addTimer(() => { attachListObserver(false); scanLast20(); }, 320);
                addTimer(() => { scanLast20(); }, 900);
                if (SETTINGS.get("autoMatchPeer", false) && cid) {
                    addTimer(() => { detectChannelPeerLang(cid, false, false); }, 180);
                }
            }
        }

        // Subscribe to Flux events (retrying via runDomPass if Discord's Flux dispatcher wasn't ready on cold boot)
        let fluxWired = false;
        function ensureFluxWired() {
            if (fluxWired) return true;
            try {
                if (!api.flux || typeof api.flux.subscribe !== "function") return false;
                const ok1 = api.flux.subscribe("CHANNEL_SELECT", payload => {
                    onChannelChanged(payload && payload.channelId);
                });
                if (!ok1) return false;
                api.flux.subscribe("LOAD_MESSAGES_SUCCESS", payload => {
                    const cid = payload && payload.channelId ? String(payload.channelId) : "";
                    if (!cid || cid !== getCurrentChannelId()) return;
                    if (SETTINGS.get("enabled", false)) {
                        addTimer(() => { attachListObserver(false); scanLast20(); }, 80);
                        if (SETTINGS.get("autoMatchPeer", false)) {
                            addTimer(() => { detectChannelPeerLang(cid, false, false); }, 160);
                        }
                    }
                });
                api.flux.subscribe("MESSAGE_CREATE", payload => {
                    if (!SETTINGS.get("enabled", false)) return;
                    const msg = payload && payload.message;
                    if (!msg || !msg.id || !msg.channel_id) return;
                    const cid = String(msg.channel_id);
                    const curCid = getCurrentChannelId();
                    if (cid !== curCid) return;
                    const myId = getMyUserId();
                    const aid = msg.author && msg.author.id ? String(msg.author.id) : "";
                    const isMine = !!(myId && aid && aid === myId);
                    if (!isMine && !(msg.author && msg.author.bot) && SETTINGS.get("autoMatchPeer", false) && typeof msg.content === "string") {
                        const clean = stripNonText(msg.content);
                        if (clean.length >= 2 && /\p{L}{2,}/u.test(clean)) {
                            const dp = detectLanguageOfText(clean)
                                .then(lang => (lang ? recordPeerLang(cid, lang, false) : null))
                                .finally(() => { if (peerDetectPending.get(cid) === dp) peerDetectPending.delete(cid); });
                            peerDetectPending.set(cid, dp);
                        }
                    }
                    if (wantAnyInline()) {
                        const tryHandle = () => {
                            const li = document.getElementById(`chat-messages-${cid}-${msg.id}`);
                            if (li) { handleMessageNode(li, true); pumpInQueue(); return true; }
                            return false;
                        };
                        addTimer(() => { if (!tryHandle()) addTimer(tryHandle, 240); }, 45);
                    }
                });
                api.flux.subscribe("MESSAGE_UPDATE", payload => {
                    if (!wantAnyInline()) return;
                    const msg = payload && payload.message;
                    if (!msg || !msg.id || !msg.channel_id) return;
                    const prefix = `${msg.id}:`;
                    for (const k of [...savedTranslations.keys()]) {
                        if (k.startsWith(prefix)) savedTranslations.delete(k);
                    }
                    for (const k of [...queuedKeys]) {
                        if (k.startsWith(prefix)) queuedKeys.delete(k);
                    }
                    const li = document.getElementById(`chat-messages-${msg.channel_id}-${msg.id}`);
                    if (li) {
                        const c = li.querySelector('[id^="message-content-"]');
                        if (c) { c.removeAttribute("data-bc-tr"); c.removeAttribute("data-bc-tr-own"); }
                        handleMessageNode(li, true);
                        pumpInQueue();
                    }
                });
                fluxWired = true;
                return true;
            } catch {
                return false;
            }
        }
        ensureFluxWired();

        probeBridge();

        api.on(window, "skycord-translate-res", ev => {
            const d = ev && ev.detail;
            if (!d || !d.reqId) return;
            if (d.pong) {
                bridgeAlive = true;
                updatePopoverBridgeUI();
            }
            const entry = pending.get(d.reqId);
            if (!entry) return;
            clearTimeout(entry.timer);
            pending.delete(d.reqId);
            entry.resolve(d);
        });

        // Outgoing send hook: prioritizes outgoing translation and awaits Auto-Detect if switching DMs quickly
        api.messages.onSend((msg, ctx) => {
            if (!SETTINGS.get("enabled", false)) return;
            const cid = ctx && ctx.channelId ? String(ctx.channelId) : getCurrentChannelId();

            // Even if outgoing translation is OFF, if "See My Messages Translated" is ON, schedule post-send translation
            if (SETTINGS.get("translateOwn", false) && ctx && typeof ctx.onSent === "function") {
                ctx.onSent(sentMsg => {
                    if (!sentMsg || !sentMsg.id) return;
                    const scid = String(sentMsg.channel_id || cid || getCurrentChannelId());
                    const tryOwn = () => {
                        const li = document.getElementById(`chat-messages-${scid}-${sentMsg.id}`);
                        if (li) { handleMessageNode(li, true); pumpInQueue(); return true; }
                        return false;
                    };
                    addTimer(() => { if (!tryOwn()) addTimer(tryOwn, 320); }, 90);
                });
            }

            if (SETTINGS.get("translateOutgoing", true) === false) return;
            if (!msg || typeof msg.content !== "string" || !msg.content.trim()) return;

            outgoingInFlight++;
            return (async () => {
                try {
                    let targetTl = resolveOutgoingTarget(cid);
                    // If Auto-Detect is ON, wait for any in-flight detection or run detection immediately for fresh DMs
                    if (SETTINGS.get("autoMatchPeer", false) && cid) {
                        if (peerDetectPending.has(cid)) {
                            const fresh = await peerDetectPending.get(cid);
                            if (fresh) targetTl = fresh;
                        } else if (!channelPeerLang.get(cid)) {
                            const detected = await detectChannelPeerLang(cid, false, false);
                            if (detected) targetTl = detected;
                        }
                    }
                    const out = await translateText(msg.content, undefined, targetTl, { isOutgoing: true });
                    if (out && out.ok && out.text && out.text !== msg.content) {
                        msg.content = out.text;
                    }
                    return msg;
                } finally {
                    outgoingInFlight = Math.max(0, outgoingInFlight - 1);
                    if (outgoingInFlight === 0 && inQueue.length) pumpInQueue();
                }
            })();
        }, 5);

        // ---------- High-Contrast Clean Styles ----------
        api.addStyle(`
            @keyframes bcAtPopIn{
                from{opacity:0;transform:translateY(5px) scale(.985)}
                to{opacity:1;transform:translateY(0) scale(1)}
            }
            body[data-bc-at-in="1"] [id^="message-content-"][data-bc-tr]::after,
            body[data-bc-at-own="1"] [id^="message-content-"][data-bc-tr-own]::after{
                content:attr(data-bc-tr);
                display:block;
                margin-top:3px;
                padding:3px 4px 1px 23px;
                width:fit-content;
                max-width:100%;
                font-size:0.85em;
                line-height:1.38;
                font-weight:500;
                color:color-mix(in srgb,var(--sky-ac,#9dbfea) 35%,#c4ccd9);
                background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='22' viewBox='0 0 18 22' fill='none'%3E%3Cpath d='M6 0V9Q6 14 11 14H17' stroke='rgba(255,255,255,0.34)' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E");
                background-repeat:no-repeat;
                background-position:2px 0;
                background-size:18px 22px;
                white-space:pre-wrap;
                word-break:break-word;
                transition:color .12s ease;
            }
            body[data-bc-at-own="1"] [id^="message-content-"][data-bc-tr-own]::after{
                content:attr(data-bc-tr-own);
                color:color-mix(in srgb,#4ade80 35%,#c4ccd9);
                background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='18' height='22' viewBox='0 0 18 22' fill='none'%3E%3Cpath d='M6 0V9Q6 14 11 14H17' stroke='rgba(74,222,128,0.45)' stroke-width='1.8' stroke-linecap='round'/%3E%3C/svg%3E");
            }
            body[data-bc-at-in="1"] li[id^="chat-messages-"]:hover [id^="message-content-"][data-bc-tr]::after{
                color:color-mix(in srgb,var(--sky-ac,#9dbfea) 55%,#eef2f7);
            }
            body[data-bc-at-own="1"] li[id^="chat-messages-"]:hover [id^="message-content-"][data-bc-tr-own]::after{
                color:color-mix(in srgb,#4ade80 58%,#eef2f7);
            }

            .bc-at-chatbtn{
                all:unset;box-sizing:border-box;
                display:inline-flex;align-items:center;justify-content:center;align-self:center;
                width:32px;height:32px;margin:0;padding:0;border-radius:8px;
                cursor:pointer;flex:none;position:relative;vertical-align:middle;
                color:var(--interactive-normal,#b5bac1);
                transition:background .15s ease,color .15s ease,transform .1s ease;
            }
            .bc-at-chatbtn:hover{background:var(--background-modifier-hover,rgba(255,255,255,.08));color:var(--interactive-hover,#dbdee1)}
            .bc-at-chatbtn:active{transform:scale(.94)}
            .bc-at-chatbtn.on{color:#4ade80;background:rgba(74,222,128,.14)}
            .bc-at-chatbtn.on:hover{background:rgba(74,222,128,.22)}
            .bc-at-chatbtn svg{width:20px;height:20px;display:block;pointer-events:none}
            .bc-at-dot{
                position:absolute;top:5px;right:5px;width:5px;height:5px;border-radius:50%;
                background:#4ade80;box-shadow:0 0 6px #4ade80;display:none;pointer-events:none;
            }
            .bc-at-chatbtn.on .bc-at-dot{display:block}

            #bc-at-popover{
                position:fixed;z-index:100002;width:336px;max-width:calc(100vw - 24px);
                background:var(--sky-card,#0e1015);color:#e8ecf2;
                border:1px solid rgba(255,255,255,.1);border-radius:14px;
                box-shadow:0 16px 46px rgba(0,0,0,.72);
                font-family:var(--font-primary,"Inter",sans-serif);font-size:12.5px;
                overflow:hidden;user-select:none;
                animation:bcAtPopIn .14s cubic-bezier(.16,1,.3,1);
            }
            #bc-at-popover *{box-sizing:border-box}
            .bc-at-head{
                display:flex;align-items:center;justify-content:space-between;gap:10px;
                padding:11px 14px;border-bottom:1px solid rgba(255,255,255,.07);
                background:rgba(255,255,255,.02);
            }
            .bc-at-head-l{display:flex;align-items:center;gap:8px;min-width:0}
            .bc-at-title{font-size:13px;font-weight:700;color:#eef2f7}
            .bc-at-pairtag{
                font-size:10px;font-weight:700;letter-spacing:.04em;
                padding:2px 7px;border-radius:999px;
                background:rgba(255,255,255,.08);color:#cfd7e5;
            }
            .bc-at-power{
                border:none;border-radius:999px;padding:4px 12px;
                font-size:11px;font-weight:800;letter-spacing:.04em;cursor:pointer;
                background:#232836;color:#9aa4b5;
                transition:background .14s ease,color .14s ease,transform .1s ease;
            }
            .bc-at-power:active{transform:scale(.95)}
            .bc-at-power.on{background:#22c55e;color:#06140b;box-shadow:0 0 12px rgba(34,197,94,.4)}

            .bc-at-warn{
                padding:8px 14px;font-size:11px;font-weight:600;line-height:1.35;
                background:rgba(240,178,50,.14);color:#ffd479;
                border-bottom:1px solid rgba(240,178,50,.28);
            }
            .bc-at-warn.hidden{display:none}

            .bc-at-body{padding:11px 14px;display:flex;flex-direction:column;gap:9px;max-height:74vh;overflow-y:auto}
            .bc-at-pair{
                display:grid;grid-template-columns:1fr 30px 1fr;gap:6px;align-items:center;
                padding:5px;border-radius:10px;background:#141720;border:1px solid rgba(255,255,255,.07);
            }
            .bc-at-sel{
                width:100%;height:30px;padding:0 6px;border-radius:7px;font-size:12px;font-weight:600;
                background:transparent;color:#eef2f7;border:none;outline:none;cursor:pointer;
                text-overflow:ellipsis;
            }
            .bc-at-sel option{background:#12151e;color:#e8ecf2}
            .bc-at-swap{
                width:28px;height:28px;border-radius:8px;border:1px solid rgba(255,255,255,.09);
                background:rgba(255,255,255,.05);color:#dce2ee;cursor:pointer;font-size:13px;
                display:inline-flex;align-items:center;justify-content:center;
                transition:background .12s ease,transform .15s ease;
            }
            .bc-at-swap:hover{background:rgba(255,255,255,.12)}
            .bc-at-swap:active{transform:rotate(180deg)}
            .bc-at-chips{display:flex;flex-wrap:wrap;gap:5px}
            .bc-at-chip{
                flex:1 1 auto;text-align:center;
                padding:4px 7px;border-radius:7px;font-size:10.5px;font-weight:700;cursor:pointer;
                background:#141720;color:#9aa4b5;border:1px solid rgba(255,255,255,.07);
            }
            .bc-at-chip:hover{color:#fff;border-color:rgba(255,255,255,.2)}
            .bc-at-chip.active{color:#4ade80;border-color:rgba(74,222,128,.55);background:rgba(74,222,128,.12)}
            .bc-at-qbar{display:grid;grid-template-columns:1fr 1fr;gap:6px}
            .bc-at-qbtn{
                display:flex;align-items:center;justify-content:center;gap:6px;
                height:30px;padding:0 9px;border-radius:8px;cursor:pointer;
                font-size:11px;font-weight:700;letter-spacing:.01em;
                background:#141720;color:#b8c1d1;border:1px solid rgba(255,255,255,.09);
                transition:background .14s ease,border-color .14s ease,color .14s ease;
                white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
            }
            .bc-at-qbtn:hover{background:#1b202e;color:#fff;border-color:rgba(255,255,255,.2)}
            .bc-at-qbtn.on{background:rgba(74,222,128,.16);color:#6ee7a0;border-color:rgba(74,222,128,.55)}
            .bc-at-qbtn.on-blue{background:rgba(126,182,255,.16);color:#9fd0ff;border-color:rgba(126,182,255,.55)}

            .bc-at-list{display:flex;flex-direction:column;gap:5px}
            .bc-at-row{
                display:flex;align-items:center;justify-content:space-between;gap:10px;
                padding:7px 10px;border-radius:9px;background:#141720;border:1px solid rgba(255,255,255,.05);
                cursor:pointer;transition:background .12s ease;
            }
            .bc-at-row:hover{background:#191d28}
            .bc-at-row-t{font-size:12px;font-weight:600;color:#e8ecf2}
            .bc-at-row-s{font-size:10.5px;color:#8a94a6;margin-top:1px}
            .bc-at-sw{
                position:relative;width:34px;height:18px;border-radius:999px;flex:none;
                background:#232836;border:1px solid rgba(255,255,255,.08);
                transition:background .15s ease,border-color .15s ease;cursor:pointer;
            }
            .bc-at-sw::after{
                content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;
                background:#7f8899;transition:transform .15s ease,background .15s ease;
            }
            .bc-at-sw.on{background:#1f9d55;border-color:#22c55e}
            .bc-at-sw.on::after{transform:translateX(16px);background:#ffffff}

            .bc-at-subsel-wrap{
                display:flex;align-items:center;justify-content:space-between;gap:8px;
                padding:7px 10px;border-radius:9px;background:#12151d;border:1px solid rgba(255,255,255,.06);
            }
            .bc-at-subsel{
                flex:1;min-width:0;height:26px;padding:0 6px;border-radius:6px;font-size:11.5px;font-weight:600;
                background:#0b0d12;color:#e8ecf2;border:1px solid rgba(255,255,255,.09);outline:none;cursor:pointer;
            }

            .bc-at-extra-btn{
                width:100%;display:flex;align-items:center;justify-content:space-between;
                padding:7px 10px;border-radius:9px;background:#12151d;border:1px solid rgba(255,255,255,.06);
                color:#9aa4b5;font-size:11.5px;font-weight:600;cursor:pointer;
            }
            .bc-at-extra-btn:hover{color:#e8ecf2}
            .bc-at-extra{display:flex;flex-direction:column;gap:8px;padding:9px 10px;border-radius:9px;background:#11141c;border:1px solid rgba(255,255,255,.05)}
            .bc-at-extra.hidden{display:none}
            .bc-at-test{display:flex;gap:6px}
            .bc-at-test input{
                flex:1;min-width:0;height:28px;padding:0 8px;border-radius:7px;font-size:11.5px;
                background:#0b0d12;color:#e8ecf2;border:1px solid rgba(255,255,255,.09);outline:none;user-select:text;
            }
            .bc-at-test button{
                height:28px;padding:0 10px;border-radius:7px;border:none;cursor:pointer;
                font-size:11px;font-weight:700;background:#22c55e;color:#06140b;
            }
            .bc-at-out{
                font-size:11px;line-height:1.35;padding:6px 8px;border-radius:7px;
                background:#0b0d12;border:1px solid rgba(255,255,255,.07);color:#d7dfec;user-select:text;
                word-break:break-word;
            }
            .bc-at-ta{
                width:100%;padding:7px 8px;border-radius:7px;font-size:11px;font-family:monospace;
                background:#0b0d12;color:#e8ecf2;border:1px solid rgba(255,255,255,.09);
                outline:none;resize:vertical;user-select:text;
            }
            .bc-at-foot{
                display:flex;justify-content:space-between;align-items:center;gap:8px;
                padding:8px 14px;border-top:1px solid rgba(255,255,255,.06);
                background:rgba(255,255,255,.012);font-size:10.5px;color:#8690a2;
            }
        `);

        function translateIcon() {
            const ns = "http://www.w3.org/2000/svg";
            const svg = document.createElementNS(ns, "svg");
            svg.setAttribute("viewBox", "0 0 24 24");
            svg.setAttribute("fill", "none");
            svg.setAttribute("stroke", "currentColor");
            svg.setAttribute("stroke-width", "1.9");
            svg.setAttribute("stroke-linecap", "round");
            svg.setAttribute("stroke-linejoin", "round");
            for (const d of ["m5 8 6 6", "m4 14 6-6 2-3", "M2 5h12", "M7 2h1", "m22 22-5-10-5 10", "M14 18h6"]) {
                const p = document.createElementNS(ns, "path");
                p.setAttribute("d", d);
                svg.appendChild(p);
            }
            return svg;
        }

        function paintChatBtn() {
            if (!chatBtn) return;
            const on = !!SETTINGS.get("enabled", false);
            const sl = SETTINGS.get("sourceLang", "auto");
            const cid = getCurrentChannelId();
            const tl = resolveOutgoingTarget(cid);
            const autoOn = !!SETTINGS.get("autoMatchPeer", false);
            const inTl = resolveIncomingTarget();
            const ownOn = !!SETTINGS.get("translateOwn", false);
            const ownTl = resolveOwnTarget();
            chatBtn.classList.toggle("on", on);
            chatBtn.title = `Auto-Translator: ${on ? "ON" : "OFF"} (Send: ${langName(sl)} \u2192 ${langName(tl)}${autoOn ? " [Auto-Detect]" : ""} | Read: ${langName(inTl)}${ownOn ? " | Mine: " + langName(ownTl) : ""})\nLeft-click: Turn ${on ? "OFF" : "ON"} | Right-click: Options`;
        }

        let popoverSyncAutoFn = null;
        function syncPopoverAutoUI() {
            if (popover && typeof popoverSyncAutoFn === "function") popoverSyncAutoFn();
        }

        function setEnabled(next) {
            SETTINGS.set("enabled", !!next);
            paintChatBtn();
            syncIncomingBodyAttr();
            if (next) {
                attachListObserver(false);
                scanLast20();
                if (SETTINGS.get("autoMatchPeer", false)) {
                    const cid = getCurrentChannelId();
                    if (cid) detectChannelPeerLang(cid, false, false);
                }
            } else {
                if (listObserver) { listObserver.disconnect(); listObserver = null; observedList = null; }
                if (observedScroller) { observedScroller.removeEventListener("scroll", onScrollerScroll); observedScroller = null; }
            }
        }

        function saveRecentPair(sl, tl) {
            const pair = `${sl}|${tl}`;
            const cur = Array.isArray(SETTINGS.get("recentPairs", null))
                ? SETTINGS.get("recentPairs", [])
                : DEFAULT_PRESETS.map(([a, b]) => `${a}|${b}`);
            SETTINGS.set("recentPairs", [pair, ...cur.filter(p => p !== pair)].slice(0, 5));
        }

        function closePopover() {
            for (const el of document.querySelectorAll("#bc-at-popover")) el.remove();
            popover = null;
            popoverSyncAutoFn = null;
        }

        function fillSelect(sel, list, selected) {
            if (sel && typeof sel.setOptions === "function") {
                sel.setOptions(list, selected);
                return;
            }
            sel.textContent = "";
            for (const [code, label] of list) {
                const opt = document.createElement("option");
                opt.value = code;
                opt.textContent = label;
                if (code === "-") opt.disabled = true;
                else if (code === selected) opt.selected = true;
                sel.appendChild(opt);
            }
            if (!sel.value) sel.value = selected;
        }

        function openPopover(anchor) {
            if (popover) { closePopover(); return; }
            closePopover();
            probeBridge();

            popover = document.createElement("div");
            popover.id = "bc-at-popover";

            const slInit = SETTINGS.get("sourceLang", "auto");
            const curCid = getCurrentChannelId();
            const tlInit = resolveOutgoingTarget(curCid);
            const inInit = SETTINGS.get("incomingTarget", "smart");
            const ownInit = SETTINGS.get("ownTarget", "smart");
            const autoInit = !!SETTINGS.get("autoMatchPeer", false);
            const ownOnInit = !!SETTINGS.get("translateOwn", false);
            const isOn = !!SETTINGS.get("enabled", false);

            popover.innerHTML = `
                <div class="bc-at-head">
                    <div class="bc-at-head-l">
                        <span class="bc-at-title">Auto-Translator</span>
                        <span class="bc-at-pairtag" id="bc-at-pairtag">${shortCode(slInit)} \u2192 ${shortCode(tlInit)}${autoInit ? " \u00b7 AUTO" : ""}</span>
                    </div>
                    <button type="button" class="bc-at-power${isOn ? " on" : ""}" id="bc-at-toggle">${isOn ? "ON" : "OFF"}</button>
                </div>
                <div class="bc-at-warn${bridgeAlive === false ? "" : " hidden"}" id="bc-at-warn">
                    Quit Discord from the system tray and reopen once so the translator can connect.
                </div>
                <div class="bc-at-body">
                    <div class="bc-at-pair">
                        <select class="bc-at-sel" id="bc-at-sl" title="Your language"></select>
                        <button type="button" class="bc-at-swap" id="bc-at-swap" title="Swap languages">\u21c4</button>
                        <select class="bc-at-sel" id="bc-at-tl" title="Send translated to"></select>
                    </div>
                    <div class="bc-at-qbar">
                        <button type="button" class="bc-at-qbtn${autoInit ? " on" : ""}" id="bc-at-autodetect" title="Automatically detect the other person's language in each DM/channel and reply in it">${autoInit ? ("\u2728 Auto: " + shortCode(tlInit)) : "\u2728 Auto-Detect"}</button>
                        <button type="button" class="bc-at-qbtn${ownOnInit ? " on-blue" : ""}" id="bc-at-seemine" title="Also show your own sent messages translated in your chosen language">${ownOnInit ? ("\u2713 Mine: " + shortCode(resolveOwnTarget())) : "See Mine"}</button>
                    </div>
                    <div class="bc-at-chips" id="bc-at-chips"></div>
                    <div class="bc-at-list" id="bc-at-switches"></div>
                    <div class="bc-at-subsel-wrap">
                        <span class="bc-at-row-s" style="margin:0;white-space:nowrap">Translate theirs to:</span>
                        <select class="bc-at-subsel" id="bc-at-in-tl" title="Language for incoming messages"></select>
                    </div>
                    <div class="bc-at-subsel-wrap">
                        <span class="bc-at-row-s" style="margin:0;white-space:nowrap">Translate mine to:</span>
                        <select class="bc-at-subsel" id="bc-at-own-tl" title="Language for viewing your own translated messages"></select>
                    </div>
                    <button type="button" class="bc-at-extra-btn" id="bc-at-extra-btn">
                        <span>Custom Slang & Live Test</span>
                        <span id="bc-at-chev">\u25be</span>
                    </button>
                    <div class="bc-at-extra hidden" id="bc-at-extra">
                        <div class="bc-at-test">
                            <input type="text" id="bc-at-test-in" placeholder="Test phrase..." />
                            <button type="button" id="bc-at-test-btn">Test</button>
                        </div>
                        <div class="bc-at-out" id="bc-at-test-out">Preview will show here</div>
                        <div class="bc-at-row-s">Custom slang (slang=meaning per line)</div>
                        <textarea class="bc-at-ta" id="bc-at-custom" rows="2" placeholder="idk=I don't know"></textarea>
                    </div>
                </div>
                <div class="bc-at-foot">
                    <span id="bc-at-foot-st">${bridgeAlive === true ? "Connected" : (bridgeAlive === false ? "Restart Discord required" : "Connecting...")}</span>
                    <span>Ctrl+Shift+T</span>
                </div>
            `;

            document.body.appendChild(popover);

            const $ = id => popover.querySelector("#" + id);
            const togBtn = $("bc-at-toggle");
            const pairTag = $("bc-at-pairtag");
            const autoBtn = $("bc-at-autodetect");
            const mineBtn = $("bc-at-seemine");
            const slHost = $("bc-at-sl");
            const tlHost = $("bc-at-tl");
            const inHost = $("bc-at-in-tl");
            const ownHost = $("bc-at-own-tl");
            const slSel = api.ui.select(ORDERED_SOURCE, slInit, v => {
                if (!v || v === "-") return;
                SETTINGS.set("sourceLang", v);
                saveRecentPair(v, SETTINGS.get("targetLang", "en"));
                syncHead();
                renderChips();
            });
            slSel.style.minWidth = "0";
            slSel.style.width = "100%";
            slHost.replaceWith(slSel);

            const tlSel = api.ui.select(ORDERED_TARGET, tlInit, v => {
                if (!v || v === "-") return;
                // Manual target choice overrides Auto-Detect so user stays in full control
                if (SETTINGS.get("autoMatchPeer", false)) {
                    SETTINGS.set("autoMatchPeer", false);
                    syncSwitchEl("autoMatchPeer", false);
                }
                SETTINGS.set("targetLang", v);
                saveRecentPair(SETTINGS.get("sourceLang", "auto"), v);
                syncHead();
                renderChips();
            });
            tlSel.style.minWidth = "0";
            tlSel.style.width = "100%";
            tlHost.replaceWith(tlSel);

            const inSel = api.ui.select(ORDERED_INCOMING, inInit, v => {
                if (!v || v === "-") return;
                SETTINGS.set("incomingTarget", v);
                paintChatBtn();
                syncQuickButtons();
                retranslateVisibleIncoming("in");
                if (SETTINGS.get("ownTarget", "smart") === "smart" && SETTINGS.get("translateOwn", false)) {
                    retranslateVisibleIncoming("own");
                }
            });
            inSel.style.flex = "1";
            inSel.style.minWidth = "0";
            inHost.replaceWith(inSel);

            const ownSel = api.ui.select(ORDERED_INCOMING, ownInit, v => {
                if (!v || v === "-") return;
                SETTINGS.set("ownTarget", v);
                // Auto-enable "See Mine" when the user picks an explicit language for their own messages
                if (!SETTINGS.get("translateOwn", false)) {
                    SETTINGS.set("translateOwn", true);
                    syncSwitchEl("translateOwn", true);
                    syncIncomingBodyAttr();
                }
                paintChatBtn();
                syncQuickButtons();
                retranslateVisibleIncoming("own");
            });
            ownSel.style.flex = "1";
            ownSel.style.minWidth = "0";
            ownHost.replaceWith(ownSel);

            const swapBtn = $("bc-at-swap");
            const chipsEl = $("bc-at-chips");
            const switchesEl = $("bc-at-switches");
            const extraBtn = $("bc-at-extra-btn");
            const extraBox = $("bc-at-extra");
            const chevEl = $("bc-at-chev");
            const testIn = $("bc-at-test-in");
            const testBtn = $("bc-at-test-btn");
            const testOut = $("bc-at-test-out");
            const customTa = $("bc-at-custom");
            customTa.value = String(SETTINGS.get("customSlang", "") || "");

            const switchMap = new Map();
            const syncSwitchEl = (key, val) => {
                const sw = switchMap.get(key);
                if (sw) sw.classList.toggle("on", !!val);
            };

            const reposition = () => {
                if (!popover || !anchor) return;
                const rect = anchor.getBoundingClientRect();
                const pw = 336;
                const ph = popover.offsetHeight || 440;
                popover.style.left = Math.max(12, Math.min(window.innerWidth - pw - 12, rect.right - pw)) + "px";
                popover.style.top = Math.max(12, rect.top - ph - 10) + "px";
            };

            const syncQuickButtons = () => {
                const autoOn = !!SETTINGS.get("autoMatchPeer", false);
                const effTl = resolveOutgoingTarget(getCurrentChannelId());
                autoBtn.classList.toggle("on", autoOn);
                autoBtn.textContent = autoOn ? ("\u2728 Auto: " + shortCode(effTl)) : "\u2728 Auto-Detect";

                const ownOn = !!SETTINGS.get("translateOwn", false);
                mineBtn.classList.toggle("on-blue", ownOn);
                mineBtn.textContent = ownOn ? ("\u2713 Mine: " + shortCode(resolveOwnTarget())) : "See Mine";
            };

            const toggleAutoDetect = async nextVal => {
                const next = typeof nextVal === "boolean" ? nextVal : !SETTINGS.get("autoMatchPeer", false);
                SETTINGS.set("autoMatchPeer", next);
                syncSwitchEl("autoMatchPeer", next);
                if (next) {
                    const cid = getCurrentChannelId();
                    autoBtn.textContent = "\u2728 Detecting...";
                    const detected = cid ? await detectChannelPeerLang(cid, true, false) : null;
                    if (detected) {
                        notify(`Auto-Detect ON: Replying in ${langName(detected)} (${shortCode(detected)})`, "#4ade80");
                    } else {
                        notify("Auto-Detect ON: Will match this chat's language as messages arrive", "#7eb6ff");
                    }
                    if (!popover) { paintChatBtn(); return; }
                    fillSelect(tlSel, ORDERED_TARGET, resolveOutgoingTarget(cid));
                } else {
                    fillSelect(tlSel, ORDERED_TARGET, SETTINGS.get("targetLang", "en"));
                    notify("Auto-Detect OFF (using manual target language)", "#a1a1aa");
                }
                syncHead(true);
                renderChips();
            };

            const toggleSeeMine = nextVal => {
                const next = typeof nextVal === "boolean" ? nextVal : !SETTINGS.get("translateOwn", false);
                SETTINGS.set("translateOwn", next);
                syncSwitchEl("translateOwn", next);
                syncIncomingBodyAttr();
                paintChatBtn();
                syncQuickButtons();
                if (next) {
                    attachListObserver(false);
                    scanLast20();
                    notify(`Showing your messages in ${langName(resolveOwnTarget())}`, "#7eb6ff");
                }
            };

            autoBtn.onclick = () => toggleAutoDetect();
            mineBtn.onclick = () => toggleSeeMine();

            const makeSwitchRow = (title, desc, key, defVal, onFlip) => {
                const row = document.createElement("div");
                row.className = "bc-at-row";
                const info = document.createElement("div");
                info.innerHTML = `<div class="bc-at-row-t">${title}</div><div class="bc-at-row-s">${desc}</div>`;
                const sw = document.createElement("span");
                const cur = defVal ? SETTINGS.get(key, true) !== false : !!SETTINGS.get(key, false);
                sw.className = "bc-at-sw" + (cur ? " on" : "");
                sw.setAttribute("role", "switch");
                switchMap.set(key, sw);
                row.onclick = () => {
                    const next = !(defVal ? SETTINGS.get(key, true) !== false : !!SETTINGS.get(key, false));
                    SETTINGS.set(key, next);
                    sw.classList.toggle("on", next);
                    onFlip?.(next);
                };
                row.append(info, sw);
                return row;
            };

            switchesEl.append(
                makeSwitchRow("Translate My Messages", "Translates what you send", "translateOutgoing", true),
                makeSwitchRow("Auto-Detect Person's Language", "Auto-picks reply language per DM/channel", "autoMatchPeer", false, next => toggleAutoDetect(next)),
                makeSwitchRow("Translate Their Messages", "Shows translation under others' texts", "translateIncoming", true, () => {
                    syncIncomingBodyAttr();
                    attachListObserver(false);
                    scanLast20();
                }),
                makeSwitchRow("See My Messages Translated", "Shows your own messages in your chosen language", "translateOwn", false, next => toggleSeeMine(next)),
                makeSwitchRow("Proper Grammar", "Clean grammar, caps & punctuation", "properGrammar", true),
                makeSwitchRow("Slang Support", "Understands EN / PL / TL / FR / RU / gaming slang", "expandSlang", true),
                makeSwitchRow("Keep Typos & Unknowns", "Leaves misspelled/unknown words as typed", "skipUnrecognized", true),
                makeSwitchRow("Show Icon in Chat Bar", "Toggle icon visibility (Ctrl+Shift+T anytime)", "showChatButton", true, () => ensureChatButton())
            );

            const syncHead = (skipRetranslate) => {
                const sl = SETTINGS.get("sourceLang", "auto");
                const effTl = resolveOutgoingTarget(getCurrentChannelId());
                const autoOn = !!SETTINGS.get("autoMatchPeer", false);
                pairTag.textContent = `${shortCode(sl)} \u2192 ${shortCode(effTl)}${autoOn ? " \u00b7 AUTO" : ""}`;
                syncQuickButtons();
                paintChatBtn();
                if (!skipRetranslate) retranslateVisibleIncoming("all");
            };

            popoverSyncAutoFn = () => {
                if (!popover) return;
                const effTl = resolveOutgoingTarget(getCurrentChannelId());
                if (SETTINGS.get("autoMatchPeer", false)) fillSelect(tlSel, ORDERED_TARGET, effTl);
                syncHead(true);
            };

            const renderChips = () => {
                const autoOn = !!SETTINGS.get("autoMatchPeer", false);
                const curPair = `${SETTINGS.get("sourceLang", "auto")}|${SETTINGS.get("targetLang", "en")}`;
                const saved = SETTINGS.get("recentPairs", null);
                const list = Array.isArray(saved) && saved.length
                    ? saved.map(s => String(s).split("|")).filter(p => p.length === 2)
                    : DEFAULT_PRESETS;
                chipsEl.textContent = "";
                for (const [a, b] of list) {
                    const chip = document.createElement("button");
                    chip.type = "button";
                    chip.className = "bc-at-chip" + (!autoOn && `${a}|${b}` === curPair ? " active" : "");
                    chip.textContent = `${shortCode(a)}\u2192${shortCode(b)}`;
                    chip.title = `${langName(a)} \u2192 ${langName(b)}`;
                    chip.onclick = () => {
                        if (SETTINGS.get("autoMatchPeer", false)) {
                            SETTINGS.set("autoMatchPeer", false);
                            syncSwitchEl("autoMatchPeer", false);
                        }
                        SETTINGS.set("sourceLang", a);
                        SETTINGS.set("targetLang", b);
                        fillSelect(slSel, ORDERED_SOURCE, a);
                        fillSelect(tlSel, ORDERED_TARGET, b);
                        syncHead();
                        renderChips();
                    };
                    chipsEl.appendChild(chip);
                }
            };
            renderChips();
            syncQuickButtons();
            reposition();

            extraBtn.onclick = () => {
                const open = extraBox.classList.toggle("hidden") === false;
                chevEl.textContent = open ? "\u25b4" : "\u25be";
                reposition();
            };

            togBtn.onclick = () => {
                const next = !SETTINGS.get("enabled", false);
                setEnabled(next);
                togBtn.classList.toggle("on", next);
                togBtn.textContent = next ? "ON" : "OFF";
            };

            swapBtn.onclick = () => {
                if (SETTINGS.get("autoMatchPeer", false)) {
                    SETTINGS.set("autoMatchPeer", false);
                    syncSwitchEl("autoMatchPeer", false);
                }
                const curSl = SETTINGS.get("sourceLang", "auto");
                const curTl = SETTINGS.get("targetLang", "en");
                const nextSl = curTl;
                const nextTl = curSl === "auto" ? (curTl === "en" ? "pl" : "en") : curSl;
                SETTINGS.set("sourceLang", nextSl);
                SETTINGS.set("targetLang", nextTl);
                saveRecentPair(nextSl, nextTl);
                fillSelect(slSel, ORDERED_SOURCE, nextSl);
                fillSelect(tlSel, ORDERED_TARGET, nextTl);
                syncHead();
                renderChips();
            };

            customTa.onchange = () => SETTINGS.set("customSlang", customTa.value);
            customTa.onkeydown = e => { if (e.key !== "Escape") e.stopPropagation(); };

            const runTest = async () => {
                const val = testIn.value.trim();
                if (!val) return;
                testOut.textContent = "Translating...";
                const res = await translateText(val, undefined, resolveOutgoingTarget(getCurrentChannelId()), { isOutgoing: true });
                if (!popover) return;
                testOut.textContent = res && res.ok ? res.text : "Quit Discord from tray and reopen once so the translator bridge loads.";
                reposition();
            };
            testBtn.onclick = runTest;
            testIn.onkeydown = e => {
                if (e.key !== "Escape") e.stopPropagation();
                if (e.key === "Enter") { e.preventDefault(); runTest(); }
            };
        }

        function ensureChatButton() {
            const show = SETTINGS.get("showChatButton", true) !== false;
            if (!show) {
                for (const el of document.querySelectorAll('[data-bc-at], .bc-at-chatbtn')) el.remove();
                chatBtn = null;
                chatDot = null;
                return;
            }
            for (const el of document.querySelectorAll('[data-bc-at], .bc-at-chatbtn')) {
                if (el !== chatBtn) el.remove();
            }
            if (chatBtn && chatBtn.isConnected && chatBtn.parentElement && chatBtn.parentElement.isConnected) {
                return;
            }
            const form = document.querySelector('form[class*="form_"] [class*="channelTextArea"], [class*="channelTextArea_"]');
            const bar = form && form.querySelector('[class*="buttons_"]');
            if (!bar || bar.closest("#skycord-panel, #bc-ac-popover, #bc-at-popover")) return;
            if (!chatBtn) {
                chatBtn = document.createElement("button");
                chatBtn.type = "button";
                chatBtn.className = "bc-at-chatbtn";
                chatBtn.setAttribute("data-bc-at", "1");
                chatDot = document.createElement("i");
                chatDot.className = "bc-at-dot";
                chatBtn.append(translateIcon(), chatDot);
                chatBtn.addEventListener("click", e => {
                    e.preventDefault();
                    e.stopPropagation();
                    setEnabled(!SETTINGS.get("enabled", false));
                });
                chatBtn.addEventListener("contextmenu", e => {
                    e.preventDefault();
                    e.stopPropagation();
                    openPopover(chatBtn);
                });
            }
            const botBtn = bar.querySelector(".bc-ac-chatbtn");
            if (botBtn && botBtn.nextSibling) {
                bar.insertBefore(chatBtn, botBtn.nextSibling);
            } else if (botBtn) {
                bar.appendChild(chatBtn);
            } else {
                bar.prepend(chatBtn);
            }
            paintChatBtn();
        }

        const runDomPass = () => {
            if (document.hidden) return;
            if (!fluxWired) ensureFluxWired();
            const wantBtn = SETTINGS.get("showChatButton", true) !== false;
            if (wantBtn && (!chatBtn || !chatBtn.isConnected)) ensureChatButton();
            else if (!wantBtn && chatBtn) ensureChatButton();

            // Fallback DM/channel switch detection even if Flux wasn't ready yet at boot
            const curCid = getCurrentChannelId();
            if (curCid && curCid !== lastChannelId) {
                onChannelChanged(curCid);
                return;
            }

            if (wantAnyInline()) {
                if (!observedList || !observedList.isConnected || !listObserver) {
                    attachListObserver(true);
                }
            } else if (listObserver) {
                listObserver.disconnect();
                listObserver = null;
                observedList = null;
                if (observedScroller) { observedScroller.removeEventListener("scroll", onScrollerScroll); observedScroller = null; }
            }
        };
        api.dom.observe(runDomPass, { throttle: 1200 });
        try { runDomPass(); } catch { }

        api.on(document, "pointerdown", e => {
            if (!popover) return;
            if (popover.contains(e.target) || (chatBtn && chatBtn.contains(e.target)) || (e.target && e.target.closest && e.target.closest(".sc-dd-menu"))) return;
            closePopover();
        }, true);

        api.on(window, "keydown", e => {
            if (e.key === "Escape" && popover) { closePopover(); return; }
            if (!e.repeat && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "t") {
                const ae = document.activeElement;
                if (ae && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA")) return;
                e.preventDefault();
                e.stopPropagation();
                setEnabled(!SETTINGS.get("enabled", false));
            }
        });

        this._helpers = { ORDERED_SOURCE, ORDERED_TARGET, translateText, setEnabled, paintChatBtn, detectChannelPeerLang };

        api.cleanup(() => {
            this._helpers = null;
            clearTimeout(saveFlushTimer);
            clearTimeout(peerFlushTimer);
            clearTimeout(scrollScanTimer);
            for (const id of trackedTimers) clearTimeout(id);
            trackedTimers.clear();
            if (listObserver) { listObserver.disconnect(); listObserver = null; }
            if (observedScroller) { observedScroller.removeEventListener("scroll", onScrollerScroll); observedScroller = null; }
            observedList = null;
            closePopover();
            document.body.removeAttribute("data-bc-at-in");
            document.body.removeAttribute("data-bc-at-own");
            for (const el of document.querySelectorAll('[data-bc-at], .bc-at-chatbtn')) el.remove();
            for (const el of document.querySelectorAll('[id^="message-content-"][data-bc-tr]')) el.removeAttribute("data-bc-tr");
            for (const el of document.querySelectorAll('[id^="message-content-"][data-bc-tr-own]')) el.removeAttribute("data-bc-tr-own");
            chatBtn = null;
            chatDot = null;
            inQueue.length = 0;
            queuedKeys.clear();
            savedTranslations.clear();
            peerDetectPending.clear();
            for (const entry of pending.values()) clearTimeout(entry.timer);
            pending.clear();
        });

        return true;
    },

    options(api) {
        const { note } = api.ui;
        return [
            note("All Auto-Translator options live inside one single window: right-click the translate icon next to Auto Bot in the chat bar (or press Ctrl+Shift+T to toggle ON/OFF).")
        ];
    }
});
