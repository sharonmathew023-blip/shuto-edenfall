import * as THREE from 'three';
import { canvasTexture, mulberry32, TAU } from './util.js';

export const FACADE_SPECS = {
  sfGlass: { wall: '#2f5a66', frame: '#d9c29b', win: '#244f68', winHi: '#5e95ad', cols: 4, rows: 4, lit: 0.34, glass: true, metal: true, rough: 0.24, winW: 0.84, winH: 0.74, spandrel: '#27434c' },
  sfDeco: { wall: '#c8b38e', frame: '#7b6c55', win: '#142736', winHi: '#486a80', cols: 4, rows: 4, lit: 0.32, winW: 0.4, winH: 0.66, ribs: true, stone: true, rough: 0.72, metal: 0.08 },
  sfBrick: { wall: '#7c4130', frame: '#ddcfb9', win: '#1a2a39', winHi: '#4f6c7f', cols: 4, rows: 4, lit: 0.36, winW: 0.44, winH: 0.62, brick: true, lintel: true, rough: 0.86, metal: 0.03 },
  sfCream: { wall: '#d5c5a9', frame: '#fff4df', win: '#24394a', winHi: '#6b92a8', cols: 4, rows: 4, lit: 0.3, winW: 0.46, winH: 0.64, arch: true, rough: 0.8, metal: 0.04 },
  sfVictorian: { wall: '#b47a70', frame: '#f4e8d5', win: '#1e3140', winHi: '#5f8398', cols: 4, rows: 4, lit: 0.42, winW: 0.4, winH: 0.68, trim: '#3d5a58', rough: 0.82, metal: 0.04 },
  sfHotel: { wall: '#d8d0c2', frame: '#f6f1e8', win: '#23394a', winHi: '#7698aa', cols: 4, rows: 4, lit: 0.36, winW: 0.46, winH: 0.62, rough: 0.78, metal: 0.05 },
  tyoGlass: { wall: '#16263d', frame: '#b59f73', win: '#1b3f5b', winHi: '#6a8abb', cols: 4, rows: 4, lit: 0.48, glass: true, metal: true, rough: 0.18, winW: 0.86, winH: 0.74, spandrel: '#101c2e' },
  tyoDark: { wall: '#191b26', frame: '#474c63', win: '#14233a', winHi: '#4d6e96', cols: 4, rows: 4, lit: 0.42, winW: 0.7, winH: 0.66, rough: 0.42, metal: 0.5 },
  tyoShop: { wall: '#333243', frame: '#e6d9c2', win: '#1c2d40', winHi: '#5d80a2', cols: 4, rows: 4, lit: 0.52, winW: 0.66, winH: 0.6, rough: 0.72, metal: 0.06 },
  tyoResi: { wall: '#4a4759', frame: '#c9c1b4', win: '#19263a', winHi: '#526f8f', cols: 4, rows: 4, lit: 0.48, winW: 0.42, winH: 0.56, rough: 0.8, metal: 0.04 },
  tyoOffice: { wall: '#2a3544', frame: '#8f9db2', win: '#172a3d', winHi: '#56759a', cols: 4, rows: 4, lit: 0.42, winW: 0.82, winH: 0.7, rough: 0.36, metal: 0.42 },
};

const _cache = new Map();

