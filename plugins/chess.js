// Skycord Chess: Chess.com-styled chess minigame inside Discord with Competitive Ranked PvP & Direct Duels,
// 14 unrated practice AI bots (200–3000 ELO), real FIDE ELO rating, and a Worldwide Leaderboard (Alt+Shift+C).
let openSkycordChess = null;
let syncDuelPref = null;

window.Skycord.definePlugin({
    id: "chess",
    name: "Skycord Chess",
    description: "Chess.com-style chess minigame: play friends via 1-click chat challenges, battle 14 AI bots (200–3000 ELO, starting at 400), and climb the Worldwide ELO Leaderboard (Alt+Shift+C).",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const { h } = api.ui;
        const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
        const FILES = "abcdefgh";
        const RANKS = "87654321";

        const BOARD_THEMES = {
            chesscom: { name: "Chess.com Green", light: "#eeeed2", dark: "#769656", coordLight: "#769656", coordDark: "#eeeed2" },
            walnut:   { name: "Walnut Wood",     light: "#f0d9b5", dark: "#b58863", coordLight: "#b58863", coordDark: "#f0d9b5" },
            ocean:    { name: "Ice Blue",        light: "#dee3e6", dark: "#8ca2ad", coordLight: "#8ca2ad", coordDark: "#dee3e6" },
            midnight: { name: "Midnight",        light: "#b9c0cc", dark: "#4b5563", coordLight: "#4b5563", coordDark: "#b9c0cc" }
        };

        const BOTS = [
            { id: "martin",  name: "Martin",         elo: 200,  tag: "Beginner",     desc: "Ultra-chill warm-up — mostly random moves, hangs pieces.",   depth: 0, qDepth: 0, noise: 0,   randChance: 0.90, color: "#68b86e" },
            { id: "elani",   name: "Elani",          elo: 400,  tag: "Beginner",     desc: "True 400 ELO — takes obvious captures, misses threats.",     depth: 0, qDepth: 0, noise: 0,   randChance: 0.68, color: "#81b64c" },
            { id: "aron",    name: "Aron",           elo: 600,  tag: "Beginner",     desc: "Knows piece values but blunders frequently.",                depth: 1, qDepth: 0, noise: 380, randChance: 0.42, color: "#52b788" },
            { id: "emir",    name: "Emir",           elo: 800,  tag: "Casual",       desc: "Develops pieces nicely, misses simple forks and pins.",      depth: 1, qDepth: 0, noise: 220, randChance: 0.24, color: "#5fa8d3" },
            { id: "nadia",   name: "Nadia",          elo: 1000, tag: "Club",         desc: "Solid 1-move vision, doesn't spot deeper 2-move combos.",    depth: 1, qDepth: 0, noise: 110, randChance: 0.10, color: "#4ea8de" },
            { id: "nelson",  name: "Nelson",         elo: 1200, tag: "Aggressive",   desc: "Loves early queen raids and messy tactical scrambles.",      depth: 2, qDepth: 0, noise: 110, randChance: 0.06, color: "#e8c478" },
            { id: "antonio", name: "Antonio",        elo: 1400, tag: "Intermediate", desc: "Clean 2-move tactics — solid challenge, very beatable.",     depth: 2, qDepth: 1, noise: 55,  randChance: 0.03, color: "#f4a261" },
            { id: "isabel",  name: "Isabel",         elo: 1600, tag: "Intermediate", desc: "Balanced positional play with sharp capture calculation.",   depth: 2, qDepth: 2, noise: 28,  randChance: 0.0,  color: "#e67e22" },
            { id: "wally",   name: "Wally",          elo: 1800, tag: "Advanced",     desc: "Punishes loose pieces and controls key center squares.",     depth: 2, qDepth: 3, noise: 12,  randChance: 0.0,  color: "#e06c38" },
            { id: "li",      name: "Li",             elo: 2000, tag: "Expert",       desc: "3-ply tactical search — tough club expert.",                 depth: 3, qDepth: 2, noise: 16,  randChance: 0.0,  color: "#d9534f" },
            { id: "noam",    name: "Noam",           elo: 2200, tag: "Master",       desc: "Calculates forcing lines cleanly with rare inaccuracies.",   depth: 3, qDepth: 3, noise: 8,   randChance: 0.0,  color: "#c0392b" },
            { id: "hikaru",  name: "Hikaru-Bot",     elo: 2500, tag: "Grandmaster",  desc: "Fast, ruthless blitz tactics — punishes any slip.",          depth: 3, qDepth: 4, noise: 2,   randChance: 0.0,  color: "#a93226", strong: true, maxMs: 520, maxNodes: 70000 },
            { id: "magnus",  name: "Magnus-Bot",     elo: 2800, tag: "World Champ",  desc: "Deep 4-ply positional squeeze and endgame precision.",       depth: 4, qDepth: 3, noise: 0,   randChance: 0.0,  color: "#8e44ad", strong: true, maxMs: 680, maxNodes: 90000 },
            { id: "sf3000",  name: "Stockfish-3000", elo: 3000, tag: "Engine Boss",  desc: "Maximum 4-ply + deep quiescence engine. Good luck.",         depth: 4, qDepth: 5, noise: 0,   randChance: 0.0,  color: "#9b59b6", strong: true, maxMs: 900, maxNodes: 120000 }
        ];

        const GAME_MODES = [
            { key: "1+0",   cat: "bullet",    icon: "\u26A1", catName: "Bullet",    short: "1 min",   label: "\u26A1 Bullet 1+0",   sec: 60,   inc: 0 },
            { key: "1+1",   cat: "bullet",    icon: "\u26A1", catName: "Bullet",    short: "1 | 1",   label: "\u26A1 Bullet 1+1",   sec: 60,   inc: 1 },
            { key: "2+1",   cat: "bullet",    icon: "\u26A1", catName: "Bullet",    short: "2 | 1",   label: "\u26A1 Bullet 2+1",   sec: 120,  inc: 1 },
            { key: "3+0",   cat: "blitz",     icon: "\uD83D\uDD25", catName: "Blitz", short: "3 min",  label: "\uD83D\uDD25 Blitz 3+0",  sec: 180,  inc: 0 },
            { key: "3+2",   cat: "blitz",     icon: "\uD83D\uDD25", catName: "Blitz", short: "3 | 2",  label: "\uD83D\uDD25 Blitz 3+2",  sec: 180,  inc: 2 },
            { key: "5+0",   cat: "blitz",     icon: "\uD83D\uDD25", catName: "Blitz", short: "5 min",  label: "\uD83D\uDD25 Blitz 5+0",  sec: 300,  inc: 0 },
            { key: "5+3",   cat: "blitz",     icon: "\uD83D\uDD25", catName: "Blitz", short: "5 | 3",  label: "\uD83D\uDD25 Blitz 5+3",  sec: 300,  inc: 3 },
            { key: "10+0",  cat: "rapid",     icon: "\u23F1", catName: "Rapid",     short: "10 min",  label: "\u23F1 Rapid 10+0",   sec: 600,  inc: 0 },
            { key: "15+10", cat: "rapid",     icon: "\u23F1", catName: "Rapid",     short: "15 | 10", label: "\u23F1 Rapid 15+10",  sec: 900,  inc: 10 },
            { key: "30+0",  cat: "rapid",     icon: "\u23F1", catName: "Rapid",     short: "30 min",  label: "\u23F1 Rapid 30+0",   sec: 1800, inc: 0 },
            { key: "0+0",   cat: "unlimited", icon: "\u221E", catName: "No Clock",  short: "No Clock",label: "\u221E Unlimited",    sec: 0,    inc: 0 }
        ];
        const getModeObj = key => GAME_MODES.find(m => m.key === key) || GAME_MODES[5]; // default Blitz 5+0

        // ---------- Crisp Chess.com-style Staunton SVG pieces (100% inline, zero CSP issues) ----------
        function pieceSvg(ch) {
            const isW = ch === ch.toUpperCase();
            const type = ch.toLowerCase();
            const fill = isW ? "#ffffff" : "#22201e";
            const stroke = isW ? "#1a1917" : "#0b0a09";
            const accent = isW ? "#1a1917" : "#d9d6cf";
            const sw = isW ? "1.65" : "1.55";
            let body = "";
            if (type === "p") {
                body = `<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"/>`;
            } else if (type === "r") {
                body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
                    `<path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5"/>` +
                    `<path d="M34 14l-3 3H14l-3-3"/>` +
                    `<path d="M31 17v12.5H14V17"/>` +
                    `<path d="M31 29.5l1.5 2.5h-20l1.5-2.5"/>` +
                    (isW ? "" : `<path d="M14 17h17M14 29.5h17M12 35.5h21" fill="none" stroke="${accent}" stroke-width="1" opacity=".45"/>`) +
                    `</g>`;
            } else if (type === "n") {
                body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
                    `<path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21"/>` +
                    `<path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3"/>` +
                    `<circle cx="15" cy="15.5" r="1.2" fill="${accent}" stroke="none"/>` +
                    `<path d="M9.5 25.5a.5.5 0 1 1-1 0 .5.5 0 1 1 1 0z" fill="${accent}" stroke="none"/>` +
                    `</g>`;
            } else if (type === "b") {
                body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
                    `<path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z"/>` +
                    `<path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/>` +
                    `<circle cx="22.5" cy="8" r="2.5"/>` +
                    `<path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" fill="none" stroke="${accent}" stroke-width="1.35"/>` +
                    `</g>`;
            } else if (type === "q") {
                body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
                    `<circle cx="6" cy="12" r="2.4"/><circle cx="14" cy="9" r="2.4"/><circle cx="22.5" cy="8" r="2.4"/><circle cx="31" cy="9" r="2.4"/><circle cx="39" cy="12" r="2.4"/>` +
                    `<path d="M9 26c8.5-1.5 21-1.5 27 0l2.5-12.5L31 25l-.3-14.1-5.2 13.6-3-14.5-3 14.5-5.2-13.6L14 25 6.5 13.5 9 26z"/>` +
                    `<path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/>` +
                    `<path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="${accent}" stroke-width="1.2"/>` +
                    `</g>`;
            } else if (type === "k") {
                body = `<g fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">` +
                    `<path d="M22.5 11.63V6M20 8h5" fill="none" stroke="${stroke}" stroke-width="2"/>` +
                    `<path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/>` +
                    `<path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/>` +
                    `<path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0" fill="none" stroke="${accent}" stroke-width="1.2"/>` +
                    `</g>`;
            }
            return `<svg viewBox="0 0 45 45" class="sc-ch-svg" aria-hidden="true">${body}</svg>`;
        }

        // ---------- Web Audio Procedural Chess.com-style Sound Effects ----------
        let sfxCtx = null;
        function playSfx(kind) {
            if (api.settings.get("sound", true) === false) return;
            try {
                const AC = window.AudioContext || window.webkitAudioContext;
                if (!sfxCtx) sfxCtx = new AC();
                if (sfxCtx.state === "suspended") sfxCtx.resume();
                const now = sfxCtx.currentTime;
                const tone = (freq, endFreq, dur, gainVal, type = "triangle", delay = 0) => {
                    const o = sfxCtx.createOscillator();
                    const g = sfxCtx.createGain();
                    o.type = type;
                    o.frequency.setValueAtTime(freq, now + delay);
                    if (endFreq !== freq) o.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + delay + dur);
                    g.gain.setValueAtTime(0.001, now + delay);
                    g.gain.linearRampToValueAtTime(gainVal, now + delay + 0.008);
                    g.gain.exponentialRampToValueAtTime(0.0008, now + delay + dur);
                    o.connect(g); g.connect(sfxCtx.destination);
                    o.start(now + delay); o.stop(now + delay + dur + 0.01);
                };
                if (kind === "move") {
                    tone(260, 115, 0.065, 0.22, "triangle");
                    tone(520, 180, 0.03, 0.08, "sine");
                } else if (kind === "capture") {
                    tone(195, 72, 0.095, 0.34, "sawtooth");
                    tone(410, 120, 0.05, 0.14, "triangle");
                } else if (kind === "castle") {
                    tone(260, 120, 0.06, 0.2, "triangle", 0);
                    tone(310, 130, 0.06, 0.22, "triangle", 0.075);
                } else if (kind === "check") {
                    tone(620, 440, 0.11, 0.22, "square");
                    tone(880, 660, 0.12, 0.14, "triangle", 0.03);
                } else if (kind === "win") {
                    tone(523.25, 523.25, 0.14, 0.16, "triangle", 0);
                    tone(659.25, 659.25, 0.14, 0.16, "triangle", 0.09);
                    tone(783.99, 783.99, 0.28, 0.2, "triangle", 0.18);
                } else if (kind === "loss") {
                    tone(340, 290, 0.16, 0.16, "triangle", 0);
                    tone(260, 190, 0.28, 0.18, "triangle", 0.13);
                }
            } catch { }
        }

        // ---------- Full 100% Legal Chess Engine (0..63, 0 = a8, 63 = h1) ----------
        const PIECE_VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
        const PST = {
            p: [
                 0,  0,  0,  0,  0,  0,  0,  0,
                50, 50, 50, 50, 50, 50, 50, 50,
                10, 10, 20, 30, 30, 20, 10, 10,
                 5,  5, 10, 27, 27, 10,  5,  5,
                 0,  0,  0, 24, 24,  0,  0,  0,
                 5, -5,-10,  0,  0,-10, -5,  5,
                 5, 10, 10,-22,-22, 10, 10,  5,
                 0,  0,  0,  0,  0,  0,  0,  0
            ],
            n: [
               -50,-40,-30,-30,-30,-30,-40,-50,
               -40,-20,  0,  5,  5,  0,-20,-40,
               -30,  5, 10, 15, 15, 10,  5,-30,
               -30,  0, 15, 20, 20, 15,  0,-30,
               -30,  5, 15, 20, 20, 15,  5,-30,
               -30,  0, 10, 15, 15, 10,  0,-30,
               -40,-20,  0,  0,  0,  0,-20,-40,
               -50,-40,-30,-30,-30,-30,-40,-50
            ],
            b: [
               -20,-10,-10,-10,-10,-10,-10,-20,
               -10,  0,  0,  0,  0,  0,  0,-10,
               -10,  0,  8, 10, 10,  8,  0,-10,
               -10,  5,  5, 12, 12,  5,  5,-10,
               -10,  0, 10, 12, 12, 10,  0,-10,
               -10, 10, 10, 10, 10, 10, 10,-10,
               -10,  6,  0,  0,  0,  0,  6,-10,
               -20,-10,-10,-10,-10,-10,-10,-20
            ],
            r: [
                 0,  0,  0,  2,  2,  0,  0,  0,
                 5, 10, 10, 10, 10, 10, 10,  5,
                -5,  0,  0,  0,  0,  0,  0, -5,
                -5,  0,  0,  0,  0,  0,  0, -5,
                -5,  0,  0,  0,  0,  0,  0, -5,
                -5,  0,  0,  0,  0,  0,  0, -5,
                -5,  0,  0,  0,  0,  0,  0, -5,
                 0,  0,  0,  6,  6,  0,  0,  0
            ],
            q: [
               -20,-10,-10, -5, -5,-10,-10,-20,
               -10,  0,  0,  0,  0,  0,  0,-10,
               -10,  0,  5,  5,  5,  5,  0,-10,
                -5,  0,  5,  5,  5,  5,  0, -5,
                 0,  0,  5,  5,  5,  5,  0, -5,
               -10,  5,  5,  5,  5,  5,  0,-10,
               -10,  0,  5,  0,  0,  0,  0,-10,
               -20,-10,-10, -5, -5,-10,-10,-20
            ],
            k: [
               -30,-40,-40,-50,-50,-40,-40,-30,
               -30,-40,-40,-50,-50,-40,-40,-30,
               -30,-40,-40,-50,-50,-40,-40,-30,
               -30,-40,-40,-50,-50,-40,-40,-30,
               -20,-30,-30,-40,-40,-30,-30,-20,
               -10,-20,-20,-20,-20,-20,-20,-10,
                20, 20,  0,  0,  0,  0, 20, 20,
                20, 32, 12,  0,  0, 12, 32, 20
            ],
            ke: [
               -50,-30,-20,-20,-20,-20,-30,-50,
               -30,-10,  0,  0,  0,  0,-10,-30,
               -20,  0, 15, 20, 20, 15,  0,-20,
               -20,  0, 20, 28, 28, 20,  0,-20,
               -20,  0, 20, 28, 28, 20,  0,-20,
               -20,  0, 15, 20, 20, 15,  0,-20,
               -30,-10,  0,  0,  0,  0,-10,-30,
               -50,-30,-20,-20,-20,-20,-30,-50
            ]
        };

        const isWhitePiece = p => p && p >= "A" && p <= "Z";
        const pieceColor = p => !p ? "" : (isWhitePiece(p) ? "w" : "b");
        const sqName = sq => FILES[sq & 7] + RANKS[sq >> 3];
        const parseSq = s => {
            if (!s || s === "-" || s.length < 2) return -1;
            const f = FILES.indexOf(s[0]);
            const r = RANKS.indexOf(s[1]);
            return (f >= 0 && r >= 0) ? (r * 8 + f) : -1;
        };

        function parseFen(fen) {
            const parts = String(fen || START_FEN).trim().split(/\s+/);
            const board = new Array(64).fill("");
            const rows = (parts[0] || "").split("/");
            for (let r = 0; r < 8 && r < rows.length; r++) {
                let c = 0;
                for (const ch of rows[r]) {
                    if (ch >= "1" && ch <= "8") c += parseInt(ch, 10);
                    else if (c < 8) { board[r * 8 + c] = ch; c++; }
                }
            }
            const turn = parts[1] === "b" ? "b" : "w";
            const cast = parts[2] || "-";
            const castling = {
                K: cast.includes("K"), Q: cast.includes("Q"),
                k: cast.includes("k"), q: cast.includes("q")
            };
            const ep = parseSq(parts[3] || "-");
            const halfmove = parseInt(parts[4] || "0", 10) || 0;
            const fullmove = parseInt(parts[5] || "1", 10) || 1;
            return { board, turn, castling, ep, halfmove, fullmove };
        }

        function toFen(st) {
            let s = "";
            for (let r = 0; r < 8; r++) {
                let empty = 0;
                for (let c = 0; c < 8; c++) {
                    const p = st.board[r * 8 + c];
                    if (!p) empty++;
                    else {
                        if (empty) { s += empty; empty = 0; }
                        s += p;
                    }
                }
                if (empty) s += empty;
                if (r < 7) s += "/";
            }
            let cast = "";
            if (st.castling.K) cast += "K";
            if (st.castling.Q) cast += "Q";
            if (st.castling.k) cast += "k";
            if (st.castling.q) cast += "q";
            if (!cast) cast = "-";
            return `${s} ${st.turn} ${cast} ${st.ep >= 0 ? sqName(st.ep) : "-"} ${st.halfmove} ${st.fullmove}`;
        }

        function findKing(board, color) {
            const k = color === "w" ? "K" : "k";
            for (let i = 0; i < 64; i++) if (board[i] === k) return i;
            return -1;
        }

        function isSquareAttacked(board, sq, byColor) {
            const r = sq >> 3, c = sq & 7;
            // Pawn attacks
            const pr = byColor === "w" ? r + 1 : r - 1;
            const pawn = byColor === "w" ? "P" : "p";
            if (pr >= 0 && pr < 8) {
                if (c > 0 && board[pr * 8 + c - 1] === pawn) return true;
                if (c < 7 && board[pr * 8 + c + 1] === pawn) return true;
            }
            // Knight attacks
            const kn = byColor === "w" ? "N" : "n";
            const kDirs = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
            for (const [dr, dc] of kDirs) {
                const nr = r + dr, nc = c + dc;
                if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && board[nr * 8 + nc] === kn) return true;
            }
            // King attacks
            const kg = byColor === "w" ? "K" : "k";
            for (let dr = -1; dr <= 1; dr++) {
                for (let dc = -1; dc <= 1; dc++) {
                    if (!dr && !dc) continue;
                    const nr = r + dr, nc = c + dc;
                    if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8 && board[nr * 8 + nc] === kg) return true;
                }
            }
            // Rook / Queen rays
            const rk = byColor === "w" ? "R" : "r";
            const qn = byColor === "w" ? "Q" : "q";
            const oDirs = [[-1,0],[1,0],[0,-1],[0,1]];
            for (const [dr, dc] of oDirs) {
                let nr = r + dr, nc = c + dc;
                while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
                    const p = board[nr * 8 + nc];
                    if (p) { if (p === rk || p === qn) return true; break; }
                    nr += dr; nc += dc;
                }
            }
            // Bishop / Queen rays
            const bs = byColor === "w" ? "B" : "b";
            const dDirs = [[-1,-1],[-1,1],[1,-1],[1,1]];
            for (const [dr, dc] of dDirs) {
                let nr = r + dr, nc = c + dc;
                while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
                    const p = board[nr * 8 + nc];
                    if (p) { if (p === bs || p === qn) return true; break; }
                    nr += dr; nc += dc;
                }
            }
            return false;
        }

        function makeMove(st, mv) {
            const b = st.board;
            const undo = {
                from: mv.from, to: mv.to, piece: b[mv.from], captured: b[mv.to],
                epCapturedSq: -1, epCapturedPiece: "",
                prevTurn: st.turn, prevEp: st.ep, prevHalf: st.halfmove, prevFull: st.fullmove,
                prevCast: { K: st.castling.K, Q: st.castling.Q, k: st.castling.k, q: st.castling.q },
                castleRookFrom: -1, castleRookTo: -1
            };
            const piece = b[mv.from];
            const type = piece.toLowerCase();
            const color = st.turn;
            b[mv.from] = "";

            if (mv.ep) {
                const capSq = color === "w" ? mv.to + 8 : mv.to - 8;
                undo.epCapturedSq = capSq;
                undo.epCapturedPiece = b[capSq];
                b[capSq] = "";
            }

            if (mv.promo) {
                b[mv.to] = color === "w" ? mv.promo.toUpperCase() : mv.promo.toLowerCase();
            } else {
                b[mv.to] = piece;
            }

            if (mv.castle) {
                if (mv.castle === "K") { b[61] = b[63]; b[63] = ""; undo.castleRookFrom = 63; undo.castleRookTo = 61; }
                else if (mv.castle === "Q") { b[59] = b[56]; b[56] = ""; undo.castleRookFrom = 56; undo.castleRookTo = 59; }
                else if (mv.castle === "k") { b[5] = b[7]; b[7] = ""; undo.castleRookFrom = 7; undo.castleRookTo = 5; }
                else if (mv.castle === "q") { b[3] = b[0]; b[0] = ""; undo.castleRookFrom = 0; undo.castleRookTo = 3; }
            }

            // Update castling rights
            if (mv.from === 60 || mv.to === 60) { st.castling.K = false; st.castling.Q = false; }
            if (mv.from === 4 || mv.to === 4) { st.castling.k = false; st.castling.q = false; }
            if (mv.from === 63 || mv.to === 63) st.castling.K = false;
            if (mv.from === 56 || mv.to === 56) st.castling.Q = false;
            if (mv.from === 7 || mv.to === 7) st.castling.k = false;
            if (mv.from === 0 || mv.to === 0) st.castling.q = false;

            // Update en passant square
            st.ep = -1;
            if (type === "p" && Math.abs(mv.to - mv.from) === 16) {
                st.ep = (mv.from + mv.to) >> 1;
            }

            st.halfmove = (type === "p" || undo.captured || mv.ep) ? 0 : (st.halfmove + 1);
            if (color === "b") st.fullmove++;
            st.turn = color === "w" ? "b" : "w";
            return undo;
        }

        function unmakeMove(st, undo) {
            const b = st.board;
            b[undo.from] = undo.piece;
            b[undo.to] = undo.captured;
            if (undo.epCapturedSq >= 0) b[undo.epCapturedSq] = undo.epCapturedPiece;
            if (undo.castleRookFrom >= 0) {
                b[undo.castleRookFrom] = b[undo.castleRookTo];
                b[undo.castleRookTo] = "";
            }
            st.turn = undo.prevTurn;
            st.ep = undo.prevEp;
            st.halfmove = undo.prevHalf;
            st.fullmove = undo.prevFull;
            st.castling = undo.prevCast;
        }

        function generateLegalMoves(st, capturesOnly = false) {
            const b = st.board;
            const us = st.turn;
            const them = us === "w" ? "b" : "w";
            const pseudo = [];

            for (let sq = 0; sq < 64; sq++) {
                const p = b[sq];
                if (!p || pieceColor(p) !== us) continue;
                const r = sq >> 3, c = sq & 7;
                const t = p.toLowerCase();

                if (t === "p") {
                    const dir = us === "w" ? -1 : 1;
                    const startRow = us === "w" ? 6 : 1;
                    const promoRow = us === "w" ? 0 : 7;
                    const nr = r + dir;
                    if (!capturesOnly && nr >= 0 && nr < 8) {
                        const f1 = nr * 8 + c;
                        if (!b[f1]) {
                            if (nr === promoRow) {
                                for (const pr of ["q", "r", "b", "n"]) pseudo.push({ from: sq, to: f1, promo: pr });
                            } else {
                                pseudo.push({ from: sq, to: f1 });
                                if (r === startRow) {
                                    const f2 = (r + dir * 2) * 8 + c;
                                    if (!b[f2]) pseudo.push({ from: sq, to: f2 });
                                }
                            }
                        }
                    }
                    if (nr >= 0 && nr < 8) {
                        for (const dc of [-1, 1]) {
                            const nc = c + dc;
                            if (nc < 0 || nc > 7) continue;
                            const capSq = nr * 8 + nc;
                            if (b[capSq] && pieceColor(b[capSq]) === them) {
                                if (nr === promoRow) {
                                    for (const pr of ["q", "r", "b", "n"]) pseudo.push({ from: sq, to: capSq, promo: pr, cap: true });
                                } else {
                                    pseudo.push({ from: sq, to: capSq, cap: true });
                                }
                            } else if (capSq === st.ep) {
                                pseudo.push({ from: sq, to: capSq, ep: true, cap: true });
                            }
                        }
                    }
                } else if (t === "n") {
                    const dirs = [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]];
                    for (const [dr, dc] of dirs) {
                        const nr = r + dr, nc = c + dc;
                        if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
                        const to = nr * 8 + nc;
                        const target = b[to];
                        if (!target) { if (!capturesOnly) pseudo.push({ from: sq, to }); }
                        else if (pieceColor(target) === them) pseudo.push({ from: sq, to, cap: true });
                    }
                } else if (t === "k") {
                    for (let dr = -1; dr <= 1; dr++) {
                        for (let dc = -1; dc <= 1; dc++) {
                            if (!dr && !dc) continue;
                            const nr = r + dr, nc = c + dc;
                            if (nr < 0 || nr > 7 || nc < 0 || nc > 7) continue;
                            const to = nr * 8 + nc;
                            const target = b[to];
                            if (!target) { if (!capturesOnly) pseudo.push({ from: sq, to }); }
                            else if (pieceColor(target) === them) pseudo.push({ from: sq, to, cap: true });
                        }
                    }
                    if (!capturesOnly && !isSquareAttacked(b, sq, them)) {
                        if (us === "w" && sq === 60) {
                            if (st.castling.K && b[63] === "R" && !b[61] && !b[62] && !isSquareAttacked(b, 61, them) && !isSquareAttacked(b, 62, them)) {
                                pseudo.push({ from: 60, to: 62, castle: "K" });
                            }
                            if (st.castling.Q && b[56] === "R" && !b[59] && !b[58] && !b[57] && !isSquareAttacked(b, 59, them) && !isSquareAttacked(b, 58, them)) {
                                pseudo.push({ from: 60, to: 58, castle: "Q" });
                            }
                        } else if (us === "b" && sq === 4) {
                            if (st.castling.k && b[7] === "r" && !b[5] && !b[6] && !isSquareAttacked(b, 5, them) && !isSquareAttacked(b, 6, them)) {
                                pseudo.push({ from: 4, to: 6, castle: "k" });
                            }
                            if (st.castling.q && b[0] === "r" && !b[3] && !b[2] && !b[1] && !isSquareAttacked(b, 3, them) && !isSquareAttacked(b, 2, them)) {
                                pseudo.push({ from: 4, to: 2, castle: "q" });
                            }
                        }
                    }
                } else {
                    const dirs = t === "b" ? [[-1,-1],[-1,1],[1,-1],[1,1]]
                        : t === "r" ? [[-1,0],[1,0],[0,-1],[0,1]]
                        : [[-1,-1],[-1,1],[1,-1],[1,1],[-1,0],[1,0],[0,-1],[0,1]];
                    for (const [dr, dc] of dirs) {
                        let nr = r + dr, nc = c + dc;
                        while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
                            const to = nr * 8 + nc;
                            const target = b[to];
                            if (!target) {
                                if (!capturesOnly) pseudo.push({ from: sq, to });
                            } else {
                                if (pieceColor(target) === them) pseudo.push({ from: sq, to, cap: true });
                                break;
                            }
                            nr += dr; nc += dc;
                        }
                    }
                }
            }

            const legal = [];
            for (const mv of pseudo) {
                const undo = makeMove(st, mv);
                const kSq = findKing(st.board, us);
                if (kSq >= 0 && !isSquareAttacked(st.board, kSq, them)) legal.push(mv);
                unmakeMove(st, undo);
            }
            return legal;
        }

        function isInsufficientMaterial(board) {
            const pieces = [];
            for (let i = 0; i < 64; i++) {
                const p = board[i];
                if (p && p.toLowerCase() !== "k") pieces.push({ p: p.toLowerCase(), sq: i });
            }
            if (pieces.length === 0) return true;
            if (pieces.length === 1 && (pieces[0].p === "b" || pieces[0].p === "n")) return true;
            if (pieces.length === 2 && pieces[0].p === "b" && pieces[1].p === "b") {
                const c0 = ((pieces[0].sq >> 3) + (pieces[0].sq & 7)) & 1;
                const c1 = ((pieces[1].sq >> 3) + (pieces[1].sq & 7)) & 1;
                if (c0 === c1) return true;
            }
            return false;
        }

        function computeSan(st, mv, allLegal) {
            if (mv.castle === "K" || mv.castle === "k") return "O-O";
            if (mv.castle === "Q" || mv.castle === "q") return "O-O-O";
            const piece = st.board[mv.from];
            const type = piece.toLowerCase();
            let san = "";
            if (type === "p") {
                if (mv.cap || mv.ep) san += FILES[mv.from & 7] + "x";
                san += sqName(mv.to);
                if (mv.promo) san += "=" + mv.promo.toUpperCase();
            } else {
                san += type.toUpperCase();
                const ambig = allLegal.filter(m => m.from !== mv.from && m.to === mv.to && st.board[m.from] === piece);
                if (ambig.length) {
                    const sameFile = ambig.some(m => (m.from & 7) === (mv.from & 7));
                    const sameRank = ambig.some(m => (m.from >> 3) === (mv.from >> 3));
                    if (!sameFile) san += FILES[mv.from & 7];
                    else if (!sameRank) san += RANKS[mv.from >> 3];
                    else san += sqName(mv.from);
                }
                if (mv.cap) san += "x";
                san += sqName(mv.to);
            }
            const undo = makeMove(st, mv);
            const opp = st.turn;
            const oppKing = findKing(st.board, opp);
            const inChk = oppKing >= 0 && isSquareAttacked(st.board, oppKing, opp === "w" ? "b" : "w");
            if (inChk) {
                const replies = generateLegalMoves(st);
                san += replies.length === 0 ? "#" : "+";
            }
            unmakeMove(st, undo);
            return san;
        }

        function evaluateGameEnd(st, historyFens) {
            const legal = generateLegalMoves(st);
            const us = st.turn;
            const them = us === "w" ? "b" : "w";
            const kSq = findKing(st.board, us);
            const inCheck = kSq >= 0 && isSquareAttacked(st.board, kSq, them);
            if (legal.length === 0) {
                if (inCheck) return { over: true, result: them === "w" ? "white" : "black", reason: "Checkmate" };
                return { over: true, result: "draw", reason: "Stalemate" };
            }
            if (st.halfmove >= 100) return { over: true, result: "draw", reason: "50-Move Rule" };
            if (isInsufficientMaterial(st.board)) return { over: true, result: "draw", reason: "Insufficient Material" };
            if (Array.isArray(historyFens) && historyFens.length >= 6) {
                const curKey = toFen(st).split(" ").slice(0, 4).join(" ");
                let count = 0;
                for (const f of historyFens) if (f === curKey) count++;
                if (count >= 3) return { over: true, result: "draw", reason: "Threefold Repetition" };
            }
            return { over: false, inCheck, legal };
        }

        function computeCapturedMaterial(board) {
            const start = { p: 8, n: 2, b: 2, r: 2, q: 1 };
            const curW = { p: 0, n: 0, b: 0, r: 0, q: 0 };
            const curB = { p: 0, n: 0, b: 0, r: 0, q: 0 };
            let wScore = 0, bScore = 0;
            const vals = { p: 1, n: 3, b: 3, r: 5, q: 9 };
            for (let i = 0; i < 64; i++) {
                const p = board[i];
                if (!p) continue;
                const t = p.toLowerCase();
                if (t === "k") continue;
                if (isWhitePiece(p)) { curW[t]++; wScore += vals[t]; }
                else { curB[t]++; bScore += vals[t]; }
            }
            // Pieces captured BY white = missing black pieces
            const byW = [], byB = [];
            for (const t of ["q", "r", "b", "n", "p"]) {
                for (let i = 0; i < Math.max(0, start[t] - curB[t]); i++) byW.push(t);
                for (let i = 0; i < Math.max(0, start[t] - curW[t]); i++) byB.push(t.toUpperCase());
            }
            return { byW, byB, diffW: wScore - bScore, diffB: bScore - wScore };
        }

        // ---------- Alpha-Beta + Quiescence Chess AI ----------
        function evaluateBoard(st) {
            const b = st.board;
            let score = 0;
            let nonPawnMat = 0;
            let wBishops = 0, bBishops = 0;
            for (let i = 0; i < 64; i++) {
                const p = b[i];
                if (!p) continue;
                const t = p.toLowerCase();
                if (t !== "p" && t !== "k") nonPawnMat += PIECE_VAL[t];
                if (p === "B") wBishops++;
                else if (p === "b") bBishops++;
            }
            const endgame = nonPawnMat <= 2600;
            for (let i = 0; i < 64; i++) {
                const p = b[i];
                if (!p) continue;
                const isW = isWhitePiece(p);
                const t = p.toLowerCase();
                const idx = isW ? i : ((7 - (i >> 3)) * 8 + (i & 7));
                const tbl = (t === "k" && endgame) ? PST.ke : PST[t];
                const v = PIECE_VAL[t] + (tbl ? tbl[idx] : 0);
                score += isW ? v : -v;
            }
            if (wBishops >= 2) score += 28;
            if (bBishops >= 2) score -= 28;
            return st.turn === "w" ? score : -score;
        }

        function orderMoves(st, moves) {
            const b = st.board;
            return moves.sort((a, c) => {
                const sa = (a.cap ? (10 * (PIECE_VAL[(b[a.to] || "p").toLowerCase()] || 100) - (PIECE_VAL[(b[a.from] || "p").toLowerCase()] || 100)) : 0) + (a.promo ? 800 : 0) + (a.castle ? 50 : 0);
                const sc = (c.cap ? (10 * (PIECE_VAL[(b[c.to] || "p").toLowerCase()] || 100) - (PIECE_VAL[(b[c.from] || "p").toLowerCase()] || 100)) : 0) + (c.promo ? 800 : 0) + (c.castle ? 50 : 0);
                return sc - sa;
            });
        }

        function chooseBotMove(st, bot) {
            const legal = generateLegalMoves(st);
            if (!legal.length) return null;
            if (legal.length === 1) return legal[0];
            if (bot.randChance > 0 && Math.random() < bot.randChance) {
                return legal[Math.floor(Math.random() * legal.length)];
            }
            // True beginner mode (250–400 ELO): zero lookahead, just grabs a random capture or random move
            if (bot.depth <= 0) {
                const caps = legal.filter(m => m.cap || m.promo);
                if (caps.length) return caps[Math.floor(Math.random() * caps.length)];
                return legal[Math.floor(Math.random() * legal.length)];
            }
            let nodes = 0;
            const maxNodes = bot.maxNodes || (bot.strong ? 65000 : 28000);
            const startAt = performance.now();
            const maxMs = bot.maxMs || (bot.strong ? 480 : 260);

            function quiesce(alpha, beta, qDepth) {
                const stand = evaluateBoard(st);
                if (stand >= beta) return beta;
                if (stand > alpha) alpha = stand;
                if (qDepth <= 0 || ++nodes > maxNodes || (nodes & 511) === 0 && (performance.now() - startAt) > maxMs) return alpha;
                const caps = orderMoves(st, generateLegalMoves(st, true));
                for (const mv of caps) {
                    const undo = makeMove(st, mv);
                    const sc = -quiesce(-beta, -alpha, qDepth - 1);
                    unmakeMove(st, undo);
                    if (sc >= beta) return beta;
                    if (sc > alpha) alpha = sc;
                }
                return alpha;
            }

            function search(depth, alpha, beta) {
                if (++nodes > maxNodes || ((nodes & 511) === 0 && (performance.now() - startAt) > maxMs)) {
                    return evaluateBoard(st);
                }
                const moves = generateLegalMoves(st);
                if (!moves.length) {
                    const us = st.turn;
                    const kSq = findKing(st.board, us);
                    const chk = kSq >= 0 && isSquareAttacked(st.board, kSq, us === "w" ? "b" : "w");
                    return chk ? (-100000 - depth * 100) : 0;
                }
                if (depth <= 0) return (bot.qDepth || 0) > 0 ? quiesce(alpha, beta, bot.qDepth) : evaluateBoard(st);
                orderMoves(st, moves);
                let best = -999999;
                for (const mv of moves) {
                    const undo = makeMove(st, mv);
                    const sc = -search(depth - 1, -beta, -alpha);
                    unmakeMove(st, undo);
                    if (sc > best) best = sc;
                    if (sc > alpha) alpha = sc;
                    if (alpha >= beta) break;
                }
                return best;
            }

            orderMoves(st, legal);
            let bestMove = legal[0];
            let bestScore = -999999;
            for (const mv of legal) {
                const undo = makeMove(st, mv);
                let sc = -search(bot.depth - 1, -999999, 999999);
                unmakeMove(st, undo);
                if (bot.noise > 0) sc += (Math.random() * 2 - 1) * bot.noise;
                if (sc > bestScore) { bestScore = sc; bestMove = mv; }
            }
            return bestMove;
        }

        // ---------- Cloudflare Worker Chess Bridge (via authenticated api.command) ----------
        let reqSeq = 0;
        let bridgeState = "unknown"; // unknown | ready | needs_restart
        const pendingReqs = new Map();
        const sendCmd = c => {
            if (typeof api.command === "function") api.command(c);
            else console.log("[skycord] cmd:" + c);
        };
        api.on(window, "skycord-chess-res", e => {
            const d = e.detail || {};
            if (!d.reqId) return;
            bridgeState = "ready";
            const cb = pendingReqs.get(d.reqId);
            if (!cb) return;
            pendingReqs.delete(d.reqId);
            cb(d);
        });

        function chessApi(method, path, body) {
            return new Promise(resolve => {
                if (bridgeState === "needs_restart") {
                    resolve({ ok: false, needsRestart: true, error: "Quit Discord from the system tray and reopen it once to connect to the live Chess server" });
                    return;
                }
                const reqId = "ch_" + (++reqSeq) + "_" + Date.now().toString(36);
                let done = false;
                const finish = res => {
                    if (done) return;
                    done = true;
                    pendingReqs.delete(reqId);
                    resolve(res || { ok: false, error: "Server timeout" });
                };
                const waitMs = bridgeState === "ready" ? 4500 : 900;
                const timer = setTimeout(() => {
                    if (bridgeState === "unknown") bridgeState = "needs_restart";
                    finish({ ok: false, timeout: true, needsRestart: bridgeState === "needs_restart", error: "Restart Discord once (quit from tray) to activate live Chess server" });
                }, waitMs);
                pendingReqs.set(reqId, res => { clearTimeout(timer); finish(res); });
                sendCmd("bc:chess:" + JSON.stringify({ reqId, method, path, body }));
            });
        }

        function getMe() {
            try {
                const US = api.stores && api.stores.get("UserStore");
                const me = US && US.getCurrentUser && US.getCurrentUser();
                if (me && me.id) {
                    return {
                        userId: String(me.id),
                        username: String(me.username || "Player"),
                        globalName: String(me.globalName || me.username || "Player"),
                        avatar: String(me.avatar || "")
                    };
                }
            } catch { }
            return { userId: "", username: "You", globalName: "You", avatar: "" };
        }

        function avatarUrl(userId, avatar) {
            if (userId && avatar) return `https://cdn.discordapp.com/avatars/${userId}/${avatar}.webp?size=64`;
            return "";
        }

        // ---------- Chat Box Invite Inserter ----------
        const findEditor = () =>
            document.querySelector('[class*="channelTextArea_"] [role="textbox"][data-slate-editor="true"]')
            || document.querySelector('[class*="channelTextArea"] [role="textbox"][data-slate-editor="true"]')
            || document.querySelector('[role="textbox"][data-slate-editor="true"]');

        function dropInviteToChat(code, modeObjOrLabel) {
            const mLbl = typeof modeObjOrLabel === "string" ? modeObjOrLabel : (modeObjOrLabel ? modeObjOrLabel.label : "Blitz 5+0");
            const text = `\u265F\uFE0F Skycord Chess Challenge (${mLbl}) \u2014 Code: ${code}`;
            const box = findEditor();
            if (box) {
                box.focus();
                const before = box.textContent || "";
                try {
                    const dt = new DataTransfer();
                    dt.setData("text/plain", text);
                    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
                } catch { }
                if ((box.textContent || "") === before) {
                    try { box.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: text, bubbles: true, cancelable: true })); } catch { }
                }
                if ((box.textContent || "") === before) {
                    try { document.execCommand("insertText", false, text); } catch { }
                }
                if ((box.textContent || "") !== before) {
                    api.toast("Challenge pasted into chat — press Enter to send!", "#81b64c", 2400);
                    return;
                }
            }
            try {
                navigator.clipboard.writeText(text);
                api.toast("Challenge copied to clipboard (" + code + ")", "#81b64c", 2200);
            } catch { }
        }

        // ---------- Styles (Authentic Chess.com Dark Charcoal + Green Palette) ----------
        api.addStyle(`
#sc-chess-overlay{
    position:fixed;inset:0;z-index:100040;
    background:rgba(0,0,0,.64);backdrop-filter:blur(5px);
    display:flex;align-items:center;justify-content:center;padding:16px;
    font-family:var(--font-primary,Inter,system-ui,sans-serif);
    user-select:none;
}
#sc-chess-app{
    width:min(860px,96vw);height:min(640px,93vh);
    display:grid;grid-template-columns:minmax(360px,1fr) 312px;
    border-radius:12px;overflow:hidden;
    background:#302e2b;color:#f1f1f1;
    border:1px solid rgba(255,255,255,.1);
    box-shadow:0 24px 70px rgba(0,0,0,.72);
}
#sc-chess-app *{box-sizing:border-box}
.sc-ch-left{
    display:flex;flex-direction:column;justify-content:space-between;align-items:center;
    padding:12px 16px;background:#262421;gap:8px;min-width:0;min-height:0;
}
.sc-ch-pbar{
    width:100%;max-width:496px;display:flex;align-items:center;gap:9px;
    padding:5px 8px;border-radius:7px;background:#2f2d2a;
}
.sc-ch-av{
    width:30px;height:30px;border-radius:6px;flex:0 0 auto;overflow:hidden;
    background:#3e3b37;display:flex;align-items:center;justify-content:center;
    font-weight:800;font-size:13px;color:#fff;
}
.sc-ch-av img{width:100%;height:100%;object-fit:cover;display:block}
.sc-ch-pinfo{min-width:0;flex:1;display:flex;flex-direction:column;gap:1px}
.sc-ch-pname-row{display:flex;align-items:center;gap:6px;min-width:0}
.sc-ch-pname{font-size:13px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sc-ch-elo{font-size:11.5px;font-weight:600;color:rgba(255,255,255,.6);font-family:ui-monospace,Consolas,monospace}
.sc-ch-caps{display:flex;align-items:center;gap:1px;height:14px;overflow:hidden}
.sc-ch-cap-ic{width:12px;height:12px;margin-right:-3px;opacity:.88}
.sc-ch-cap-ic svg{width:100%;height:100%;display:block}
.sc-ch-mat{font-size:10.5px;font-weight:700;color:rgba(255,255,255,.65);margin-left:5px}
.sc-ch-clock{
    padding:5px 10px;border-radius:5px;min-width:68px;text-align:center;
    font-family:ui-monospace,Consolas,monospace;font-size:14px;font-weight:800;
    background:#1f1d1a;color:rgba(255,255,255,.55);border:1px solid rgba(255,255,255,.06);
}
.sc-ch-clock.active{background:#fff;color:#1b1a18}
.sc-ch-clock.low{background:#b83737;color:#fff}

.sc-ch-board-wrap{
    position:relative;width:min(496px,calc(93vh - 132px),calc(96vw - 360px));
    aspect-ratio:1/1;border-radius:4px;overflow:hidden;
    box-shadow:0 8px 26px rgba(0,0,0,.5);flex:0 0 auto;
}
.sc-ch-board{
    width:100%;height:100%;display:grid;
    grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);
}
.sc-ch-sq{
    position:relative;display:flex;align-items:center;justify-content:center;
    cursor:pointer;overflow:hidden;
}
.sc-ch-sq.light{background:var(--ch-light,#eeeed2)}
.sc-ch-sq.dark{background:var(--ch-dark,#769656)}
.sc-ch-sq.last::before{content:"";position:absolute;inset:0;background:rgba(245,246,130,.52);pointer-events:none}
.sc-ch-sq.sel::before{content:"";position:absolute;inset:0;background:rgba(246,246,105,.65);pointer-events:none}
.sc-ch-sq.chk::after{
    content:"";position:absolute;inset:0;pointer-events:none;
    background:radial-gradient(circle at center,rgba(235,35,35,.88) 0%,rgba(220,25,25,.45) 55%,transparent 80%);
}
.sc-ch-coord-r{position:absolute;top:2px;left:3px;font-size:10px;font-weight:800;line-height:1;pointer-events:none}
.sc-ch-coord-f{position:absolute;bottom:2px;right:3px;font-size:10px;font-weight:800;line-height:1;pointer-events:none}
.sc-ch-sq.light .sc-ch-coord-r,.sc-ch-sq.light .sc-ch-coord-f{color:var(--ch-cl,#769656)}
.sc-ch-sq.dark .sc-ch-coord-r,.sc-ch-sq.dark .sc-ch-coord-f{color:var(--ch-cd,#eeeed2)}
.sc-ch-piece{
    position:relative;z-index:2;width:88%;height:88%;
    display:flex;align-items:center;justify-content:center;
    filter:drop-shadow(0 2px 2px rgba(0,0,0,.32));
    pointer-events:none;transition:transform .08s ease;
}
.sc-ch-svg{width:100%;height:100%;display:block}
.sc-ch-dot{
    position:relative;z-index:3;width:30%;height:30%;border-radius:50%;
    background:rgba(0,0,0,.18);pointer-events:none;
}
.sc-ch-ring{
    position:absolute;inset:5%;z-index:3;border-radius:50%;
    border:5px solid rgba(0,0,0,.18);pointer-events:none;
}
.sc-ch-ghost{
    position:fixed;z-index:100060;width:58px;height:58px;pointer-events:none;
    transform:translate(-50%,-50%) scale(1.12);
    filter:drop-shadow(0 8px 14px rgba(0,0,0,.55));
}
.sc-ch-promo{
    position:absolute;inset:0;z-index:20;background:rgba(0,0,0,.55);
    display:flex;align-items:center;justify-content:center;gap:8px;
}
.sc-ch-promo-btn{
    width:62px;height:62px;border-radius:8px;border:2px solid rgba(255,255,255,.22);
    background:#302e2b;cursor:pointer;padding:6px;transition:transform .1s,border-color .1s;
}
.sc-ch-promo-btn:hover{transform:scale(1.08);border-color:#81b64c;background:#3a3834}

.sc-ch-end-banner{
    position:absolute;inset:0;z-index:18;background:rgba(18,17,15,.72);
    display:flex;align-items:center;justify-content:center;padding:18px;
}
.sc-ch-end-card{
    width:min(290px,92%);padding:18px;border-radius:10px;background:#262421;
    border:1px solid rgba(255,255,255,.14);text-align:center;
    box-shadow:0 16px 40px rgba(0,0,0,.6);
}
.sc-ch-end-title{font-size:22px;font-weight:800;color:#fff;margin-bottom:3px}
.sc-ch-end-sub{font-size:12.5px;color:rgba(255,255,255,.68);margin-bottom:12px}
.sc-ch-end-elo{
    display:inline-flex;align-items:center;gap:8px;padding:6px 14px;border-radius:8px;
    background:#1f1d1a;margin-bottom:14px;font-family:ui-monospace,Consolas,monospace;
    font-size:16px;font-weight:800;
}
.sc-ch-end-elo .pos{color:#81b64c}
.sc-ch-end-elo .neg{color:#e05656}

.sc-ch-right{
    display:flex;flex-direction:column;background:#262421;
    border-left:1px solid rgba(255,255,255,.08);min-height:0;
}
.sc-ch-rhdr{
    display:flex;align-items:center;gap:8px;padding:10px 12px;
    background:#211f1c;border-bottom:1px solid rgba(255,255,255,.07);
}
.sc-ch-brand{font-size:14px;font-weight:800;color:#fff;display:flex;align-items:center;gap:6px}
.sc-ch-brand span{color:#81b64c}
.sc-ch-myelo{
    margin-left:auto;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;
    background:rgba(129,182,76,.16);color:#a3d160;font-family:ui-monospace,Consolas,monospace;
}
.sc-ch-iconbtn{
    width:26px;height:26px;border-radius:6px;border:0;background:transparent;
    color:rgba(255,255,255,.65);cursor:pointer;font-size:14px;display:inline-flex;align-items:center;justify-content:center;
}
.sc-ch-iconbtn:hover{background:rgba(255,255,255,.1);color:#fff}

.sc-ch-tabs{display:grid;grid-template-columns:repeat(3,1fr);background:#211f1c;border-bottom:1px solid rgba(255,255,255,.07)}
.sc-ch-tab{
    padding:9px 6px;border:0;border-bottom:2px solid transparent;background:transparent;
    color:rgba(255,255,255,.58);font-size:12px;font-weight:700;cursor:pointer;
}
.sc-ch-tab:hover{color:#fff}
.sc-ch-tab.active{color:#fff;border-bottom-color:#81b64c;background:#262421}

.sc-ch-rbody{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px;min-height:0}
.sc-ch-sec{font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:rgba(255,255,255,.5)}
.sc-ch-btn-green{
    width:100%;padding:10px 12px;border-radius:8px;border:0;
    background:#81b64c;color:#fff;font-size:13.5px;font-weight:800;cursor:pointer;
    box-shadow:0 3px 0 #45753c;transition:filter .12s,transform .08s;
}
.sc-ch-btn-green:hover{filter:brightness(1.08)}
.sc-ch-btn-green:active{transform:translateY(2px);box-shadow:0 1px 0 #45753c}
.sc-ch-btn{
    padding:7px 10px;border-radius:7px;border:1px solid rgba(255,255,255,.12);
    background:#33312d;color:#eee;font-size:12px;font-weight:700;cursor:pointer;
}
.sc-ch-btn:hover{background:#403d38}
.sc-ch-btn.danger{background:rgba(224,86,86,.16);border-color:rgba(224,86,86,.4);color:#ff8a8a}
.sc-ch-sel,.sc-ch-inp{
    width:100%;height:34px;padding:0 10px;border-radius:7px;
    border:1px solid rgba(255,255,255,.12);background:#1b1a18;color:#fff;font-size:12.5px;outline:none;
}
.sc-ch-inp:focus,.sc-ch-sel:focus{border-color:#81b64c}

.sc-ch-bot-card{
    display:flex;align-items:center;gap:9px;padding:8px 9px;border-radius:8px;
    background:#302e2b;border:1px solid rgba(255,255,255,.07);cursor:pointer;transition:all .12s;
}
.sc-ch-bot-card:hover{background:#393632;border-color:rgba(129,182,76,.5)}
.sc-ch-bot-card.sel{border-color:#81b64c;background:rgba(129,182,76,.14)}
.sc-ch-bot-badge{
    width:34px;height:34px;border-radius:8px;display:flex;align-items:center;justify-content:center;
    font-size:18px;font-weight:800;color:#111;flex:0 0 auto;
}
.sc-ch-bot-meta{min-width:0;flex:1}
.sc-ch-bot-name{font-size:12.5px;font-weight:700;color:#fff;display:flex;align-items:center;gap:6px}
.sc-ch-bot-elo{font-size:11px;font-weight:700;color:#a3d160;font-family:ui-monospace,Consolas,monospace}
.sc-ch-bot-desc{font-size:10.5px;color:rgba(255,255,255,.55);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}

.sc-ch-moves{
    flex:1;overflow-y:auto;border-radius:8px;background:#1f1d1a;padding:6px;
    font-family:ui-monospace,Consolas,monospace;font-size:12px;min-height:140px;
}
.sc-ch-mrow{display:grid;grid-template-columns:30px 1fr 1fr;padding:3px 6px;border-radius:4px}
.sc-ch-mrow:nth-child(odd){background:rgba(255,255,255,.03)}
.sc-ch-mnum{color:rgba(255,255,255,.4)}
.sc-ch-mcell{color:#eef1f6;font-weight:600}

.sc-ch-lb-row{
    display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:8px;
    background:#302e2b;border:1px solid rgba(255,255,255,.06);
}
.sc-ch-lb-row.me{border-color:rgba(129,182,76,.65);background:rgba(129,182,76,.12)}
.sc-ch-lb-rk{width:24px;text-align:center;font-weight:800;font-size:12px;font-family:ui-monospace,Consolas,monospace;color:rgba(255,255,255,.65)}
.sc-ch-lb-rk.r1{color:#ffd54f}.sc-ch-lb-rk.r2{color:#cfd8dc}.sc-ch-lb-rk.r3{color:#d7975c}
.sc-ch-lb-elo{margin-left:auto;font-family:ui-monospace,Consolas,monospace;font-size:13px;font-weight:800;color:#a3d160}
.sc-ch-lb-wl{font-size:10px;color:rgba(255,255,255,.52)}

.sc-ch-room-box{
    padding:10px;border-radius:8px;background:#1f1d1a;border:1px solid rgba(129,182,76,.4);
    display:flex;flex-direction:column;gap:7px;text-align:center;
}
.sc-ch-code{font-family:ui-monospace,Consolas,monospace;font-size:20px;font-weight:800;letter-spacing:.1em;color:#a3d160}

.sc-ch-hdr-btn{
    display:inline-flex;align-items:center;justify-content:center;gap:4px;
    height:24px;padding:0 8px;border-radius:6px;border:1px solid rgba(129,182,76,.35);
    background:rgba(129,182,76,.14);color:#b7e378;font-size:11.5px;font-weight:700;
    cursor:pointer;margin-right:6px;transition:all .12s;
}
.sc-ch-hdr-btn:hover{background:rgba(129,182,76,.26);color:#fff}

.sc-ch-invite-pill{
    display:inline-flex;align-items:center;gap:6px;margin-top:5px;
    padding:5px 11px;border-radius:7px;border:0;
    background:#81b64c;color:#fff;font-size:12px;font-weight:800;
    cursor:pointer;box-shadow:0 2px 0 #45753c;transition:filter .12s;
}
.sc-ch-invite-pill:hover{filter:brightness(1.1)}
#sc-ch-duel-toast{
    position:fixed;right:20px;bottom:20px;z-index:100055;width:320px;
    padding:12px 13px;border-radius:11px;background:#262421;color:#f1f1f1;
    border:1px solid rgba(129,182,76,.55);
    box-shadow:0 16px 44px rgba(0,0,0,.68);
    font-family:var(--font-primary,Inter,system-ui,sans-serif);
    display:flex;flex-direction:column;gap:9px;
}
.sc-ch-dt-hdr{display:flex;align-items:center;gap:8px}
.sc-ch-dt-title{font-size:12.5px;font-weight:800;color:#a3d160}
.sc-ch-dt-sub{font-size:12px;color:#fff;line-height:1.35}
.sc-ch-dt-acts{display:flex;gap:6px;align-items:center}
.sc-ch-dt-mute{margin-left:auto;background:transparent;border:0;color:rgba(255,255,255,.48);font-size:10.5px;cursor:pointer;text-decoration:underline}
.sc-ch-dt-mute:hover{color:#fff}
.sc-ch-toggle-row{
    display:flex;align-items:center;justify-content:space-between;gap:8px;
    padding:7px 9px;border-radius:8px;background:#1f1d1a;border:1px solid rgba(255,255,255,.07);
    font-size:11.5px;color:rgba(235,240,245,.86);
}
.sc-ch-sw{
    width:34px;height:18px;border-radius:999px;border:0;padding:2px;cursor:pointer;
    background:rgba(255,255,255,.18);display:flex;align-items:center;transition:background .15s;
}
.sc-ch-sw.on{background:#81b64c;justify-content:flex-end}
.sc-ch-sw i{width:14px;height:14px;border-radius:50%;background:#fff;display:block}
.sc-ch-mode-box{display:flex;flex-direction:column;gap:5px;padding:8px;border-radius:8px;background:#1f1d1a;border:1px solid rgba(255,255,255,.07)}
.sc-ch-mode-cat{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.sc-ch-mode-tag{width:54px;flex:0 0 auto;font-size:10.5px;font-weight:700;color:rgba(255,255,255,.65);display:inline-flex;align-items:center;gap:3px}
.sc-ch-mchip{
    flex:1;min-width:44px;height:25px;padding:0 6px;border-radius:6px;
    border:1px solid rgba(255,255,255,.1);background:#2c2a27;color:#ddd;
    font-size:11px;font-weight:700;cursor:pointer;transition:all .1s;
    font-family:ui-monospace,Consolas,monospace;
}
.sc-ch-mchip:hover{background:#3a3733;color:#fff}
.sc-ch-mchip.sel{background:rgba(129,182,76,.22);border-color:#81b64c;color:#c2f086}
`);

        // ---------- Game Controller State ----------
        let overlay = null;
        let activeTab = "play"; // play | moves | leaderboard
        let selectedBotId = "elani";
        let selectedModeKey = api.settings.get("modeKey", "5+0");
        let selectedTc = getModeObj(selectedModeKey).sec;
        let selectedInc = getModeObj(selectedModeKey).inc;
        let selectedSide = "white";
        let boardThemeKey = api.settings.get("boardTheme", "chesscom");

        const setModeKey = key => {
            const m = getModeObj(key);
            selectedModeKey = m.key;
            selectedTc = m.sec;
            selectedInc = m.inc;
            api.settings.set("modeKey", m.key);
        };

        let mode = "bot"; // bot | pvp
        let myColor = "w";
        let flipped = false;
        let st = parseFen(START_FEN);
        let historyFens = [START_FEN.split(" ").slice(0, 4).join(" ")];
        let moveList = []; // [{ san, from, to, by }]
        let lastMove = null;
        let selectedSq = -1;
        let legalForSel = [];
        let pendingPromo = null; // { from, to }
        let gameStatus = "idle"; // idle | waiting | playing | finished
        let gameResult = null; // white | black | draw
        let gameReason = "";
        let lastEloChange = null; // { elo, delta }
        let activeBot = BOTS[2];
        let botThinking = false;
        let botThinkTimer = 0;
        // Bot practice move timeline for instant Back (Undo) / Forward (Redo)
        let botTimeline = [];
        let botTimelineIdx = 0;

        function pushBotSnapshot() {
            if (mode !== "bot") return;
            const snap = {
                fen: toFen(st),
                lastMove: lastMove ? { from: lastMove.from, to: lastMove.to } : null,
                moveList: moveList.map(m => Object.assign({}, m)),
                historyFens: historyFens.slice()
            };
            botTimeline = botTimeline.slice(0, botTimelineIdx + 1);
            botTimeline.push(snap);
            botTimelineIdx = botTimeline.length - 1;
        }

        function jumpBotTimeline(nextIdx) {
            if (mode !== "bot" || nextIdx < 0 || nextIdx >= botTimeline.length) return;
            clearTimeout(botThinkTimer);
            botThinkTimer = 0;
            botThinking = false;
            botTimelineIdx = nextIdx;
            const snap = botTimeline[botTimelineIdx];
            st = parseFen(snap.fen);
            lastMove = snap.lastMove ? { from: snap.lastMove.from, to: snap.lastMove.to } : null;
            moveList = snap.moveList.map(m => Object.assign({}, m));
            historyFens = snap.historyFens.slice();
            selectedSq = -1;
            legalForSel = [];
            pendingPromo = null;
            gameStatus = "playing";
            gameResult = null;
            gameReason = "";
            lastEloChange = null;
            playSfx("move");
            renderAll();
            startClocks();
        }

        function botStepBack() {
            if (mode !== "bot" || botTimelineIdx <= 0) return;
            // Jump back to the player's turn so you can immediately fix a misclick or try another move
            let target = botTimelineIdx - 1;
            if (target > 0 && parseFen(botTimeline[target].fen).turn !== myColor) target--;
            jumpBotTimeline(target);
        }

        function botStepForward() {
            if (mode !== "bot" || botTimelineIdx >= botTimeline.length - 1) return;
            let target = botTimelineIdx + 1;
            if (target < botTimeline.length - 1 && parseFen(botTimeline[target].fen).turn !== myColor) target++;
            jumpBotTimeline(target);
        }

        // PvP state
        let pvpCode = "";
        let pvpGame = null;
        let pvpPollTimer = 0;

        // Clocks
        let wTimeMs = 300000, bTimeMs = 300000, clockTickAt = 0, clockTimer = 0;

        // Leaderboard cache (starts at 400 ELO just like Chess.com — Competitive PvP only)
        let myElo = Number(api.settings.get("cachedElo", 400)) || 400;
        let nextEloResetAt = Number(api.settings.get("nextResetAt", 0)) || 0;
        let nextDuelAt = Number(api.settings.get("nextDuelAt", 0)) || 0;
        let confirmResetUntil = 0;
        let lbData = null; // { leaderboard, total, me }
        let openGames = [];
        let duelCdTimer = 0;
        let inboxTimer = 0;
        let duelToastEl = null;
        const dismissedDuels = new Set();

        const fmtMinSec = remMs => {
            const s = Math.max(0, Math.ceil(remMs / 1000));
            return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
        };

        async function setAllowDuelsPref(allow) {
            api.settings.set("allowDuels", !!allow);
            if (!allow && duelToastEl) { duelToastEl.remove(); duelToastEl = null; }
            const me = getMe();
            if (me.userId) {
                await chessApi("POST", "/chess/prefs", { userId: me.userId, allowDuels: !!allow });
            }
            if (overlay) renderSidebarBody();
        }
        syncDuelPref = setAllowDuelsPref;

        async function sendDirectDuel(rawTarget) {
            const target = String(rawTarget || "").trim().replace(/^@+/, "");
            if (!target) { api.toast("Enter a Skycord @handle or username", "#f0b232", 2000); return; }
            const now = Date.now();
            if (nextDuelAt > now) {
                api.toast(`Duel cooldown: wait ${fmtMinSec(nextDuelAt - now)}`, "#e8c478", 2200);
                return;
            }
            const me = getMe();
            if (!me.userId) { api.toast("Discord user not ready yet", "#f0b232", 2000); return; }
            const md = getModeObj(selectedModeKey);
            const r = await chessApi("POST", "/chess/duel", {
                userId: me.userId, username: me.username, globalName: me.globalName, avatar: me.avatar,
                target, timeControl: md.sec, increment: md.inc, modeKey: md.key, color: selectedSide
            });
            if (r.data && r.data.nextDuelAt) {
                nextDuelAt = Number(r.data.nextDuelAt);
                api.settings.set("nextDuelAt", nextDuelAt);
            }
            if (!r.ok || !r.data || !r.data.game) {
                api.toast(r.error || "Could not send duel request", "#f25f66", 3000);
                renderSidebarBody();
                return;
            }
            nextDuelAt = Number(r.data.nextDuelAt) || (Date.now() + 5 * 60 * 1000);
            api.settings.set("nextDuelAt", nextDuelAt);
            lastEloChange = null;
            selectedSq = -1;
            legalForSel = [];
            activeTab = "moves";
            applyPvpState(r.data.game);
            startPvpPoll();
            api.toast(`Duel sent to ${r.data.targetName || target}! (5m cooldown)`, "#81b64c", 2800);
        }

        function showIncomingDuelToast(duel) {
            if (!duel || !duel.code || dismissedDuels.has(duel.code)) return;
            if (api.settings.get("allowDuels", true) === false) return;
            if (mode === "pvp" && pvpCode === duel.code) return;
            if (duelToastEl) {
                if (duelToastEl.getAttribute("data-code") === duel.code) return;
                duelToastEl.remove();
            }
            playSfx("check");
            const modeLbl = duel.modeLabel || (duel.tc > 0 ? `${Math.round(duel.tc / 60)}+${duel.inc || 0}` : "Unlimited");
            const duelGap = Math.abs((Number(duel.fromElo) || 400) - myElo);
            const tcTxt = `${modeLbl} \u00B7 ${duelGap > 150 ? "Unrated (>150 ELO diff)" : "Ranked"}`;
            const av = h("div", { class: "sc-ch-av", style: "width:32px;height:32px" });
            const url = avatarUrl(duel.fromId, duel.fromAvatar);
            if (url) av.append(h("img", { src: url, alt: "" }));
            else av.textContent = (duel.fromName || "P")[0].toUpperCase();

            const accBtn = h("button", { type: "button", class: "sc-ch-btn-green", style: "width:auto;padding:6px 14px;font-size:12px" }, "\u2694 Accept");
            accBtn.addEventListener("click", () => {
                dismissedDuels.add(duel.code);
                if (duelToastEl) { duelToastEl.remove(); duelToastEl = null; }
                openChess(duel.code);
            });
            const decBtn = h("button", { type: "button", class: "sc-ch-btn", style: "padding:6px 11px;font-size:12px" }, "Decline");
            decBtn.addEventListener("click", () => {
                dismissedDuels.add(duel.code);
                if (duelToastEl) { duelToastEl.remove(); duelToastEl = null; }
                const me = getMe();
                if (me.userId) chessApi("POST", "/chess/duel-decline", { userId: me.userId, code: duel.code });
            });
            const muteBtn = h("button", { type: "button", class: "sc-ch-dt-mute" }, "Turn off duels");
            muteBtn.addEventListener("click", () => {
                dismissedDuels.add(duel.code);
                setAllowDuelsPref(false);
                api.toast("Chess duel requests turned OFF", "#a8b2c4", 2200);
            });

            duelToastEl = h("div", { id: "sc-ch-duel-toast", "data-code": duel.code },
                h("div", { class: "sc-ch-dt-hdr" },
                    av,
                    h("div", { style: "min-width:0;flex:1" },
                        h("div", { class: "sc-ch-dt-title" }, "\u265F Incoming Chess Duel"),
                        h("div", { class: "sc-ch-dt-sub" }, `${duel.fromName} (${duel.fromElo || 400} ELO) \u00B7 ${tcTxt}`)
                    )
                ),
                h("div", { class: "sc-ch-dt-acts" }, accBtn, decBtn, muteBtn)
            );
            document.body.append(duelToastEl);
        }

        async function pollDuelInbox() {
            if (document.hidden || api.settings.get("allowDuels", true) === false) return;
            const me = getMe();
            if (!me.userId) return;
            const r = await chessApi("GET", "/chess/inbox?userId=" + encodeURIComponent(me.userId));
            if (r.ok && r.data && Array.isArray(r.data.duels) && r.data.duels.length) {
                const next = r.data.duels.find(d => d && d.code && !dismissedDuels.has(d.code));
                if (next) showIncomingDuelToast(next);
            }
        }

        const fmtCooldown = remMs => {
            const d = Math.floor(remMs / 86400000);
            const hr = Math.max(1, Math.ceil((remMs % 86400000) / 3600000));
            return d > 0 ? `${d}d ${hr}h` : `${hr}h`;
        };

        let resettingElo = false;
        let registeredOnLb = false;

        async function triggerWeeklyEloReset(confirmed) {
            const now = Date.now();
            if (resettingElo) return;
            if (nextEloResetAt > now) {
                api.toast(`ELO reset available in ${fmtCooldown(nextEloResetAt - now)}`, "#e8c478", 2200);
                return;
            }
            if (!confirmed) {
                confirmResetUntil = now + 8000;
                renderSidebarBody();
                return;
            }
            confirmResetUntil = 0;
            resettingElo = true;
            const me = getMe();
            const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
            try {
                if (me.userId && bridgeState !== "needs_restart") {
                    const r = await chessApi("POST", "/chess/reset-elo", {
                        userId: me.userId, username: me.username, globalName: me.globalName, avatar: me.avatar
                    });
                    if (r.ok && r.data) {
                        myElo = Number(r.data.elo) || 400;
                        nextEloResetAt = Number(r.data.nextResetAt) || (now + WEEK_MS);
                        api.settings.set("cachedElo", myElo);
                        api.settings.set("nextResetAt", nextEloResetAt);
                        api.toast("ELO reset to 400! (Next reset in 7 days)", "#81b64c", 2200);
                        resettingElo = false;
                        renderAll();
                        refreshLeaderboard();
                        return;
                    }
                    if (r.data && r.data.nextResetAt) {
                        nextEloResetAt = Number(r.data.nextResetAt);
                        api.settings.set("nextResetAt", nextEloResetAt);
                        resettingElo = false;
                        renderSidebarBody();
                        api.toast(r.error || "Weekly reset already used", "#e8c478", 2400);
                        return;
                    }
                    if (r.error && !r.timeout && !r.needsRestart) {
                        resettingElo = false;
                        api.toast(r.error, "#f25f66", 2600);
                        renderSidebarBody();
                        return;
                    }
                }
                // Instant local reset when offline / waiting for Discord restart
                myElo = 400;
                nextEloResetAt = now + WEEK_MS;
                api.settings.set("cachedElo", 400);
                api.settings.set("nextResetAt", nextEloResetAt);
                api.toast("ELO reset to 400!", "#81b64c", 2000);
            } finally {
                resettingElo = false;
                renderAll();
            }
        }

        // Dragging state
        let dragFrom = -1;
        let dragGhost = null;

        const fmtClock = ms => {
            if (selectedTc === 0 && mode === "bot") return "\u221E";
            if (mode === "pvp" && pvpGame && pvpGame.timeControl === 0) return "\u221E";
            const s = Math.max(0, Math.ceil(ms / 1000));
            const m = Math.floor(s / 60);
            const r = s % 60;
            return `${m}:${String(r).padStart(2, "0")}`;
        };

        function stopClocks() {
            if (clockTimer) { clearInterval(clockTimer); clockTimer = 0; }
        }
        function stopPvpPoll() {
            if (pvpPollTimer) { clearInterval(pvpPollTimer); pvpPollTimer = 0; }
        }

        function startClocks() {
            stopClocks();
            const tc = mode === "pvp" ? (pvpGame ? pvpGame.timeControl : 0) : selectedTc;
            if (!tc || gameStatus !== "playing") return;
            clockTickAt = Date.now();
            clockTimer = setInterval(() => {
                if (gameStatus !== "playing" || !overlay) { stopClocks(); return; }
                const now = Date.now();
                const dt = now - clockTickAt;
                clockTickAt = now;
                if (st.turn === "w") wTimeMs = Math.max(0, wTimeMs - dt);
                else bTimeMs = Math.max(0, bTimeMs - dt);
                updateClockDom();
                if (wTimeMs <= 0 || bTimeMs <= 0) {
                    stopClocks();
                    if (mode === "pvp" && pvpCode) {
                        const me = getMe();
                        chessApi("POST", "/chess/action", { code: pvpCode, userId: me.userId, action: "timeout" }).then(r => {
                            if (r.ok && r.data && r.data.game) applyPvpState(r.data.game);
                        });
                    } else {
                        finishLocalBotGame(wTimeMs <= 0 ? "black" : "white", "Timeout");
                    }
                }
            }, 250);
        }

        // ---------- Start Bot Game ----------
        function startBotMatch(botId) {
            stopPvpPoll();
            clearTimeout(botThinkTimer);
            botThinking = false;
            pvpCode = "";
            pvpGame = null;
            mode = "bot";
            activeBot = BOTS.find(b => b.id === botId) || BOTS[2];
            selectedBotId = activeBot.id;
            myColor = selectedSide === "black" ? "b" : (selectedSide === "random" ? (Math.random() < 0.5 ? "w" : "b") : "w");
            flipped = myColor === "b";
            st = parseFen(START_FEN);
            historyFens = [START_FEN.split(" ").slice(0, 4).join(" ")];
            moveList = [];
            lastMove = null;
            selectedSq = -1;
            legalForSel = [];
            pendingPromo = null;
            gameStatus = "playing";
            gameResult = null;
            gameReason = "";
            lastEloChange = null;
            wTimeMs = selectedTc * 1000;
            bTimeMs = selectedTc * 1000;
            botTimeline = [];
            botTimelineIdx = 0;
            pushBotSnapshot();
            activeTab = "moves";
            renderAll();
            startClocks();
            playSfx("move");
            if (st.turn !== myColor) scheduleBotTurn();
        }

        function scheduleBotTurn() {
            if (mode !== "bot" || gameStatus !== "playing" || st.turn === myColor) return;
            botThinking = true;
            clearTimeout(botThinkTimer);
            const delay = activeBot.elo >= 1600 ? 420 : 320;
            botThinkTimer = setTimeout(() => {
                botThinkTimer = 0;
                if (mode !== "bot" || gameStatus !== "playing") { botThinking = false; return; }
                const mv = chooseBotMove(st, activeBot);
                botThinking = false;
                if (mv) executeMove(mv, true);
            }, delay);
        }

        function finishLocalBotGame(result, reason) {
            if (gameStatus === "finished") return;
            gameStatus = "finished";
            gameResult = result;
            gameReason = reason;
            stopClocks();
            const outcome = result === "draw" ? "draw" : ((result === "white" && myColor === "w") || (result === "black" && myColor === "b") ? "win" : "loss");
            playSfx(outcome === "loss" ? "loss" : "win");
            // Bot matches are strictly unrated practice — ELO is Competitive PvP only
            lastEloChange = { elo: myElo, delta: 0, unrated: true };
            renderAll();
        }

        // ---------- PvP Match Sync ----------
        function applyPvpState(game) {
            if (!game) return;
            const prevLen = moveList.length;
            const prevStatus = gameStatus;
            pvpGame = game;
            pvpCode = game.code;
            mode = "pvp";
            const me = getMe();
            if (game.white && game.white.userId === me.userId) { myColor = "w"; flipped = false; }
            else if (game.black && game.black.userId === me.userId) { myColor = "b"; flipped = true; }

            st = parseFen(game.fen || START_FEN);
            moveList = Array.isArray(game.moves) ? game.moves : [];
            lastMove = game.lastMove || null;
            gameStatus = game.status || "waiting";
            gameResult = game.result || null;
            gameReason = game.reason || "";

            if (game.timeControl > 0) {
                const elapsed = (game.status === "playing" && game.turnSince > 0) ? Math.max(0, Date.now() - game.turnSince) : 0;
                wTimeMs = Math.max(0, (game.wTime || 0) - (st.turn === "w" ? elapsed : 0));
                bTimeMs = Math.max(0, (game.bTime || 0) - (st.turn === "b" ? elapsed : 0));
            }
            if (game.status === "playing") startClocks();
            else stopClocks();

            if (moveList.length > prevLen && prevStatus === "playing") {
                const last = moveList[moveList.length - 1];
                const san = (last && last.san) || "";
                // Apply Fischer increment in bot mode
            if (mode === "bot" && selectedTc > 0 && selectedInc > 0) {
                if (movedBy === "w") wTimeMs += selectedInc * 1000;
                else bTimeMs += selectedInc * 1000;
            }

            if (san.includes("+") || san.includes("#")) playSfx("check");
                else if (san.startsWith("O-O")) playSfx("castle");
                else if (san.includes("x")) playSfx("capture");
                else playSfx("move");
            }
            if (game.status === "finished" && prevStatus !== "finished") {
                const mySeat = myColor === "w" ? game.white : game.black;
                const d = game.eloDelta ? (myColor === "w" ? game.eloDelta.w : game.eloDelta.b) : 0;
                if (mySeat && typeof mySeat.elo === "number") {
                    myElo = mySeat.elo;
                    api.settings.set("cachedElo", myElo);
                }
                lastEloChange = {
                    elo: myElo,
                    delta: d,
                    unrated: game.rated === false,
                    reason: game.unratedReason || ""
                };
                const won = (game.result === "white" && myColor === "w") || (game.result === "black" && myColor === "b");
                playSfx(game.result === "draw" || won ? "win" : "loss");
                stopPvpPoll();
            }
            renderAll();
        }

        function startPvpPoll() {
            stopPvpPoll();
            pvpPollTimer = setInterval(async () => {
                if (!overlay || mode !== "pvp" || !pvpCode || gameStatus === "finished" || document.hidden) return;
                const r = await chessApi("GET", "/chess/game?code=" + encodeURIComponent(pvpCode));
                if (r.ok && r.data && r.data.game) {
                    const g = r.data.game;
                    const changed = !pvpGame || g.updated !== pvpGame.updated || g.status !== pvpGame.status || (g.moves && g.moves.length !== moveList.length);
                    if (changed) applyPvpState(g);
                }
            }, 1350);
        }

        async function createPvpMatch() {
            const me = getMe();
            if (!me.userId) { api.toast("Discord user not ready yet", "#f0b232", 2000); return; }
            const md = getModeObj(selectedModeKey);
            const r = await chessApi("POST", "/chess/create", {
                userId: me.userId, username: me.username, globalName: me.globalName, avatar: me.avatar,
                timeControl: md.sec, increment: md.inc, modeKey: md.key, color: selectedSide
            });
            if (!r.ok || !r.data || !r.data.game) {
                api.toast(r.error || "Could not create match (deploy updated ranks-worker.js)", "#f25f66", 3200);
                return;
            }
            lastEloChange = null;
            selectedSq = -1;
            legalForSel = [];
            activeTab = "moves";
            applyPvpState(r.data.game);
            startPvpPoll();
            api.toast("Match created: " + r.data.game.code, "#81b64c", 2200);
        }

        async function joinPvpMatch(rawCode) {
            const code = String(rawCode || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").trim();
            if (!/^SKY-[A-Z0-9]{4}$/.test(code)) {
                api.toast("Enter a valid code like SKY-4927", "#f0b232", 2000);
                return;
            }
            const me = getMe();
            if (!me.userId) { api.toast("Discord user not ready yet", "#f0b232", 2000); return; }
            const r = await chessApi("POST", "/chess/join", {
                code, userId: me.userId, username: me.username, globalName: me.globalName, avatar: me.avatar
            });
            if (!r.ok || !r.data || !r.data.game) {
                api.toast(r.error || "Could not join match", "#f25f66", 2600);
                return;
            }
            lastEloChange = null;
            selectedSq = -1;
            legalForSel = [];
            activeTab = "moves";
            applyPvpState(r.data.game);
            startPvpPoll();
            playSfx("move");
            api.toast("Joined match " + code + "!", "#81b64c", 2000);
        }

        let lbError = "";
        async function refreshLeaderboard() {
            lbError = "";
            const me = getMe();
            if (me.userId && !registeredOnLb) {
                const reg = await chessApi("POST", "/chess/register", {
                    userId: me.userId, username: me.username, globalName: me.globalName, avatar: me.avatar
                });
                if (reg.ok) registeredOnLb = true;
            }
            const q = me.userId ? ("?userId=" + encodeURIComponent(me.userId)) : "";
            const r = await chessApi("GET", "/chess/leaderboard" + q);
            if (r.ok && r.data) {
                lbData = r.data;
                if (r.data.me && typeof r.data.me.elo === "number") {
                    myElo = r.data.me.elo;
                    api.settings.set("cachedElo", myElo);
                }
                if (r.data.me && typeof r.data.me.nextResetAt === "number") {
                    nextEloResetAt = r.data.me.nextResetAt;
                    api.settings.set("nextResetAt", nextEloResetAt);
                }
                renderAll();
            } else {
                lbError = r.needsRestart
                    ? "Quit Discord from the system tray and reopen it once to load the live Worldwide Leaderboard."
                    : (r.error || "Could not load leaderboard");
                // Show your own 400 ELO card locally so the tab is never blank
                if (!lbData) {
                    lbData = {
                        total: 1,
                        me: { rank: 1, userId: me.userId, elo: myElo, bestElo: myElo, wins: 0, losses: 0, draws: 0, streak: 0 },
                        leaderboard: [{ rank: 1, userId: me.userId, username: me.username, globalName: me.globalName, avatar: me.avatar, elo: myElo, wins: 0, losses: 0, draws: 0, streak: 0 }]
                    };
                }
                renderSidebarBody();
            }
        }

        async function refreshOpenGames() {
            const r = await chessApi("GET", "/chess/open");
            if (r.ok && r.data && Array.isArray(r.data.games)) {
                openGames = r.data.games;
                if (activeTab === "play") renderSidebarBody();
            }
        }

        // ---------- Execute Move (Bot or PvP) ----------
        async function executeMove(mv, isBotMove = false) {
            if (gameStatus !== "playing") return;
            const allLegal = generateLegalMoves(st);
            const match = allLegal.find(m => m.from === mv.from && m.to === mv.to && (m.promo || "") === (mv.promo || ""));
            if (!match) return;

            const san = computeSan(st, match, allLegal);
            const movedBy = st.turn;
            makeMove(st, match);
            const fenNow = toFen(st);
            historyFens.push(fenNow.split(" ").slice(0, 4).join(" "));
            moveList.push({ san, from: match.from, to: match.to, by: movedBy });
            lastMove = { from: match.from, to: match.to };
            selectedSq = -1;
            legalForSel = [];
            pendingPromo = null;

            // Apply Fischer increment in bot mode
            if (mode === "bot" && selectedTc > 0 && selectedInc > 0) {
                if (movedBy === "w") wTimeMs += selectedInc * 1000;
                else bTimeMs += selectedInc * 1000;
            }

            if (san.includes("+") || san.includes("#")) playSfx("check");
            else if (match.castle) playSfx("castle");
            else if (match.cap) playSfx("capture");
            else playSfx("move");

            const end = evaluateGameEnd(st, historyFens);

            if (mode === "pvp" && pvpCode) {
                renderAll();
                const me = getMe();
                const r = await chessApi("POST", "/chess/move", {
                    code: pvpCode, userId: me.userId, fen: fenNow, san, from: match.from, to: match.to,
                    status: end.over ? "finished" : "playing",
                    result: end.over ? end.result : null,
                    reason: end.over ? end.reason : null
                });
                if (r.ok && r.data && r.data.game) applyPvpState(r.data.game);
                else if (r.error) api.toast(r.error, "#f25f66", 2200);
                return;
            }

            pushBotSnapshot();
            if (end.over) {
                renderAll();
                finishLocalBotGame(end.result, end.reason);
                return;
            }
            renderAll();
            if (!isBotMove && mode === "bot" && st.turn !== myColor) scheduleBotTurn();
        }

        function tryPlayerMove(fromSq, toSq) {
            if (gameStatus !== "playing" || botThinking || st.turn !== myColor) return false;
            const matching = legalForSel.filter(m => m.from === fromSq && m.to === toSq);
            if (!matching.length) return false;
            if (matching.some(m => m.promo)) {
                pendingPromo = { from: fromSq, to: toSq };
                renderBoard();
                return true;
            }
            executeMove(matching[0], false);
            return true;
        }

        // ---------- DOM Rendering ----------
        let refs = null;

        function updateClockDom() {
            if (!refs) return;
            const topColor = flipped ? "w" : "b";
            const botColor = flipped ? "b" : "w";
            const topMs = topColor === "w" ? wTimeMs : bTimeMs;
            const botMs = botColor === "w" ? wTimeMs : bTimeMs;
            refs.topClock.textContent = fmtClock(topMs);
            refs.botClock.textContent = fmtClock(botMs);
            refs.topClock.classList.toggle("active", gameStatus === "playing" && st.turn === topColor);
            refs.botClock.classList.toggle("active", gameStatus === "playing" && st.turn === botColor);
            refs.topClock.classList.toggle("low", gameStatus === "playing" && topMs > 0 && topMs <= 20000);
            refs.botClock.classList.toggle("low", gameStatus === "playing" && botMs > 0 && botMs <= 20000);
        }

        function renderPlayerBars() {
            if (!refs) return;
            const me = getMe();
            const mat = computeCapturedMaterial(st.board);
            const seatData = color => {
                if (mode === "pvp" && pvpGame) {
                    const seat = color === "w" ? pvpGame.white : pvpGame.black;
                    if (!seat) return { name: "Waiting for friend\u2026", elo: "?", av: "", initial: "?" };
                    return { name: seat.globalName || seat.username || "Player", elo: seat.elo || 400, av: avatarUrl(seat.userId, seat.avatar), initial: (seat.username || "P")[0].toUpperCase() };
                }
                if (color === myColor) {
                    return { name: me.globalName || me.username || "You", elo: myElo, av: avatarUrl(me.userId, me.avatar), initial: (me.username || "Y")[0].toUpperCase() };
                }
                return { name: activeBot.name + " (Bot)", elo: activeBot.elo, av: "", initial: "\uD83E\uDD16", bg: activeBot.color };
            };

            const paintBar = (barRefs, color) => {
                const d = seatData(color);
                barRefs.av.replaceChildren();
                barRefs.av.style.background = d.bg || "#3e3b37";
                if (d.av) barRefs.av.append(h("img", { src: d.av, alt: "" }));
                else barRefs.av.textContent = d.initial;
                barRefs.name.textContent = d.name;
                barRefs.elo.textContent = "(" + d.elo + ")";
                barRefs.caps.replaceChildren();
                const caps = color === "w" ? mat.byW : mat.byB;
                const diff = color === "w" ? mat.diffW : mat.diffB;
                for (const cp of caps.slice(0, 12)) {
                    const ic = h("span", { class: "sc-ch-cap-ic" });
                    ic.innerHTML = pieceSvg(cp);
                    barRefs.caps.append(ic);
                }
                if (diff > 0) barRefs.caps.append(h("span", { class: "sc-ch-mat" }, "+" + diff));
            };

            paintBar(refs.topBar, flipped ? "w" : "b");
            paintBar(refs.botBar, flipped ? "b" : "w");
            updateClockDom();
        }

        function renderBoard() {
            if (!refs) return;
            const theme = BOARD_THEMES[boardThemeKey] || BOARD_THEMES.chesscom;
            refs.boardWrap.style.setProperty("--ch-light", theme.light);
            refs.boardWrap.style.setProperty("--ch-dark", theme.dark);
            refs.boardWrap.style.setProperty("--ch-cl", theme.coordLight);
            refs.boardWrap.style.setProperty("--ch-cd", theme.coordDark);

            const boardEl = refs.board;
            boardEl.replaceChildren();
            const kSq = findKing(st.board, st.turn);
            const inCheck = kSq >= 0 && isSquareAttacked(st.board, kSq, st.turn === "w" ? "b" : "w");
            const legalMap = new Map();
            for (const m of legalForSel) legalMap.set(m.to, m);

            for (let viewIdx = 0; viewIdx < 64; viewIdx++) {
                const vr = viewIdx >> 3, vc = viewIdx & 7;
                const sq = flipped ? (63 - viewIdx) : viewIdx;
                const r = sq >> 3, c = sq & 7;
                const isLight = ((r + c) & 1) === 0;
                const p = st.board[sq];
                const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
                const isSel = selectedSq === sq;
                const isChk = inCheck && sq === kSq;

                const sqEl = h("div", {
                    class: "sc-ch-sq " + (isLight ? "light" : "dark") + (isLast ? " last" : "") + (isSel ? " sel" : "") + (isChk ? " chk" : ""),
                    "data-sq": String(sq)
                });
                if (vc === 0) sqEl.append(h("span", { class: "sc-ch-coord-r" }, RANKS[r]));
                if (vr === 7) sqEl.append(h("span", { class: "sc-ch-coord-f" }, FILES[c]));

                const targetMove = legalMap.get(sq);
                if (targetMove) {
                    sqEl.append(h("div", { class: (p || targetMove.ep) ? "sc-ch-ring" : "sc-ch-dot" }));
                }
                if (p) {
                    const pDiv = h("div", { class: "sc-ch-piece" });
                    pDiv.innerHTML = pieceSvg(p);
                    sqEl.append(pDiv);
                }

                sqEl.addEventListener("pointerdown", e => {
                    if (e.button !== 0 || gameStatus !== "playing" || botThinking || st.turn !== myColor || pendingPromo) return;
                    if (selectedSq >= 0 && legalMap.has(sq)) {
                        tryPlayerMove(selectedSq, sq);
                        return;
                    }
                    if (p && pieceColor(p) === myColor) {
                        selectedSq = sq;
                        legalForSel = generateLegalMoves(st).filter(m => m.from === sq);
                        dragFrom = sq;
                        renderBoard();
                        // Spawn floating drag ghost
                        if (dragGhost) dragGhost.remove();
                        dragGhost = h("div", { class: "sc-ch-ghost" });
                        dragGhost.innerHTML = pieceSvg(p);
                        dragGhost.style.left = e.clientX + "px";
                        dragGhost.style.top = e.clientY + "px";
                        document.body.append(dragGhost);
                        attachChessDrag();
                    } else {
                        selectedSq = -1;
                        legalForSel = [];
                        renderBoard();
                    }
                });

                boardEl.append(sqEl);
            }

            // Promotion overlay
            const oldPromo = refs.boardWrap.querySelector(".sc-ch-promo");
            if (oldPromo) oldPromo.remove();
            if (pendingPromo) {
                const pop = h("div", { class: "sc-ch-promo" });
                for (const pr of ["q", "r", "b", "n"]) {
                    const b = h("button", { type: "button", class: "sc-ch-promo-btn", title: "Promote to " + pr.toUpperCase() });
                    b.innerHTML = pieceSvg(myColor === "w" ? pr.toUpperCase() : pr);
                    b.addEventListener("click", () => {
                        executeMove({ from: pendingPromo.from, to: pendingPromo.to, promo: pr }, false);
                    });
                    pop.append(b);
                }
                refs.boardWrap.append(pop);
            }

            // Game-over banner
            const oldEnd = refs.boardWrap.querySelector(".sc-ch-end-banner");
            if (oldEnd) oldEnd.remove();
            if (gameStatus === "finished") {
                const won = (gameResult === "white" && myColor === "w") || (gameResult === "black" && myColor === "b");
                const title = gameResult === "draw" ? "Draw" : (won ? "You Won!" : (gameResult === "white" ? "White Won" : "Black Won"));
                const card = h("div", { class: "sc-ch-end-card" },
                    h("div", { class: "sc-ch-end-title" }, title),
                    h("div", { class: "sc-ch-end-sub" }, "by " + (gameReason || "Checkmate"))
                );
                if (lastEloChange) {
                    if (lastEloChange.unrated) {
                        card.append(h("div", { class: "sc-ch-end-elo", style: "font-size:12px;color:rgba(255,255,255,.72)" },
                            lastEloChange.reason || "Unrated Practice (Bots don't change ELO)"));
                    } else {
                        const d = lastEloChange.delta || 0;
                        const deltaEl = h("span", { class: d >= 0 ? "pos" : "neg" }, (d >= 0 ? "+" : "") + d);
                        card.append(h("div", { class: "sc-ch-end-elo" }, h("span", {}, String(lastEloChange.elo)), deltaEl));
                    }
                }
                const actions = h("div", { style: "display:flex;gap:8px;justify-content:center" });
                const rematchBtn = h("button", { type: "button", class: "sc-ch-btn-green", style: "width:auto;padding:8px 16px" }, mode === "bot" ? "Rematch Bot" : "New Match");
                rematchBtn.addEventListener("click", () => {
                    if (mode === "bot") startBotMatch(selectedBotId);
                    else { activeTab = "play"; gameStatus = "idle"; renderAll(); }
                });
                const closeBanner = h("button", { type: "button", class: "sc-ch-btn" }, "Review");
                closeBanner.addEventListener("click", () => { banner.remove(); });
                actions.append(rematchBtn, closeBanner);
                card.append(actions);
                const banner = h("div", { class: "sc-ch-end-banner" }, card);
                refs.boardWrap.append(banner);
            }
        }

        function renderSidebarBody() {
            if (!refs) return;
            refs.myElo.textContent = "ELO " + myElo;
            for (const [k, b] of Object.entries(refs.tabs)) b.classList.toggle("active", activeTab === k);
            const body = refs.rbody;
            body.replaceChildren();

            if (activeTab === "play") {
                const sideSel = h("select", { class: "sc-ch-sel" },
                    h("option", { value: "white" }, "Play White"),
                    h("option", { value: "black" }, "Play Black"),
                    h("option", { value: "random" }, "Random Side")
                );
                sideSel.value = selectedSide;
                sideSel.addEventListener("change", () => { selectedSide = sideSel.value; });

                const themeSel = h("select", { class: "sc-ch-sel" });
                for (const [k, t] of Object.entries(BOARD_THEMES)) {
                    const o = h("option", { value: k }, t.name);
                    if (k === boardThemeKey) o.selected = true;
                    themeSel.append(o);
                }
                themeSel.addEventListener("change", () => {
                    boardThemeKey = themeSel.value;
                    api.settings.set("boardTheme", boardThemeKey);
                    renderBoard();
                });

                // Chess.com-style Mode Picker (Bullet / Blitz / Rapid / Unlimited)
                const modeBox = h("div", { class: "sc-ch-mode-box" });
                const groups = [
                    { cat: "bullet",    label: "\u26A1 Bullet" },
                    { cat: "blitz",     label: "\uD83D\uDD25 Blitz" },
                    { cat: "rapid",     label: "\u23F1 Rapid" },
                    { cat: "unlimited", label: "\u221E Free" }
                ];
                for (const g of groups) {
                    const row = h("div", { class: "sc-ch-mode-cat" }, h("span", { class: "sc-ch-mode-tag" }, g.label));
                    for (const m of GAME_MODES.filter(x => x.cat === g.cat)) {
                        const chip = h("button", {
                            type: "button",
                            class: "sc-ch-mchip" + (selectedModeKey === m.key ? " sel" : ""),
                            title: m.label
                        }, m.short);
                        chip.addEventListener("click", () => {
                            setModeKey(m.key);
                            renderSidebarBody();
                        });
                        row.append(chip);
                    }
                    modeBox.append(row);
                }

                const curMode = getModeObj(selectedModeKey);
                body.append(
                    h("div", { class: "sc-ch-sec" }, `Game Mode \u00B7 ${curMode.label}`),
                    modeBox,
                    h("div", { style: "display:grid;grid-template-columns:1fr 1fr;gap:6px" }, sideSel, themeSel),
                    h("div", { class: "sc-ch-sec", style: "margin-top:2px" }, "Competitive Ranked (PvP Only · ELO)")
                );

                // Direct Duel any Skycord user (even if not friends!) with chosen mode & 5m cooldown
                const duelInp = h("input", { class: "sc-ch-inp", placeholder: "Duel @handle or Skycord name" });
                const duelOnCd = nextDuelAt > Date.now();
                const duelBtn = h("button", {
                    type: "button",
                    id: "sc-ch-duel-btn",
                    class: "sc-ch-btn",
                    style: "flex:0 0 auto;padding:0 12px;background:#81b64c;color:#fff;border:0" + (duelOnCd ? ";opacity:.55;cursor:not-allowed" : ""),
                    title: `Challenge in ${curMode.label}`
                }, duelOnCd ? `\u2694 ${fmtMinSec(nextDuelAt - Date.now())}` : "\u2694 Duel");
                duelBtn.addEventListener("click", () => sendDirectDuel(duelInp.value));
                duelInp.addEventListener("keydown", e => { if (e.key === "Enter") sendDirectDuel(duelInp.value); });

                const allowDuels = api.settings.get("allowDuels", true) !== false;
                const swBtn = h("button", { type: "button", class: "sc-ch-sw" + (allowDuels ? " on" : ""), title: "Allow incoming Chess duel requests from other Skycord users" }, h("i"));
                swBtn.addEventListener("click", () => setAllowDuelsPref(!allowDuels));

                const createBtn = h("button", { type: "button", class: "sc-ch-btn-green" }, `\u265F Create ${curMode.catName} (${curMode.short}) Room`);
                createBtn.addEventListener("click", createPvpMatch);

                const codeInp = h("input", { class: "sc-ch-inp", placeholder: "Join code (e.g. SKY-4927)", maxlength: "10" });
                const joinBtn = h("button", { type: "button", class: "sc-ch-btn", style: "flex:0 0 auto;padding:0 14px" }, "Join");
                joinBtn.addEventListener("click", () => joinPvpMatch(codeInp.value));
                codeInp.addEventListener("keydown", e => { if (e.key === "Enter") joinPvpMatch(codeInp.value); });

                body.append(
                    h("div", { style: "display:flex;gap:6px" }, duelInp, duelBtn),
                    h("div", { class: "sc-ch-toggle-row" }, h("span", {}, "Allow incoming Duel requests"), swBtn),
                    createBtn,
                    h("div", { style: "display:flex;gap:6px" }, codeInp, joinBtn)
                );

                if (openGames.length) {
                    body.append(h("div", { class: "sc-ch-sec", style: "margin-top:2px" }, "Open Friend Challenges"));
                    for (const g of openGames.slice(0, 4)) {
                        const mTxt = g.modeLabel || (g.tc ? `${Math.round(g.tc / 60)}+${g.inc || 0}` : "Unlimited");
                        const gapTag = Math.abs((Number(g.elo) || 400) - myElo) > 150 ? " \u00B7 Unrated" : "";
                        const row = h("div", { class: "sc-ch-lb-row", style: "padding:6px 8px" },
                            h("div", { style: "min-width:0;flex:1" },
                                h("div", { style: "font-size:12px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" }, g.host),
                                h("div", { style: "font-size:10.5px;color:rgba(255,255,255,.55)" }, `${g.code} \u00B7 ELO ${g.elo} \u00B7 ${mTxt}${gapTag}`)
                            ),
                            (() => {
                                const jb = h("button", { type: "button", class: "sc-ch-btn", style: "background:#81b64c;color:#fff;border:0;padding:4px 10px" }, "Play");
                                jb.addEventListener("click", () => joinPvpMatch(g.code));
                                return jb;
                            })()
                        );
                        body.append(row);
                    }
                }

                // Play vs Bots (Unrated Practice)
                body.append(h("div", { class: "sc-ch-sec", style: "margin-top:4px" }, `Play vs Bots (${BOTS.length} Bots · Unrated Practice)`));
                for (const b of BOTS) {
                    const card = h("div", { class: "sc-ch-bot-card" + (selectedBotId === b.id ? " sel" : "") },
                        h("div", { class: "sc-ch-bot-badge", style: `background:${b.color}` }, "\u265E"),
                        h("div", { class: "sc-ch-bot-meta" },
                            h("div", { class: "sc-ch-bot-name" }, b.name, h("span", { class: "sc-ch-bot-elo" }, String(b.elo))),
                            h("div", { class: "sc-ch-bot-desc" }, b.desc)
                        )
                    );
                    card.addEventListener("click", () => startBotMatch(b.id));
                    body.append(card);
                }
            } else if (activeTab === "moves") {
                if (mode === "pvp" && pvpCode && gameStatus === "waiting") {
                    const dropBtn = h("button", { type: "button", class: "sc-ch-btn-green" }, "\uD83D\uDCE8 Drop Challenge in Chat");
                    dropBtn.addEventListener("click", () => dropInviteToChat(pvpCode, (pvpGame && pvpGame.modeLabel) || getModeObj(selectedModeKey)));
                    const copyBtn = h("button", { type: "button", class: "sc-ch-btn" }, "Copy Code");
                    copyBtn.addEventListener("click", () => {
                        try { navigator.clipboard.writeText(pvpCode); api.toast("Copied " + pvpCode, "#81b64c", 1600); } catch { }
                    });
                    body.append(h("div", { class: "sc-ch-room-box" },
                        h("div", { style: "font-size:11.5px;color:rgba(255,255,255,.7)" }, `Waiting for opponent (${(pvpGame && pvpGame.modeLabel) || getModeObj(selectedModeKey).label})\u2026`),
                        h("div", { class: "sc-ch-code" }, pvpCode),
                        dropBtn, copyBtn
                    ));
                }

                if (mode === "pvp" && pvpGame && pvpGame.rated === false && gameStatus === "playing") {
                    body.append(h("div", {
                        style: "padding:6px 9px;border-radius:7px;background:rgba(232,196,120,.12);border:1px solid rgba(232,196,120,.32);color:#e8c478;font-size:11px;font-weight:600;text-align:center"
                    }, pvpGame.unratedReason || "Unrated \u2014 ELO gap over 150 (+0 ELO)"));
                }

                if (mode === "pvp" && pvpGame && pvpGame.drawOffer && pvpGame.drawOffer !== (myColor === "w" ? "white" : "black") && gameStatus === "playing") {
                    const acc = h("button", { type: "button", class: "sc-ch-btn", style: "background:#81b64c;color:#fff;border:0;flex:1" }, "Accept Draw");
                    acc.addEventListener("click", async () => {
                        const r = await chessApi("POST", "/chess/action", { code: pvpCode, userId: getMe().userId, action: "accept_draw" });
                        if (r.ok && r.data && r.data.game) applyPvpState(r.data.game);
                    });
                    const dec = h("button", { type: "button", class: "sc-ch-btn", style: "flex:1" }, "Decline");
                    dec.addEventListener("click", async () => {
                        const r = await chessApi("POST", "/chess/action", { code: pvpCode, userId: getMe().userId, action: "decline_draw" });
                        if (r.ok && r.data && r.data.game) applyPvpState(r.data.game);
                    });
                    body.append(h("div", { class: "sc-ch-room-box" },
                        h("div", { style: "font-size:12px;font-weight:700" }, "Opponent offered a draw"),
                        h("div", { style: "display:flex;gap:6px" }, acc, dec)
                    ));
                }

                const activeModeLbl = mode === "pvp" ? ((pvpGame && pvpGame.modeLabel) || "") : getModeObj(selectedModeKey).label;
                const statusText = gameStatus === "playing"
                    ? ((st.turn === myColor ? "Your turn" : (mode === "bot" ? activeBot.name + " thinking\u2026" : "Opponent's turn")) + (activeModeLbl ? ` \u00B7 ${activeModeLbl}` : ""))
                    : (gameStatus === "finished" ? `${gameReason || "Game Over"}` : "Start a match from the Play tab");
                body.append(h("div", { style: "font-size:12px;font-weight:700;color:#a3d160" }, statusText));

                const mvBox = h("div", { class: "sc-ch-moves" });
                if (!moveList.length) {
                    mvBox.append(h("div", { style: "color:rgba(255,255,255,.35);text-align:center;padding:24px 0" }, "No moves yet"));
                } else {
                    for (let i = 0; i < moveList.length; i += 2) {
                        const w = moveList[i], b = moveList[i + 1];
                        mvBox.append(h("div", { class: "sc-ch-mrow" },
                            h("span", { class: "sc-ch-mnum" }, ((i >> 1) + 1) + "."),
                            h("span", { class: "sc-ch-mcell" }, w ? w.san : ""),
                            h("span", { class: "sc-ch-mcell" }, b ? b.san : "")
                        ));
                    }
                    setTimeout(() => { mvBox.scrollTop = mvBox.scrollHeight; }, 0);
                }
                body.append(mvBox);

                // Bot Practice Controls: Back (Undo), Forward (Redo), Restart Match
                if (mode === "bot" && botTimeline.length > 0) {
                    const canBack = botTimelineIdx > 0;
                    const canFwd = botTimelineIdx < botTimeline.length - 1;
                    const backBtn = h("button", {
                        type: "button",
                        class: "sc-ch-btn",
                        style: "flex:1" + (canBack ? "" : ";opacity:.42;cursor:not-allowed"),
                        title: "Take back last move (Left Arrow)"
                    }, "\u25C0 Back");
                    backBtn.addEventListener("click", botStepBack);

                    const fwdBtn = h("button", {
                        type: "button",
                        class: "sc-ch-btn",
                        style: "flex:1" + (canFwd ? "" : ";opacity:.42;cursor:not-allowed"),
                        title: "Go forward to undone move (Right Arrow)"
                    }, "Forward \u25B6");
                    fwdBtn.addEventListener("click", botStepForward);

                    const rstBtn = h("button", {
                        type: "button",
                        class: "sc-ch-btn",
                        style: "flex:1",
                        title: "Restart fresh game vs " + activeBot.name
                    }, "\u21BA Reset");
                    rstBtn.addEventListener("click", () => startBotMatch(activeBot.id));

                    body.append(h("div", { style: "display:flex;gap:6px" }, backBtn, fwdBtn, rstBtn));
                }

                // Action bar
                const flipBtn = h("button", { type: "button", class: "sc-ch-btn", style: "flex:1" }, "\u21C5 Flip");
                flipBtn.addEventListener("click", () => { flipped = !flipped; renderAll(); });

                const drawBtn = h("button", { type: "button", class: "sc-ch-btn", style: "flex:1" }, "\u00BD Draw");
                drawBtn.addEventListener("click", async () => {
                    if (gameStatus !== "playing") return;
                    if (mode === "pvp" && pvpCode) {
                        const r = await chessApi("POST", "/chess/action", { code: pvpCode, userId: getMe().userId, action: "offer_draw" });
                        if (r.ok) api.toast("Draw offer sent", "#e8c478", 1800);
                    } else {
                        finishLocalBotGame("draw", "Draw Agreed");
                    }
                });

                const resBtn = h("button", { type: "button", class: "sc-ch-btn danger", style: "flex:1" }, "\u2691 Resign");
                resBtn.addEventListener("click", async () => {
                    if (gameStatus !== "playing") return;
                    if (mode === "pvp" && pvpCode) {
                        const r = await chessApi("POST", "/chess/action", { code: pvpCode, userId: getMe().userId, action: "resign" });
                        if (r.ok && r.data && r.data.game) applyPvpState(r.data.game);
                    } else {
                        finishLocalBotGame(myColor === "w" ? "black" : "white", "Resignation");
                    }
                });

                body.append(h("div", { style: "display:flex;gap:6px" }, flipBtn, drawBtn, resBtn));
            } else {
                // Worldwide Leaderboard tab
                const refBtn = h("button", { type: "button", class: "sc-ch-btn", style: "width:100%" }, "\u21BB Refresh Worldwide Leaderboard");
                refBtn.addEventListener("click", () => {
                    if (bridgeState === "needs_restart") bridgeState = "unknown";
                    refreshLeaderboard();
                });

                const nowTs = Date.now();
                const onCd = nextEloResetAt > nowTs;
                const confirming = !onCd && confirmResetUntil > nowTs;

                let resetRow;
                if (confirming) {
                    const confBtn = h("button", { type: "button", class: "sc-ch-btn danger", style: "flex:1" }, "Confirm");
                    confBtn.addEventListener("click", () => triggerWeeklyEloReset(true));
                    const cancelBtn = h("button", { type: "button", class: "sc-ch-btn", style: "flex:1" }, "Cancel");
                    cancelBtn.addEventListener("click", () => { confirmResetUntil = 0; renderSidebarBody(); });
                    resetRow = h("div", { style: "display:flex;gap:6px" }, confBtn, cancelBtn);
                } else {
                    const resetBtn = h("button", {
                        type: "button",
                        class: "sc-ch-btn",
                        style: "width:100%" + (onCd ? ";opacity:.5;cursor:not-allowed" : ""),
                        title: onCd ? `Available in ${fmtCooldown(nextEloResetAt - nowTs)}` : "Reset your ELO & W-L-D back to 400 (usable once every 7 days)"
                    }, onCd ? `\u21BA Reset ELO (${fmtCooldown(nextEloResetAt - nowTs)} left)` : "\u21BA Reset ELO to 400 (1x / week)");
                    resetBtn.addEventListener("click", () => triggerWeeklyEloReset(false));
                    resetRow = resetBtn;
                }

                body.append(refBtn, resetRow);
                if (lbError) {
                    body.append(h("div", { style: "font-size:11px;line-height:1.35;padding:7px 9px;border-radius:7px;background:rgba(240,178,50,.12);border:1px solid rgba(240,178,50,.35);color:#ffd479" }, lbError));
                }

                if (!lbData) {
                    body.append(h("div", { style: "text-align:center;color:rgba(255,255,255,.5);padding:24px 8px;font-size:12px" }, "Loading Worldwide ELO Leaderboard\u2026"));
                } else {
                    const meId = getMe().userId;
                    if (lbData.me) {
                        const m = lbData.me;
                        body.append(h("div", { class: "sc-ch-lb-row me" },
                            h("div", { class: "sc-ch-lb-rk" }, m.rank ? "#" + m.rank : "\u2014"),
                            h("div", { style: "min-width:0;flex:1" },
                                h("div", { style: "font-size:12.5px;font-weight:700;color:#fff" }, "Your Worldwide Rank"),
                                h("div", { class: "sc-ch-lb-wl" }, `${m.wins || 0}W \u00B7 ${m.losses || 0}L \u00B7 ${m.draws || 0}D \u00B7 Peak ${m.bestElo || m.elo}`)
                            ),
                            h("div", { class: "sc-ch-lb-elo" }, String(m.elo || 400))
                        ));
                    }
                    body.append(h("div", { class: "sc-ch-sec" }, `Top Players Worldwide (${lbData.total || 0})`));
                    const list = Array.isArray(lbData.leaderboard) ? lbData.leaderboard : [];
                    if (!list.length) {
                        body.append(h("div", { style: "text-align:center;color:rgba(255,255,255,.45);padding:18px 8px;font-size:12px" }, "No competitive PvP games finished yet — duel a Skycord player to claim #1 Worldwide!"));
                    } else {
                        for (const p of list) {
                            const av = h("div", { class: "sc-ch-av", style: "width:26px;height:26px;font-size:11px" });
                            const url = avatarUrl(p.userId, p.avatar);
                            if (url) av.append(h("img", { src: url, alt: "" }));
                            else av.textContent = (p.username || "P")[0].toUpperCase();
                            const rkCls = p.rank === 1 ? " r1" : (p.rank === 2 ? " r2" : (p.rank === 3 ? " r3" : ""));
                            const totalG = (p.wins || 0) + (p.losses || 0) + (p.draws || 0);
                            const wr = totalG ? Math.round(((p.wins || 0) / totalG) * 100) : 0;
                            const streakTxt = (p.streak || 0) >= 3 ? ` \uD83D\uDD25${p.streak}` : "";
                            const ccTxt = p.country ? ` [${p.country}]` : "";
                            body.append(h("div", { class: "sc-ch-lb-row" + (p.userId === meId ? " me" : "") },
                                h("div", { class: "sc-ch-lb-rk" + rkCls }, "#" + p.rank),
                                av,
                                h("div", { style: "min-width:0;flex:1" },
                                    h("div", { style: "font-size:12px;font-weight:700;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" }, (p.globalName || p.username) + ccTxt + streakTxt),
                                    h("div", { class: "sc-ch-lb-wl" }, `${p.wins}W-${p.losses}L-${p.draws}D (${wr}%)`)
                                ),
                                h("div", { class: "sc-ch-lb-elo" }, String(p.elo))
                            ));
                        }
                    }
                }
            }
        }

        function renderAll() {
            if (!refs) return;
            renderPlayerBars();
            renderBoard();
            renderSidebarBody();
        }

        // ---------- Pointer Listeners for Drag-and-Drop (attached ONLY while dragging a piece -> 0 idle overhead) ----------
        let chessDragWired = false;
        const onChessDragMove = e => {
            if (!dragGhost) return;
            dragGhost.style.left = e.clientX + "px";
            dragGhost.style.top = e.clientY + "px";
        };
        const onChessDragUp = e => {
            detachChessDrag();
            if (!dragGhost) return;
            dragGhost.remove();
            dragGhost = null;
            const from = dragFrom;
            dragFrom = -1;
            if (from < 0 || !refs) return;
            const el = document.elementFromPoint(e.clientX, e.clientY);
            const sqEl = el && el.closest && el.closest(".sc-ch-sq");
            if (!sqEl) return;
            const to = Number(sqEl.getAttribute("data-sq"));
            if (!Number.isNaN(to) && to !== from) tryPlayerMove(from, to);
        };
        function attachChessDrag() {
            if (chessDragWired) return;
            chessDragWired = true;
            window.addEventListener("pointermove", onChessDragMove, { passive: true });
            window.addEventListener("pointerup", onChessDragUp);
        }
        function detachChessDrag() {
            if (!chessDragWired) return;
            chessDragWired = false;
            window.removeEventListener("pointermove", onChessDragMove);
            window.removeEventListener("pointerup", onChessDragUp);
        }

        function closeChess() {
            detachChessDrag();
            stopClocks();
            stopPvpPoll();
            clearTimeout(botThinkTimer);
            if (duelCdTimer) { clearInterval(duelCdTimer); duelCdTimer = 0; }
            if (dragGhost) { dragGhost.remove(); dragGhost = null; }
            if (overlay) { overlay.remove(); overlay = null; }
            refs = null;
        }

        function openChess(joinCode) {
            if (!overlay) {
                const mkBar = () => {
                    const av = h("div", { class: "sc-ch-av" });
                    const name = h("div", { class: "sc-ch-pname" }, "Player");
                    const elo = h("div", { class: "sc-ch-elo" }, "(400)");
                    const caps = h("div", { class: "sc-ch-caps" });
                    const clock = h("div", { class: "sc-ch-clock" }, "5:00");
                    const el = h("div", { class: "sc-ch-pbar" },
                        av,
                        h("div", { class: "sc-ch-pinfo" }, h("div", { class: "sc-ch-pname-row" }, name, elo), caps),
                        clock
                    );
                    return { el, av, name, elo, caps, clock };
                };

                const topBar = mkBar();
                const botBar = mkBar();
                const board = h("div", { class: "sc-ch-board" });
                const boardWrap = h("div", { class: "sc-ch-board-wrap" }, board);
                const left = h("div", { class: "sc-ch-left" }, topBar.el, boardWrap, botBar.el);

                const myEloEl = h("span", { class: "sc-ch-myelo" }, "ELO " + myElo);
                const sndBtn = h("button", { type: "button", class: "sc-ch-iconbtn", title: "Toggle chess sounds" }, api.settings.get("sound", true) !== false ? "\uD83D\uDD0A" : "\uD83D\uDD07");
                sndBtn.addEventListener("click", () => {
                    const next = api.settings.get("sound", true) === false;
                    api.settings.set("sound", next);
                    sndBtn.textContent = next ? "\uD83D\uDD0A" : "\uD83D\uDD07";
                });
                const closeBtn = h("button", { type: "button", class: "sc-ch-iconbtn", title: "Close (Esc / Alt+Shift+C)" }, "\u00D7");
                closeBtn.addEventListener("click", closeChess);
                const rhdr = h("div", { class: "sc-ch-rhdr" },
                    h("div", { class: "sc-ch-brand" }, "\u265F", h("span", {}, "Sky"), "Chess"),
                    myEloEl, sndBtn, closeBtn
                );

                const mkTab = (id, label) => {
                    const b = h("button", { type: "button", class: "sc-ch-tab" }, label);
                    b.addEventListener("click", () => {
                        activeTab = id;
                        if (id === "leaderboard") refreshLeaderboard();
                        if (id === "play") refreshOpenGames();
                        renderSidebarBody();
                    });
                    return b;
                };
                const tabs = {
                    play: mkTab("play", "Play"),
                    moves: mkTab("moves", "Moves"),
                    leaderboard: mkTab("leaderboard", "Leaderboard")
                };
                const rbody = h("div", { class: "sc-ch-rbody" });
                const right = h("div", { class: "sc-ch-right" }, rhdr, h("div", { class: "sc-ch-tabs" }, tabs.play, tabs.moves, tabs.leaderboard), rbody);

                const app = h("div", { id: "sc-chess-app" }, left, right);
                overlay = h("div", { id: "sc-chess-overlay" }, app);
                overlay.addEventListener("click", e => { if (e.target === overlay) closeChess(); });
                document.body.append(overlay);

                refs = { topBar, botBar, topClock: topBar.clock, botClock: botBar.clock, boardWrap, board, myElo: myEloEl, tabs, rbody };
                renderAll();
                refreshLeaderboard();
                refreshOpenGames();
                if (!duelCdTimer) {
                    duelCdTimer = setInterval(() => {
                        if (!overlay || activeTab !== "play") return;
                        const btn = document.getElementById("sc-ch-duel-btn");
                        if (!btn) return;
                        const rem = nextDuelAt - Date.now();
                        if (rem > 0) {
                            btn.textContent = `\u2694 ${fmtMinSec(rem)}`;
                            btn.style.opacity = ".55";
                            btn.style.cursor = "not-allowed";
                        } else if (btn.textContent !== "\u2694 Duel") {
                            btn.textContent = "\u2694 Duel";
                            btn.style.opacity = "1";
                            btn.style.cursor = "pointer";
                        }
                    }, 1000);
                }
            }
            if (typeof joinCode === "string" && /^SKY-[A-Z0-9]{4}$/i.test(joinCode)) {
                joinPvpMatch(joinCode);
            }
        }

        // ---------- 1-Click Toolbar Launcher + Chat Challenge Detector ----------
        let hdrBtn = null;
        function mountHeaderButton() {
            if (!api.settings.get("showHeaderBtn", true)) {
                if (hdrBtn) { hdrBtn.remove(); hdrBtn = null; }
                return;
            }
            const tb = document.querySelector('[class*="title_"] [class*="toolbar_"]')
                || document.querySelector('section[class*="title_"] [class*="toolbar_"]');
            if (!tb) return;
            if (hdrBtn && tb.contains(hdrBtn)) return;
            if (hdrBtn) hdrBtn.remove();
            hdrBtn = h("button", { type: "button", class: "sc-ch-hdr-btn", title: "Open Skycord Chess (Alt+Shift+C)" }, "\u265F Chess");
            hdrBtn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); openChess(); });
            tb.prepend(hdrBtn);
        }

        function scanChatInvites() {
            if (document.hidden) return;
            const msgs = document.querySelectorAll('[id^="chat-messages-"] [id^="message-content-"]');
            for (const m of msgs) {
                if (m.__scChessScanned) continue;
                const txt = m.textContent || "";
                const hit = /\b(SKY-[A-Z0-9]{4})\b/.exec(txt);
                m.__scChessScanned = true;
                if (!hit) continue;
                const code = hit[1];
                if (m.parentElement && m.parentElement.querySelector(`[data-sc-ch-inv="${code}"]`)) continue;
                const btn = h("button", { type: "button", class: "sc-ch-invite-pill", "data-sc-ch-inv": code }, `\u265F Accept Chess Challenge (${code})`);
                btn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); openChess(code); });
                m.insertAdjacentElement("afterend", btn);
            }
        }

        api.dom.observe(() => {
            try { mountHeaderButton(); scanChatInvites(); } catch { }
        }, { throttle: 750 });

        api.on(window, "keydown", e => {
            if (overlay && mode === "bot" && !e.target.closest("input,textarea,select")) {
                if (e.key === "ArrowLeft") { e.preventDefault(); botStepBack(); return; }
                if (e.key === "ArrowRight") { e.preventDefault(); botStepForward(); return; }
            }
            if (e.key === "Escape" && overlay) { closeChess(); return; }
            if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
            if ((e.key || "").toLowerCase() !== "c") return;
            e.preventDefault();
            if (overlay) closeChess(); else openChess();
        });

        openSkycordChess = openChess;
        this.__openModal = openChess;
        mountHeaderButton();
        scanChatInvites();
        // Lightweight inbox poll for incoming direct Skycord duels (only while allowed & window visible)
        inboxTimer = setInterval(pollDuelInbox, 15000);
        const initInboxTimer = setTimeout(pollDuelInbox, 3500);

        api.cleanup(() => {
            clearTimeout(initInboxTimer);
            clearInterval(inboxTimer);
            closeChess();
            if (duelToastEl) { duelToastEl.remove(); duelToastEl = null; }
            pendingReqs.clear();
            if (hdrBtn) { hdrBtn.remove(); hdrBtn = null; }
            for (const el of document.querySelectorAll("[data-sc-ch-inv]")) el.remove();
            for (const m of document.querySelectorAll('[id^="chat-messages-"] [id^="message-content-"]')) delete m.__scChessScanned;
            openSkycordChess = null;
            syncDuelPref = null;
            delete this.__openModal;
        });
    },

    options(api) {
        const launchBtn = api.ui.h("button", {
            type: "button",
            style: "padding:6px 14px;border-radius:7px;border:0;background:#81b64c;color:#fff;font-size:12px;font-weight:700;cursor:pointer;",
            onclick: () => { if (openSkycordChess) openSkycordChess(); }
        }, "\u265F Open Skycord Chess (Alt+Shift+C)");

        return [
            api.ui.row("Play Chess", launchBtn),
            api.ui.row("Allow incoming Chess duel requests from other Skycord users",
                api.ui.toggle(api.settings.get("allowDuels", true), v => {
                    if (syncDuelPref) syncDuelPref(v);
                    else api.settings.set("allowDuels", v);
                })),
            api.ui.row("Show '\u265F Chess' button in channel header",
                api.ui.toggle(api.settings.get("showHeaderBtn", true), v => api.settings.set("showHeaderBtn", v))),
            api.ui.row("Chess.com move & capture sounds",
                api.ui.toggle(api.settings.get("sound", true), v => api.settings.set("sound", v))),
            api.ui.row("Board theme",
                api.ui.select([
                    ["chesscom", "Chess.com Green"],
                    ["walnut", "Walnut Wood"],
                    ["ocean", "Ice Blue"],
                    ["midnight", "Midnight"]
                ], String(api.settings.get("boardTheme", "chesscom")), v => api.settings.set("boardTheme", v))),
            api.ui.note("ELO starts at 400 and is Competitive PvP ONLY (bot matches 200–3000 ELO are unrated practice). Duel any Skycord user by @handle or username (5-minute cooldown; toggle incoming requests off anytime).")
        ];
    }
});
