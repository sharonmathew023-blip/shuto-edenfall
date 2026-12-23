import * as THREE from 'three';
import { flameTexture, glowTexture, clamp, lerp, smooth, TAU, mulberry32, mod, canvasTexture } from './util.js';
import {
  filmStation, filmCarX, filmCarY, filmAir, roadX, roadBaseY, deckY, GAP_START, GAP_END, SKYWALK_S,
  HERO_LEFT, HERO_RIGHT, EVENTS, TAKEOFF_T, LANDING_T, TUNNEL_S, ROAD_HALF,
} from './config.js';

const VERT = /* glsl */`
  attribute float aSize; attribute float aAlpha; attribute float aRot; attribute vec3 aColor;
  uniform float uScale;
  varying vec3 vColor; varying float vAlpha; varying float vRot;
  void main(){
    vColor = aColor; vAlpha = aAlpha; vRot = aRot;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uScale / max(1.5, -mv.z), 1.0, 1000.0);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */`
  uniform sampler2D uTex; uniform float uSoft;
  varying vec3 vColor; varying float vAlpha; varying float vRot;
  void main(){
    vec2 p = gl_PointCoord - 0.5;
    float c = cos(vRot), s = sin(vRot);
    vec2 r = vec2(c * p.x - s * p.y, s * p.x + c * p.y) + 0.5;
    if (r.x < 0.0 || r.x > 1.0 || r.y < 0.0 || r.y > 1.0) discard;
    vec4 t = texture2D(uTex, r);
    float a = t.a * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor * t.rgb, a);
  }`;

export class ParticlePool {
  constructor(scene, { max = 5000, texture, additive = true, soft = 0.0, renderOrder = 6 } = {}) {
    this.max = max; this.count = 0;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max);
    this.s0 = new Float32Array(max); this.s1 = new Float32Array(max);
    this.c0 = new Float32Array(max * 3); this.c1 = new Float32Array(max * 3);
    this.a0 = new Float32Array(max); this.a1 = new Float32Array(max);
    this.grav = new Float32Array(max); this.drag = new Float32Array(max);
    this.rot = new Float32Array(max); this.spin = new Float32Array(max);
    this.attrs = {
      aColor: new Float32Array(max * 3), aSize: new Float32Array(max), aAlpha: new Float32Array(max), aRot: new Float32Array(max),
    };
    const g = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.attrs.aColor, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.attrs.aSize, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.attrs.aAlpha, 1).setUsage(THREE.DynamicDrawUsage);
    this.rotAttr = new THREE.BufferAttribute(this.attrs.aRot, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr); g.setAttribute('aColor', this.colAttr); g.setAttribute('aSize', this.sizeAttr);
    g.setAttribute('aAlpha', this.alphaAttr); g.setAttribute('aRot', this.rotAttr);
    g.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uTex: { value: texture }, uScale: { value: 900 }, uSoft: { value: soft } },
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, toneMapped: false,
    });
    this.points = new THREE.Points(g, this.material); this.points.frustumCulled = false; this.points.renderOrder = renderOrder;
    this.points.layers.set(1); scene.add(this.points);
    this.geo = g;
  }
  setScale(scale) { this.material.uniforms.uScale.value = scale; }
  spawn(o) {
    if (this.count >= this.max) return -1;
    const i = this.count++;
    this.pos[i * 3] = o.x; this.pos[i * 3 + 1] = o.y; this.pos[i * 3 + 2] = o.z;
    this.vel[i * 3] = o.vx || 0; this.vel[i * 3 + 1] = o.vy || 0; this.vel[i * 3 + 2] = o.vz || 0;
    this.life[i] = this.maxLife[i] = o.life || 1;
    this.s0[i] = o.size0 ?? 0.2; this.s1[i] = o.size1 ?? o.size0 ?? 0.2;
    const c0 = o.col0 || [1, 1, 1], c1 = o.col1 || c0;
    this.c0[i * 3] = c0[0]; this.c0[i * 3 + 1] = c0[1]; this.c0[i * 3 + 2] = c0[2];
    this.c1[i * 3] = c1[0]; this.c1[i * 3 + 1] = c1[1]; this.c1[i * 3 + 2] = c1[2];
    this.a0[i] = o.alpha0 ?? 0.7; this.a1[i] = o.alpha1 ?? 0;
    this.grav[i] = o.gravity ?? 0; this.drag[i] = o.drag ?? 0;
    this.rot[i] = o.rot ?? 0; this.spin[i] = o.spin ?? 0;
    return i;
  }
  clear() { this.count = 0; this.geo.setDrawRange(0, 0); }
  update(dt, wind = { x: 0, z: 0 }, collideY = null) {
    let n = this.count;
    for (let i = 0; i < n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { n--; if (i !== n) this._swap(i, n); i--; continue; }
      const k = i * 3;
      this.vel[k] += wind.x * dt; this.vel[k + 2] += wind.z * dt;
      this.vel[k + 1] -= this.grav[i] * dt;
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[k] *= dr; this.vel[k + 1] *= dr; this.vel[k + 2] *= dr;
      this.pos[k] += this.vel[k] * dt; this.pos[k + 1] += this.vel[k + 1] * dt; this.pos[k + 2] += this.vel[k + 2] * dt;
      if (collideY !== null && this.pos[k + 1] < collideY && this.grav[i] > 2) {
        // die on water/road contact
        this.life[i] = 0; n--; if (i !== n) this._swap(i, n); i--; continue;
      }
      this.rot[i] += this.spin[i] * dt;
    }
    this.count = n;
    // pack GPU attributes
    const aC = this.attrs.aColor, aS = this.attrs.aSize, aA = this.attrs.aAlpha, aR = this.attrs.aRot, P = this.posAttr.array;
    for (let i = 0; i < n; i++) {
      const k = i * 3, age = 1 - this.life[i] / this.maxLife[i];
      P[k] = this.pos[k]; P[k + 1] = this.pos[k + 1]; P[k + 2] = this.pos[k + 2];
      aS[i] = lerp(this.s0[i], this.s1[i], Math.pow(age, 0.72));
      aA[i] = lerp(this.a0[i], this.a1[i], age);
      aC[k] = lerp(this.c0[k], this.c1[k], age); aC[k + 1] = lerp(this.c0[k + 1], this.c1[k + 1], age); aC[k + 2] = lerp(this.c0[k + 2], this.c1[k + 2], age);
      aR[i] = this.rot[i];
    }
    this.posAttr.needsUpdate = true; this.colAttr.needsUpdate = true; this.sizeAttr.needsUpdate = true; this.alphaAttr.needsUpdate = true; this.rotAttr.needsUpdate = true;
    this.geo.setDrawRange(0, n);
  }
  _swap(a, b) {
    const k = a * 3, j = b * 3;
    for (let t = 0; t < 3; t++) { this.pos[k + t] = this.pos[j + t]; this.vel[k + t] = this.vel[j + t]; this.c0[k + t] = this.c0[j + t]; this.c1[k + t] = this.c1[j + t]; }
    this.life[a] = this.life[b]; this.maxLife[a] = this.maxLife[b]; this.s0[a] = this.s0[b]; this.s1[a] = this.s1[b];
    this.a0[a] = this.a0[b]; this.a1[a] = this.a1[b]; this.grav[a] = this.grav[b]; this.drag[a] = this.drag[b]; this.rot[a] = this.rot[b]; this.spin[a] = this.spin[b];
  }
}

export class Rain {
  constructor(scene, count = 1900) {
    this.count = count; this.pos = new Float32Array(count * 6);
    this.x = new Float32Array(count); this.y = new Float32Array(count); this.z = new Float32Array(count); this.spd = new Float32Array(count); this.len = new Float32Array(count);
    const g = new THREE.BufferGeometry(); this.attr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage); g.setAttribute('position', this.attr);
    this.material = new THREE.LineBasicMaterial({ color: 0x8fa9cf, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false, fog: false });
    this.lines = new THREE.LineSegments(g, this.material); this.lines.frustumCulled = false; this.lines.layers.set(1); this.lines.renderOrder = 8; scene.add(this.lines);
    this.geo = g; this.rng = mulberry32(9191); this.reset(0, 0);
  }
  reset(cx, cz) {
    const r = this.rng;
    for (let i = 0; i < this.count; i++) {
      this.x[i] = cx + (r() - 0.5) * 95; this.z[i] = cz + (r() - 0.5) * 95; this.y[i] = r() * 38;
      this.spd[i] = 34 + r() * 24; this.len[i] = 1.3 + r() * 1.6;
    }
  }
  update(dt, time, camera, rainAmt) {
    const r = this.rng, cx = camera.position.x, cz = camera.position.z;
    const windX = -2.4 + Math.sin(time * 0.23) * 1.3, windZ = 1.1 + Math.cos(time * 0.19) * 0.8;
    const n = Math.floor(this.count * clamp(rainAmt, 0.1, 1)); this.geo.setDrawRange(0, n * 2);
    for (let i = 0; i < n; i++) {
      let x = this.x[i] + windX * dt, y = this.y[i] - this.spd[i] * dt, z = this.z[i] + windZ * dt;
      if (y < 0.1 || Math.abs(x - cx) > 52 || Math.abs(z - cz) > 52) { x = cx + (r() - 0.5) * 92; z = cz + (r() - 0.5) * 92; y = 18 + r() * 26; }
      this.x[i] = x; this.y[i] = y; this.z[i] = z;
      const k = i * 6;
      this.pos[k] = x; this.pos[k + 1] = y; this.pos[k + 2] = z;
      this.pos[k + 3] = x - windX * 0.045; this.pos[k + 4] = y - this.len[i] * 2.3; this.pos[k + 5] = z - windZ * 0.045;
    }
    this.attr.needsUpdate = true;
    this.material.opacity = 0.11 + rainAmt * 0.24;
  }
}

/* Soft warm glow + halo sprites for lamps can be layered by additive points. */
export class FilmFX {
  constructor(scene, world, car) {
    this.scene = scene; this.world = world; this.car = car;
    this.add = new ParticlePool(scene, { max: 7000, texture: flameTexture(), additive: true, renderOrder: 7 });
    this.alpha = new ParticlePool(scene, { max: 7000, texture: flameTexture(), additive: false, renderOrder: 6 });
    this.rain = new Rain(scene, 2000);
    this.wind = { x: 1.2, z: 0.5 };
    this.lastT = -999; this.accum = 0; this.mode = 'film'; this.fxRng = mulberry32(1337);
    this.detachT = {};
    this._tmp = new THREE.Vector3();
  }
  setScale(height, fovDeg) { const s = height / (2 * Math.tan((fovDeg * Math.PI / 180) / 2)); this.add.setScale(s); this.alpha.setScale(s); }
  reset() {
    this.add.clear(); this.alpha.clear(); this.fxRng = mulberry32(1337); this.lastT = -999; this.accum = 0; this.detachT = {};
    this.rain.reset(filmCarX(0), -filmStation(0));
  }
  resetDrive(carX, carZ) { this.add.clear(); this.alpha.clear(); this.fxRng = mulberry32(4321); this.rain.reset(carX, carZ); }

  _waterBurst(x, y, z, fx, fz, rx, rz, power, count, rng) {
    for (let i = 0; i < count; i++) {
      const side = rx, u = rng(), sp = power * (0.35 + u * 0.95), up = power * (0.3 + rng() * 0.55);
      this.alpha.spawn({
        x: x + (rng() - 0.5) * 0.5 + rx * (rng() - 0.5) * 0.5, y: y + rng() * 0.12, z: z + (rng() - 0.5) * 0.5 + rz * (rng() - 0.5) * 0.5,
        vx: -fx * sp * 0.66 + rx * (0.6 + rng() * 2.2) * (power / 18) + (rng() - 0.5) * 1.6,
        vy: up + rng() * 2.2, vz: -fz * sp * 0.66 + rz * (0.6 + rng() * 2.2) * (power / 18) + (rng() - 0.5) * 1.6,
        life: 0.35 + rng() * 0.62, size0: 0.05 + rng() * 0.12, size1: 0.03, alpha0: 0.55 + rng() * 0.32, alpha1: 0, gravity: 9.8, drag: 0.35,
        col0: [0.72, 0.82, 0.92], col1: [0.56, 0.64, 0.72], rot: rng() * 6, spin: (rng() - 0.5) * 6,
      });
    }
    // fine trailing mist
    for (let i = 0; i < Math.ceil(count * 0.16); i++) {
      this.alpha.spawn({
        x: x + (rng() - 0.5) * 0.8, y: y + 0.1 + rng() * 0.3, z: z + (rng() - 0.5) * 0.8,
        vx: -fx * power * 0.22 + (rng() - 0.5) * 2.2 + rx * 1.2, vy: 0.5 + rng() * 1.5, vz: -fz * power * 0.22 + (rng() - 0.5) * 2.2 + rz * 1.2,
        life: 0.8 + rng() * 0.9, size0: 0.3 + rng() * 0.4, size1: 0.9 + rng() * 0.9, alpha0: 0.075, alpha1: 0, gravity: -0.2, drag: 1.2,
        col0: [0.72, 0.8, 0.9], col1: [0.6, 0.68, 0.78], rot: rng() * 6, spin: (rng() - 0.5) * 1.2,
      });
    }
  }
  _spawnWheelSpray(x, y, z, fx, fz, rx, rz, speed, dt, rng, intensity = 1) {
    const rate = clamp(speed / 80, 0, 1) * 240 * intensity; // droplets per second (both wheels)
    this.accum += rate * dt;
    while (this.accum >= 1) {
      this.accum -= 1;
      const side = rng() < 0.5 ? 1 : -1;
      const wx = x + rx * side * 0.86 - fx * 1.36, wz = z + rz * side * 0.86 - fz * 1.36;
      const u = rng(), sp = speed * (0.22 + u * 0.28), up = 1.8 + rng() * 3.4 * (0.4 + speed / 90);
      this.alpha.spawn({
        x: wx + (rng() - 0.5) * 0.36 + rx * side * 0.15, y: y + 0.08 + rng() * 0.1, z: wz + (rng() - 0.5) * 0.36 + rz * side * 0.15,
        vx: -fx * sp * 0.72 + rx * side * (0.8 + rng() * 2.6), vy: up, vz: -fz * sp * 0.72 + rz * side * (0.8 + rng() * 2.6),
        life: 0.32 + rng() * 0.55, size0: 0.04 + rng() * 0.085, size1: 0.025, alpha0: 0.5 + rng() * 0.34, alpha1: 0, gravity: 9.8, drag: 0.3,
        col0: [0.74, 0.84, 0.94], col1: [0.58, 0.66, 0.74], rot: rng() * 6, spin: (rng() - 0.5) * 7,
      });
    }
    // low sheet and mist
    const mistN = clamp(speed / 80, 0, 1) * 15 * intensity * dt;
    let mn = Math.floor(mistN) + (rng() < mistN % 1 ? 1 : 0);
    for (let i = 0; i < mn; i++) {
      const side = rng() < 0.5 ? 1 : -1;
      this.alpha.spawn({
        x: x + rx * side * 1.0 - fx * (1.7 + rng() * 1.4), y: y + 0.18 + rng() * 0.35, z: z + rz * side * 1.0 - fz * (1.7 + rng() * 1.4),
        vx: -fx * speed * 0.16 + rx * side * (0.5 + rng() * 1.6), vy: 0.3 + rng() * 1.2, vz: -fz * speed * 0.16 + rz * side * (0.5 + rng() * 1.6),
        life: 0.65 + rng() * 0.7, size0: 0.3 + rng() * 0.4, size1: 0.8 + rng() * 0.9, alpha0: 0.065, alpha1: 0, gravity: -0.15, drag: 1.1,
        col0: [0.7, 0.79, 0.9], col1: [0.58, 0.65, 0.76], rot: rng() * 6, spin: (rng() - 0.5) * 1.2,
      });
    }
  }
  _glass(x, y, z, dt, rng, rate, spread = 5) {
    let n = rate * dt; let k = Math.floor(n) + (rng() < n % 1 ? 1 : 0);
    for (let i = 0; i < k; i++) {
      this.add.spawn({
        x: x + (rng() - 0.5) * spread, y: y + (rng() - 0.5) * spread * 0.8, z: z + (rng() - 0.5) * spread,
        vx: (rng() - 0.5) * 7 + 1.0, vy: rng() * 3.2, vz: (rng() - 0.5) * 7 + 0.8, life: 1.3 + rng() * 1.5,
        size0: 0.05 + rng() * 0.16, size1: 0.025, alpha0: 0.9, alpha1: 0, gravity: 9.8, drag: 0.16,
        col0: [1.7, 2.2, 2.6], col1: [0.45, 0.72, 1.0], rot: rng() * 6, spin: (rng() - 0.5) * 12,
      });
      if (rng() < 0.3) this.alpha.spawn({
        x: x + (rng() - 0.5) * spread, y: y + (rng() - 0.5) * spread * 0.8, z: z + (rng() - 0.5) * spread,
        vx: (rng() - 0.5) * 6, vy: rng() * 2, vz: (rng() - 0.5) * 6, life: 1.4 + rng() * 1.2,
        size0: 0.12 + rng() * 0.16, size1: 0.05, alpha0: 0.45, alpha1: 0, gravity: 9.8, drag: 0.2, col0: [0.08, 0.14, 0.2], col1: [0.05, 0.08, 0.12], rot: rng() * 6, spin: (rng() - 0.5) * 8,
      });
    }
  }
  _dust(x, y, z, dt, rng, rate, spread = 4, strength = 1) {
    let n = rate * dt; let k = Math.floor(n) + (rng() < n % 1 ? 1 : 0);
    for (let i = 0; i < k; i++) {
      const a = rng() * TAU, r = rng() * spread;
      this.alpha.spawn({
        x: x + Math.cos(a) * r, y: y + rng() * spread * 0.35, z: z + Math.sin(a) * r,
        vx: Math.cos(a) * (1 + rng() * 3.5) * strength + 1.2, vy: (0.7 + rng() * 3.2) * strength, vz: Math.sin(a) * (1 + rng() * 3.5) * strength + 0.5,
        life: 1.7 + rng() * 2.6, size0: 1.4 + rng() * 2.0, size1: 5.5 + rng() * 6.0, alpha0: 0.24 + rng() * 0.13, alpha1: 0,
        gravity: -0.25, drag: 1.15, col0: [0.5, 0.44, 0.38], col1: [0.28, 0.26, 0.25], rot: rng() * 6, spin: (rng() - 0.5) * 0.8,
      });
    }
  }
  _smoke(x, y, z, dt, rng, rate, spread = 4) {
    let n = rate * dt; let k = Math.floor(n) + (rng() < n % 1 ? 1 : 0);
    for (let i = 0; i < k; i++) {
      const a = rng() * TAU, r = rng() * spread;
      this.alpha.spawn({
        x: x + Math.cos(a) * r, y: y + rng() * 2, z: z + Math.sin(a) * r, vx: (rng() - 0.5) * 2.6 + 1.6, vy: 3.2 + rng() * 4.2, vz: (rng() - 0.5) * 2.6 + 0.8,
        life: 2.2 + rng() * 2.4, size0: 1.8 + rng() * 1.6, size1: 5 + rng() * 4.5, alpha0: 0.2 + rng() * 0.12, alpha1: 0, gravity: -0.9, drag: 0.35,
        col0: [0.09, 0.085, 0.085], col1: [0.19, 0.18, 0.18], rot: rng() * 6, spin: (rng() - 0.5) * 0.5,
      });
    }
  }
  _fire(x, y, z, dt, rng, rate, power = 1) {
    let n = rate * dt; let k = Math.floor(n) + (rng() < n % 1 ? 1 : 0);
    for (let i = 0; i < k; i++) {
      const a = rng() * TAU, r = rng() * 2.6 * power;
      this.add.spawn({
        x: x + Math.cos(a) * r, y: y + rng() * 2.2, z: z + Math.sin(a) * r, vx: (rng() - 0.5) * 2.4 + 1.6, vy: (5.5 + rng() * 8.5) * power, vz: (rng() - 0.5) * 2.4 + 0.9,
        life: 0.6 + rng() * 0.85, size0: (2.4 + rng() * 1.8) * power, size1: (3.6 + rng() * 3.2) * power, alpha0: 0.52 + rng() * 0.2, alpha1: 0,
        gravity: -2.2, drag: 0.55, col0: [3.7, 1.95, 0.42], col1: [1.35, 0.15, 0.014], rot: rng() * 6, spin: (rng() - 0.5) * 2.4,
      });
      if (rng() < 0.3) this.add.spawn({
        x: x + Math.cos(a) * r * 1.2, y: y + 1 + rng() * 3, z: z + Math.sin(a) * r * 1.2, vx: (rng() - 0.5) * 5 + 2.0, vy: 2.6 + rng() * 5.2, vz: (rng() - 0.5) * 5 + 1.2,
        life: 1.2 + rng() * 1.9, size0: 0.055 + rng() * 0.13, size1: 0.025, alpha0: 0.95, alpha1: 0.15, gravity: -0.9, drag: 0.25,
        col0: [4.0, 1.7, 0.25], col1: [1.1, 0.12, 0.02], rot: rng() * 6, spin: (rng() - 0.5) * 5,
      });
    }
  }
  _sparks(x, y, z, dt, rng, rate, spread = 1.2) {
    let n = rate * dt; let k = Math.floor(n) + (rng() < n % 1 ? 1 : 0);
    for (let i = 0; i < k; i++) {
      const a = rng() * TAU, sp = 2.5 + rng() * 8;
      this.add.spawn({
        x: x + (rng() - 0.5) * spread, y: y + rng() * 0.5, z: z + (rng() - 0.5) * spread, vx: Math.cos(a) * sp * 0.6 - 2.2, vy: 1.5 + rng() * 6.5, vz: Math.sin(a) * sp * 0.6 - 1.0,
        life: 0.35 + rng() * 0.8, size0: 0.07 + rng() * 0.1, size1: 0.03, alpha0: 1.0, alpha1: 0.1, gravity: 9.8, drag: 0.35,
        col0: [4.0, 2.7, 1.25], col1: [1.8, 0.3, 0.03], rot: rng() * 6, spin: (rng() - 0.5) * 8,
      });
    }
  }

  /** Advance film particles by dt at film time t. Deterministic for a fixed frame rate. */
  step(t, dt, camera) {
    const rng = this.fxRng, w = this.world;
    if (this.lastT < 0 && t > 0.1) this.lastT = Math.max(0, t - dt);
    // wheel spray
    const grounded = !filmAir(t) && !(t >= TAKEOFF_T && t < LANDING_T) && !(t > 18.09 && t < 18.11);
    if ((t < TAKEOFF_T || t >= LANDING_T) && t > 0.01) {
      const s = filmStation(t), x = filmCarX(t), y = filmCarY(t), z = -s;
      const s2 = filmStation(t + 0.02), dx = filmCarX(t + 0.02) - x, dz = -(s2 - s), L = Math.hypot(dx, dz) || 1, fx = dx / L, fz = dz / L;
      const rx = -fz, rz = fx;
      const v = (filmStation(t + 0.02) - filmStation(t - 0.02)) / 0.04;
      this._spawnWheelSpray(x, y, z, fx, fz, rx, rz, v, dt, rng, 1.0);
    }
    // crack snaps: a little dust and grit as each crack runs out
    if (w && w.cityState) {
      for (const c of w.cityState.cracks) if (c.t0 > t - dt && c.t0 <= t) {
        this._dust(roadX(c.s), roadBaseY(c.s) + 0.25, -c.s, dt, rng, 55, 2.2, 0.55);
      }
      for (const sl of w.cityState.slabs) if (sl.t0 > t - dt && sl.t0 <= t) {
        this._dust(roadX(sl.sMid) + sl.latMid, roadBaseY(sl.sMid) + 0.3, -sl.sMid, dt, rng, 35, 2.4, 0.7);
      }
    }
    // skywalk collapse
    const kS = t - EVENTS.skywalk;
    if (kS > 0 && kS < 2.6) {
      const sk = w.anchors.skywalk;
      if (kS < 0.25) { this._dust(sk.freeX, 1.2, -SKYWALK_S, dt, rng, 100, 3.5, 1.1); }
      // scrape sparks once the free end meets the road
      if (kS > 0.62) this._sparks(sk.scrapPoint.x, Math.max(0.25, sk.scrapPoint.y), sk.scrapPoint.z, dt, rng, 125, 2.2);
      if (kS > 0.8) this._dust(sk.scrapPoint.x, Math.max(0.2, sk.scrapPoint.y * 0.2), sk.scrapPoint.z, dt, rng, 55, 3.2, 0.8);
      // glass bay detachment flashes
      for (let i = 0; i < sk.bays.length; i++) {
        const detT = (1 - i / sk.bays.length) * 0.42 + 0.55 + (i % 3) * 0.07;
        if (kS > detT && kS - dt <= detT) {
          const bx = sk.pivotX + (i + 0.5) * (sk.span / sk.bays.length), by = sk.yDeck - 0.5 * smooth(0.55, 1.5, kS) - (i * 0.5);
          this._glass(bx, by, -SKYWALK_S + (rng() - 0.5) * 5, 1, rng, 16, 2.6);
        }
      }
    }
    // hero tower collapse: dust, glass, fire, smoke, embers
    if (t > EVENTS.leftTower) {
      const kL = t - EVENTS.leftTower, lx = HERO_LEFT[0], lz = HERO_LEFT[2];
      if (kL < 0.4) this._dust(lx - 2, 1.2, lz + 10.5, dt, rng, 120, 5.5, 1.2);
      this._dust(lx - 2 - Math.min(4, kL * 1.6), 1.2, lz + 10.5, dt, rng, 48, 6.0, 0.9);
      const climb = Math.min(46, 2 + kL * 7.5);
      this._smoke(lx - 3 - Math.min(5, kL), 8 + climb * 0.72, lz + 10.0, dt, rng, 22, 4.0);
      if (t > EVENTS.ignLeft) {
        const bk = smooth(EVENTS.ignLeft, EVENTS.ignMain || EVENTS.igniteMain, t);
        const nFire = 24 * bk + 66 * smooth(EVENTS.igniteMain, EVENTS.igniteMain + 0.8, t);
        // main body of fire rolls up the leaning left tower
        for (let j = 0; j < 3; j++) {
          const y = 3 + rng() * climb;
          this._fire(lx - 2.6 - y * 0.12 - rng() * 4.0, y, lz + 10.2 + rng() * 2.8, dt, rng, nFire / 3 * (0.6 + y / climb), 0.95 + y / climb * 0.5);
        }
        // fuel pockets ignite through windows on lower floors
        this._fire(lx + 0.5 - rng() * 5.0, 10 + rng() * 22, lz + 10.4 + rng() * 1.2, dt, rng, 12, 0.7);
      }
      if (t > EVENTS.rightTower) {
        const kR = t - EVENTS.rightTower, rx0 = HERO_RIGHT[0], rz0 = HERO_RIGHT[2];
        if (kR < 0.5) this._dust(rx0 + 2, 2.0, rz0 + 10.5, dt, rng, 110, 5.5, 1.0);
        this._dust(rx0 + 2.5 + Math.min(4, kR), 1.5, rz0 + 10.5, dt, rng, 42, 5.5, 0.9);
        // glass unzips along a diagonal stress wave
        if (kR < 1.65) {
          const waveY = 6 + kR * 44;
          this._glass(rx0 + 6.0 + (rng() - 0.5) * 3.5, waveY + (rng() - 0.5) * 9, rz0 + 10.0 + rng() * 1.8, dt, rng, 85, 3.6);
        }
        this._smoke(rx0 + 3, 12 + kR * 7.5, rz0 + 9.5, dt, rng, 14, 4.0);
        if (t > EVENTS.ignRight) {
          const bk2 = smooth(EVENTS.ignRight, EVENTS.ignRight + 0.9, t);
          for (let j = 0; j < 2; j++) this._fire(rx0 + 4.8 - rng() * 3.0, 18 + kR * 3.8 + rng() * 11, rz0 + 10.0 + rng() * 2.0, dt, rng, 28 * bk2, 0.8 + rng() * 0.3);
        }
      }
    }
    // landing: two distinct water fans and a little steam/mist
    if (t >= EVENTS.land && t - dt < EVENTS.land) {
      const s = filmStation(EVENTS.land), x = filmCarX(EVENTS.land), y = filmCarY(EVENTS.land), z = -s;
      const rx = 1, fx = 0, fz = -1;
      this._waterBurst(x - 0.86, y + 0.04, z + 1.36, fx, fz, -1, 0, 22, 130, rng);
      this._waterBurst(x + 0.86, y + 0.04, z + 1.36, fx, fz, 1, 0, 22, 130, rng);
      this._waterBurst(x, y + 0.1, z - 1.27, fx, fz, 1, 0, 17, 70, rng);
      for (let i = 0; i < 26; i++) this.alpha.spawn({
        x: x + (rng() - 0.5) * 3.2, y: y + 0.2, z: z + (rng() - 0.5) * 4.2, vx: (rng() - 0.5) * 4.5, vy: 1.2 + rng() * 3.6, vz: (rng() - 0.5) * 4.5,
        life: 1.5 + rng() * 1.3, size0: 0.8 + rng(), size1: 4.2 + rng() * 2.5, alpha0: 0.2, alpha1: 0, gravity: -0.35, drag: 1.1, col0: [0.78, 0.84, 0.9], col1: [0.58, 0.64, 0.7], rot: rng() * 6, spin: (rng() - 0.5) * 1.2,
      });
    }
    // falling rubble punching spray out of the breach below
    if (t > 18.15 && t < 23.5 && rng() < dt * 19) {
      for (let j = 0; j < 7; j++) this.alpha.spawn({
        x: xGap() + (rng() - 0.5) * 7, y: -1.6 + rng() * 0.4, z: -930 + (rng() - 0.5) * 14, vx: (rng() - 0.5) * 4, vy: 3.2 + rng() * 7.5, vz: (rng() - 0.5) * 4,
        life: 0.7 + rng() * 0.7, size0: 0.18 + rng() * 0.4, size1: 0.5 + rng() * 0.6, alpha0: 0.5, alpha1: 0, gravity: 9.8, drag: 0.5, col0: [0.8, 0.88, 0.95], col1: [0.6, 0.7, 0.8], rot: rng() * 6, spin: 0,
      });
    }
    if (camera) this.rain.update(dt, t, camera, w && w.city ? w.city.rain : 0.55);
    this.add.update(dt, this.wind, null);
    this.alpha.update(dt, this.wind, 0.015);
    this.lastT = t;
  }
  xGapLocal() { return roadX(930); }

  /** Live drive spray, smoke and rain. */
  stepDrive(dt, t, { carX, carY, carZ, fx, fz, rx, rz, speed, grounded, handbrake, camera, rainAmt, inTunnel }) {
    const rng = this.fxRng;
    if (grounded && speed > 2.5) this._spawnWheelSpray(carX, carY, carZ, fx, fz, rx, rz, speed, dt, rng, handbrake ? 1.5 : 1.0);
    if (handbrake && speed > 8 && grounded && Math.random() < dt * 30) {
      this.alpha.spawn({ x: carX - fx * 1.6 + rx * (rng() - 0.5) * 1.8, y: carY + 0.12, z: carZ - fz * 1.6 + rz * (rng() - 0.5) * 1.8, vx: (rng() - 0.5) * 2, vy: 0.4 + rng(), vz: (rng() - 0.5) * 2, life: 1.0 + rng(), size0: 0.6, size1: 2.8, alpha0: 0.2, alpha1: 0, gravity: -0.2, drag: 1.2, col0: [0.35, 0.34, 0.34], col1: [0.25, 0.25, 0.26], rot: rng() * 6, spin: 0.3 });
    }
    this.rain.update(dt, t, camera, inTunnel ? rainAmt * 0.12 : rainAmt);
    this.add.update(dt, this.wind, null);
    this.alpha.update(dt, this.wind, null);
  }
  dispose() {
    for (const o of [this.add, this.alpha]) { this.scene.remove(o.points); o.geo.dispose(); o.material.dispose(); }
    this.scene.remove(this.rain.lines); this.rain.geo.dispose(); this.rain.material.dispose();
  }
}

function xGap() { return roadX(930); }