export function facadeAssets(style) {
  if (_cache.has(style)) return _cache.get(style);
  const sp = FACADE_SPECS[style] || FACADE_SPECS.sfGlass;
  const S = 256, cw = S / sp.cols, chh = S / sp.rows;
  const r = mulberry32(style.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7) >>> 0);
  const cells = [];
  for (let i = 0; i < sp.cols * sp.rows; i++) {
    cells.push({
      lit: r() < sp.lit, warm: r() < (style.startsWith('tyo') ? 0.56 : 0.82), dim: 0.55 + r() * 0.45,
      blind: r() < 0.3, tint: r(),
    });
  }
  const drawBase = (g, w, h) => {
    g.fillStyle = sp.wall; g.fillRect(0, 0, w, h);
    if (sp.brick) {
      for (let y = 0; y < h; y += 8) {
        g.fillStyle = `rgba(35,18,12,${(y / 8) % 2 ? 0.2 : 0.12})`; g.fillRect(0, y, w, 1.3);
        for (let x = (y / 8) % 2 ? 8 : 0; x < w; x += 16) g.fillRect(x, y, 1.2, 8);
      }
      for (let i = 0; i < 160; i++) { const x = r() * w, y = r() * h; g.fillStyle = `rgba(${r() < 0.5 ? '40,18,12' : '190,120,90'},${0.05 + r() * 0.1})`; g.fillRect(x, y, 8 + r() * 12, 3 + r() * 3); }
    } else if (sp.stone) {
      for (let y = 0; y < h; y += 16) { g.fillStyle = 'rgba(70,55,35,.16)'; g.fillRect(0, y, w, 1.4); }
      for (let i = 0; i < 80; i++) { g.fillStyle = `rgba(255,245,225,${0.04 + r() * 0.07})`; g.fillRect(r() * w, r() * h, 10 + r() * 20, 4 + r() * 6); }
    } else if (!sp.glass) {
      for (let i = 0; i < 60; i++) { g.fillStyle = `rgba(255,255,255,${0.02 + r() * 0.04})`; g.fillRect(r() * w, r() * h, 12 + r() * 30, 3 + r() * 5); }
    }
    for (let row = 0; row < sp.rows; row++) for (let col = 0; col < sp.cols; col++) {
      const idx = row * sp.cols + col, cell = cells[idx];
      const cx = (col + 0.5) * cw, cy = (row + 0.5) * chh;
      const ww = cw * sp.winW, wh = chh * sp.winH;
      const x = cx - ww / 2, y = cy - wh / 2;
      if (sp.spandrel) { g.fillStyle = sp.spandrel; g.fillRect((col) * cw + 1.5, row * chh + chh * 0.82, cw - 3, chh * 0.14); }
      // frame
      g.fillStyle = sp.frame; g.fillRect(x - 2.2, y - 2.2, ww + 4.4, wh + 4.4);
      if (sp.arch) { g.beginPath(); g.arc(cx, y + 2, ww / 2, Math.PI, 0); g.fill(); }
      // glass gradient
      const grad = g.createLinearGradient(x, y, x + ww, y + wh);
      grad.addColorStop(0, cell.dim > 0.78 ? sp.winHi : sp.win);
      grad.addColorStop(0.55, sp.win);
      grad.addColorStop(1, '#0c1722');
      g.fillStyle = grad; g.fillRect(x, y, ww, wh);
      if (sp.arch) { g.beginPath(); g.arc(cx, y + 2, ww / 2 - 2, Math.PI, 0); g.fillStyle = sp.win; g.fill(); }
      // reflection slash
      g.save(); g.beginPath(); g.rect(x, y, ww, wh); g.clip();
      g.fillStyle = 'rgba(180,220,245,.10)'; g.beginPath(); g.moveTo(x - 6, y + wh * 0.5); g.lineTo(x + ww * 0.7, y - 4); g.lineTo(x + ww * 0.98, y - 4); g.lineTo(x + ww * 0.25, y + wh + 4); g.closePath(); g.fill();
      // blinds
      if (cell.blind) { for (let b = 0; b < 4; b++) { g.fillStyle = 'rgba(225,215,195,.22)'; g.fillRect(x, y + 1 + b * 3.5, ww, 1.5); } }
      g.restore();
      // mullions
      g.fillStyle = sp.frame; g.globalAlpha = 0.8;
      g.fillRect(cx - 1, y, 2, wh);
      if (!sp.glass || cell.tint > 0.55) g.fillRect(x, cy - 1, ww, 2);
      g.globalAlpha = 1;
      if (sp.lintel) { g.fillStyle = sp.frame; g.fillRect(x - 5, y - 7, ww + 10, 3.4); g.fillRect(x - 5, y + wh + 4, ww + 10, 2.6); }
      if (sp.ribs) { g.fillStyle = 'rgba(255,246,226,.24)'; g.fillRect(col * cw + 1, 0, 3, chh); g.fillStyle = 'rgba(40,30,18,.22)'; g.fillRect(col * cw + 4, 0, 2, chh); }
    }
    if (sp.glass) {
      g.fillStyle = sp.frame; g.globalAlpha = 0.75;
      for (let row = 0; row <= sp.rows; row++) g.fillRect(0, row * chh - 2, w, 4);
      for (let col = 0; col <= sp.cols; col++) g.fillRect(col * cw - 1.5, 0, 3, h);
      g.globalAlpha = 1;
    }
  };
  const drawEmissive = (g, w, h) => {
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    for (let row = 0; row < sp.rows; row++) for (let col = 0; col < sp.cols; col++) {
      const cell = cells[row * sp.cols + col]; if (!cell.lit) continue;
      const cx = (col + 0.5) * cw, cy = (row + 0.5) * chh;
      const ww = cw * sp.winW - 4, wh = chh * sp.winH - 4;
      const x = cx - ww / 2, y = cy - wh / 2;
      const grad = g.createLinearGradient(x, y, x, y + wh);
      if (cell.warm) { grad.addColorStop(0, `rgba(255,214,150,${cell.dim})`); grad.addColorStop(1, `rgba(255,148,76,${0.55 * cell.dim})`); }
      else { grad.addColorStop(0, `rgba(170,220,255,${0.8 * cell.dim})`); grad.addColorStop(1, `rgba(92,150,230,${0.48 * cell.dim})`); }
      g.fillStyle = grad; g.fillRect(x, y, ww, wh);
      if (sp.arch) { g.beginPath(); g.arc(cx, y + 2, ww / 2, Math.PI, 0); g.fill(); }
      if (cell.blind) { for (let b = 0; b < 4; b++) { g.fillStyle = 'rgba(0,0,0,.32)'; g.fillRect(x, y + 1 + b * 3.5, ww, 1.5); } }
      // vertical mullion silhouette
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(cx - 1, y, 2, wh);
    }
  };
  const map = canvasTexture(S, S, drawBase, { wrap: true, srgb: true, aniso: 8 });
  const emissive = canvasTexture(S, S, drawEmissive, { wrap: true, srgb: true, aniso: 8 });
  const out = { map, emissive, spec: sp };
  _cache.set(style, out);
  return out;
}

