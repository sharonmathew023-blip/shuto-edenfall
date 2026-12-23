import * as THREE from 'three';

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const smoother = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
export const TAU = Math.PI * 2;
export const mod = (n, m) => ((n % m) + m) % m;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** PCHIP (Fritsch-Carlson) interpolation on [[x,y],...] keys. Smooth C1, no overshoot. */
export function makePchip(keys) {
  const n = keys.length;
  const xs = keys.map(k => k[0]), ys = keys.map(k => k[1]);
  const h = [], d = [];
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  const m = new Array(n).fill(0);
  if (n === 2) { m[0] = m[1] = d[0]; }
  else {
    for (let i = 1; i < n - 1; i++) {
      if (d[i - 1] * d[i] <= 0) m[i] = 0;
      else {
        const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1];
        m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
      }
    }
    const end = (h0, h1, d0, d1) => {
      let v = ((2 * h0 + h1) * d0 - h0 * d1) / (h0 + h1);
      if (v * d0 <= 0) v = 0;
      else if (d0 * d1 <= 0 && Math.abs(v) > 3 * Math.abs(d0)) v = 3 * d0;
      return v;
    };
    m[0] = end(h[0], h[1], d[0], d[1]);
    m[n - 1] = end(h[n - 2], h[n - 3], d[n - 2], d[n - 3]);
  }
  return function (x) {
    if (x <= xs[0]) return ys[0] + m[0] * (x - xs[0]);
    if (x >= xs[n - 1]) return ys[n - 1] + m[n - 1] * (x - xs[n - 1]);
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (xs[mid] <= x) lo = mid; else hi = mid; }
    const t = (x - xs[lo]) / h[lo], t2 = t * t, t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1, h10 = t3 - 2 * t2 + t, h01 = -2 * t3 + 3 * t2, h11 = t3 - t2;
    return h00 * ys[lo] + h10 * h[lo] * m[lo] + h01 * ys[lo + 1] + h11 * h[lo] * m[lo + 1];
  };
}

/** Smooth eased interpolation through arbitrary keys (zero slope at keys). Value only. */
export function makeEaseKeys(keys) {
  return function (x) {
    if (x <= keys[0][0]) return keys[0][1];
    const n = keys.length;
    if (x >= keys[n - 1][0]) return keys[n - 1][1];
    for (let i = 0; i < n - 1; i++) {
      if (x <= keys[i + 1][0]) {
        const t = (x - keys[i][0]) / (keys[i + 1][0] - keys[i][0]);
        return lerp(keys[i][1], keys[i + 1][1], smoother(t));
      }
    }
    return keys[n - 1][1];
  };
}

