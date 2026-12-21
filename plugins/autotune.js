// Rap Autotune Studio: ultra-low-latency (~15ms) Antares-style real-time DSP pitch correction & vocal chain.
// Features pitch-synchronous dual-tap overlap-add shifting + YIN pitch detection (AudioWorklet with low-latency
// ScriptProcessor fallback), 7 studio rap presets + custom saved presets, 12-note scale keyboard, live tuner,
// full customizable EQ/Comp/Drive/Delay/Reverb vocal chain, live headphone monitor, and VB-Cable VC routing.
let openAutotuneStudio = null;
let toggleAutotuneBypass = null;

window.Skycord.definePlugin({
    id: "autotune",
    name: "Rap Autotune Studio",
    description: "Ultra-low-latency (~15ms) Antares-style rap autotune & vocal chain (Travis, T-Pain, Carti, Juice, Yeat) with custom presets & VB-Cable VC routing (Alt+Shift+A).",
    author: "Skycord",
    version: "1.0.0",
    category: "Fun",
    enabledByDefault: true,
    webpack: false,

    start(api) {
        const { h } = api.ui;
        const NS = "http://www.w3.org/2000/svg";
        const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
        const SCALES = {
            minor:          { label: "Minor (Trap / Rap)",  steps: [0, 2, 3, 5, 7, 8, 10] },
            major:          { label: "Major",               steps: [0, 2, 4, 5, 7, 9, 11] },
            pentatonicMin:  { label: "Pentatonic Minor",    steps: [0, 3, 5, 7, 10] },
            harmonicMin:    { label: "Harmonic Minor",      steps: [0, 2, 3, 5, 7, 8, 11] },
            dorian:         { label: "Dorian",              steps: [0, 2, 3, 5, 7, 9, 10] },
            chromatic:      { label: "Chromatic (All)",     steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }
        };

        const BUILTIN_PRESETS = [
            {
                id: "travis", name: "Travis Scott", tag: "Cactus Jack",
                cfg: {
                    root: 1, scale: "minor", retuneMs: 2, humanize: 12, mix: 96, transpose: 0, detune: 0, windowMs: 15,
                    inputGain: 1.25, gateDb: -54, hpfHz: 95, mudCutDb: -3, airDb: 3.5, toneHz: 11500,
                    comp: 72, drive: 26, delayMix: 18, delayMs: 195, reverbMix: 28
                }
            },
            {
                id: "tpain", name: "T-Pain", tag: "0ms Hard Lock",
                cfg: {
                    root: 0, scale: "minor", retuneMs: 0, humanize: 0, mix: 100, transpose: 0, detune: 0, windowMs: 14,
                    inputGain: 1.2, gateDb: -52, hpfHz: 100, mudCutDb: -2.5, airDb: 4.5, toneHz: 16000,
                    comp: 78, drive: 12, delayMix: 8, delayMs: 145, reverbMix: 12
                }
            },
            {
                id: "carti", name: "Playboi Carti", tag: "Rage / Bright",
                cfg: {
                    root: 6, scale: "minor", retuneMs: 1, humanize: 6, mix: 98, transpose: 0, detune: 5, windowMs: 14,
                    inputGain: 1.3, gateDb: -50, hpfHz: 115, mudCutDb: -4, airDb: 5.5, toneHz: 16500,
                    comp: 82, drive: 34, delayMix: 14, delayMs: 160, reverbMix: 18
                }
            },
            {
                id: "juice", name: "Juice WRLD", tag: "Melodic Emo",
                cfg: {
                    root: 9, scale: "minor", retuneMs: 16, humanize: 34, mix: 88, transpose: 0, detune: 0, windowMs: 16,
                    inputGain: 1.2, gateDb: -56, hpfHz: 85, mudCutDb: -2, airDb: 4, toneHz: 14500,
                    comp: 64, drive: 14, delayMix: 24, delayMs: 245, reverbMix: 34
                }
            },
            {
                id: "yeat", name: "Yeat", tag: "Dark / Bell",
                cfg: {
                    root: 3, scale: "minor", retuneMs: 3, humanize: 8, mix: 95, transpose: 0, detune: -4, windowMs: 15,
                    inputGain: 1.35, gateDb: -50, hpfHz: 105, mudCutDb: -3.5, airDb: 2.5, toneHz: 9200,
                    comp: 88, drive: 42, delayMix: 16, delayMs: 180, reverbMix: 22
                }
            },
            {
                id: "uzi", name: "Lil Uzi", tag: "Hyper Melodic",
                cfg: {
                    root: 7, scale: "minor", retuneMs: 8, humanize: 20, mix: 92, transpose: 0, detune: 0, windowMs: 15,
                    inputGain: 1.25, gateDb: -54, hpfHz: 100, mudCutDb: -3, airDb: 5, toneHz: 16000,
                    comp: 74, drive: 20, delayMix: 20, delayMs: 210, reverbMix: 24
                }
            },
            {
                id: "clean", name: "Clean Studio", tag: "Crisp Mic",
                cfg: {
                    root: 0, scale: "chromatic", retuneMs: 65, humanize: 85, mix: 20, transpose: 0, detune: 0, windowMs: 16,
                    inputGain: 1.2, gateDb: -56, hpfHz: 85, mudCutDb: -2.5, airDb: 4, toneHz: 17500,
                    comp: 60, drive: 10, delayMix: 0, delayMs: 160, reverbMix: 6
                }
            }
        ];

        function scaleToMask(root, scaleKey) {
            const sc = SCALES[scaleKey] || SCALES.minor;
            const mask = new Array(12).fill(false);
            for (const step of sc.steps) mask[(root + step) % 12] = true;
            return mask;
        }

        function defaultCfg() {
            const base = Object.assign({}, BUILTIN_PRESETS[0].cfg);
            base.noteMask = scaleToMask(base.root, base.scale);
            return base;
        }

        function loadCfg() {
            const saved = api.settings.get("cfg", null);
            const d = defaultCfg();
            if (!saved || typeof saved !== "object") return d;
            const out = Object.assign(d, saved);
            if (!Array.isArray(out.noteMask) || out.noteMask.length !== 12) {
                out.noteMask = scaleToMask(out.root, out.scale);
            }
            return out;
        }

        let cfg = loadCfg();
        let activePresetId = api.settings.get("activePreset", "travis");
        let saveTimer = 0;
        const persistCfg = () => {
            clearTimeout(saveTimer);
            saveTimer = setTimeout(() => {
                api.settings.set("cfg", cfg);
                api.settings.set("activePreset", activePresetId);
            }, 220);
        };

        const getCustomPresets = () => {
            const arr = api.settings.get("customPresets", []);
            return Array.isArray(arr) ? arr : [];
        };

        // ---------- DSP Core Source (runs inside AudioWorklet OR low-latency ScriptProcessor fallback) ----------
        // Dual-tap pitch-synchronous Hann overlap-add delay line + fast YIN pitch detector.
        // Average pitch-shifter latency = 0.5 * windowMs (~7.5ms at 15ms window) + ~7ms IO = ~15ms total.
        const DSP_FACTORY_SRC = `
function createAutotuneCore(sampleRate) {
    const sr = sampleRate || 48000;
    const BUF_SIZE = 4096;
    const BUF_MASK = BUF_SIZE - 1;
    const ring = new Float32Array(BUF_SIZE);
    let wIdx = 0;

    const YIN_WIN = Math.min(1024, Math.max(512, Math.round(sr * 0.016)));
    const HALF_WIN = YIN_WIN >> 1;
    const yinBuf = new Float32Array(YIN_WIN);
    const diff = new Float32Array(HALF_WIN);
    const tauMin = Math.max(24, Math.floor(sr / 920));
    const tauMax = Math.min(HALF_WIN - 3, Math.floor(sr / 74));
    let yinWrite = 0;
    let hopCounter = 0;
    const HOP_SIZE = 128;
    const hopMs = (HOP_SIZE / sr) * 1000;

    let noteMask = [true,false,true,true,false,true,false,true,true,false,true,false];
    let retuneMs = 2;
    let humanize = 0.12;
    let mix = 0.96;
    let transpose = 0;
    let detune = 0;
    let windowMs = 15;
    let gateLin = Math.pow(10, -54 / 20);
    let bypass = false;

    let detectedHz = 0;
    let detectedMidi = 0;
    let targetMidi = 0;
    let centsErr = 0;
    let voiced = false;
    let lastPeriod = sr / 150;
    let smoothPeriod = sr / 150;
    let lastSnappedMidi = -1;
    let noteHoldMs = 0;
    let smoothShiftSemi = 0;
    let pitchRatio = 1.0;

    let curWinLen = Math.round(sr * 0.015);
    let ph = 0;
    let gateEnv = 1;
    let wetEnv = 1;
    let rmsLevel = 0;

    const TWO_PI = 6.283185307179586;

    function updateParams(p) {
        if (!p) return;
        if (Array.isArray(p.noteMask) && p.noteMask.length === 12) noteMask = p.noteMask;
        if (typeof p.retuneMs === "number") retuneMs = Math.max(0, Math.min(100, p.retuneMs));
        if (typeof p.humanize === "number") humanize = Math.max(0, Math.min(1, p.humanize / 100));
        if (typeof p.mix === "number") mix = Math.max(0, Math.min(1, p.mix / 100));
        if (typeof p.transpose === "number") transpose = Math.max(-12, Math.min(12, p.transpose));
        if (typeof p.detune === "number") detune = Math.max(-50, Math.min(50, p.detune));
        if (typeof p.windowMs === "number") windowMs = Math.max(10, Math.min(26, p.windowMs));
        if (typeof p.gateDb === "number") gateLin = Math.pow(10, Math.max(-80, Math.min(-15, p.gateDb)) / 20);
        if (typeof p.bypass === "boolean") bypass = p.bypass;
    }

    function snapMidiToScale(midi) {
        let hasAny = false;
        for (let i = 0; i < 12; i++) if (noteMask[i]) { hasAny = true; break; }
        if (!hasAny) return Math.round(midi);
        const base = Math.round(midi);
        let bestNote = base;
        let bestDist = 999;
        for (let off = -6; off <= 6; off++) {
            const cand = base + off;
            const pc = ((cand % 12) + 12) % 12;
            if (!noteMask[pc]) continue;
            let dist = Math.abs(cand - midi);
            // Subtle hysteresis prevents boundary flutter on pitch bends
            if (cand === lastSnappedMidi) dist -= 0.14;
            if (dist < bestDist) { bestDist = dist; bestNote = cand; }
        }
        return bestNote;
    }

    function analyzeHop() {
        // Compute RMS & ZCR over latest 256 samples
        let sumSq = 0;
        let zc = 0;
        let prev = 0;
        const statN = 256;
        for (let i = 0; i < statN; i++) {
            const idx = (yinWrite - statN + i + YIN_WIN) % YIN_WIN;
            const v = yinBuf[idx];
            sumSq += v * v;
            if (i > 0 && ((v >= 0) !== (prev >= 0))) zc++;
            prev = v;
        }
        const rms = Math.sqrt(sumSq / statN);
        rmsLevel = rmsLevel * 0.6 + rms * 0.4;
        const zcr = zc / statN;

        if (rms < gateLin * 0.85 || zcr > 0.25) {
            voiced = false;
            detectedHz = 0;
            centsErr = 0;
            const restSemi = transpose + detune * 0.01;
            smoothShiftSemi += (restSemi - smoothShiftSemi) * 0.22;
            pitchRatio = Math.pow(2, smoothShiftSemi / 12);
            return;
        }

        // Fast YIN CMNDF (subsampled by 2 on inner loop for ~0.06ms CPU cost)
        const start = (yinWrite - YIN_WIN + YIN_WIN) % YIN_WIN;
        let runningSum = 0;
        diff[0] = 1;
        let bestTau = -1;
        let bestVal = 1.0;

        for (let tau = 1; tau <= tauMax; tau++) {
            let d = 0;
            for (let j = 0; j < HALF_WIN; j += 2) {
                const a = yinBuf[(start + j) % YIN_WIN];
                const b = yinBuf[(start + j + tau) % YIN_WIN];
                const delta = a - b;
                d += delta * delta;
            }
            runningSum += d;
            const cmndf = runningSum > 1e-12 ? (d * tau) / runningSum : 1;
            diff[tau] = cmndf;
        }

        // Threshold search for fundamental dip
        const thresh = 0.14;
        for (let tau = tauMin; tau < tauMax; tau++) {
            if (diff[tau] < thresh) {
                while (tau + 1 < tauMax && diff[tau + 1] < diff[tau]) tau++;
                bestTau = tau;
                bestVal = diff[tau];
                break;
            }
        }
        if (bestTau < 0) {
            for (let tau = tauMin; tau < tauMax; tau++) {
                let v = diff[tau];
                // Continuity bonus near previous voiced pitch period to stop octave jumps
                if (lastPeriod > 0 && Math.abs(tau - lastPeriod) < lastPeriod * 0.12) v *= 0.86;
                if (v < bestVal) { bestVal = v; bestTau = tau; }
            }
        }

        if (bestTau > tauMin && bestTau < tauMax - 1 && bestVal < 0.28) {
            // Parabolic interpolation for sub-cent precision
            const y0 = diff[bestTau - 1], y1 = diff[bestTau], y2 = diff[bestTau + 1];
            const denom = 2 * (2 * y1 - y0 - y2);
            let frac = 0;
            if (Math.abs(denom) > 1e-9) {
                frac = (y2 - y0) / denom;
                if (frac > 1) frac = 1; else if (frac < -1) frac = -1;
            }
            const period = bestTau + frac;
            voiced = true;
            lastPeriod = period;
            smoothPeriod += (period - smoothPeriod) * 0.25;
            detectedHz = sr / period;
            detectedMidi = 69 + 12 * Math.log2(detectedHz / 440);
            const snapped = snapMidiToScale(detectedMidi);
            if (snapped === lastSnappedMidi) {
                noteHoldMs = Math.min(2000, noteHoldMs + hopMs);
            } else {
                lastSnappedMidi = snapped;
                noteHoldMs = 0;
            }
            targetMidi = snapped;
            const errSemi = snapped - detectedMidi;
            centsErr = Math.max(-50, Math.min(50, -errSemi * 100));

            const targetShift = Math.max(-14, Math.min(14, errSemi * mix + transpose + detune * 0.01));
            const effMs = retuneMs + humanize * Math.min(1, noteHoldMs / 160) * 58;
            const alpha = effMs <= 0.5 ? 0.94 : (1 - Math.exp(-hopMs / effMs));
            smoothShiftSemi += (targetShift - smoothShiftSemi) * alpha;
            pitchRatio = Math.pow(2, smoothShiftSemi / 12);
        } else {
            voiced = false;
            detectedHz = 0;
            centsErr = 0;
            const restSemi = transpose + detune * 0.01;
            smoothShiftSemi += (restSemi - smoothShiftSemi) * 0.2;
            pitchRatio = Math.pow(2, smoothShiftSemi / 12);
        }
    }

    function readCubic(idxFloat) {
        let i1 = Math.floor(idxFloat);
        const f = idxFloat - i1;
        const y0 = ring[(i1 - 1) & BUF_MASK];
        const y1 = ring[i1 & BUF_MASK];
        const y2 = ring[(i1 + 1) & BUF_MASK];
        const y3 = ring[(i1 + 2) & BUF_MASK];
        const c0 = y1;
        const c1 = 0.5 * (y2 - y0);
        const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
        const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
        return ((c3 * f + c2) * f + c1) * f + c0;
    }

    function processBlock(input, output) {
        const len = input.length;
        const gateTarget = rmsLevel >= gateLin ? 1.0 : 0.0;
        const gateCoeff = gateTarget > gateEnv ? 0.015 : 0.0005;
        const wetTarget = bypass ? 0.0 : 1.0;

        // Pitch-synchronous window length (integer multiple of vocal period => zero phase comb-filtering!)
        const baseWin = sr * (windowMs * 0.001);
        let desiredWin = baseWin;
        if (voiced && smoothPeriod > 35 && smoothPeriod < baseWin) {
            const mult = Math.max(1, Math.round(baseWin / smoothPeriod));
            desiredWin = Math.max(sr * 0.010, Math.min(sr * 0.028, mult * smoothPeriod));
        }

        for (let i = 0; i < len; i++) {
            const x = input[i] || 0;
            ring[wIdx] = x;
            yinBuf[yinWrite] = x;
            yinWrite++;
            if (yinWrite >= YIN_WIN) yinWrite = 0;

            hopCounter++;
            if (hopCounter >= HOP_SIZE) {
                hopCounter = 0;
                analyzeHop();
            }

            // Smooth window adaptation without pitch artifacts
            curWinLen += (desiredWin - curWinLen) * 0.002;
            const dPh = (1.0 - pitchRatio) / curWinLen;
            ph += dPh;
            if (ph >= 1.0) ph -= 1.0;
            else if (ph < 0.0) ph += 1.0;

            const p1 = ph;
            const p2 = ph >= 0.5 ? ph - 0.5 : ph + 0.5;
            const w1 = 0.5 - 0.5 * Math.cos(TWO_PI * p1);
            const w2 = 1.0 - w1;

            const d1 = p1 * curWinLen + 2.0;
            const d2 = p2 * curWinLen + 2.0;
            const s1 = readCubic(wIdx - d1);
            const s2 = readCubic(wIdx - d2);
            const shifted = s1 * w1 + s2 * w2;

            gateEnv += (gateTarget - gateEnv) * gateCoeff;
            wetEnv += (wetTarget - wetEnv) * 0.008;

            const processed = shifted * gateEnv;
            output[i] = x * (1.0 - wetEnv) + processed * wetEnv;
            wIdx = (wIdx + 1) & BUF_MASK;
        }
    }

    function getTelemetry() {
        return {
            voiced,
            detectedHz,
            detectedMidi,
            targetMidi,
            centsErr,
            rms: rmsLevel,
            shiftSemi: smoothShiftSemi,
            winMs: (curWinLen / sr) * 1000
        };
    }

    return { updateParams, processBlock, getTelemetry };
}
`;

        const WORKLET_CODE = DSP_FACTORY_SRC + `
class SkycordAutotuneProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        this.core = createAutotuneCore(sampleRate);
        this.meterTick = 0;
        this.port.onmessage = e => {
            if (e.data && e.data.type === "params") this.core.updateParams(e.data.params);
        };
    }
    process(inputs, outputs) {
        const inp = inputs[0] && inputs[0][0];
        const out = outputs[0] && outputs[0][0];
        if (!inp || !out) return true;
        this.core.processBlock(inp, out);
        if (++this.meterTick >= 10) {
            this.meterTick = 0;
            this.port.postMessage({ type: "meter", data: this.core.getTelemetry() });
        }
        return true;
    }
}
registerProcessor("skycord-autotune-proc", SkycordAutotuneProcessor);
`;

        // Compile fallback factory once (only invoked if CSP blocks AudioWorklet)
        let localCreateCore = null;
        try {
            localCreateCore = new Function(DSP_FACTORY_SRC + "\nreturn createAutotuneCore;")();
        } catch { }

        // ---------- Audio Engine State ----------
        let ac = null;
        let micStream = null;
        let micSrc = null;
        let inGain = null, hpf = null, mudEq = null, airEq = null, toneLp = null;
        let dspNode = null, dspCore = null, dspEngineLabel = "";
        let shaper = null, driveWet = null, driveDry = null, compNode = null;
        let delayNode = null, delayFb = null, delayLp = null, delayWet = null;
        let revConv = null, revWet = null, limiter = null;
        let vcOutGain = null, monitorGain = null, monDest = null, monAudioEl = null;
        let usingDirectSink = false;
        let isRunning = false;
        let isBypass = false;
        let monitorOn = !!api.settings.get("monitor", false);
        let meter = { voiced: false, detectedHz: 0, detectedMidi: 0, targetMidi: 0, centsErr: 0, rms: 0, shiftSemi: 0, winMs: 15 };
        let latencyInfo = "~15 ms";
        let modal = null;
        let uiRefs = null;
        let meterRaf = 0;

        function makeTubeCurve(amount) {
            const k = Math.max(0.01, amount * 0.45);
            const n = 1024;
            const curve = new Float32Array(n);
            const norm = Math.tanh(k) || 1;
            for (let i = 0; i < n; i++) {
                const x = (i * 2) / (n - 1) - 1;
                curve[i] = Math.tanh(x * k) / norm;
            }
            return curve;
        }

        function buildReverbImpulse(ctx, seconds = 1.65, decay = 2.6) {
            const len = Math.floor(ctx.sampleRate * seconds);
            const buf = ctx.createBuffer(2, len, ctx.sampleRate);
            for (let ch = 0; ch < 2; ch++) {
                const data = buf.getChannelData(ch);
                let lp = 0;
                for (let i = 0; i < len; i++) {
                    const t = i / len;
                    const env = Math.pow(1 - t, decay);
                    const noise = (Math.random() * 2 - 1);
                    lp = lp * 0.58 + noise * 0.42; // dark warm studio tail
                    data[i] = lp * env * 0.65;
                }
            }
            return buf;
        }

        function pushDspParams() {
            const params = {
                noteMask: cfg.noteMask,
                retuneMs: cfg.retuneMs,
                humanize: cfg.humanize,
                mix: cfg.mix,
                transpose: cfg.transpose,
                detune: cfg.detune,
                windowMs: cfg.windowMs,
                gateDb: cfg.gateDb,
                bypass: isBypass
            };
            if (dspNode && dspNode.port) {
                try { dspNode.port.postMessage({ type: "params", params }); } catch { }
            }
            if (dspCore) dspCore.updateParams(params);
            if (!ac) return;
            const t = ac.currentTime;
            const dryPass = isBypass;
            try {
                if (inGain) inGain.gain.setTargetAtTime(dryPass ? 1.0 : cfg.inputGain, t, 0.015);
                if (hpf) hpf.frequency.setTargetAtTime(dryPass ? 20 : cfg.hpfHz, t, 0.015);
                if (mudEq) mudEq.gain.setTargetAtTime(dryPass ? 0 : cfg.mudCutDb, t, 0.015);
                if (airEq) airEq.gain.setTargetAtTime(dryPass ? 0 : cfg.airDb, t, 0.015);
                if (toneLp) toneLp.frequency.setTargetAtTime(dryPass ? 20000 : cfg.toneHz, t, 0.015);
                if (compNode) {
                    const c = dryPass ? 0 : (cfg.comp / 100);
                    compNode.threshold.setTargetAtTime(-6 - c * 26, t, 0.02);
                    compNode.ratio.setTargetAtTime(1 + c * 9, t, 0.02);
                }
                if (shaper && driveWet && driveDry) {
                    const d = dryPass ? 0 : (cfg.drive / 100);
                    shaper.curve = makeTubeCurve(1 + d * 18);
                    driveWet.gain.setTargetAtTime(d * 0.55, t, 0.015);
                    driveDry.gain.setTargetAtTime(1 - d * 0.25, t, 0.015);
                }
                if (delayNode && delayWet && delayFb) {
                    delayNode.delayTime.setTargetAtTime(Math.max(0.05, Math.min(0.45, cfg.delayMs / 1000)), t, 0.02);
                    delayWet.gain.setTargetAtTime(dryPass ? 0 : (cfg.delayMix / 100) * 0.55, t, 0.02);
                    delayFb.gain.setTargetAtTime(dryPass ? 0 : Math.min(0.48, 0.18 + (cfg.delayMix / 100) * 0.35), t, 0.02);
                }
                if (revWet) revWet.gain.setTargetAtTime(dryPass ? 0 : (cfg.reverbMix / 100) * 0.65, t, 0.02);
                if (vcOutGain) vcOutGain.gain.setTargetAtTime(1.0, t, 0.015);
                if (monitorGain) monitorGain.gain.setTargetAtTime(monitorOn ? 0.9 : 0, t, 0.015);
            } catch { }
        }

        async function loadWorklet(ctx) {
            if (!ctx.audioWorklet || typeof AudioWorkletNode !== "function") return false;
            try {
                const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
                const url = URL.createObjectURL(blob);
                try {
                    await ctx.audioWorklet.addModule(url);
                    return true;
                } finally {
                    setTimeout(() => { try { URL.revokeObjectURL(url); } catch { } }, 2000);
                }
            } catch { }
            try {
                const b64 = btoa(unescape(encodeURIComponent(WORKLET_CODE)));
                await ctx.audioWorklet.addModule("data:application/javascript;base64," + b64);
                return true;
            } catch { }
            return false;
        }

        async function applySinkToContext(ctx, sinkId) {
            if (!ctx || !sinkId) return false;
            if (typeof ctx.setSinkId === "function") {
                try {
                    await ctx.setSinkId(sinkId);
                    return true;
                } catch (e) {
                    api.log("AudioContext.setSinkId failed: " + (e && e.message || e));
                }
            }
            return false;
        }

        async function attachAudioSinkElement(stream, sinkId) {
            const el = document.createElement("audio");
            el.autoplay = true;
            el.volume = 1.0;
            el.muted = false;
            el.style.display = "none";
            el.srcObject = stream;
            document.body.append(el);
            if (sinkId && typeof el.setSinkId === "function") {
                try { await el.setSinkId(sinkId); }
                catch (e) { api.log("audio.setSinkId failed: " + (e && e.message || e)); }
            }
            try { await el.play(); } catch (e) { api.log("audio.play failed: " + (e && e.message || e)); }
            return el;
        }

        async function sendTestBeepToVc() {
            await refreshDevices();
            const sinkId = api.settings.get("sinkId", "");
            const devObj = cachedDevices.outs.find(d => d.deviceId === sinkId);
            const devName = devObj ? devObj.label : (sinkId ? "Selected VC Output" : "Default Output");
            try {
                if (isRunning && ac && limiter) {
                    const osc = ac.createOscillator();
                    const g = ac.createGain();
                    osc.frequency.value = 440;
                    g.gain.setValueAtTime(0.001, ac.currentTime);
                    g.gain.linearRampToValueAtTime(0.32, ac.currentTime + 0.02);
                    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + 0.45);
                    osc.connect(g);
                    g.connect(limiter);
                    osc.start();
                    osc.stop(ac.currentTime + 0.48);
                    api.toast("Sent test beep \u2192 " + devName, "#1ed760", 2200);
                    return;
                }
                const AC = window.AudioContext || window.webkitAudioContext;
                const opts = { latencyHint: "interactive" };
                if (sinkId) opts.sinkId = sinkId;
                let tmp;
                try { tmp = new AC(opts); } catch { tmp = new AC({ latencyHint: "interactive" }); }
                if (sinkId && tmp.sinkId !== sinkId) await applySinkToContext(tmp, sinkId);
                await tmp.resume();
                const osc = tmp.createOscillator();
                const g = tmp.createGain();
                osc.frequency.value = 440;
                g.gain.setValueAtTime(0.001, tmp.currentTime);
                g.gain.linearRampToValueAtTime(0.32, tmp.currentTime + 0.02);
                g.gain.exponentialRampToValueAtTime(0.001, tmp.currentTime + 0.45);
                osc.connect(g);
                g.connect(tmp.destination);
                osc.start();
                osc.stop(tmp.currentTime + 0.48);
                setTimeout(() => { try { tmp.close(); } catch { } }, 650);
                api.toast("Sent test beep \u2192 " + devName, "#1ed760", 2200);
            } catch (e) {
                api.log("Test beep failed: " + (e && e.message || e));
                api.toast("Test beep failed: " + (e && e.message || e), "#f25f66", 2600);
            }
        }

        async function startEngine() {
            if (isRunning) return true;
            try {
                await refreshDevices();
                const micId = api.settings.get("micId", "");
                const sinkId = api.settings.get("sinkId", "");
                const constraints = {
                    audio: {
                        deviceId: micId ? { exact: micId } : undefined,
                        echoCancellation: false,
                        noiseSuppression: false,
                        autoGainControl: false,
                        channelCount: 1,
                        latency: 0.01
                    }
                };
                try {
                    micStream = await navigator.mediaDevices.getUserMedia(constraints);
                } catch {
                    micStream = await navigator.mediaDevices.getUserMedia({
                        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
                    });
                }

                const AC = window.AudioContext || window.webkitAudioContext;
                usingDirectSink = false;
                if (sinkId) {
                    try {
                        ac = new AC({ latencyHint: "interactive", sampleRate: 48000, sinkId });
                        usingDirectSink = (ac.sinkId === sinkId);
                    } catch {
                        ac = new AC({ latencyHint: "interactive", sampleRate: 48000 });
                    }
                    if (!usingDirectSink) usingDirectSink = await applySinkToContext(ac, sinkId);
                } else {
                    ac = new AC({ latencyHint: "interactive", sampleRate: 48000 });
                }
                if (ac.state === "suspended") await ac.resume();

                micSrc = ac.createMediaStreamSource(micStream);
                inGain = ac.createGain();
                hpf = ac.createBiquadFilter();
                hpf.type = "highpass";
                hpf.Q.value = 0.7;

                const workletOk = await loadWorklet(ac);
                if (workletOk) {
                    dspNode = new AudioWorkletNode(ac, "skycord-autotune-proc", {
                        numberOfInputs: 1,
                        numberOfOutputs: 1,
                        outputChannelCount: [1]
                    });
                    dspNode.port.onmessage = e => {
                        if (e.data && e.data.type === "meter") meter = e.data.data;
                    };
                    dspEngineLabel = "Worklet";
                } else {
                    if (!localCreateCore) throw new Error("DSP engine unavailable");
                    dspCore = localCreateCore(ac.sampleRate);
                    const sp = ac.createScriptProcessor(256, 1, 1);
                    let mTick = 0;
                    sp.onaudioprocess = ev => {
                        const inp = ev.inputBuffer.getChannelData(0);
                        const out = ev.outputBuffer.getChannelData(0);
                        dspCore.processBlock(inp, out);
                        if (++mTick >= 5) { mTick = 0; meter = dspCore.getTelemetry(); }
                    };
                    dspNode = sp;
                    dspEngineLabel = "Low-Lat DSP";
                }

                // Studio vocal chain (0ms latency native Web Audio nodes)
                mudEq = ac.createBiquadFilter();
                mudEq.type = "peaking"; mudEq.frequency.value = 260; mudEq.Q.value = 1.2;

                airEq = ac.createBiquadFilter();
                airEq.type = "highshelf"; airEq.frequency.value = 4800;

                toneLp = ac.createBiquadFilter();
                toneLp.type = "lowpass"; toneLp.Q.value = 0.6;

                shaper = ac.createWaveShaper();
                shaper.oversample = "2x";
                driveWet = ac.createGain();
                driveDry = ac.createGain();
                const driveSum = ac.createGain();

                compNode = ac.createDynamicsCompressor();
                compNode.knee.value = 10;
                compNode.attack.value = 0.003;
                compNode.release.value = 0.09;

                // Slapback dark delay
                delayNode = ac.createDelay(0.6);
                delayFb = ac.createGain();
                delayLp = ac.createBiquadFilter();
                delayLp.type = "lowpass"; delayLp.frequency.value = 2600;
                delayWet = ac.createGain();

                // Lush studio hall reverb
                revConv = ac.createConvolver();
                revConv.buffer = buildReverbImpulse(ac, 1.55, 2.5);
                revWet = ac.createGain();

                // Brickwall safety limiter (-1 dB)
                limiter = ac.createDynamicsCompressor();
                limiter.threshold.value = -1.2;
                limiter.knee.value = 2;
                limiter.ratio.value = 20;
                limiter.attack.value = 0.001;
                limiter.release.value = 0.05;

                // Routing
                micSrc.connect(inGain);
                inGain.connect(hpf);
                hpf.connect(dspNode);
                dspNode.connect(mudEq);
                mudEq.connect(airEq);
                airEq.connect(toneLp);

                toneLp.connect(driveDry);
                toneLp.connect(shaper);
                shaper.connect(driveWet);
                driveDry.connect(driveSum);
                driveWet.connect(driveSum);

                driveSum.connect(compNode);
                compNode.connect(limiter);

                // Parallel delay send
                compNode.connect(delayNode);
                delayNode.connect(delayLp);
                delayLp.connect(delayFb);
                delayFb.connect(delayNode);
                delayLp.connect(delayWet);
                delayWet.connect(limiter);

                // Parallel reverb send
                compNode.connect(revConv);
                revConv.connect(revWet);
                revWet.connect(limiter);

                // Direct VC Output vs Headphone Monitor routing
                vcOutGain = ac.createGain();
                monitorGain = ac.createGain();
                if (sinkId && usingDirectSink) {
                    // Ultra-low latency: primary AudioContext sends directly to Sonar Aux / VB-Cable!
                    limiter.connect(vcOutGain);
                    vcOutGain.connect(ac.destination);
                    // Separate optional headphone monitor path (only audible when Monitor: ON)
                    monDest = ac.createMediaStreamDestination();
                    limiter.connect(monitorGain);
                    monitorGain.connect(monDest);
                    monAudioEl = await attachAudioSinkElement(monDest.stream, "");
                } else if (sinkId) {
                    // Fallback for runtimes without AudioContext.setSinkId
                    monDest = ac.createMediaStreamDestination();
                    limiter.connect(vcOutGain);
                    vcOutGain.connect(monDest);
                    monAudioEl = await attachAudioSinkElement(monDest.stream, sinkId);
                    limiter.connect(monitorGain);
                    monitorGain.connect(ac.destination);
                } else {
                    // Test / Monitor-only mode (no VC virtual output selected)
                    limiter.connect(monitorGain);
                    monitorGain.connect(ac.destination);
                }

                isRunning = true;
                pushDspParams();
                const baseMs = Math.round(((ac.baseLatency || 0.006) * 1000) + (cfg.windowMs * 0.5) + (dspEngineLabel === "Worklet" ? 2.7 : 5.3));
                latencyInfo = `~${Math.max(10, Math.min(28, baseMs))} ms · ${dspEngineLabel}`;
                const sinkLbl = (cachedDevices.outs.find(d => d.deviceId === sinkId) || {}).label || "Monitor";
                api.log(`Autotune started: engine=${dspEngineLabel}, directSink=${usingDirectSink}, out=${sinkLbl}`);
                syncStatusIndicators();
                startMeterLoop();
                api.toast(`Autotune LIVE (${latencyInfo})`, "#1ed760", 2200);
                return true;
            } catch (e) {
                api.log("Autotune start error: " + (e && e.message || e));
                api.toast("Mic/Autotune failed: " + (e && e.message || "permission denied"), "#f25f66", 3000);
                stopEngine();
                return false;
            }
        }

        function stopEngine() {
            isRunning = false;
            usingDirectSink = false;
            stopMeterLoop();
            try { if (monAudioEl) { monAudioEl.pause(); monAudioEl.srcObject = null; monAudioEl.remove(); } } catch { }
            monAudioEl = null;
            try { if (micStream) micStream.getTracks().forEach(t => t.stop()); } catch { }
            micStream = null;
            try { if (ac) ac.close(); } catch { }
            ac = null;
            micSrc = inGain = hpf = mudEq = airEq = toneLp = dspNode = dspCore = null;
            shaper = driveWet = driveDry = compNode = delayNode = delayFb = delayLp = delayWet = null;
            revConv = revWet = limiter = vcOutGain = monitorGain = monDest = null;
            meter = { voiced: false, detectedHz: 0, detectedMidi: 0, targetMidi: 0, centsErr: 0, rms: 0, shiftSemi: 0, winMs: cfg.windowMs };
            syncStatusIndicators();
        }

        // ---------- Styles ----------
        api.addStyle(`
#sc-at-modal{
    position:fixed;right:24px;bottom:72px;z-index:100020;width:430px;max-width:calc(100vw - 24px);
    max-height:calc(100vh - 96px);display:flex;flex-direction:column;
    border-radius:14px;background:rgba(12,13,18,.94);
    border:1px solid rgba(255,255,255,.11);
    box-shadow:0 18px 54px rgba(0,0,0,.68),inset 0 1px 0 rgba(255,255,255,.07);
    backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);
    color:#eef1f6;font-family:var(--font-primary,Inter,system-ui,sans-serif);
    user-select:none;overflow:hidden;box-sizing:border-box;
}
#sc-at-modal *{box-sizing:border-box}
.sc-at-hdr{
    display:flex;align-items:center;gap:8px;padding:10px 13px;
    background:rgba(255,255,255,.03);border-bottom:1px solid rgba(255,255,255,.08);
    cursor:grab;
}
.sc-at-hdr:active{cursor:grabbing}
.sc-at-title{font-size:12.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#fff;display:flex;align-items:center;gap:7px}
.sc-at-led{width:8px;height:8px;border-radius:50%;background:#4a5160;transition:background .15s,box-shadow .15s}
.sc-at-led.live{background:#1ed760;box-shadow:0 0 10px rgba(30,215,96,.7)}
.sc-at-led.bypass{background:#f0b232;box-shadow:0 0 10px rgba(240,178,50,.6)}
.sc-at-lat{
    margin-left:auto;font-size:10.5px;font-family:ui-monospace,Consolas,monospace;
    padding:2px 7px;border-radius:999px;background:rgba(255,255,255,.06);color:rgba(216,224,238,.78);
}
.sc-at-x{
    width:24px;height:24px;border-radius:7px;border:0;background:transparent;color:rgba(255,255,255,.6);
    cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:16px;line-height:1;
}
.sc-at-x:hover{background:rgba(255,255,255,.1);color:#fff}

.sc-at-top{display:flex;align-items:center;gap:6px;padding:9px 12px;border-bottom:1px solid rgba(255,255,255,.07)}
.sc-at-pwr{
    flex:1;height:32px;border-radius:8px;border:1px solid rgba(255,255,255,.12);
    background:rgba(255,255,255,.06);color:#eef1f6;font-size:12px;font-weight:600;
    cursor:pointer;transition:all .14s ease;display:inline-flex;align-items:center;justify-content:center;gap:6px;
}
.sc-at-pwr:hover{background:rgba(255,255,255,.12)}
.sc-at-pwr.live{background:rgba(30,215,96,.18);border-color:rgba(30,215,96,.55);color:#7bffa8}
.sc-at-pwr.bypass{background:rgba(240,178,50,.18);border-color:rgba(240,178,50,.55);color:#ffd479}
.sc-at-pwr.mon{background:rgba(99,179,237,.18);border-color:rgba(99,179,237,.55);color:#90cdf4}

.sc-at-tuner{
    display:grid;grid-template-columns:72px 1fr 68px;align-items:center;gap:10px;
    padding:9px 12px;background:rgba(0,0,0,.28);border-bottom:1px solid rgba(255,255,255,.07);
}
.sc-at-note{
    text-align:center;font-size:24px;font-weight:800;letter-spacing:-.02em;
    font-family:ui-monospace,Consolas,monospace;color:#57f287;line-height:1;
}
.sc-at-note.idle{color:rgba(255,255,255,.25)}
.sc-at-hz{font-size:10px;color:rgba(195,204,220,.58);text-align:center;margin-top:2px;font-family:ui-monospace,Consolas,monospace}
.sc-at-meter-col{display:flex;flex-direction:column;gap:5px}
.sc-at-cents-track{
    position:relative;height:10px;border-radius:999px;background:rgba(255,255,255,.07);overflow:hidden;
}
.sc-at-cents-mid{position:absolute;left:50%;top:0;bottom:0;width:2px;background:rgba(255,255,255,.35);transform:translateX(-50%)}
.sc-at-cents-bar{
    position:absolute;top:1px;bottom:1px;border-radius:999px;background:#57f287;
    transition:left .05s linear,width .05s linear;
}
.sc-at-lvl-track{position:relative;height:6px;border-radius:999px;background:rgba(255,255,255,.07);overflow:hidden}
.sc-at-lvl-fill{height:100%;width:0%;background:linear-gradient(90deg,#1ed760,#f0b232 82%,#f25f66);transition:width .05s linear}
.sc-at-lvl-gate{position:absolute;top:0;bottom:0;width:2px;background:rgba(255,255,255,.65)}
.sc-at-shift-box{text-align:right;font-family:ui-monospace,Consolas,monospace;font-size:11px;color:rgba(218,226,238,.8)}
.sc-at-shift-sub{font-size:9.5px;color:rgba(180,190,206,.5)}

.sc-at-tabs{display:flex;gap:4px;padding:7px 12px 0;border-bottom:1px solid rgba(255,255,255,.07)}
.sc-at-tab{
    padding:6px 10px 7px;border:0;border-bottom:2px solid transparent;background:transparent;
    color:rgba(198,206,220,.65);font-size:11.5px;font-weight:600;cursor:pointer;
    transition:color .12s,border-color .12s;
}
.sc-at-tab:hover{color:#fff}
.sc-at-tab.active{color:#fff;border-bottom-color:#1ed760}

.sc-at-body{padding:11px 12px 13px;overflow-y:auto;display:flex;flex-direction:column;gap:10px}
.sc-at-presets{display:flex;flex-wrap:wrap;gap:5px}
.sc-at-chip{
    padding:5px 9px;border-radius:8px;border:1px solid rgba(255,255,255,.1);
    background:rgba(255,255,255,.04);color:rgba(232,236,244,.88);font-size:11.5px;font-weight:500;
    cursor:pointer;display:inline-flex;align-items:center;gap:5px;transition:all .12s;
}
.sc-at-chip:hover{background:rgba(255,255,255,.1);border-color:rgba(255,255,255,.2)}
.sc-at-chip.active{background:rgba(30,215,96,.18);border-color:rgba(30,215,96,.6);color:#8bffb4}
.sc-at-chip-del{font-size:12px;opacity:.6;padding-left:2px}
.sc-at-chip-del:hover{opacity:1;color:#ff7b7b}
.sc-at-chip.add{border-style:dashed;color:rgba(200,210,226,.75)}

.sc-at-row2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.sc-at-field{display:flex;flex-direction:column;gap:4px}
.sc-at-lbl{font-size:10.5px;font-weight:600;color:rgba(192,200,214,.72);text-transform:uppercase;letter-spacing:.04em;display:flex;justify-content:space-between}
.sc-at-val{color:#eef2f8;font-family:ui-monospace,Consolas,monospace;text-transform:none}
.sc-at-sel{
    height:30px;padding:0 8px;border-radius:7px;border:1px solid rgba(255,255,255,.12);
    background:#171922;color:#eef1f6;font-size:12px;outline:none;cursor:pointer;
}
.sc-at-sel:focus{border-color:rgba(30,215,96,.6)}

.sc-at-keys{display:grid;grid-template-columns:repeat(12,1fr);gap:3px}
.sc-at-key{
    height:26px;border-radius:5px;border:1px solid rgba(255,255,255,.09);
    background:rgba(255,255,255,.03);color:rgba(175,184,200,.45);font-size:10px;font-weight:700;
    cursor:pointer;padding:0;transition:all .1s;
}
.sc-at-key.sharp{background:rgba(0,0,0,.45)}
.sc-at-key.on{background:rgba(30,215,96,.22);border-color:rgba(30,215,96,.55);color:#e9fff0}
.sc-at-key.root{box-shadow:inset 0 -2px 0 #1ed760}

.sc-at-rng{
    width:100%;height:5px;appearance:none;-webkit-appearance:none;
    background:rgba(255,255,255,.12);border-radius:999px;outline:none;cursor:pointer;
}
.sc-at-rng::-webkit-slider-thumb{
    -webkit-appearance:none;width:13px;height:13px;border-radius:50%;
    background:#1ed760;border:2px solid #0e1016;box-shadow:0 0 0 1px rgba(30,215,96,.4);
}
.sc-at-tip{
    font-size:11px;line-height:1.42;color:rgba(196,204,218,.78);
    padding:8px 10px;border-radius:8px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.07);
}
.sc-at-tip b{color:#fff}
.sc-at-tip.ok{border-color:rgba(30,215,96,.35);background:rgba(30,215,96,.08)}
.sc-at-mini-btn{
    display:inline-flex;align-items:center;justify-content:center;gap:3px;
    height:24px;min-width:24px;padding:0 5px;border-radius:6px;border:1px solid rgba(255,255,255,.12);
    background:rgba(255,255,255,.05);color:rgba(220,226,236,.82);font-size:10px;font-weight:700;
    cursor:pointer;margin-right:1px;flex:none;transition:all .14s;
}
.sc-at-mini-btn:hover{background:rgba(255,255,255,.13);color:#fff}
.sc-at-mini-btn.live{background:rgba(30,215,96,.18);border-color:rgba(30,215,96,.55);color:#7bffa8}
.sc-at-mini-btn.bypass{background:rgba(240,178,50,.18);border-color:rgba(240,178,50,.55);color:#ffd479}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn){
    gap:2px !important;padding-left:6px !important;padding-right:6px !important;overflow:hidden !important;
}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="avatarWrapper_"]{
    min-width:0 !important;flex:1 1 0px !important;margin-right:2px !important;padding:2px 3px 2px 2px !important;overflow:hidden !important;
}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="nameTag_"]{
    min-width:0 !important;overflow:hidden !important;
}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="buttons_"]{
    display:flex !important;align-items:center !important;flex:0 0 auto !important;gap:1px !important;margin-left:auto !important;
}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="buttons_"] button[class*="button_"],
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="buttons_"] [class*="button_"][role="button"]{
    width:26px !important;min-width:26px !important;height:28px !important;padding:0 !important;
}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="buttons_"] button[class*="chevronButton_"],
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="buttons_"] [class*="popoutOpen_"]{
    width:13px !important;min-width:13px !important;padding:0 !important;
}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="buttons_"] svg{
    width:18px !important;height:18px !important;
}
section[class*="panels_"] [class*="container_"]:has(.sc-at-mini-btn) [class*="buttons_"] button[class*="chevronButton_"] svg{
    width:11px !important;height:11px !important;
}
`);

        // ---------- User Panel Quick Button ----------
        let quickBtn = null;
        function syncStatusIndicators() {
            if (quickBtn) {
                quickBtn.classList.toggle("live", isRunning && !isBypass);
                quickBtn.classList.toggle("bypass", isRunning && isBypass);
                quickBtn.title = isRunning
                    ? (isBypass ? "Autotune BYPASSED — Click: Studio | Right-Click: Resume" : `Autotune LIVE (${latencyInfo}) — Click: Studio | Right-Click: Bypass`)
                    : "Open Rap Autotune Studio (Alt+Shift+A)";
            }
            if (!uiRefs) return;
            uiRefs.led.classList.toggle("live", isRunning && !isBypass);
            uiRefs.led.classList.toggle("bypass", isRunning && isBypass);
            uiRefs.lat.textContent = isRunning ? latencyInfo : `Target ~${cfg.windowMs} ms`;
            uiRefs.pwrBtn.classList.toggle("live", isRunning);
            uiRefs.pwrBtn.textContent = isRunning ? "\u25CF LIVE (Stop)" : "\u25B6 Start Autotune";
            uiRefs.bypBtn.classList.toggle("bypass", isBypass);
            uiRefs.bypBtn.textContent = isBypass ? "Bypassed" : "Bypass";
            uiRefs.monBtn.classList.toggle("mon", monitorOn);
            uiRefs.monBtn.textContent = monitorOn ? "Monitor: ON" : "Monitor: OFF";
        }

        function mountQuickBtn() {
            if (!api.settings.get("showBarBtn", true)) {
                if (quickBtn) { quickBtn.remove(); quickBtn = null; }
                return;
            }
            const panel = document.querySelector('section[class*="panels_"] [class*="buttons_"]')
                || document.querySelector('section[aria-label="User status and settings"] [class*="buttons_"]');
            if (!panel) return;
            if (quickBtn && panel.contains(quickBtn)) { syncStatusIndicators(); return; }
            if (quickBtn) quickBtn.remove();
            quickBtn = h("button", { type: "button", class: "sc-at-mini-btn" }, "AT");
            quickBtn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); openStudio(); });
            quickBtn.addEventListener("contextmenu", e => {
                e.preventDefault(); e.stopPropagation();
                if (!isRunning) startEngine();
                else toggleBypass();
            });
            panel.prepend(quickBtn);
            syncStatusIndicators();
        }

        // ---------- Live Meter Animation (ONLY runs while modal is open & engine LIVE) ----------
        function startMeterLoop() {
            if (meterRaf || !modal || !isRunning) return;
            const step = () => {
                meterRaf = 0;
                if (!modal || !isRunning || document.hidden || !uiRefs) return;
                if (meter.voiced && meter.detectedHz > 40) {
                    const m = Math.round(meter.targetMidi);
                    const oct = Math.floor(m / 12) - 1;
                    uiRefs.note.textContent = NOTE_NAMES[((m % 12) + 12) % 12] + oct;
                    uiRefs.note.classList.remove("idle");
                    uiRefs.hz.textContent = Math.round(meter.detectedHz) + " Hz";
                    const c = Math.max(-50, Math.min(50, meter.centsErr));
                    const w = Math.max(2, Math.abs(c));
                    uiRefs.centsBar.style.left = (c >= 0 ? 50 : 50 - w) + "%";
                    uiRefs.centsBar.style.width = w + "%";
                    uiRefs.centsBar.style.background = Math.abs(c) < 12 ? "#57f287" : "#f0b232";
                    const sh = meter.shiftSemi;
                    uiRefs.shiftVal.textContent = (sh >= 0 ? "+" : "") + sh.toFixed(1) + " st";
                } else {
                    uiRefs.note.textContent = "\u2014";
                    uiRefs.note.classList.add("idle");
                    uiRefs.hz.textContent = isBypass ? "BYPASS" : "listening";
                    uiRefs.centsBar.style.left = "49%";
                    uiRefs.centsBar.style.width = "2%";
                    uiRefs.centsBar.style.background = "rgba(255,255,255,.25)";
                    uiRefs.shiftVal.textContent = (cfg.transpose >= 0 ? "+" : "") + cfg.transpose + " st";
                }
                const db = 20 * Math.log10(Math.max(1e-5, meter.rms));
                const lvlPct = Math.max(0, Math.min(100, ((db + 70) / 65) * 100));
                uiRefs.lvlFill.style.width = lvlPct.toFixed(1) + "%";
                const gatePct = Math.max(0, Math.min(100, ((cfg.gateDb + 70) / 65) * 100));
                uiRefs.lvlGate.style.left = gatePct.toFixed(1) + "%";
                meterRaf = requestAnimationFrame(step);
            };
            meterRaf = requestAnimationFrame(step);
        }
        function stopMeterLoop() {
            if (meterRaf) { cancelAnimationFrame(meterRaf); meterRaf = 0; }
        }

        // ---------- Studio Modal UI ----------
        let activeTab = "tune"; // tune | chain | routing

        function applyPresetObj(preset) {
            if (!preset || !preset.cfg) return;
            cfg = Object.assign(defaultCfg(), preset.cfg);
            if (!Array.isArray(preset.cfg.noteMask) || preset.cfg.noteMask.length !== 12) {
                cfg.noteMask = scaleToMask(cfg.root, cfg.scale);
            } else {
                cfg.noteMask = preset.cfg.noteMask.slice();
            }
            activePresetId = preset.id;
            persistCfg();
            pushDspParams();
            renderModalBody();
            syncStatusIndicators();
            api.toast("Preset: " + preset.name, "#1ed760", 1400);
        }

        function sliderField(label, min, max, step, val, fmtVal, onInput) {
            const valEl = h("span", { class: "sc-at-val" }, fmtVal(val));
            const rng = h("input", { type: "range", class: "sc-at-rng", min: String(min), max: String(max), step: String(step), value: String(val) });
            rng.addEventListener("input", () => {
                const num = Number(rng.value);
                valEl.textContent = fmtVal(num);
                onInput(num);
                persistCfg();
                pushDspParams();
            });
            return h("div", { class: "sc-at-field" }, h("div", { class: "sc-at-lbl" }, h("span", {}, label), valEl), rng);
        }

        const isVirtualCapture = lbl => /steelseries sonar|cable output|vb-audio|voicemeeter/i.test(lbl || "");
        const isSonarAux = lbl => /steelseries sonar.*aux/i.test(lbl || "");
        const isVbCable = lbl => /cable input|vb-audio|voicemeeter input/i.test(lbl || "");

        let cachedDevices = { mics: [], outs: [] };
        async function refreshDevices() {
            if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return cachedDevices;
            try {
                const list = await navigator.mediaDevices.enumerateDevices();
                cachedDevices = {
                    mics: list.filter(d => d.kind === "audioinput"),
                    outs: list.filter(d => d.kind === "audiooutput")
                };
                // Auto-pick best virtual VC output: SteelSeries Sonar Aux > VB-Cable > VoiceMeeter
                const curSink = api.settings.get("sinkId", "");
                const curSinkObj = cachedDevices.outs.find(d => d.deviceId === curSink);
                const curSinkIsVirtual = curSinkObj && (isSonarAux(curSinkObj.label) || isVbCable(curSinkObj.label));
                if (!curSinkObj || !curSinkIsVirtual) {
                    const sonarAux = cachedDevices.outs.find(d => isSonarAux(d.label));
                    const vb = cachedDevices.outs.find(d => isVbCable(d.label));
                    const picked = sonarAux || vb;
                    if (picked && picked.deviceId) api.settings.set("sinkId", picked.deviceId);
                }
                // Feedback-loop guard: avoid default/Sonar virtual mics when a physical hardware mic exists
                const curMic = api.settings.get("micId", "");
                const curMicObj = cachedDevices.mics.find(d => d.deviceId === curMic);
                const badMic = !curMic || curMic === "default" || curMic === "communications" || !curMicObj || isVirtualCapture(curMicObj.label);
                if (badMic) {
                    const realMic = cachedDevices.mics.find(d => d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications" && d.label && !isVirtualCapture(d.label));
                    if (realMic && realMic.deviceId) api.settings.set("micId", realMic.deviceId);
                }
            } catch { }
            return cachedDevices;
        }

        function setDiscordInputToVirtual(matchRe, friendlyName) {
            try {
                const MediaEngineStore = api.stores && api.stores.get("MediaEngineStore");
                const MediaEngineActions = api.webpack && api.webpack.find && api.webpack.find(m => m && typeof m.setInputDevice === "function" && typeof m.setOutputDevice === "function");
                const Dispatcher = api.webpack && api.webpack.find && api.webpack.find(m => m && typeof m.dispatch === "function" && typeof m.subscribe === "function");
                if (!MediaEngineStore) {
                    api.toast("Open Voice & Video Settings to pick " + friendlyName, "#f0b232", 2600);
                    return false;
                }
                const devs = MediaEngineStore.getInputDevices ? Object.values(MediaEngineStore.getInputDevices() || {}) : [];
                const target = devs.find(d => d && matchRe.test(d.name || d.id || ""));
                if (!target) {
                    api.toast(friendlyName + " not found yet — enable Streamer Mode in Sonar", "#f0b232", 3000);
                    return false;
                }
                if (MediaEngineActions && typeof MediaEngineActions.setInputDevice === "function") {
                    MediaEngineActions.setInputDevice(target.id);
                    if (typeof MediaEngineActions.setNoiseSuppression === "function") try { MediaEngineActions.setNoiseSuppression(false); } catch { }
                    if (typeof MediaEngineActions.setNoiseCancellation === "function") try { MediaEngineActions.setNoiseCancellation(false); } catch { }
                } else if (Dispatcher) {
                    Dispatcher.dispatch({ type: "AUDIO_SET_INPUT_DEVICE", context: "default", id: target.id });
                }
                api.toast("Discord Input set to " + (target.name || friendlyName) + "!", "#1ed760", 2600);
                return true;
            } catch (e) {
                api.log("setDiscordInput failed: " + (e && e.message || e));
                api.toast("Open Discord Voice & Video Settings to pick " + friendlyName, "#f0b232", 2600);
                return false;
            }
        }

        function renderModalBody() {
            if (!uiRefs || !uiRefs.body) return;
            const body = uiRefs.body;
            body.replaceChildren();

            for (const [k, btn] of Object.entries(uiRefs.tabs)) {
                btn.classList.toggle("active", activeTab === k);
            }

            if (activeTab === "tune") {
                // Presets bar (built-in + custom)
                const presetsWrap = h("div", { class: "sc-at-presets" });
                for (const p of BUILTIN_PRESETS) {
                    const chip = h("button", {
                        type: "button",
                        class: "sc-at-chip" + (activePresetId === p.id ? " active" : ""),
                        title: p.tag
                    }, p.name);
                    chip.addEventListener("click", () => applyPresetObj(p));
                    presetsWrap.append(chip);
                }
                for (const cp of getCustomPresets()) {
                    const del = h("span", { class: "sc-at-chip-del", title: "Delete preset" }, "\u00D7");
                    del.addEventListener("click", e => {
                        e.stopPropagation();
                        const next = getCustomPresets().filter(x => x.id !== cp.id);
                        api.settings.set("customPresets", next);
                        renderModalBody();
                    });
                    const chip = h("button", {
                        type: "button",
                        class: "sc-at-chip" + (activePresetId === cp.id ? " active" : "")
                    }, cp.name, del);
                    chip.addEventListener("click", () => applyPresetObj(cp));
                    presetsWrap.append(chip);
                }
                const addBtn = h("button", { type: "button", class: "sc-at-chip add" }, "+ Save Preset");
                addBtn.addEventListener("click", () => {
                    const name = window.prompt("Name for your custom rap preset:");
                    if (!name || !name.trim()) return;
                    const id = "custom_" + Date.now().toString(36);
                    const next = getCustomPresets().concat([{
                        id,
                        name: name.trim().slice(0, 24),
                        cfg: Object.assign({}, cfg, { noteMask: cfg.noteMask.slice() })
                    }]);
                    api.settings.set("customPresets", next);
                    activePresetId = id;
                    persistCfg();
                    renderModalBody();
                    api.toast("Saved preset: " + name.trim(), "#1ed760", 1600);
                });
                presetsWrap.append(addBtn);
                body.append(h("div", { class: "sc-at-field" }, h("div", { class: "sc-at-lbl" }, "Rap Presets"), presetsWrap));

                // Key + Scale selectors
                const keySel = h("select", { class: "sc-at-sel" });
                NOTE_NAMES.forEach((n, idx) => {
                    const opt = h("option", { value: String(idx) }, n);
                    if (cfg.root === idx) opt.selected = true;
                    keySel.append(opt);
                });
                keySel.addEventListener("change", () => {
                    cfg.root = Number(keySel.value);
                    cfg.noteMask = scaleToMask(cfg.root, cfg.scale);
                    activePresetId = "custom";
                    persistCfg();
                    pushDspParams();
                    renderModalBody();
                });

                const scaleSel = h("select", { class: "sc-at-sel" });
                Object.entries(SCALES).forEach(([k, sc]) => {
                    const opt = h("option", { value: k }, sc.label);
                    if (cfg.scale === k) opt.selected = true;
                    scaleSel.append(opt);
                });
                scaleSel.addEventListener("change", () => {
                    cfg.scale = scaleSel.value;
                    cfg.noteMask = scaleToMask(cfg.root, cfg.scale);
                    activePresetId = "custom";
                    persistCfg();
                    pushDspParams();
                    renderModalBody();
                });

                body.append(h("div", { class: "sc-at-row2" },
                    h("div", { class: "sc-at-field" }, h("div", { class: "sc-at-lbl" }, "Key"), keySel),
                    h("div", { class: "sc-at-field" }, h("div", { class: "sc-at-lbl" }, "Scale"), scaleSel)
                ));

                // Interactive 12-note scale bypass strip
                const keysRow = h("div", { class: "sc-at-keys" });
                NOTE_NAMES.forEach((n, idx) => {
                    const isSharp = n.includes("#");
                    const kb = h("button", {
                        type: "button",
                        class: "sc-at-key" + (isSharp ? " sharp" : "") + (cfg.noteMask[idx] ? " on" : "") + (cfg.root === idx ? " root" : ""),
                        title: "Click to enable/disable " + n
                    }, n);
                    kb.addEventListener("click", () => {
                        cfg.noteMask[idx] = !cfg.noteMask[idx];
                        activePresetId = "custom";
                        kb.classList.toggle("on", cfg.noteMask[idx]);
                        persistCfg();
                        pushDspParams();
                    });
                    keysRow.append(kb);
                });
                body.append(h("div", { class: "sc-at-field" },
                    h("div", { class: "sc-at-lbl" }, h("span", {}, "Active Scale Notes"), h("span", { class: "sc-at-val" }, "click to toggle")),
                    keysRow
                ));

                // Antares Pitch Controls
                body.append(
                    sliderField("Retune Speed", 0, 100, 1, cfg.retuneMs, v => v === 0 ? "0 ms (Hard)" : v + " ms", v => { cfg.retuneMs = v; activePresetId = "custom"; }),
                    h("div", { class: "sc-at-row2" },
                        sliderField("Humanize", 0, 100, 1, cfg.humanize, v => v + "%", v => { cfg.humanize = v; activePresetId = "custom"; }),
                        sliderField("Autotune Mix", 0, 100, 1, cfg.mix, v => v + "%", v => { cfg.mix = v; activePresetId = "custom"; })
                    ),
                    h("div", { class: "sc-at-row2" },
                        sliderField("Transpose", -12, 12, 1, cfg.transpose, v => (v > 0 ? "+" : "") + v + " st", v => { cfg.transpose = v; activePresetId = "custom"; }),
                        sliderField("Fine Detune", -50, 50, 1, cfg.detune, v => (v > 0 ? "+" : "") + v + " \u00A2", v => { cfg.detune = v; activePresetId = "custom"; })
                    ),
                    sliderField("DSP Latency Window", 10, 24, 1, cfg.windowMs, v => v + " ms" + (v === 15 ? " (Antares)" : v <= 12 ? " (Ultra-Low)" : ""), v => {
                        cfg.windowMs = v;
                        if (isRunning && ac) {
                            const baseMs = Math.round(((ac.baseLatency || 0.006) * 1000) + (v * 0.5) + (dspEngineLabel === "Worklet" ? 2.7 : 5.3));
                            latencyInfo = `~${Math.max(10, Math.min(28, baseMs))} ms · ${dspEngineLabel}`;
                            syncStatusIndicators();
                        }
                    })
                );
            } else if (activeTab === "chain") {
                body.append(
                    h("div", { class: "sc-at-row2" },
                        sliderField("Mic Gain", 0.5, 2.8, 0.05, cfg.inputGain, v => v.toFixed(2) + "x", v => { cfg.inputGain = v; activePresetId = "custom"; }),
                        sliderField("Noise Gate", -75, -25, 1, cfg.gateDb, v => v + " dB", v => { cfg.gateDb = v; activePresetId = "custom"; })
                    ),
                    h("div", { class: "sc-at-row2" },
                        sliderField("High-Pass", 50, 180, 5, cfg.hpfHz, v => v + " Hz", v => { cfg.hpfHz = v; activePresetId = "custom"; }),
                        sliderField("Mud Cut (260Hz)", -8, 4, 0.5, cfg.mudCutDb, v => (v > 0 ? "+" : "") + v + " dB", v => { cfg.mudCutDb = v; activePresetId = "custom"; })
                    ),
                    h("div", { class: "sc-at-row2" },
                        sliderField("Air / Presence", -4, 8, 0.5, cfg.airDb, v => (v > 0 ? "+" : "") + v + " dB", v => { cfg.airDb = v; activePresetId = "custom"; }),
                        sliderField("Tone Filter", 4500, 18000, 250, cfg.toneHz, v => (v / 1000).toFixed(1) + " kHz", v => { cfg.toneHz = v; activePresetId = "custom"; })
                    ),
                    h("div", { class: "sc-at-row2" },
                        sliderField("Compressor", 0, 100, 1, cfg.comp, v => v + "%", v => { cfg.comp = v; activePresetId = "custom"; }),
                        sliderField("Tube Drive", 0, 100, 1, cfg.drive, v => v + "%", v => { cfg.drive = v; activePresetId = "custom"; })
                    ),
                    h("div", { class: "sc-at-row2" },
                        sliderField("Slap Delay Mix", 0, 60, 1, cfg.delayMix, v => v + "%", v => { cfg.delayMix = v; activePresetId = "custom"; }),
                        sliderField("Delay Time", 80, 360, 5, cfg.delayMs, v => v + " ms", v => { cfg.delayMs = v; activePresetId = "custom"; })
                    ),
                    sliderField("Studio Hall Reverb", 0, 65, 1, cfg.reverbMix, v => v + "%", v => { cfg.reverbMix = v; activePresetId = "custom"; })
                );
            } else {
                // Audio Routing tab (SteelSeries Sonar + VB-Cable)
                const micSel = h("select", { class: "sc-at-sel" }, h("option", { value: "" }, "Default System Microphone"));
                const savedMic = api.settings.get("micId", "");
                for (const d of cachedDevices.mics) {
                    const opt = h("option", { value: d.deviceId }, d.label || ("Microphone " + d.deviceId.slice(0, 6)));
                    if (d.deviceId === savedMic) opt.selected = true;
                    micSel.append(opt);
                }
                micSel.addEventListener("change", async () => {
                    api.settings.set("micId", micSel.value);
                    if (isRunning) { stopEngine(); await startEngine(); }
                });

                const outSel = h("select", { class: "sc-at-sel" }, h("option", { value: "" }, "None (Monitor / Test Only)"));
                const savedSink = api.settings.get("sinkId", "");
                const sonarAuxDev = cachedDevices.outs.find(d => isSonarAux(d.label));
                const sonarStreamMic = cachedDevices.mics.find(d => /steelseries sonar.*stream/i.test(d.label || ""));
                const vbDev = cachedDevices.outs.find(d => isVbCable(d.label));
                for (const d of cachedDevices.outs) {
                    const lbl = d.label || ("Output " + d.deviceId.slice(0, 6));
                    const opt = h("option", { value: d.deviceId }, lbl);
                    if (d.deviceId === savedSink) opt.selected = true;
                    outSel.append(opt);
                }
                outSel.addEventListener("change", async () => {
                    api.settings.set("sinkId", outSel.value);
                    if (isRunning) { stopEngine(); await startEngine(); }
                    renderModalBody();
                });

                const refreshBtn = h("button", { type: "button", class: "sc-at-chip" }, "\u21BB Refresh Devices");
                refreshBtn.addEventListener("click", async () => {
                    await refreshDevices();
                    renderModalBody();
                });

                const testBeepBtn = h("button", { type: "button", class: "sc-at-chip", title: "Send a 440Hz beep to VC Output to verify Sonar Aux / Discord receives audio" }, "\uD83D\uDD0A Test Beep \u2192 VC");
                testBeepBtn.addEventListener("click", () => sendTestBeepToVc());

                const btnRow = h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, refreshBtn, testBeepBtn);
                if (sonarAuxDev) {
                    const bindSonarBtn = h("button", { type: "button", class: "sc-at-chip active" }, "\u26A1 Auto-Link Sonar Aux \u2192 Discord");
                    bindSonarBtn.addEventListener("click", async () => {
                        api.settings.set("sinkId", sonarAuxDev.deviceId);
                        if (isRunning) { stopEngine(); await startEngine(); }
                        setDiscordInputToVirtual(/steelseries sonar.*stream/i, "SteelSeries Sonar - Stream");
                        renderModalBody();
                    });
                    btnRow.append(bindSonarBtn);
                } else if (vbDev) {
                    const bindVbBtn = h("button", { type: "button", class: "sc-at-chip active" }, "\u26A1 Auto-Link VB-Cable \u2192 Discord");
                    bindVbBtn.addEventListener("click", async () => {
                        api.settings.set("sinkId", vbDev.deviceId);
                        if (isRunning) { stopEngine(); await startEngine(); }
                        setDiscordInputToVirtual(/cable output|vb-audio/i, "CABLE Output");
                        renderModalBody();
                    });
                    btnRow.append(bindVbBtn);
                }

                const tip = h("div", { class: "sc-at-tip" + ((sonarAuxDev || vbDev) ? " ok" : "") });
                if (sonarAuxDev) {
                    tip.innerHTML = "<b>SteelSeries Sonar detected!</b>" +
                        (sonarStreamMic ? " (<b>Sonar - Stream</b> ready)" : " (Enable <b>Streamer Mode</b> in Sonar Mixer to expose <b>Sonar - Stream</b>)") +
                        "<br>1. In <b>SteelSeries GG &rarr; Sonar &rarr; Mixer</b>, turn on <b>Streamer Mode</b>.<br>" +
                        "2. Under <b>Stream Mix</b>, enable <b>ONLY Aux</b> (mute Game/Chat/Media/raw Mic in Stream Mix so friends don't hear double voice).<br>" +
                        "3. Keep <b>Real Microphone</b> = your physical mic, <b>VC Output</b> = <b>SteelSeries Sonar - Aux</b>, then click <b>1-Click Set Discord Mic &rarr; Sonar Stream</b> above.<br>" +
                        "4. Press <b>Alt+Shift+P</b> anytime to Bypass mid-call!";
                } else if (vbDev) {
                    tip.innerHTML = "<b>Virtual Cable detected!</b><br>1. Keep <b>VC Output</b> set to <b>CABLE Input</b> above.<br>2. Click <b>1-Click Set Discord Mic &rarr; CABLE Output</b> above (also turns off Krisp so it won't fight autotune).<br>3. Press <b>Alt+Shift+P</b> anytime to Bypass mid-call.";
                } else {
                    tip.innerHTML = "<b>SteelSeries Sonar Setup (No extra download needed):</b><br>" +
                        "1. Open <b>SteelSeries GG</b> &rarr; turn <b>Sonar ON</b> &rarr; enable <b>Streamer Mode</b> in Mixer.<br>" +
                        "2. In Sonar's <b>Stream Mix</b>, route <b>ONLY Aux</b> (turn off Game/Chat/Media/raw Mic in Stream Mix).<br>" +
                        "3. Click <b>Refresh Devices</b> above &rarr; it will auto-select <b>SteelSeries Sonar - Aux</b> and give you a 1-click button to set Discord's mic to <b>Sonar - Stream</b>!<br><br>" +
                        "You can test presets right now with <b>Monitor: ON</b> in your headphones.";
                }

                body.append(
                    h("div", { class: "sc-at-field" }, h("div", { class: "sc-at-lbl" }, "Real Microphone Input (Physical Mic)"), micSel),
                    h("div", { class: "sc-at-field" }, h("div", { class: "sc-at-lbl" }, "VC Output Device (Sonar Aux / Virtual Cable)"), outSel),
                    btnRow,
                    tip
                );
            }
        }

        function closeStudio() {
            stopMeterLoop();
            if (modal) { modal.remove(); modal = null; }
            uiRefs = null;
        }

        async function openStudio() {
            if (modal) { closeStudio(); return; }
            await refreshDevices();

            const led = h("span", { class: "sc-at-led" });
            const lat = h("span", { class: "sc-at-lat" }, `Target ~${cfg.windowMs} ms`);
            const xBtn = h("button", { type: "button", class: "sc-at-x", title: "Close (Alt+Shift+A)" }, "\u00D7");
            xBtn.addEventListener("click", closeStudio);
            const hdr = h("div", { class: "sc-at-hdr" },
                h("div", { class: "sc-at-title" }, led, "AUTOTUNE STUDIO"),
                lat, xBtn
            );

            const pwrBtn = h("button", { type: "button", class: "sc-at-pwr" }, "\u25B6 Start Autotune");
            pwrBtn.addEventListener("click", async () => {
                if (isRunning) stopEngine();
                else {
                    await startEngine();
                    await refreshDevices();
                    if (activeTab === "routing") renderModalBody();
                }
            });

            const bypBtn = h("button", { type: "button", class: "sc-at-pwr", title: "Toggle clean dry pass-through (Alt+Shift+P)" }, "Bypass");
            bypBtn.addEventListener("click", () => toggleBypass());

            const monBtn = h("button", { type: "button", class: "sc-at-pwr", title: "Hear yourself in headphones (use headphones to avoid feedback)" }, "Monitor: OFF");
            monBtn.addEventListener("click", () => {
                monitorOn = !monitorOn;
                api.settings.set("monitor", monitorOn);
                pushDspParams();
                syncStatusIndicators();
            });

            const top = h("div", { class: "sc-at-top" }, pwrBtn, bypBtn, monBtn);

            // Live Tuner
            const noteEl = h("div", { class: "sc-at-note idle" }, "\u2014");
            const hzEl = h("div", { class: "sc-at-hz" }, "stopped");
            const centsBar = h("div", { class: "sc-at-cents-bar", style: "left:49%;width:2%" });
            const centsTrack = h("div", { class: "sc-at-cents-track" }, h("div", { class: "sc-at-cents-mid" }), centsBar);
            const lvlFill = h("div", { class: "sc-at-lvl-fill" });
            const lvlGate = h("div", { class: "sc-at-lvl-gate", style: "left:25%" });
            const lvlTrack = h("div", { class: "sc-at-lvl-track" }, lvlFill, lvlGate);
            const shiftVal = h("div", {}, "0.0 st");
            const shiftBox = h("div", { class: "sc-at-shift-box" }, shiftVal, h("div", { class: "sc-at-shift-sub" }, "PITCH"));
            const tuner = h("div", { class: "sc-at-tuner" },
                h("div", {}, noteEl, hzEl),
                h("div", { class: "sc-at-meter-col" }, centsTrack, lvlTrack),
                shiftBox
            );

            // Tabs
            const mkTab = (id, label) => {
                const b = h("button", { type: "button", class: "sc-at-tab" }, label);
                b.addEventListener("click", () => { activeTab = id; renderModalBody(); });
                return b;
            };
            const tabs = {
                tune: mkTab("tune", "Pitch & Presets"),
                chain: mkTab("chain", "Vocal Chain FX"),
                routing: mkTab("routing", "VC Routing")
            };
            const tabsRow = h("div", { class: "sc-at-tabs" }, tabs.tune, tabs.chain, tabs.routing);
            const body = h("div", { class: "sc-at-body" });

            modal = h("div", { id: "sc-at-modal" }, hdr, top, tuner, tabsRow, body);
            document.body.append(modal);

            // Draggable modal header
            let drag = null;
            hdr.addEventListener("pointerdown", e => {
                if (e.button !== 0 || e.target.closest("button")) return;
                const r = modal.getBoundingClientRect();
                drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ol: r.left, ot: r.top };
                try { hdr.setPointerCapture(e.pointerId); } catch { }
            });
            hdr.addEventListener("pointermove", e => {
                if (!drag || e.pointerId !== drag.id) return;
                const x = Math.max(8, Math.min(window.innerWidth - modal.offsetWidth - 8, drag.ol + e.clientX - drag.sx));
                const y = Math.max(8, Math.min(window.innerHeight - 60, drag.ot + e.clientY - drag.sy));
                modal.style.left = x + "px";
                modal.style.top = y + "px";
                modal.style.right = "auto";
                modal.style.bottom = "auto";
            });
            const endDrag = e => { if (drag && e.pointerId === drag.id) drag = null; };
            hdr.addEventListener("pointerup", endDrag);
            hdr.addEventListener("pointercancel", endDrag);

            uiRefs = { led, lat, pwrBtn, bypBtn, monBtn, note: noteEl, hz: hzEl, centsBar, lvlFill, lvlGate, shiftVal, tabs, body };
            renderModalBody();
            syncStatusIndicators();
            if (isRunning) startMeterLoop();
        }

        function toggleBypass() {
            isBypass = !isBypass;
            pushDspParams();
            syncStatusIndicators();
            if (isRunning) api.toast(isBypass ? "Autotune BYPASSED (clean mic)" : "Autotune ACTIVE", isBypass ? "#f0b232" : "#1ed760", 1400);
        }

        // ---------- Hotkeys ----------
        api.on(window, "keydown", e => {
            if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
            const k = (e.key || "").toLowerCase();
            if (k === "a") { e.preventDefault(); openStudio(); }
            else if (k === "p") { e.preventDefault(); toggleBypass(); }
        });

        openAutotuneStudio = openStudio;
        toggleAutotuneBypass = toggleBypass;
        this.__openModal = openStudio;

        mountQuickBtn();
        api.dom.observe(() => { try { mountQuickBtn(); } catch { } }, { throttle: 1000 });

        api.cleanup(() => {
            clearTimeout(saveTimer);
            closeStudio();
            stopEngine();
            if (quickBtn) { quickBtn.remove(); quickBtn = null; }
            openAutotuneStudio = null;
            toggleAutotuneBypass = null;
            delete this.__openModal;
        });
    },

    options(api) {
        const openBtn = api.ui.h("button", {
            type: "button",
            style: "padding:5px 12px;border-radius:7px;border:1px solid rgba(30,215,96,.45);background:rgba(30,215,96,.16);color:#8bffb4;font-size:12px;font-weight:600;cursor:pointer;",
            onclick: () => { if (openAutotuneStudio) openAutotuneStudio(); }
        }, "Open Autotune Studio (Alt+Shift+A)");

        return [
            api.ui.row("Autotune Studio Panel", openBtn),
            api.ui.row("Show quick 'AT' button in bottom-left voice bar",
                api.ui.toggle(api.settings.get("showBarBtn", true), v => api.settings.set("showBarBtn", v))),
            api.ui.note("Press Alt+Shift+A to open the studio, Alt+Shift+P to toggle Bypass mid-call. Default 15ms DSP window matches Antares Auto-Tune Live latency. For Discord VC, route VC Output to VB-Cable Input and select CABLE Output in Discord Voice Settings (disable Krisp so it doesn't fight pitch correction).")
        ];
    }
});