/** A richer storefront strip used at street level. */
export function storefrontTexture(seed = 1, neon = '#ffb65a') {
  return canvasTexture(1024, 256, (g, w, h) => {
    const r = mulberry32(seed * 991 + 17);
    g.fillStyle = '#101318'; g.fillRect(0, 0, w, h);
    // pilasters
    for (let x = 0; x <= w; x += 128) { g.fillStyle = '#1c2027'; g.fillRect(x, 0, 16, h); g.fillStyle = 'rgba(255,255,255,.08)'; g.fillRect(x + 2, 0, 2, h); }
    for (let i = 0; i < 8; i++) {
      const x = i * 128 + 24, ww = 88;
      // lit shop window
      const grad = g.createLinearGradient(0, 44, 0, 210);
      const warm = r() < 0.7;
      grad.addColorStop(0, warm ? 'rgba(255,220,160,.95)' : 'rgba(150,225,255,.9)');
      grad.addColorStop(1, warm ? 'rgba(205,112,48,.7)' : 'rgba(45,90,160,.7)');
      g.fillStyle = grad; g.fillRect(x, 58, ww, 150);
      // silhouettes inside
      for (let k = 0; k < 3; k++) { g.fillStyle = 'rgba(15,14,18,.55)'; const sx = x + 12 + r() * (ww - 26); g.fillRect(sx, 120 + r() * 30, 10 + r() * 12, 86); }
      g.fillStyle = '#07090c'; g.fillRect(x + ww / 2 - 2, 58, 4, 150); g.fillRect(x, 128, ww, 4);
      // door
      g.fillStyle = '#171a20'; g.fillRect(x + ww - 22, 96, 20, 114); g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(x + ww - 8, 150, 2, 10);
      // awning / sign band
      g.fillStyle = i % 3 === 0 ? neon : '#2a2c34'; g.fillRect(x - 4, 30, ww + 8, 18);
      g.fillStyle = 'rgba(8,8,10,.8)'; g.fillRect(x + 4, 34, ww - 8, 10);
      g.fillStyle = 'rgba(255,255,255,.75)'; g.font = '700 10px Arial, sans-serif'; g.textAlign = 'center'; g.fillText(['CAFE', 'BOOKS', 'MARKET', 'BAKERY', 'GALLERY', 'WINE', 'DELI', 'FLOWERS'][i], x + ww / 2, 42);
    }
    // base plinth
    g.fillStyle = '#191c21'; g.fillRect(0, 224, w, 32);
  }, { srgb: true, aniso: 8 });
}