export function canvasTexture(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (opts.srgb !== false) t.colorSpace = THREE.SRGBColorSpace;
  if (opts.wrap) { t.wrapS = opts.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = opts.aniso || 8;
  t.needsUpdate = true;
  return t;
}

export function glowTexture() {
  return canvasTexture(128, 128, (g, w, h) => {
    const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    rg.addColorStop(0, 'rgba(255,255,255,1)');
    rg.addColorStop(0.22, 'rgba(255,255,255,.82)');
    rg.addColorStop(0.5, 'rgba(255,255,255,.24)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
  }, { srgb: false });
}

/** A wispy flame/soft particle texture. */
export function flameTexture() {
  return canvasTexture(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU + Math.sin(i * 3.7) * 0.4;
      const d = 8 + (i % 5) * 4.2;
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d, r = 22 + (i % 3) * 11;
      const rg = g.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, 'rgba(255,255,255,.20)');
      rg.addColorStop(0.55, 'rgba(255,255,255,.07)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg; g.fillRect(0, 0, w, h);
    }
    const rg = g.createRadialGradient(cx, cy, 0, cx, cy, 46);
    rg.addColorStop(0, 'rgba(255,255,255,1)');
    rg.addColorStop(0.42, 'rgba(255,255,255,.55)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
  }, { srgb: false });
}

export function poolTexture() {
  return canvasTexture(128, 128, (g, w, h) => {
    const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    rg.addColorStop(0, 'rgba(255,255,255,.8)');
    rg.addColorStop(0.35, 'rgba(255,255,255,.34)');
    rg.addColorStop(0.7, 'rgba(255,255,255,.08)');
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
  }, { srgb: false });
}

export function makeEnvTexture(THREE_NS, day, palette) {
  // Small equirectangular fallback used only if PMREM fails; the world uses a live sky dome.
  return canvasTexture(512, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    if (day) { grad.addColorStop(0, '#3b5f8f'); grad.addColorStop(0.48, '#e8a16f'); grad.addColorStop(0.52, '#6b5b5b'); grad.addColorStop(1, '#17191f'); }
    else { grad.addColorStop(0, '#040713'); grad.addColorStop(0.5, '#0d1730'); grad.addColorStop(0.52, '#0b101b'); grad.addColorStop(1, '#05070d'); }
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, { srgb: true });
}

export function makeAsphaltTexture() {
  const t = canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#34363b'; g.fillRect(0, 0, w, h);
    const r = mulberry32(4411);
    // coarse aggregate
    for (let i = 0; i < 12000; i++) {
      const x = r() * w, y = r() * h, s = 0.7 + r() * 2.2;
      const v = 34 + Math.floor(r() * 64);
      g.fillStyle = `rgba(${v},${v + 2},${v + 6},${0.25 + r() * 0.45})`;
      g.fillRect(x, y, s, s);
    }
    // pores / tar seams
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(8,9,12,${0.2 + r() * 0.35})`;
      g.beginPath(); g.ellipse(r() * w, r() * h, 1 + r() * 4, 0.6 + r() * 2, r() * 3, 0, TAU); g.fill();
    }
    g.strokeStyle = 'rgba(10,10,13,.55)'; g.lineWidth = 2.5;
    for (let i = 0; i < 3; i++) {
      g.beginPath(); let x = -10, y = 80 + i * 150 + r() * 30;
      g.moveTo(x, y); for (let k = 0; k < 14; k++) { x += 42; y += (r() - 0.5) * 14; g.lineTo(x, y); } g.stroke();
    }
  }, { wrap: true, srgb: true, aniso: 16 });
  return t;
}

export function signTexture(text, color = '#ffb247', sub = '', vertical = false, font = 'Impact, "Arial Black", sans-serif') {
  const w = vertical ? 256 : 768, h = vertical ? 768 : 256;
  return canvasTexture(w, h, (g, cw, ch) => {
    g.clearRect(0, 0, cw, ch);
    // dark backing plate with a thin neon tube border
    g.fillStyle = 'rgba(6,8,14,.82)';
    g.fillRect(6, 6, cw - 12, ch - 12);
    g.strokeStyle = color; g.lineWidth = 8; g.shadowColor = color; g.shadowBlur = 26;
    g.strokeRect(16, 16, cw - 32, ch - 32);
    g.shadowBlur = 30; g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    if (vertical) {
      const chars = [...text];
      const size = Math.min(150, (ch - 90) / chars.length * 0.94);
      g.font = `900 ${size}px ${font}`;
      chars.forEach((c, i) => g.fillText(c, cw / 2, 62 + size * 0.56 + i * size * 1.06));
    } else {
      g.font = `900 ${sub ? 128 : 142}px ${font}`;
      g.fillText(text, cw / 2, sub ? ch * 0.43 : ch * 0.52, cw - 80);
      if (sub) { g.font = '700 38px "Arial Narrow", Arial, sans-serif'; g.shadowBlur = 12; g.fillStyle = '#fff'; g.fillText(sub, cw / 2, ch * 0.79); }
    }
    // white hot tube core
    g.shadowBlur = 0; g.globalAlpha = 0.55; g.fillStyle = '#fff';
    if (!vertical) { g.font = `900 ${sub ? 128 : 142}px ${font}`; g.fillText(text, cw / 2, sub ? ch * 0.43 : ch * 0.52, cw - 80); }
  }, { srgb: true, aniso: 8 });
}

export function textPlateTexture(text, color = '#f4ead6', bg = '#12161d', sub = '') {
  return canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = color; g.lineWidth = 10; g.strokeRect(16, 16, w - 32, h - 32);
    g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 132px "Arial Narrow", Impact, sans-serif';
    g.fillText(text, w / 2, sub ? h * 0.43 : h * 0.52, w - 90);
    if (sub) { g.font = '700 42px Arial, sans-serif'; g.fillText(sub, w / 2, h * 0.79); }
  }, { srgb: true });
}

/** Merge an array of non-indexed BufferGeometries with position + normal only. */
export function mergeSimple(geos) {
  const list = geos.map(g => g.index ? g.toNonIndexed() : g);
  let total = 0; for (const g of list) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o); 
    if (g.attributes.normal) nor.set(g.attributes.normal.array, o);
    o += g.attributes.position.count * 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return out;
}
