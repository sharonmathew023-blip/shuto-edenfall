import { clamp } from './util.js';

/** Fully procedural 48 kHz stereo mix: engine, induction, wet tyres, rain, impacts, tunnel tail. */
export class EdenAudio {
  constructor() { this.ctx = null; this.ready = false; this.muted = false; this.lastEvent = {}; this.tunnel = 0; }
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
    try { this.ctx = new AC({ sampleRate: 48000 }); } catch (e) { this.ctx = new AC(); }
    const ctx = this.ctx, t = ctx.currentTime;
    const master = ctx.createGain(); master.gain.value = this.muted ? 0 : 0.55; master.connect(ctx.destination); this.master = master;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.knee.value = 20; comp.ratio.value = 5; comp.attack.value = 0.006; comp.release.value = 0.2; comp.connect(master); this.bus = comp;

    // tunnel tail: short synthetic convolution reverb
    const conv = ctx.createConvolver(); const irLen = Math.floor(ctx.sampleRate * 1.8); const ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < irLen; i++) { const k = i / irLen; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - k, 2.6) * (i < 900 ? 0 : 1) * (0.35 + 0.15 * Math.sin(i * 0.011 + ch)); } }
    conv.buffer = ir; const wet = ctx.createGain(); wet.gain.value = 0.0; conv.connect(wet); wet.connect(comp); this.conv = conv; this.wet = wet;

    // ENGINE: layered saw/square/triangle, centred
    const eBus = ctx.createGain(); eBus.gain.value = 0.0; this.eBus = eBus;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 480; lp.Q.value = 1.4; lp.connect(eBus); eBus.connect(comp); this.lp = lp;
    const mk = (type, gain, detune = 0) => { const o = ctx.createOscillator(); o.type = type; o.frequency.value = 50; o.detune.value = detune; const g = ctx.createGain(); g.gain.value = gain; o.connect(g); g.connect(lp); o.start(); return o; };
    this.o1 = mk('sawtooth', 0.52); this.o2 = mk('square', 0.26, 9); this.o3 = mk('sawtooth', 0.2, -1207); this.o4 = mk('triangle', 0.34, 4);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 13; const lfoG = ctx.createGain(); lfoG.gain.value = 4.5; lfo.connect(lfoG); lfoG.connect(this.o1.frequency); lfo.start(); this.lfo = lfo;
    // induction / exhaust grit
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const nd = noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const mkNoise = (type, freq, q) => { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = ctx.createGain(); g.gain.value = 0; s.connect(f); f.connect(g); g.connect(comp); s.start(); return { s, f, g }; };
    this.tyre = mkNoise('bandpass', 820, 0.6); this.tyre.g.gain.value = 0.04;
    this.rain = mkNoise('highpass', 1900, 0.4); this.rain.g.gain.value = 0.04;
    this.ind = mkNoise('bandpass', 1400, 1.3); this.ind.g.gain.value = 0;
    this.ready = true;
  }
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.55, this.ctx.currentTime, 0.04); }
  toggleMute() { this.setMuted(!this.muted); return this.muted; }
  _pan(v) { const p = this.ctx.createStereoPanner ? this.ctx.createStereoPanner() : null; if (p) { p.pan.value = clamp(v, -1, 1); p.connect(this.bus); return p; } return this.bus; }
  boom(strength = 1, pan = 0, low = 1) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); const len = ctx.sampleRate * 1.8, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) { const k = i / len; d[i] = (Math.random() * 2 - 1) * Math.pow(1 - k, 2.2); } src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(260 * low, t); f.frequency.exponentialRampToValueAtTime(52, t + 0.9);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.72 * strength, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    src.connect(f); f.connect(g); g.connect(this._pan(pan)); src.start(t);
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(74 * low, t); o.frequency.exponentialRampToValueAtTime(31, t + 0.55); const og = ctx.createGain(); og.gain.setValueAtTime(0.6 * strength, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.8); o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.9);
  }
  bell(pan = -0.35) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    for (const [freq, gain, dur] of [[1320, 0.16, 1.4], [1980, 0.09, 1.1], [2640, 0.05, 0.8]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = freq; const g = ctx.createGain(); g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g); g.connect(this._pan(pan)); o.start(t); o.stop(t + dur + 0.05);
    }
  }
  glass(pan = 0, strength = 1) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    for (let i = 0; i < 9; i++) { const o = ctx.createOscillator(); o.type = 'triangle'; const f = 1900 + Math.random() * 5200; o.frequency.setValueAtTime(f, t + i * 0.025); o.frequency.exponentialRampToValueAtTime(f * 0.72, t + i * 0.025 + 0.18); const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t + i * 0.025); g.gain.exponentialRampToValueAtTime(0.055 * strength, t + i * 0.028); g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.025 + 0.25); o.connect(g); g.connect(this._pan(pan + (Math.random() - 0.5) * 0.5)); o.start(t + i * 0.025); o.stop(t + i * 0.025 + 0.3); }
  }
  fireBurst(pan = 0.2) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime;
    const src = ctx.createBufferSource(); const len = ctx.sampleRate * 1.4, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.6); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(280, t); f.frequency.exponentialRampToValueAtTime(760, t + 0.5); f.Q.value = 0.6; const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.5, t + 0.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.3); src.connect(f); f.connect(g); g.connect(this._pan(pan)); src.start(t);
  }
  snap(pan = 0, strength = 0.6) {
    if (!this.ready) return; const ctx = this.ctx, t = ctx.currentTime; const src = ctx.createBufferSource(); const len = ctx.sampleRate * 0.16, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 5); src.buffer = buf; const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 700; const g = ctx.createGain(); g.gain.value = 0.4 * strength; src.connect(f); f.connect(g); g.connect(this._pan(pan)); src.start(t);
  }
  /** Called every frame. s = state */
  update(s) {
    if (!this.ready || this.ctx.state !== 'running') return; const ctx = this.ctx, t = ctx.currentTime, k = 0.06;
    const active = s.active && !s.paused;
    const speed = clamp(s.kmh || 0, 0, 320), throttle = active ? clamp(s.throttle ?? 0, 0, 1) : 0;
    const rpm = s.rpm || 1200, gear = s.gear || 1;
    const f0 = 32 + rpm * 0.0165 + (gear - 1) * 2.2;
    this.o1.frequency.setTargetAtTime(f0, t, k); this.o2.frequency.setTargetAtTime(f0 * 0.5, t, k);
    this.o3.frequency.setTargetAtTime(f0 * 2.02, t, k); this.o4.frequency.setTargetAtTime(f0 * 0.25, t, k);
    this.lfo.frequency.setTargetAtTime(f0 * 0.21, t, k); this.lp.frequency.setTargetAtTime(240 + throttle * 1500 + (s.air ? -140 : 0) + (s.boost ? 700 : 0), t, k);
    const eVol = s.active ? (s.cover ? 0.0 : (s.air ? 0.085 : 0.15 + throttle * 0.12)) : 0.0;
    this.eBus.gain.setTargetAtTime(eVol, t, 0.08);
    this.tyre.g.gain.setTargetAtTime(s.active && !s.cover ? clamp(speed / 290, 0, 1) * (s.air ? 0.025 : 0.2) * (s.wet ?? 1) : 0, t, 0.1);
    this.tyre.f.frequency.setTargetAtTime(680 + speed * 3.0, t, 0.12);
    this.rain.g.gain.setTargetAtTime(s.active ? 0.045 * (s.rain ?? 0.6) * (1 - (s.tunnel || 0) * 0.7) : 0.012, t, 0.15);
    this.ind.g.gain.setTargetAtTime(s.active && !s.air && !s.cover ? throttle * 0.07 : 0, t, 0.08);
    this.ind.f.frequency.setTargetAtTime(900 + speed * 8 + throttle * 700, t, 0.08);
    this.tunnel = s.tunnel || 0; this.wet.gain.setTargetAtTime(this.tunnel * 0.32, t, 0.25);
  }
  /** Fire-and-forget film cue if the cue time falls inside this frame. */
  cue(name, t, dt) {
    const prev = this.lastEvent[name] ?? -99;
    if (!(prev < t && t >= this._t0 && t - dt <= this._t0)) return;
  }
  fireCue(name, time, strength = 1) {
    if (!this.ready) return; const last = this.lastEvent[name] ?? -99;
    if (time - last < 0.2) return; this.lastEvent[name] = time;
    if (name === 'snap') this.snap(-0.2, 0.5 * strength);
    else if (name === 'boom') this.boom(0.75 * strength, 0.05, 0.9);
    else if (name === 'skywalk') { this.boom(0.6 * strength, 0.15, 1.1); this.glass(0.2, 0.8); this.snap(0.05, 0.9); }
    else if (name === 'glass') this.glass(0.2, 0.7 * strength);
    else if (name === 'fire') this.fireBurst(0.25);
    else if (name === 'bell') this.bell(-0.4);
    else if (name === 'land') this.boom(1.0 * strength, 0.0, 0.8);
    else if (name === 'collapse') this.boom(0.85 * strength, -0.1, 0.62);
  }
}
