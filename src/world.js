import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import {
  CITIES, ROAD_HALF, RAMP_START, GAP_START, GAP_END, TUNNEL_S, WORLD_START, WORLD_END, SKYWALK_S,
  HERO_LEFT, HERO_RIGHT, roadX, roadYaw, roadBaseY, deckY, rampLift, LIP_HEIGHT, EVENTS,
  timeOfDayInfo,
} from './config.js';
import {
  clamp, lerp, smooth, smoother, TAU, mulberry32, canvasTexture, glowTexture, poolTexture,
  signTexture, textPlateTexture, makeAsphaltTexture, glowTexture as unusedGlow, mergeSimple,
} from './util.js';
import { facadeAssets, FACADE_SPECS, storefrontTexture } from './facades.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();

/* ============================================================
   WET ROAD REFLECTION (planar reflector with a real hole at the breach)
   ============================================================ */
const ROAD_SHADER = {
  name: 'WetRoadShader',
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    uTime: { value: 0 }, uNight: { value: 0.4 }, uWet: { value: 1.0 },
    uFogColor: { value: new THREE.Color(0x0a1020) }, uFogDensity: { value: 0.0004 },
    uAsphalt: { value: new THREE.Color(0x11141b) },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv; varying vec3 vWorldPos;
    void main(){
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform vec3 color; uniform float uTime, uNight, uWet, uFogDensity;
    uniform vec3 uFogColor, uAsphalt;
    varying vec4 vUv; varying vec3 vWorldPos;
    float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    float vnoise(vec2 p){
      vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash21(i), hash21(i + vec2(1,0)), f.x), mix(hash21(i + vec2(0,1)), hash21(i + vec2(1,0) + vec2(0,1)), f.x), f.y);
    }
    float fbm(vec2 p){ float a = 0.5, s = 0.0; for(int i=0;i<4;i++){ s += a * vnoise(p); p = p * 2.03 + vec2(11.3, 7.1); a *= 0.5; } return s; }
    void main(){
      vec2 p = vWorldPos.xz;
      float n1 = fbm(p * 0.05 + vec2(3.1, 7.7));
      float n2 = vnoise(p * 0.19 + vec2(11.2, 4.4));
      float streak = vnoise(vec2(p.x * 0.32, p.y * 0.015) + vec2(0.0, uTime * 0.02));
      float puddle = smoothstep(0.3, 0.66, n1 * 0.55 + n2 * 0.25 + streak * 0.2);
      float grain = hash21(floor(p * 3.0)) * 0.6 + hash21(floor(p * 11.0)) * 0.4;
      vec2 uvp = vUv.xy / vUv.w;
      vec2 rip = vec2(
        sin(p.x * 2.3 + p.y * 1.1 + uTime * 3.1) + sin(p.y * 5.1 - uTime * 2.2) * 0.5,
        sin(p.y * 2.8 - uTime * 2.4) + sin(p.x * 4.7 + uTime * 1.7) * 0.5
      ) * 0.0022 * (0.3 + puddle);
      vec3 c0 = texture2D(tDiffuse, uvp).rgb;
      vec3 c1 = texture2D(tDiffuse, uvp + vec2(0.0, 0.012) + rip).rgb;
      vec3 c2 = texture2D(tDiffuse, uvp + vec2(-0.007, 0.006) + rip).rgb;
      vec3 c3 = texture2D(tDiffuse, uvp + vec2(0.007, 0.006) + rip).rgb;
      vec3 c4 = texture2D(tDiffuse, uvp + vec2(0.0, 0.026) + rip * 0.5).rgb;
      vec3 refl = c0 * 0.5 + c1 * 0.2 + c2 * 0.1 + c3 * 0.1 + c4 * 0.1;
      float wet = mix(0.17, 0.68, puddle) * uWet * mix(0.14, 1.0, smoothstep(0.05, 0.85, uNight));
      // compress very bright reflected emitters so wet-road bloom never becomes a white wall
      refl = refl / (1.0 + 2.4 * refl);
      vec3 asphalt = uAsphalt * (0.62 + grain * 0.85) + vec3(0.012, 0.014, 0.02) * (1.0 - uWet);
      // dry-ish islands between wheel tracks keep texture contrast
      float dry = smoothstep(0.62, 0.8, vnoise(p * 0.12 + 4.0)) * (1.0 - uWet * 0.6);
      wet *= 1.0 - dry * 0.55;
      vec3 col = asphalt + refl * wet * (0.72 + 0.22 * uNight);
      // thin standing water darkens and adds a cold sheen
      col = mix(col, col * vec3(0.72, 0.82, 0.92) + refl * 0.28 * puddle, puddle * 0.38 * uWet);
      float fogF = 1.0 - exp(-uFogDensity * uFogDensity * dot(vWorldPos, vWorldPos));
      col = mix(col, uFogColor, clamp(fogF, 0.0, 0.92));
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
};

function reflectorQuad(x0, x1, y0, y1) {
  // local XY quad; mesh is rotated -90deg about X, so local +Y maps to world -Z (station +s)
  const g = new THREE.BufferGeometry();
  const p = [x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y1, 0];
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function makeReflectorGeometry() {
  const X0 = -72, X1 = 96, Y0 = -520, Y1 = 1520;       // local y = station (since world z = -s)
  const holeX0 = roadX(GAP_START) - 10.15, holeX1 = roadX(GAP_START) + 10.15;
  const parts = [
    reflectorQuad(X0, X1, Y0, GAP_START), reflectorQuad(X0, X1, GAP_END, Y1),
    reflectorQuad(X0, holeX0, GAP_START, GAP_END), reflectorQuad(holeX1, X1, GAP_START, GAP_END),
  ];
  // manual merge (position, normal, uv, index)
  let vc = 0, ic = 0; for (const g of parts) { vc += g.attributes.position.count; ic += g.index.count; }
  const pos = new Float32Array(vc * 3), nor = new Float32Array(vc * 3), uv = new Float32Array(vc * 2), idx = new Uint32Array(ic);
  let vo = 0, io = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, vo * 3); nor.set(g.attributes.normal.array, vo * 3); uv.set(g.attributes.uv.array, vo * 2);
    for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.array[i] + vo;
    vo += g.attributes.position.count; io += g.index.count; g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

/* ============================================================
   SKY SHADER
   ============================================================ */
const SKY_VERT = /* glsl */`
  varying vec3 vDir;
  void main(){ vDir = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`;
const SKY_FRAG = /* glsl */`
  uniform vec3 uTop, uHorizon, uSun, uCloudA, uCloudB, uSunDir;
  uniform float uNight, uTime, uStorm;
  varying vec3 vDir;
  float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(hash21(i), hash21(i+vec2(1,0)), f.x), mix(hash21(i+vec2(0,1)), hash21(i+vec2(1,0)+vec2(0,1)), f.x), f.y); }
  float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.04+vec2(7.2,3.1); a*=0.5; } return s; }
  void main(){
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uTop, pow(h, 0.42));
    float sd = max(dot(d, normalize(uSunDir)), 0.0);
    col += uSun * pow(sd, 22.0) * (0.28 + 0.5*(1.0-uNight));
    col += uSun * pow(sd, 380.0) * 2.6 * (0.45 + 0.55*(1.0-uNight));
    // layered storm clouds
    vec2 cp = d.xz / (max(d.y, 0.0) + 0.16) * 0.75 + vec2(uTime * 0.006, uTime * 0.0025);
    float f1 = fbm(cp * 0.9 + vec2(1.7, 0.3));
    float f2 = fbm(cp * 2.2 + vec2(4.1, 8.3) + f1 * 0.7);
    float cov = smoothstep(0.36, 0.72, f1 * 0.72 + f2 * 0.36);
    float hi = smoothstep(0.42, 0.9, f2 + h * 0.25);
    vec3 cloud = mix(uCloudB * 0.72, uCloudA, hi);
    cloud += uSun * pow(sd, 7.0) * 0.42 * (1.0 - uNight * 0.65);
    cov *= smoothstep(-0.015, 0.12, d.y) * (0.72 + 0.25 * uStorm);
    col = mix(col, cloud, clamp(cov, 0.0, 0.96));
    // stars and a pale moon at night
    if (uNight > 0.25 && d.y > 0.03) {
      vec2 sp = d.xz / (d.y + 0.25) * 70.0;
      float st = hash21(floor(sp));
      float tw = 0.65 + 0.35 * sin(uTime * 2.0 + st * 80.0);
      float star = step(0.986, st) * smoothstep(0.35, 0.65, hash21(floor(sp) + 3.0)) * tw;
      col += vec3(0.8, 0.88, 1.0) * star * uNight * (1.0 - cov) * 1.1;
    }
    // below-horizon haze
    col = mix(mix(uHorizon, uTop, 0.2) * 0.55, col, smoothstep(-0.09, 0.015, d.y));
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/* ============================================================
   RIBBON HELPERS
   ============================================================ */
function ribbonGeometry(s0, s1, lat0, lat1, step, yOff, yFn = roadBaseY, uScale = 8) {
  const segs = Math.max(1, Math.ceil((s1 - s0) / step));
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const s = lerp(s0, s1, i / segs), cx = roadX(s), y = yFn(s) + yOff;
    pos.push(cx + lat0, y, -s, cx + lat1, y, -s);
    uv.push(lat0 / uScale, s / uScale, lat1 / uScale, s / uScale);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    // up-facing winding
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function verticalRibbon(s0, s1, lat, yOff, height, step, yFn = roadBaseY, inward = 1) {
  const segs = Math.max(1, Math.ceil((s1 - s0) / step));
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const s = lerp(s0, s1, i / segs), x = roadX(s) + lat, y = yFn(s) + yOff;
    pos.push(x, y, -s, x, y + height, -s); uv.push(s / 6, 0, s / 6, height / 6);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    if (inward > 0) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function box(w, h, d, mat) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); }
function put(parent, mesh, x, y, z, rx = 0, ry = 0, rz = 0) { mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz); parent.add(mesh); return mesh; }

/* ============================================================
   WORLD
   ============================================================ */
export function createWorld(scene, cityId) {
  const city = CITIES[cityId] || CITIES.sf;
  const rng = mulberry32(city.seed);
  const rr = (a, b) => a + (b - a) * rng();
  const group = new THREE.Group(); group.name = 'world-' + city.id; scene.add(group);
  const night0 = 1 - city.filmDay[0];

  const refs = {
    buildingMats: [], signMats: [], poolMats: [], lampMats: [], glassMats: [], boomLights: [], tunnelPools: [],
  };
  const anchors = { skywalk: null, towerL: null, towerR: null, fireL: new THREE.Vector3(HERO_LEFT[0] + 1, 12, HERO_LEFT[2] + 2), fireR: new THREE.Vector3(HERO_RIGHT[0] + 4, 28, HERO_RIGHT[2] + 3), gap: new THREE.Vector3(roadX(930), 0.4, -930), portal: null };
  const cityState = { slabs: [], cracks: [], holes: [], tunnelLights: null, waterMat: null, traffic: [], boats: [], skyKoi: null, fireworks: null };

  /* ---------- shared simple materials ---------- */
  const asphaltTex = makeAsphaltTexture();
  const makeAsphaltMat = (repX = 2, repY = 8, color = 0x4a4d56, extra = {}) => {
    const map = asphaltTex.clone(); map.needsUpdate = true; map.repeat.set(repX, repY);
    return new THREE.MeshStandardMaterial({ map, color, roughness: 0.25, metalness: 0.22, envMapIntensity: 1.15, ...extra });
  };
  const roadMeshMat = makeAsphaltMat(2, 10, 0x363a43);
  const riseRoadMat = makeAsphaltMat(4, 10, 0x363a43, { roughness: 0.8, metalness: 0.03, envMapIntensity: 0.35 });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x9a968c, roughness: 0.86, metalness: 0.04, envMapIntensity: 0.6 });
  const darkConcrete = new THREE.MeshStandardMaterial({ color: 0x30343b, roughness: 0.88, metalness: 0.05, envMapIntensity: 0.55 });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x8d8a83, roughness: 0.8, metalness: 0.05 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.82, metalness: 0.1 });
  const metalMat = new THREE.MeshStandardMaterial({ color: 0x343a43, roughness: 0.32, metalness: 0.86, envMapIntensity: 1.2 });
  const champagneMat = new THREE.MeshStandardMaterial({ color: 0xcbb58a, roughness: 0.26, metalness: 0.85, envMapIntensity: 1.3 });
  const paleStoneMat = new THREE.MeshStandardMaterial({ color: 0xd8cfbf, roughness: 0.72, metalness: 0.06, envMapIntensity: 0.8 });
  const yellowPaint = new THREE.MeshStandardMaterial({ color: 0xe0ad2a, roughness: 0.5, metalness: 0.08, polygonOffset: true, polygonOffsetFactor: -2 });
  const whitePaint = new THREE.MeshStandardMaterial({ color: 0xcfd3d3, roughness: 0.55, metalness: 0.06, polygonOffset: true, polygonOffsetFactor: -2 });
  const rustMat = new THREE.MeshStandardMaterial({ color: 0x6a3c25, roughness: 0.9, metalness: 0.3 });
  const storefrontMats = [0, 1, 2, 3].map(i => {
    const tex = storefrontTexture(i + 11 + (city.id === 'tokyo' ? 20 : 0), city.signColors[i % city.signColors.length]);
    const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xfff0dc, emissiveIntensity: 0.9, roughness: 0.55, metalness: 0.08 });
    refs.buildingMats.push({ mat, base: 0.85, store: true }); return mat;
  });

  /* ---------- reflector road ---------- */
  const reflW = 1024, reflH = 1024;
  const reflector = new Reflector(makeReflectorGeometry(), {
    clipBias: 0.003, textureWidth: reflW, textureHeight: reflH, multisample: 0, shader: ROAD_SHADER,
  });
  reflector.rotation.x = -Math.PI / 2; reflector.position.y = 0.02; group.add(reflector);
  const reflMat = reflector.material;

  /* ---------- ground, sidewalks, kerbs ---------- */
  const landMat = new THREE.MeshStandardMaterial({ color: 0x2c2e34, roughness: 0.82, metalness: 0.05 });
  const landPlus = new THREE.Mesh(new THREE.PlaneGeometry(1200, 4200), landMat);
  landPlus.rotation.x = -Math.PI / 2; landPlus.position.set(60 + 600, 0.06, -900); group.add(landPlus);
  const sidewalkGeo = new THREE.BoxGeometry(4.4, 0.22, 10.3);
  const swPositions = [];
  for (let s = WORLD_START; s < WORLD_END; s += 10) {
    for (const side of [-1, 1]) {
      if (s + 5 > GAP_START - 12 && s + 5 < GAP_END + 8) continue;
      swPositions.push({ s: s + 5, side });
    }
  }
  const sidewalks = new THREE.InstancedMesh(sidewalkGeo, curbMat, swPositions.length);
  swPositions.forEach((o, i) => {
    _dummy.position.set(roadX(o.s) + o.side * (ROAD_HALF + 2.2), roadBaseY(o.s) + 0.11, -o.s);
    _dummy.rotation.set(0, roadYaw(o.s), 0); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); sidewalks.setMatrixAt(i, _dummy.matrix);
  });
  sidewalks.receiveShadow = true; sidewalks.castShadow = false; group.add(sidewalks);
  // bay-side promenade & land strip (covers the bay plane before the waterfront opens)
  const promenadeMat = new THREE.MeshStandardMaterial({ color: 0x8f8b83, roughness: 0.8, metalness: 0.04 });
  for (let s = 1040; s < WORLD_END; s += 24) {
    const cx = roadX(s);
    const strip = box(8.2, 0.2, 24.2, promenadeMat);
    put(group, strip, cx - ROAD_HALF - 2.0, roadBaseY(s) + 0.1, -s);
    strip.rotation.y = roadYaw(s); strip.receiveShadow = true;
  }
  for (let s = -80; s < 1040; s += 48) {
    const cx = roadX(s);
    const land = box(110, 0.16, 48.4, landMat);
    put(group, land, cx - 11 - 55, 0.045, -s);
  }

  /* ---------- lane markings, kerb delineators, arrows ---------- */
  const addRibbon = (mat, s0, s1, lat0, lat1, yOff, step = 4, yFn = roadBaseY) => {
    const m = new THREE.Mesh(ribbonGeometry(s0, s1, lat0, lat1, step, yOff, yFn), mat); m.receiveShadow = true; group.add(m); return m;
  };
  // yellow double centre line
  for (const lat of [-0.15, 0.15]) {
    addRibbon(yellowPaint, WORLD_START, RAMP_START - 0.5, lat - 0.055, lat + 0.055, 0.036);
    addRibbon(yellowPaint, RAMP_START - 0.35, GAP_START - 0.25, lat - 0.055, lat + 0.055, 0.046, 2, deckY);
    addRibbon(yellowPaint, GAP_END + 0.2, WORLD_END, lat - 0.055, lat + 0.055, 0.036, 4, roadBaseY);
  }
  // edge lines and dashed lane dividers
  for (const lat of [-ROAD_HALF + 0.55, ROAD_HALF - 0.55]) {
    addRibbon(whitePaint, WORLD_START, RAMP_START - 0.5, lat - 0.065, lat + 0.065, 0.035);
    addRibbon(whitePaint, GAP_END + 0.3, WORLD_END, lat - 0.065, lat + 0.065, 0.035, 4, roadBaseY);
  }
  for (const lat of [-3.25, 3.25]) {
    for (let s = WORLD_START + 4; s < WORLD_END; s += 12) {
      if (s + 5 > RAMP_START - 12 || (s + 5 > GAP_START - 20 && s + 5 < GAP_END + 12)) continue;
      addRibbon(whitePaint, s, s + 4.4, lat - 0.06, lat + 0.06, 0.034, 4, roadBaseY);
    }
  }

  /* ---------- raised road: launch ramp, far rise into tunnel, gap lips ---------- */
  const ramp = new THREE.Mesh(ribbonGeometry(RAMP_START, GAP_START, -ROAD_HALF, ROAD_HALF, 2, 0.016, deckY, 7), roadMeshMat);
  ramp.receiveShadow = true; group.add(ramp);
  addRibbon(whitePaint, RAMP_START, GAP_START - 0.3, -ROAD_HALF + 0.55, -ROAD_HALF + 0.68, 0.05, 2, deckY);
  addRibbon(whitePaint, RAMP_START, GAP_START - 0.3, ROAD_HALF - 0.68, ROAD_HALF - 0.55, 0.05, 2, deckY);
  for (const lat of [-3.25, 3.25]) addRibbon(whitePaint, RAMP_START, GAP_START - 0.4, lat - 0.06, lat + 0.06, 0.05, 2, deckY);
  const riseRoad = new THREE.Mesh(ribbonGeometry(1326, WORLD_END + 60, -ROAD_HALF, ROAD_HALF, 4, 0.016, roadBaseY, 7), riseRoadMat);
  riseRoad.receiveShadow = true; group.add(riseRoad);
  for (const lat of [-3.25, 3.25]) {
    for (let s = 1330; s < WORLD_END; s += 12) addRibbon(whitePaint, s, s + 4.4, lat - 0.06, lat + 0.06, 0.04, 4, roadBaseY);
  }
  // ramp edge fascia (concrete thickness) and the broken lip
  for (const side of [-1, 1]) {
    const lat = side * ROAD_HALF;
    const fascia = new THREE.Mesh(verticalRibbon(RAMP_START, GAP_START, lat, 0.02, -0.85, 4, deckY, side > 0 ? 1 : -1), darkConcrete);
    group.add(fascia);
  }
  const lipFace = box(ROAD_HALF * 2, 2.3, 0.55, darkConcrete);
  put(group, lipFace, roadX(GAP_START), deckY(GAP_START) - 1.16, -GAP_START + 0.12, 0, roadYaw(GAP_START), 0);
  const farLipFace = box(ROAD_HALF * 2, 1.1, 0.6, darkConcrete);
  put(group, farLipFace, roadX(GAP_END), roadBaseY(GAP_END) - 0.55, -GAP_END - 0.1, 0, roadYaw(GAP_END), 0);
  // jagged broken chunks and bent reinforcement at both edges
  for (let i = 0; i < 9; i++) {
    const lat = -9 + i * 2.2 + rr(-0.4, 0.4);
    const w = rr(1.2, 2.1), d = rr(0.7, 1.4);
    const chunk = box(w, 0.34, d, roadMeshMat);
    put(group, chunk, roadX(GAP_START) + lat, deckY(GAP_START) - rr(0.15, 0.45), -GAP_START - rr(0.1, 0.55), rr(-0.5, 0.2), rr(-0.3, 0.3), rr(-0.4, 0.4));
    const chunk2 = box(w, 0.34, d, roadMeshMat);
    put(group, chunk2, roadX(GAP_END) + lat, roadBaseY(GAP_END) - rr(0.12, 0.36), -GAP_END + rr(0.1, 0.5), rr(-0.2, 0.5), rr(-0.3, 0.3), rr(-0.4, 0.4));
  }
  for (let i = 0; i < 12; i++) {
    const lat = -9.2 + i * 1.68 + rr(-0.4, 0.4), len = rr(1.4, 3.6);
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 6), rustMat);
    put(group, bar, roadX(GAP_START) + lat, deckY(GAP_START) - 0.2 - len * 0.28, -GAP_START - 0.25 - len * 0.35, rr(-0.7, -0.2), rr(-0.4, 0.4), rr(-0.5, 0.5));
    if (i % 2 === 0) {
      const bar2 = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, len, 6), rustMat);
      put(group, bar2, roadX(GAP_END) + lat, roadBaseY(GAP_END) - 0.2 - len * 0.26, -GAP_END + 0.25 + len * 0.3, rr(0.2, 0.7), rr(-0.4, 0.4), rr(-0.5, 0.5));
    }
  }

  /* ---------- facade / building generation ---------- */
  const nearRoofMat = roofMat;
  function newFacadeMat(style, cols, rows) {
    const asset = facadeAssets(style), sp = asset.spec;
    const map = asset.map.clone(); map.repeat.set(Math.max(0.25, cols / 4), Math.max(0.25, rows / 4)); map.needsUpdate = true;
    const emi = asset.emissive.clone(); emi.repeat.copy(map.repeat); emi.needsUpdate = true;
    const mat = new THREE.MeshStandardMaterial({
      map, emissiveMap: emi, emissive: new THREE.Color(0xffe8cf), emissiveIntensity: 0.7,
      roughness: sp.rough, metalness: sp.metalness, envMapIntensity: sp.glass ? 1.25 : 0.8, color: 0xffffff,
    });
    refs.buildingMats.push({ mat, base: sp.glass ? 0.95 : 0.72, glass: sp.glass });
    return mat;
  }

  function makeBuilding(side, s, front, w, d, h, style, near, opts = {}) {
    const baseY = roadBaseY(s), cx = roadX(s) + side * (front + d / 2), yaw = roadYaw(s) + (rng() - 0.5) * 0.035;
    const rows = Math.max(1, Math.round(h / 3.3));
    const matA = newFacadeMat(style, Math.max(1, Math.round(w / 3.4)), rows);
    const matB = newFacadeMat(style, Math.max(1, Math.round(d / 3.4)), rows);
    const geo = new THREE.BoxGeometry(d, h, w);
    const mesh = new THREE.Mesh(geo, [matA, matA, nearRoofMat, nearRoofMat, matB, matB]);
    mesh.position.set(cx, baseY + h / 2, -s); mesh.rotation.y = yaw; mesh.castShadow = near; mesh.receiveShadow = true; group.add(mesh);
    const sp = FACADE_SPECS[style] || FACADE_SPECS.sfGlass;
    const roadXLocal = -side * (d / 2);

    // storefront and canopy only at street level for near buildings
    if (near && opts.store !== false) {
      const sf = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.95, 4.5), storefrontMats[Math.abs(Math.floor(s * 0.37) + (side > 0 ? 1 : 3)) % storefrontMats.length]);
      sf.position.set(roadXLocal - side * 0.06, 2.6 - h / 2, 0); sf.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2; mesh.add(sf);
      const awn = box(0.95, 0.13, w * 0.92, new THREE.MeshStandardMaterial({ color: style.startsWith('tyo') ? 0x1c2030 : 0x2d2520, roughness: 0.6, metalness: 0.25 }));
      awn.position.set(roadXLocal - side * 0.46, 4.86 - h / 2, 0); mesh.add(awn);
      const stripMat = refs.signMats.length % 2 ? new THREE.MeshBasicMaterial({ color: new THREE.Color(city.signColors[2]) }) : new THREE.MeshBasicMaterial({ color: new THREE.Color(city.signColors[0]) });
      stripMat.color.multiplyScalar(1.3); refs.signMats.push({ mat: stripMat, base: stripMat.color.clone() });
      const strip = box(0.05, 0.07, w * 0.86, stripMat); strip.position.set(roadXLocal - side * 0.94, 4.8 - h / 2, 0); mesh.add(strip);
    }

    if (near) {
      // cornices and belt courses
      if (style === 'sfDeco' || style === 'sfBrick' || style === 'sfCream' || style === 'sfVictorian' || style === 'sfHotel') {
        const corn = box(0.5, 0.42, w + 0.55, style === 'sfBrick' ? paleStoneMat : concreteMat);
        corn.position.set(roadXLocal - side * 0.12, h / 2 - 0.3, 0); mesh.add(corn);
        const belt = box(0.22, 0.28, w + 0.2, paleStoneMat); belt.position.set(roadXLocal - side * 0.05, 5.4 - h / 2, 0); mesh.add(belt);
      } else {
        const crown = box(0.7, 0.45, w + 0.3, champagneMat); crown.position.set(roadXLocal - side * 0.2, h / 2 + 0.05, 0); mesh.add(crown);
      }
      if (sp.glass || style === 'tyoDark' || style === 'tyoOffice') {
        // projecting sun fins / champagne mullions
        const fins = Math.max(3, Math.round(w / 6));
        for (let k = 0; k < fins; k++) {
          const fin = box(0.42, h * 0.97, 0.16, style.startsWith('tyo') ? metalMat : champagneMat);
          fin.position.set(roadXLocal - side * 0.2, 0.1, -w / 2 + (k + 0.5) * (w / fins)); mesh.add(fin);
        }
        // horizontal spandrel band on the road side
        const band = box(0.18, 0.34, w * 0.99, style.startsWith('tyo') ? metalMat : champagneMat); band.position.set(roadXLocal - side * 0.08, -h / 2 + 11.2, 0); mesh.add(band);
      }
      if (style === 'sfBrick' || style === 'sfCream' || style === 'sfVictorian') {
        // iron fire escape: platforms + ladders + rails
        const iron = new THREE.MeshStandardMaterial({ color: 0x1d2024, roughness: 0.6, metalness: 0.55 });
        const lv = Math.min(4, Math.max(2, Math.floor(h / 14)));
        for (let k = 0; k < lv; k++) {
          const py = -h / 2 + 8.2 + k * 6.4, pz = w * 0.16 * (k % 2 ? -1 : 1);
          const plat = box(0.86, 0.07, 2.9, iron); plat.position.set(roadXLocal - side * 0.45, py, pz); mesh.add(plat);
          const rail = box(0.05, 0.85, 2.9, iron); rail.position.set(roadXLocal - side * 0.86, py + 0.45, pz); mesh.add(rail);
          const lad = box(0.07, 3.4, 0.07, iron); lad.position.set(roadXLocal - side * 0.72, py + 1.9, pz + 1.2); lad.rotation.x = 0.35; mesh.add(lad);
        }
      }
      if (style === 'sfHotel' || style === 'tyoResi') {
        const lv = Math.min(6, Math.max(2, Math.floor(h / 12)));
        for (let k = 0; k < lv; k++) {
          const py = -h / 2 + 8.8 + k * 6.3;
          const bal = box(1.0, 0.12, w * 0.72, paleStoneMat); bal.position.set(roadXLocal - side * 0.5, py, 0); mesh.add(bal);
          const rail = box(0.06, 0.8, w * 0.72, metalMat); rail.position.set(roadXLocal - side * 0.98, py + 0.44, 0); mesh.add(rail);
        }
      }
      if (style === 'sfVictorian') {
        const trimMat = new THREE.MeshStandardMaterial({ color: sp.trim || 0x3d5a58, roughness: 0.7, metalness: 0.08 });
        for (const zl of [-w * 0.24, w * 0.24]) {
          const bayBox = box(0.8, h * 0.44, w * 0.26, trimMat); bayBox.position.set(roadXLocal - side * 0.42, h * 0.16, zl); mesh.add(bayBox);
        }
        const topTrim = box(0.9, 0.5, w + 0.2, trimMat); topTrim.position.set(roadXLocal - side * 0.3, h / 2 - 0.05, 0); mesh.add(topTrim);
      }
      // rooftop plant
      const plant = box(d * 0.32, rr(2.2, 4.2), w * 0.3, darkConcrete);
      plant.position.set(rr(-d * 0.18, d * 0.18), h / 2 + plant.geometry.parameters.height / 2, rr(-w * 0.24, w * 0.24)); mesh.add(plant);
      if (h > 70) {
        const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 18, 6), metalMat);
        ant.position.set(0, h / 2 + 9, 0); mesh.add(ant);
      }
    }
    return mesh;
  }

  function addSignPlane(parent, side, d, h, w, xLocal, yLocal, zLocal, text, color, vertical) {
    const tex = signTexture(text, color, vertical ? '' : 'EDENFALL', vertical, city.id === 'tokyo' ? '"Noto Sans JP", "Hiragino Sans", "Arial Black", sans-serif' : 'Impact, "Arial Black", sans-serif');
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false, depthWrite: false, side: THREE.DoubleSide });
    const base = new THREE.Color(color).multiplyScalar(1.55); mat.color.copy(base); refs.signMats.push({ mat, base });
    const pw = vertical ? 2.0 : 6.4, ph = vertical ? 6.0 : 2.15;
    const pl = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), mat);
    pl.position.set(xLocal, yLocal, zLocal); pl.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2; parent.add(pl);
    return pl;
  }

  // building placement pass
  let firstRow = 0, secondRow = 0;
  for (let s = WORLD_START + 6; s < WORLD_END - 12;) {
    const w = rr(20, 34), sc = s + w / 2;
    for (const side of [1, -1]) {
      let skipFirst = false;
      if (side === 1 && s + w > 362 && s < 540) skipFirst = true;                       // arcade + plaza
      if (sc > 842 && sc < 930) skipFirst = true;                                       // hero towers
      if (side === -1 && s + w > 1020) skipFirst = true;                                // waterfront opens to bay
      if (s > 1540) skipFirst = true;                                                   // tunnel approach
      if (skipFirst) continue;
      const near = sc > -110 && sc < 1540;
      const setback = city.id === 'tokyo' ? rr(0.7, 2.0) : rr(1.2, 3.2);
      const front = ROAD_HALF + 4.4 + setback;
      const depth = rr(15, 24);
      const style = city.buildingStyles[Math.floor(rng() * city.buildingStyles.length)];
      let h = near ? rr(24, 62) : rr(46, 105);
      if (rng() < 0.24) h += rr(22, 48);
      if (sc > 1030 && side === 1) h = rr(20, 46) + (rng() < 0.25 ? rr(10, 20) : 0);
      if (sc > 1100 && sc < 1330 && side === 1) h = Math.min(h, 58);
      const b = makeBuilding(side, sc, front, w, depth, h, style, near);
      firstRow++;
      // signs on the road-facing wall
      if (near && rng() < (city.id === 'tokyo' ? 0.72 : 0.42)) {
        const word = city.signs[Math.floor(rng() * city.signs.length)];
        const col = city.signColors[Math.floor(rng() * city.signColors.length)];
        const vertical = city.id === 'tokyo' ? rng() < 0.52 : false;
        const zl = rr(-w * 0.24, w * 0.24), yl = Math.min(h / 2 - (vertical ? 4.0 : 2.2), 7 + rr(0, Math.min(10, h * 0.22)));
        addSignPlane(b, side, depth, h, w, -side * (depth / 2 + 0.42), yl - h / 2, zl, word, col, vertical);
      }
      // second row for skyline depth
      if (rng() < 0.82) {
        const front2 = front + depth + rr(6, 13);
        const w2 = rr(28, 46), d2 = rr(22, 32), h2 = rr(50, 118) + (rng() < 0.3 ? rr(30, 55) : 0);
        const st2 = city.buildingStyles[Math.floor(rng() * city.buildingStyles.length)];
        makeBuilding(side, sc + rr(-5, 5), front2, w2, d2, h2, st2, false, { store: false });
        secondRow++;
        if (rng() < 0.35) {
          const b3 = makeBuilding(side, sc + rr(-18, 18), front2 + d2 + rr(8, 16), rr(32, 52), rr(26, 36), rr(78, 160), city.buildingStyles[Math.floor(rng() * city.buildingStyles.length)], false, { store: false });
        }
      }
    }
    s += w + rr(4, 9);
  }

  /* ---------- curved retail arcade (s 374..448 on +X) ---------- */
  {
    const bays = 8;
    for (let i = 0; i < bays; i++) {
      const sc = 380 + i * 8.5, front = ROAD_HALF + 4.4 + 2.2 + Math.sin((i + 0.5) / bays * Math.PI) * 2.6;
      const b = makeBuilding(1, sc, front, 8.6, 9.0, 18.5, 'sfGlass', true);
      // canopy ribbon over the sidewalk
      const cp = box(3.6, 0.32, 8.8, metalMat); cp.position.set(-4.5 - 1.7, 4.68 - 9.25, 0); cp.rotation.z = 0.09; b.add(cp);
      const lights = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 0.34), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.55, 0.85), toneMapped: false }));
      lights.position.set(-4.5 - 1.85, 4.35 - 9.25, 0); lights.rotation.x = Math.PI / 2; lights.rotation.z = Math.PI / 2; b.add(lights);
    }
  }

  /* ---------- civic plaza with landmark sculpture (s 464..536 on +X) ---------- */
  {
    const sM = 500, cx = roadX(sM) + ROAD_HALF + 4.4 + 15.5, y0 = 0.14;
    const plaza = box(27, 0.16, 68, new THREE.MeshStandardMaterial({ color: 0x9a958c, roughness: 0.72, metalness: 0.05 }));
    put(group, plaza, cx, y0, -sM);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(5.8, 6.2, 0.7, 36), paleStoneMat); put(group, rim, cx + 1, 0.45, -sM);
    const pool = new THREE.Mesh(new THREE.CylinderGeometry(5.3, 5.3, 0.12, 36), new THREE.MeshStandardMaterial({ color: 0x1d4b66, roughness: 0.08, metalness: 0.5, envMapIntensity: 1.6 })); put(group, pool, cx + 1, 0.83, -sM);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 2.0, 2.6, 20), darkConcrete); put(group, ped, cx + 1, 2.1, -sM);
    const scMat = new THREE.MeshStandardMaterial({ color: 0xc5ccd4, roughness: 0.16, metalness: 0.96, envMapIntensity: 1.8 });
    const knot = new THREE.Mesh(new THREE.TorusKnotGeometry(3.1, 0.56, 120, 14, 2, 3), scMat); put(group, knot, cx + 1, 8.6, -sM, 0.25, 0.5, 0.1);
    const ribbon = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.28, 10, 64), scMat); put(group, ribbon, cx + 1, 8.2, -sM, 1.05, 0.3, 0.2);
    // a few plaza trees
    for (const [dx, dz] of [[-8, -24], [-9, 24], [7, 28], [8, -29]]) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, 4.8, 8), new THREE.MeshStandardMaterial({ color: 0x3a2a21, roughness: 0.9 }));
      put(group, trunk, cx + dx, 2.5, -sM + dz);
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(2.6, 1), new THREE.MeshStandardMaterial({ color: city.id === 'tokyo' ? 0xff6aa6 : 0x3f7d4a, roughness: 0.85, flatShading: true, emissive: city.id === 'tokyo' ? 0x3a0c22 : 0x06170d, emissiveIntensity: 0.5 }));
      put(group, crown, cx + dx, 6.2, -sM + dz, 0.2, dx, 0.1); crown.scale.set(1.2, 1, 1.2);
    }
    // plaza sign
    const signTex = signTexture(city.id === 'tokyo' ? 'シビックプラザ' : 'CIVIC PLAZA', '#ffd27a', 'EDENFALL', false);
    const sm = new THREE.MeshBasicMaterial({ map: signTex, transparent: true, toneMapped: false, depthWrite: false, side: THREE.DoubleSide }); sm.color.setRGB(1.4, 1.3, 1.1); refs.signMats.push({ mat: sm, base: sm.color.clone() });
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 2.8), sm); put(group, sp, cx - 13.0, 5.2, -470, 0, Math.PI / 2 + 0.12, 0);
  }

  /* ============================================================
     SKYWALK at station 547: glass tube, trusses, two supports. One support tears free.
     ============================================================ */
  const skywalk = (() => {
    const s = SKYWALK_S, cx = roadX(s), yDeck = 9.6, z = -s;
    const root = new THREE.Group(); root.position.set(0, 0, 0); group.add(root);
    const span = 34, depth = 4.6, tubeR = 2.35;
    // intact supports: bay-side pivot support survives, land-side support tears free
    const supMat = new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.45, metalness: 0.7 });
    const pivotX = cx - 14.2, freeX = cx + 14.2;
    const supL = box(1.1, 9.6, 1.6, supMat); put(root, supL, pivotX, 4.8, z);
    const baseL = box(2.6, 0.6, 2.8, darkConcrete); put(root, baseL, pivotX, 0.3, z);
    // free support group (base stays, column tears)
    const freeSup = new THREE.Group(); freeSup.position.set(freeX, 0, z); root.add(freeSup);
    const colF = box(1.1, 9.6, 1.6, supMat); put(freeSup, colF, 0, 4.8, 0);
    const baseF = box(2.6, 0.6, 2.8, darkConcrete); put(root, baseF, freeX, 0.3, z);
    const crossF = box(1.0, 0.7, 5.4, supMat); put(freeSup, crossF, 0, 8.9, 0);
    // pivot group at surviving support
    const pivot = new THREE.Group(); pivot.position.set(pivotX, yDeck, z); root.add(pivot);
    const localCX = span / 2;
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x8cc9dd, metalness: 0.15, roughness: 0.06, transparent: true, opacity: 0.3, envMapIntensity: 1.7, clearcoat: 1, side: THREE.DoubleSide, depthWrite: false });
    refs.glassMats.push(glassMat);
    const frameMat = new THREE.MeshStandardMaterial({ color: 0xbfc5cc, metalness: 0.86, roughness: 0.26, envMapIntensity: 1.3 });
    // floor plate, side tubes, roof panel
    const floor = box(span, 0.35, depth, darkConcrete); put(pivot, floor, localCX, 0, 0);
    const roof = box(span, 0.16, depth + 0.3, frameMat); put(pivot, roof, localCX, tubeR * 2 + 0.4, 0);
    // glass skin: lower halves + upper halves as separate bays so they can detach
    const nBays = 12, bayW = span / nBays;
    const bays = [];
    for (let i = 0; i < nBays; i++) {
      const bx = i * bayW + bayW / 2;
      const bay = new THREE.Group(); bay.position.set(bx, 0, 0); pivot.add(bay);
      const sideGeo = new THREE.PlaneGeometry(bayW * 0.96, tubeR * 1.88);
      for (const sz of [-1, 1]) {
        const pane = new THREE.Mesh(sideGeo, glassMat); pane.position.set(0, tubeR * 1.06, sz * depth / 2); bay.add(pane);
        // steel arc ribs
        const rib = new THREE.Mesh(new THREE.TorusGeometry(tubeR, 0.12, 8, 18, Math.PI), frameMat);
        rib.position.set(i * bayW - bayW / 2, tubeR * 1.05, sz * depth / 2); rib.rotation.y = Math.PI / 2; bay.add(rib);
      }
      const topPane = new THREE.Mesh(new THREE.PlaneGeometry(bayW * 0.96, depth * 0.92), glassMat);
      topPane.position.set(0, tubeR * 2.02, 0); topPane.rotation.x = -Math.PI / 2; bay.add(topPane);
      // vertical mullion
      const mull = box(0.12, tubeR * 2, depth + 0.16, frameMat); mull.position.set(-bayW / 2, tubeR * 1.02, 0); bay.add(mull);
      bays.push({ group: bay, x: bx, detached: false, delay: 0, fallDir: new THREE.Vector3((rng() - 0.5) * 4, rr(0.5, 2.5), (rng() - 0.5) * 5) });
    }
    // diagonal trusses below the floor and a neon sign
    for (let i = 0; i < 8; i++) {
      const x0 = i * span / 8, x1 = (i + 1) * span / 8;
      const len = Math.hypot(x1 - x0, 1.15);
      const tr = box(len, 0.1, 0.12, frameMat); put(pivot, tr, (x0 + x1) / 2, -0.62, 2.0, 0, 0, (i % 2 ? 1 : -1) * Math.atan2(1.15, x1 - x0));
      const tr2 = box(len, 0.1, 0.12, frameMat); put(pivot, tr2, (x0 + x1) / 2, -0.62, -2.0, 0, 0, (i % 2 ? -1 : 1) * Math.atan2(1.15, x1 - x0));
    }
    const signTex = signTexture(city.id === 'tokyo' ? 'スカイウォーク' : 'SKYWALK', city.id === 'tokyo' ? '#19e6ff' : '#ffd27a', 'EDENFALL', false);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex, transparent: true, toneMapped: false, depthWrite: false, side: THREE.DoubleSide }); signMat.color.setRGB(1.8, 1.5, 1.2); refs.signMats.push({ mat: signMat, base: signMat.color.clone() });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(7.0, 2.3), signMat); sign.position.set(localCX, tubeR * 2.25, depth / 2 + 0.14); pivot.add(sign);
    const sign2 = sign.clone(); sign2.position.set(localCX, tubeR * 2.25, -depth / 2 - 0.14); sign2.rotation.y = Math.PI; pivot.add(sign2);

    return { root, pivot, freeSup, freeX, pivotX, bays, yDeck, glassMat, span, depth, tubeR, signMat, signTex, scrapPoint: new THREE.Vector3() };
  })();
  anchors.skywalk = skywalk;

  /* ============================================================
     HERO TOWERS
     Left: pale rounded hotel with scalloped balconies at (21.3, -885)
     Right: dark elliptical office tower with external diagonal braces at (-48, -886)
     ============================================================ */
  const heroGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x83b8c6, metalness: 0.35, roughness: 0.07, transparent: true, opacity: 0.62, envMapIntensity: 1.7, clearcoat: 1, depthWrite: false });
  const darkGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x0e1a2a, metalness: 0.65, roughness: 0.08, envMapIntensity: 1.9, clearcoat: 1 });
  const hotelStone = new THREE.MeshStandardMaterial({ color: 0xe2d8c8, roughness: 0.64, metalness: 0.04, envMapIntensity: 0.9 });
  const hotelStoneDark = new THREE.MeshStandardMaterial({ color: 0xa59c8d, roughness: 0.78, metalness: 0.04 });
  const braceMat = new THREE.MeshStandardMaterial({ color: 0x8f98a4, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.3 });
  const slabMat = new THREE.MeshStandardMaterial({ color: 0x5c5b5a, roughness: 0.82, metalness: 0.05 });
  const cableMat = new THREE.MeshStandardMaterial({ color: 0x15171b, roughness: 0.7, metalness: 0.4 });
  const emberLightL = new THREE.PointLight(0xff7a2a, 0, 105, 2.0); emberLightL.position.set(HERO_LEFT[0] - 6, 20, HERO_LEFT[2] + 5); group.add(emberLightL);
  const emberLightR = new THREE.PointLight(0xff6a22, 0, 90, 2.0); emberLightR.position.set(HERO_RIGHT[0] + 7, 30, HERO_RIGHT[2] + 5); group.add(emberLightR);
  refs.boomLights.push(emberLightL, emberLightR);

  const towerL = (() => {
    const root = new THREE.Group(); root.position.set(HERO_LEFT[0], 0, HERO_LEFT[2]); group.add(root);
    const floors = 20, fh = 3.35, rx = 7.5, rz = 6.6;
    const units = [];
    for (let i = 0; i < floors; i++) {
      const u = new THREE.Group(); u.position.y = i * fh; root.add(u);
      // core / slab disc
      const slab = new THREE.Mesh(new THREE.CylinderGeometry(rx * 0.94, rx * 0.94, 0.34, 30), i < 2 ? hotelStoneDark : slabMat);
      slab.scale.z = rz / rx; slab.position.y = 0.17; u.add(slab);
      const core = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, fh, 16), hotelStoneDark); core.position.y = fh / 2; u.add(core);
      // glazed ring
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(rx * 0.9, rx * 0.9, fh * 0.62, 30, 1, true), heroGlassMat);
      glass.scale.z = rz / rx; glass.position.y = fh * 0.58; u.add(glass);
      // 18 columns between slab and roof
      for (let k = 0; k < 14; k++) {
        const a = (k / 14) * TAU;
        const col = box(0.42, fh, 0.42, i < 2 ? hotelStone : paleStoneMat);
        col.position.set(Math.cos(a) * rx * 0.9, fh / 2, Math.sin(a) * rz * 0.9); u.add(col);
      }
      // scalloped balcony (wavy ring)
      const bg = new THREE.RingGeometry(0.83, 1.08, 72, 1);
      const bp = bg.attributes.position;
      for (let v = 0; v < bp.count; v++) {
        const x = bp.getX(v), y = bp.getY(v), a = Math.atan2(y, x); const wave = 1 + 0.045 * Math.sin(a * 9) + 0.02 * Math.sin(a * 18);
        bp.setXY(v, x * wave, y * wave);
      }
      bg.computeVertexNormals();
      const bal = new THREE.Mesh(bg, hotelStone); bal.rotation.x = -Math.PI / 2; bal.scale.set(rx, rz, 1); bal.position.y = 0.04; u.add(bal);
      const balFront = new THREE.Mesh(new THREE.CylinderGeometry(rx * 1.085, rx * 1.085, 0.5, 36, 1, true), hotelStone); balFront.scale.z = rz / rx; balFront.position.y = 0.32; u.add(balFront);
      units.push({ group: u, baseY: i * fh, level: i, delay: 0, seed: rng() });
    }
    // crown: lit ring + planted roof
    const crownMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.75, 0.95), toneMapped: false });
    const crown = new THREE.Mesh(new THREE.TorusGeometry(rx * 0.96, 0.16, 6, 48), crownMat); crown.rotation.x = Math.PI / 2; crown.position.y = floors * fh + 0.25; root.add(crown);
    return { root, units, fh, rx, rz, floors, crown, crownMat };
  })();

  const towerR = (() => {
    const root = new THREE.Group(); root.position.set(HERO_RIGHT[0], 0, HERO_RIGHT[2]); group.add(root);
    const floors = 22, fh = 3.3, rx = 8.8, rz = 6.6;
    const units = [], bayPanels = [], braces = [];
    // core columns (bend during collapse)
    const cols = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + 0.3;
      const colG = new THREE.Group(); colG.position.set(Math.cos(a) * rx * 0.55, 0, Math.sin(a) * rz * 0.55); root.add(colG);
      const c = box(0.95, floors * fh, 0.95, darkConcrete); c.position.y = floors * fh / 2; colG.add(c); cols.push(colG);
    }
    for (let i = 0; i < floors; i++) {
      const u = new THREE.Group(); u.position.y = i * fh; root.add(u);
      const slab = new THREE.Mesh(new THREE.CylinderGeometry(rx * 1.02, rx * 1.02, 0.3, 34), slabMat); slab.scale.z = rz / rx; slab.position.y = 0.15; u.add(slab);
      // glass bay bands (left/right halves so they can unzip)
      for (const half of [-1, 1]) {
        const bay = new THREE.Mesh(new THREE.CylinderGeometry(rx * 0.97, rx * 0.97, fh * 0.72, 18, 1, true, half < 0 ? Math.PI : 0, Math.PI), darkGlassMat);
        bay.scale.z = rz / rx; bay.position.y = fh * 0.62; u.add(bay);
      }
      // spandrel band
      const band = new THREE.Mesh(new THREE.CylinderGeometry(rx * 1.01, rx * 1.01, 0.26, 34, 1, true), braceMat); band.scale.z = rz / rx; band.position.y = fh * 0.9; u.add(band);
      // external diagonal braces on the +X (road-facing) flank
      const zSpan = rz * 1.7, yLen = fh * 2.0, braceLen = Math.hypot(zSpan, yLen);
      for (const dir of [-1, 1]) {
        const br = box(0.34, braceLen, 0.34, braceMat);
        br.position.set(rx * 1.02, fh, 0); br.rotation.x = dir * Math.atan2(zSpan, yLen); u.add(br);
        if (i % 2 === 0) braces.push({ mesh: br, level: i, dir });
      }
      units.push({ group: u, level: i, baseY: i * fh });
    }
    // roof crown spikes
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 5.2, 9, 8), slabMat); cap.position.y = floors * fh + 4.5; root.add(cap);
    const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.5, 24, 6), braceMat); spire.position.y = floors * fh + 21; root.add(spire);
    const capLight = box(0.5, 0.5, 0.5, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.15, 0.1), toneMapped: false })); capLight.position.y = floors * fh + 33.3; root.add(capLight);
    return { root, units, cols, braces, fh, rx, rz, floors, cap, spire, capLight };
  })();
  anchors.towerL = towerL; anchors.towerR = towerR;

  // hero tower debris: hanging cables + exposed interior details (static, inside the shell)
  for (const tw of [towerL, towerR]) {
    for (let k = 0; k < 6; k++) {
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3((rng() - 0.5) * 8, tw.floors * tw.fh * 0.35 + rng() * 22, (rng() - 0.5) * 6),
        new THREE.Vector3((rng() - 0.5) * 10, tw.floors * tw.fh * 0.3 + rng() * 16, (rng() - 0.5) * 8),
        new THREE.Vector3((rng() - 0.5) * 12, tw.floors * tw.fh * 0.24 + rng() * 10, (rng() - 0.5) * 10),
      ]);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.045, 5, false), cableMat); tw.root.add(tube);
    }
  }

  /* ============================================================
     CRACKS, COLLAPSING SLABS, DARK HOLES (film destruction; hidden in drive)
     ============================================================ */
  function crackGeometry(seed, len, spread, branches) {
    const r = mulberry32(seed); const pos = [];
    const addRibbonLine = (pts, w0, w1) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
        const wA = lerp(w0, w1, i / (pts.length - 1)) / 2, wB = lerp(w0, w1, (i + 1) / (pts.length - 1)) / 2;
        const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L;
        pos.push(x0 + nx * wA, 0, z0 + nz * wA, x0 - nx * wA, 0, z0 - nz * wA, x1 + nx * wB, 0, z1 + nz * wB);
        pos.push(x0 - nx * wA, 0, z0 - nz * wA, x1 - nx * wB, 0, z1 - nz * wB, x1 + nx * wB, 0, z1 + nz * wB);
      }
    };
    const spine = []; let x = 0, z = -len / 2; spine.push([x, z]);
    const n = 14;
    for (let i = 1; i <= n; i++) { x += (r() - 0.5) * spread * 0.9; z += len / n; spine.push([x, z]); }
    addRibbonLine(spine, 0.035, 0.19);
    for (let b = 0; b < branches; b++) {
      const start = spine[2 + Math.floor(r() * (n - 3))], dir = r() < 0.5 ? -1 : 1;
      const bp = [start]; let bx = start[0], bz = start[1]; const steps = 3 + Math.floor(r() * 4), bl = len * (0.16 + r() * 0.2);
      for (let k = 0; k < steps; k++) { bx += dir * (bl / steps) * (0.6 + r() * 0.7); bz += (r() - 0.5) * bl / steps; bp.push([bx, bz]); }
      addRibbonLine(bp, 0.03, 0.11);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    return g;
  }
  const crackMat = new THREE.MeshBasicMaterial({ color: 0x040507, transparent: true, opacity: 0.92, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, side: THREE.DoubleSide });
  const crackDefs = [
    [2.55, 214, 16, 0.2], [2.85, 250, 19, 0.9], [3.15, 286, 18, -0.6], [3.5, 324, 20, 0.35], [4.25, 368, 17, 0.0],
    [6.1, 394, 17, 0.4], [6.55, 458, 19, -0.3], [7.2, 512, 16, 0.0], [8.78, 586, 19, 0.2], [9.05, 622, 18, -0.4],
    [10.15, 662, 20, 0.2], [10.6, 704, 18, -0.3], [11.1, 748, 20, 0.5], [11.7, 790, 18, -0.2], [12.2, 834, 17, 0.0],
    [18.34, 982, 19, 0.2], [18.8, 1024, 18, -0.4], [19.35, 1070, 20, 0.3], [20.0, 1124, 18, 0.0], [20.75, 1182, 20, -0.3],
    [21.55, 1244, 18, 0.25], [22.5, 1304, 19, 0.0], [23.5, 1362, 18, -0.3], [24.3, 1410, 16, 0.1],
  ];
  crackDefs.forEach(([t0, s, len, lateral], i) => {
    const y = (s < GAP_START ? roadBaseY(s) : roadBaseY(s)) + 0.043;
    const mesh = new THREE.Mesh(crackGeometry(city.seed + i * 71, len, len * 0.34, 3 + (i % 3)), crackMat.clone());
    mesh.position.set(roadX(s) + lateral, y, -s); mesh.rotation.y = roadYaw(s) + (i % 2 ? 0.25 : -0.2) + lateral * 0.2; mesh.visible = false; group.add(mesh);
    cityState.cracks.push({ mesh, t0, s, len, dur: 0.62, visible: true });
  });

  const slabDefs = [
    [3.22, 246, 266, -9.9, -3.6, 0.42, 3.6], [10.42, 650, 674, 3.5, 9.9, 0.5, 4.4], [11.3, 700, 728, 3.5, 9.9, 0.64, 4.7],
    [11.95, 758, 786, 3.5, 9.9, 0.82, 5.1], [18.42, 1008, 1036, -9.9, -3.6, 0.44, 4.2], [19.08, 1068, 1100, -9.9, -3.2, 0.56, 4.6],
    [19.9, 1136, 1166, 3.3, 9.9, 0.6, 4.8], [20.68, 1200, 1228, 3.5, 9.9, 0.58, 5.0], [21.8, 1280, 1310, -9.9, -4.0, 0.52, 5.2], [23.1, 1360, 1388, 3.5, 9.9, 0.45, 5.4],
  ];
  slabDefs.forEach(([t0, s0, s1, lat0, lat1, tilt, dropTime], i) => {
    const sMid = (s0 + s1) / 2, len = s1 - s0, width = lat1 - lat0, side = lat0 > 0 ? 1 : -1;
    const baseY = roadBaseY(sMid);
    const pivot = new THREE.Group();
    const hingeLat = lat0 > 0 ? lat1 : lat0;
    pivot.position.set(roadX(sMid) + hingeLat, baseY + 0.075, -sMid); pivot.rotation.y = roadYaw(sMid); group.add(pivot);
    const mat = makeAsphaltMat(width / 5, len / 5, 0x363a43);
    const slab = box(width, 0.34, len, mat); slab.position.set(side * -width / 2, 0, 0); slab.receiveShadow = true; pivot.add(slab);
    // broken asphalt edge lip
    const edge = box(0.25, 0.12, len * 0.96, darkConcrete); edge.position.set(side * -width, -0.08, 0); pivot.add(edge);
    // dark void under the slab, occluding the reflector
    const holeMat = new THREE.MeshBasicMaterial({ color: 0x020406, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
    const hole = new THREE.Mesh(new THREE.PlaneGeometry(width * 1.08, len * 1.02), holeMat);
    hole.rotation.x = -Math.PI / 2; hole.rotation.z = -roadYaw(sMid); hole.position.set(roadX(sMid) + (lat0 + lat1) / 2, baseY + 0.044, -sMid); hole.renderOrder = 1; group.add(hole);
    cityState.slabs.push({ pivot, hole, holeMat, slab, t0, tilt, side, dropTime, baseY, sMid, s0, s1, latMid: (lat0 + lat1) / 2, width, len, dropped: 0 });
  });

  /* ============================================================
     TRAFFIC (simple AI cars, cable car in San Francisco)
     ============================================================ */
  const trafficMatCache = {};
  const stdMat = (c, o = {}) => { const k = c + JSON.stringify(o); if (!trafficMatCache[k]) { const { clearcoat, ...raw } = o; const rest = Object.fromEntries(Object.entries(raw).filter(([, v]) => v !== undefined)); trafficMatCache[k] = clearcoat ? new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.35, metalness: 0.35, envMapIntensity: 1.1, clearcoat, ...rest }) : new THREE.MeshStandardMaterial({ color: c, roughness: 0.35, metalness: 0.35, envMapIntensity: 1.1, ...rest }); } return trafficMatCache[k]; };
  const glowWhite = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.7, 2.9), toneMapped: false });
  const glowRed = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.08, 0.05), toneMapped: false });
  const glassTraffic = stdMat(0x0a1118, { roughness: 0.08, metalness: 0.7, envMapIntensity: 1.8 });
  const wheelGeoTraffic = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 14); wheelGeoTraffic.rotateZ(Math.PI / 2);
  function makeTrafficCar(color, kind = 'car', taxi = false) {
    const g = new THREE.Group();
    const bodyMat = stdMat(color, { clearcoat: 1 });
    if (kind === 'cable') {
      const body = box(2.45, 2.2, 8.6, stdMat(0x6d1a22, { roughness: 0.36, metalness: 0.32 })); body.position.y = 1.95; g.add(body);
      const roof = box(2.6, 0.28, 9.0, stdMat(0x252a31, { roughness: 0.5, metalness: 0.4 })); roof.position.y = 3.16; g.add(roof);
      const trim = box(2.5, 0.3, 8.8, stdMat(0xe7d9bb, { roughness: 0.42 })); trim.position.y = 0.86; g.add(trim);
      const trim2 = trim.clone(); trim2.position.y = 2.72; g.add(trim2);
      const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.0, 1.45, 0.8), toneMapped: false });
      for (const sx of [-1, 1]) for (let k = 0; k < 5; k++) { const w = box(0.04, 0.86, 1.24, winMat); w.position.set(sx * 1.235, 2.22, -3.2 + k * 1.6); g.add(w); }
      for (const sz of [-1, 1]) { const w = box(1.8, 0.9, 0.04, winMat); w.position.set(0, 2.25, sz * 4.32); g.add(w); }
      const signTex = textPlateTexture('POWELL & MARKET', '#f0e4c8', '#4a1218', 'SAN FRANCISCO CABLE CAR'); const sm = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.5, emissive: 0x332211, emissiveIntensity: 0.3 });
      for (const sx of [-1, 1]) { const p = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 0.7), sm); p.position.set(sx * 1.25, 1.42, 0.4); p.rotation.y = sx * Math.PI / 2; g.add(p); }
      const lampF = box(0.3, 0.3, 0.08, glowWhite); lampF.position.set(0, 1.22, -4.36); g.add(lampF);
      const lampR = box(0.3, 0.3, 0.08, glowRed); lampR.position.set(0, 1.22, 4.36); g.add(lampR);
      const bell = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 8), stdMat(0xd6ad45, { metalness: 0.9, roughness: 0.2 })); bell.position.set(0, 3.5, -2.8); g.add(bell);
      // trolley pole
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 3.4, 6), metalMat); pole.position.set(0, 4.5, 0.2); pole.rotation.x = 0.62; g.add(pole);
      g.userData.len = 8.8; g.userData.height = 3.6;
      return g;
    }
    const isBus = kind === 'bus';
    const L = isBus ? 8.6 : 4.35, W = isBus ? 2.45 : 1.86, H = isBus ? 2.4 : 0.62, Y = isBus ? 2.05 : 0.72;
    const body = box(W, H, L, bodyMat); body.position.y = Y; g.add(body);
    const cab = box(W * 0.86, isBus ? 1.0 : 0.52, isBus ? L * 0.82 : L * 0.48, glassTraffic); cab.position.set(0, Y + (isBus ? 0.7 : 0.5), isBus ? 0 : 0.15); g.add(cab);
    if (!isBus) { const roof = box(W * 0.8, 0.08, L * 0.4, bodyMat); roof.position.set(0, Y + 0.78, 0.15); g.add(roof); }
    if (taxi) { const tl = box(0.5, 0.2, 0.2, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.8, 0.4), toneMapped: false })); tl.position.set(0, Y + 0.92, 0.1); g.add(tl); }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const w = new THREE.Mesh(wheelGeoTraffic, stdMat(0x08090b, { roughness: 0.9 })); w.position.set(sx * (W / 2 - 0.02), 0.33, sz * L * 0.32); g.add(w); }
    for (const sx of [-1, 1]) {
      const hl = box(0.34, 0.14, 0.05, glowWhite); hl.position.set(sx * W * 0.3, Y - (isBus ? 0.45 : 0.02), -L / 2 - 0.02); g.add(hl);
      const tl = box(0.34, 0.13, 0.05, glowRed); tl.position.set(sx * W * 0.3, Y, L / 2 + 0.02); g.add(tl);
    }
    g.userData.len = L;
    return g;
  }
  function addTraffic(kind, color, dir, lane, speed, baseS, taxi = false) {
    const g = makeTrafficCar(color, kind, taxi); group.add(g);
    g.traverse(o => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = true; } });
    cityState.traffic.push({ group: g, kind, dir, lane, speed, baseS });
  }
  const MIN_S = -280, SPAN_S = 2140;
  if (city.cableCar) {
    addTraffic('cable', 0x6d1a22, -1, -4.85, 4.9, 112);
    addTraffic('car', 0x203149, -1, -6.2, 19, 420); addTraffic('car', 0xd9d6cf, -1, -3.0, 22, 610);
    addTraffic('car', 0x1c1e24, -1, -6.3, 24, 760); addTraffic('car', 0x9a2e26, -1, -3.0, 20, 1100);
    addTraffic('bus', 0xd7d3c8, -1, -6.2, 16, 1380);
    addTraffic('car', 0x31475e, 1, 6.2, 25, 90); addTraffic('car', 0xbfc3c8, 1, 6.2, 28, 290);
    addTraffic('car', 0x262a31, 1, 6.2, 27, 520); addTraffic('car', 0xd8b23c, 1, 6.2, 26, 690, true);
  } else {
    addTraffic('car', 0x15161c, -1, -6.2, 22, 80); addTraffic('car', 0xd8b23c, -1, -3.0, 20, 190, true);
    addTraffic('car', 0xb5b8bd, -1, -6.2, 24, 390); addTraffic('car', 0x26314d, -1, -3.0, 25, 560);
    addTraffic('bus', 0x2e4f7a, -1, -6.2, 17, 760); addTraffic('car', 0x8a1f26, -1, -3.0, 23, 1080);
    addTraffic('car', 0x2a2d35, 1, 6.2, 26, 70); addTraffic('car', 0xdedede, 1, 6.2, 28, 260, true);
    addTraffic('car', 0x1a2c3c, 1, 6.2, 27, 470); addTraffic('car', 0xc3c6ca, 1, 6.2, 27, 690);
  }

  /* ============================================================
     TUNNEL (portal at s=1470, repeating lights, road continuation)
     ============================================================ */
  const tunnel = (() => {
    const t0 = TUNNEL_S, t1 = WORLD_END + 90, H = 6.7;
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x15181e, roughness: 0.82, metalness: 0.12 });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide });
    const walls = [new THREE.Mesh(verticalRibbon(t0, t1, -ROAD_HALF - 0.7, 0, H, 4, roadBaseY, 1), wallMat), new THREE.Mesh(verticalRibbon(t0, t1, ROAD_HALF + 0.7, 0, H, 4, roadBaseY, -1), wallMat)];
    walls.forEach(w => group.add(w));
    const roof = new THREE.Mesh(ribbonGeometry(t0, t1, -ROAD_HALF - 0.7, ROAD_HALF + 0.7, 4, H, roadBaseY, 8), darkMat); roof.rotation.x = Math.PI; roof.material.side = THREE.DoubleSide; group.add(roof);
    // note: flip roof up-facing by using DoubleSide and a slightly wrong normal is avoided below with a custom ribbon
    roof.visible = false;
    const ceilGeo = ribbonGeometry(t0, t1, -ROAD_HALF - 0.7, ROAD_HALF + 0.7, 4, H, roadBaseY, 8);
    // reverse winding by making a horizontal plane-like ribbon, then rotate x=PI around local ribbon axis
    const ceil = new THREE.Mesh(ceilGeo, new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.85, side: THREE.DoubleSide })); ceil.rotation.x = 0; group.add(ceil);
    // interior ribs
    for (let s = t0 + 5; s < t1; s += 13) {
      const cx = roadX(s), y = roadBaseY(s), yaw = roadYaw(s);
      for (const side of [-1, 1]) { const c = box(0.7, H, 0.6, concreteMat); put(group, c, cx + side * (ROAD_HALF + 0.55), y + H / 2, -s, 0, yaw, 0); }
      const beam = box(ROAD_HALF * 2 + 2.0, 0.55, 0.8, concreteMat); put(group, beam, cx, y + H - 0.28, -s, 0, yaw, 0);
    }
    // ceiling lights: repeated rows receding through the tunnel
    const N = Math.floor((t1 - t0 - 16) / 9) * 2;
    const lampMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 2.35, 1.55), toneMapped: false });
    refs.lampMats.push({ mat: lampMat, base: new THREE.Color(2.8, 2.35, 1.55), tunnel: true });
    const lampGeo = new THREE.BoxGeometry(0.36, 0.12, 3.4);
    const lamps = new THREE.InstancedMesh(lampGeo, lampMat, N); let li = 0;
    const poolMat = new THREE.MeshBasicMaterial({ map: poolTexture(), transparent: true, opacity: 0.26, color: 0xffc98a, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }); refs.tunnelPools.push(poolMat);
    const poolGeo = new THREE.PlaneGeometry(8, 13); poolGeo.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, N);
    for (let s = t0 + 9; s < t1 - 8; s += 9) for (const side of [-1, 1]) {
      const cx = roadX(s) + side * 5.2, y = roadBaseY(s) + H - 0.62;
      _dummy.position.set(cx, y, -s); _dummy.rotation.set(0, roadYaw(s), 0); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); lamps.setMatrixAt(li, _dummy.matrix);
      _dummy.position.set(roadX(s) + side * 5.0, roadBaseY(s) + 0.035, -s); _dummy.rotation.set(0, roadYaw(s), 0); _dummy.updateMatrix(); pools.setMatrixAt(li, _dummy.matrix); li++;
    }
    lamps.count = li; pools.count = li; group.add(lamps); group.add(pools); cityState.tunnelLights = lamps;
    // portal at s=TUNNEL_S facing the approaching traffic (+Z)
    const cx = roadX(t0), y = roadBaseY(t0), yaw = roadYaw(t0);
    const pg = new THREE.Group(); pg.position.set(cx, y, -t0); pg.rotation.y = yaw; group.add(pg);
    for (const side of [-1, 1]) { const p = box(2.6, 9.4, 2.4, concreteMat); p.position.set(side * (ROAD_HALF + 2.0), 4.7, 0); pg.add(p); }
    const top = box(ROAD_HALF * 2 + 6.8, 2.6, 2.8, concreteMat); top.position.set(0, 9.6, 0); pg.add(top);
    const plaqueTex = textPlateTexture(city.tunnel, '#f2e7d0', '#11161f', city.tunnelSub);
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(15.5, 3.9), new THREE.MeshBasicMaterial({ map: plaqueTex, toneMapped: false })); plaque.position.set(0, 9.65, 1.46); pg.add(plaque);
    // overpass facade above the portal hides the tunnel roof from the settling camera
    const facadeMat = new THREE.MeshStandardMaterial({ color: city.id === 'tokyo' ? 0x2c3242 : 0x8f8474, roughness: 0.78, metalness: 0.06, envMapIntensity: 0.7 });
    const upper = box(ROAD_HALF * 2 + 7.2, 14.5, 3.0, facadeMat); upper.position.set(0, 18.0, -0.35); pg.add(upper);
    for (let k = -4; k <= 4; k++) { const rib = box(0.6, 14.5, 3.3, concreteMat); rib.position.set(k * 3.3, 18.0, 0.05); pg.add(rib); }
    const capBand = box(ROAD_HALF * 2 + 8.4, 0.9, 3.8, concreteMat); capBand.position.set(0, 25.6, 0); pg.add(capBand);
    const roofRow = box(ROAD_HALF * 2 + 6.6, 1.0, 2.4, darkConcrete); roofRow.position.set(0, 26.5, -0.5); pg.add(roofRow);
    const chevMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.55, 0.4), toneMapped: false });
    for (let i = 0; i < 7; i++) { const c = box(0.55, 0.28, 0.14, chevMat); c.position.set(-4.2 + i * 1.4, 8.0, 1.46); pg.add(c); }
    // retaining wing walls leading to the portal
    for (const side of [-1, 1]) for (let k = 0; k < 6; k++) {
      const ss = t0 - 10 - k * 8, h = 1.3 + k * 0.85;
      const wg = box(0.7, h, 8.4, concreteMat); put(group, wg, roadX(ss) + side * (ROAD_HALF + 5.2 + k * 0.55), roadBaseY(ss) + h / 2, -ss, 0, roadYaw(ss), 0);
    }
    anchors.portal = new THREE.Vector3(cx, y, -t0);
    return { group: pg, lamps: lampMat, pools: poolMat, lightsMesh: lamps };
  })();

  /* ============================================================
     WATER: bay + breach + fountain reflections
     ============================================================ */
  const WATER_FRAG = /* glsl */`
    uniform float uTime; uniform vec3 uDeep, uShallow, uHorizon, uSun, uSunDir; uniform float uNight;
    varying vec3 vWorld;
    float hash21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
    float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,0)+vec2(0,1)),f.x), f.y); }
    float fbm(vec2 p){ float a=0.5,s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+vec2(3.1,7.7); a*=0.5; } return s; }
    float wave(vec2 p, float t, vec2 dir, float freq, float speed){ return sin(dot(p, dir) * freq + t * speed); }
    void main(){
      vec2 p = vWorld.xz;
      float t = uTime;
      float h = 0.0;
      h += wave(p, t, normalize(vec2(1.0, 0.25)), 0.085, 0.9) * 0.30;
      h += wave(p, t, normalize(vec2(0.35, 1.0)), 0.19, 1.25) * 0.18;
      h += wave(p, t, normalize(vec2(-0.6, 0.8)), 0.52, 2.1) * 0.09;
      h += wave(p, t, normalize(vec2(0.9, -0.3)), 1.35, 3.2) * 0.045;
      float hx = wave(p + vec2(0.6,0.0), t, normalize(vec2(1.0,0.25)), 0.085, 0.9)*0.30 + wave(p + vec2(0.25,0.0), t, normalize(vec2(0.35,1.0)), 0.19, 1.25)*0.18;
      float hz = wave(p + vec2(0.0,0.6), t, normalize(vec2(1.0,0.25)), 0.085, 0.9)*0.30 + wave(p + vec2(0.0,0.25), t, normalize(vec2(0.35,1.0)), 0.19, 1.25)*0.18;
      vec3 n = normalize(vec3((h - hx) * 1.7, 1.0, (h - hz) * 1.7));
      vec3 V = normalize(cameraPosition - vWorld);
      float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0);
      float dayK = 1.0 - uNight;
      vec3 col = mix(uDeep, uShallow, smoothstep(-0.35, 0.5, h) * 0.62 + 0.14);
      // in daylight the reflected haze is pulled towards the bay's own blue so the water never turns into a pale sheet
      vec3 skyRefl = mix(uHorizon, uShallow * 1.9 + vec3(0.01, 0.02, 0.04), 0.62 * dayK);
      col = mix(col, skyRefl, clamp(fres * 0.82 + 0.03, 0.0, 0.9));
      vec3 R = reflect(-V, n); float sd = max(dot(R, normalize(uSunDir)), 0.0);
      col += uSun * (pow(sd, 140.0) * 1.6 + pow(sd, 16.0) * 0.16) * (1.0 - uNight * 0.55);
      // long swells with darker troughs, short cross waves, wind ripples, white crests
      float crest = smoothstep(0.44, 0.7, h + vnoise(p * 0.7 + t * 0.3) * 0.35);
      float foam = crest * smoothstep(0.55, 0.8, vnoise(p * 1.8 + vec2(t * 0.4, -t * 0.2)));
      vec3 foamCol = vec3(0.82, 0.9, 0.92) * (0.55 + 0.4 * dayK);
      foamCol = mix(foamCol, uShallow * 2.0 + vec3(0.02, 0.03, 0.04), 0.65 * dayK);
      col = mix(col, foamCol, foam * mix(0.8, 0.36, dayK));
      float fogF = 1.0 - exp(-0.00000035 * dot(vWorld.xz, vWorld.xz));
      col = mix(col, mix(uHorizon, uShallow * 1.8 + vec3(0.01, 0.02, 0.03), 0.65 * dayK), clamp(fogF, 0.0, 0.7));
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  const waterMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uDeep: { value: new THREE.Color(0x08202e) }, uShallow: { value: new THREE.Color(0x1d5c66) },
      uHorizon: { value: new THREE.Color(0xffa46b) }, uSun: { value: new THREE.Color(0xffc37d) }, uSunDir: { value: new THREE.Vector3(-0.4, 0.2, -0.8) }, uNight: { value: 0.1 },
    },
    vertexShader: /* glsl */`varying vec3 vWorld; void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: WATER_FRAG,
  });
  cityState.waterMat = waterMat;
  const bay = new THREE.Mesh(new THREE.PlaneGeometry(3800, 4600), waterMat); bay.rotation.x = -Math.PI / 2; bay.position.set(-950, -1.8, -1350); group.add(bay);

  /* ---------- boats ---------- */
  function makeBoat(color, len, sail = false) {
    const g = new THREE.Group();
    const hull = box(3.6, 1.3, len, stdMat(color, { roughness: 0.4 })); hull.position.y = 0.6; g.add(hull);
    const bow = box(2.0, 1.0, 2.4, stdMat(color, { roughness: 0.4 })); bow.position.set(0, 0.72, -len / 2 - 0.8); bow.rotation.y = Math.PI / 4; g.add(bow);
    const cabin = box(2.6, 1.4, len * 0.32, stdMat(0xe6e3dc, { roughness: 0.4 })); cabin.position.set(0, 1.8, len * 0.06); g.add(cabin);
    const glass = box(2.64, 0.5, len * 0.2, glassTraffic); glass.position.set(0, 2.0, len * 0.05); g.add(glass);
    if (sail) {
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 13, 6), stdMat(0xcfd2d6, { metalness: 0.6, roughness: 0.3 })); mast.position.set(0, 7.5, 0); g.add(mast);
      const sailGeo = new THREE.BufferGeometry();
      sailGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 2.4, -0.3, 0, 13.4, 0, 0, 2.4, 4.4], 3)); sailGeo.computeVertexNormals();
      const sail = new THREE.Mesh(sailGeo, new THREE.MeshStandardMaterial({ color: 0xf2eee2, roughness: 0.8, side: THREE.DoubleSide })); g.add(sail);
    }
    const l1 = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), glowWhite); l1.position.set(0, 2.9, -len * 0.36); g.add(l1);
    const l2 = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), glowRed); l2.position.set(0, 2.8, len * 0.4); g.add(l2);
    return g;
  }
  const boatDefs = [
    { x: -150, z: -1310, dir: 1, speed: 5.8, color: 0xe9e6df, len: 14, sail: true },
    { x: -260, z: -1510, dir: -1, speed: 4.2, color: 0x274260, len: 24, sail: false },
    { x: -205, z: -1210, dir: 1, speed: 3.1, color: 0xd8d5cd, len: 16, sail: false },
    { x: -340, z: -1650, dir: -1, speed: 6.4, color: 0x7d2a26, len: 18, sail: true },
    { x: -120, z: -1420, dir: 1, speed: 4.8, color: 0x2f6a78, len: 12, sail: false },
  ];
  boatDefs.forEach(d => { const g = makeBoat(d.color, d.len, d.sail); g.userData = d; group.add(g); cityState.boats.push(g); });

  /* ---------- suspension bridge across the bay ---------- */
  const bridge = (() => {
    const g = new THREE.Group(); const Z = -1790, deckYb = 27, towerTop = 142, tx1 = -222, tx2 = -565, xL = -780, xR = 30;
    const bridgeCol = city.id === 'tokyo' ? 0xe6ecf2 : 0xc44a2e;
    const bMat = new THREE.MeshStandardMaterial({ color: bridgeCol, roughness: 0.42, metalness: 0.5, envMapIntensity: 1.0 });
    const bDark = new THREE.MeshStandardMaterial({ color: city.id === 'tokyo' ? 0x8c97a4 : 0x8d3320, roughness: 0.5, metalness: 0.45 });
    g.position.set(0, 0, Z);
    const deck = box(xR - xL, 1.8, 24, bDark); deck.position.set((xL + xR) / 2, deckYb, 0); g.add(deck);
    for (let x = xL + 10; x < xR; x += 36) { const lamp = box(0.5, 0.45, 0.5, city.id === 'tokyo' ? new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.4, 2.0), toneMapped: false }) : new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 1.8, 0.8), toneMapped: false })); lamp.position.set(x, deckYb + 1.3, 10.5); g.add(lamp); }
    for (const tx of [tx1, tx2]) {
      for (const dz of [-10.5, 10.5]) { const leg = box(3.4, towerTop, 3.4, bMat); leg.position.set(tx, towerTop / 2, dz); g.add(leg); }
      for (const ty of [52, 92, 128, 141]) { const cross = box(3.0, 2.2, 24.5, bMat); cross.position.set(tx, ty, 0); g.add(cross); }
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.2, 0.15), toneMapped: false })); beacon.position.set(tx, towerTop + 2, 0); g.add(beacon);
    }
    // main cables (parabolic) + suspenders
    for (const dz of [-10.5, 10.5]) {
      const pts = [];
      for (let x = xL; x <= tx2; x += 18) { const t = (x - tx2) / (tx1 - tx2); pts.push(new THREE.Vector3(x, lerp(towerTop, deckYb + 4, Math.pow(t * 2 - 1, 2)), dz)); }
      for (let x = tx2; x <= tx1; x += 18) { const t = (x - tx2) / (tx1 - tx2); pts.push(new THREE.Vector3(x, deckYb + 4 + (towerTop - deckYb - 4) * Math.pow(2 * t - 1, 2), dz)); }
      for (let x = tx1; x <= xR; x += 18) { const t = (x - tx1) / (xR - tx1); pts.push(new THREE.Vector3(x, lerp(towerTop, deckYb + 4, t * t), dz)); }
      const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.05);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 150, 0.85, 6, false), bMat); g.add(tube);
      for (let x = tx2 + 22; x < tx1; x += 24) {
        const t = (x - tx2) / (tx1 - tx2), y = deckYb + 4 + (towerTop - deckYb - 4) * Math.pow(2 * t - 1, 2);
        const hang = box(0.22, Math.max(1, y - deckYb), 0.22, bMat); hang.position.set(x, (y + deckYb) / 2, dz); g.add(hang);
      }
      for (let x = tx1 + 24; x < xR - 10; x += 26) {
        const t = (x - tx1) / (xR - tx1), y = lerp(towerTop, deckYb + 4, t * t);
        const hang = box(0.22, Math.max(1, y - deckYb), 0.22, bMat); hang.position.set(x, (y + deckYb) / 2, dz); g.add(hang);
      }
    }
    group.add(g); return g;
  })();

  /* ---------- hills, Tokyo landmarks, sky koi ---------- */
  const hills = new THREE.Group(); group.add(hills);
  const hillMat = new THREE.MeshBasicMaterial({ color: city.id === 'tokyo' ? 0x241c40 : 0x4a3840, fog: true });
  for (const [x, z, r, h, sx] of [[-760, -2650, 460, 300, 1.8], [-1250, -2750, 520, 390, 1.6], [-260, -3050, 420, 260, 2.2], [280, -2900, 380, 240, 1.8]]) {
    const hill = new THREE.Mesh(new THREE.ConeGeometry(r, h, 9, 1), hillMat); hill.position.set(x, h / 2 - 8, z); hill.scale.x = sx; hills.add(hill);
  }
  if (city.id === 'tokyo') {
    // Tokyo Tower silhouette
    const tw = new THREE.Group(); tw.position.set(110, 0, -1080); group.add(tw);
    const red = new THREE.MeshStandardMaterial({ color: 0xd8442c, roughness: 0.5, metalness: 0.3, emissive: 0x4a1008, emissiveIntensity: 0.6 });
    const wht = new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.5, metalness: 0.3 });
    for (let i = 0; i < 4; i++) { const seg = new THREE.Mesh(new THREE.CylinderGeometry(9.5 - i * 2.2, 11.5 - i * 2.2, 40, 4, 1, true), i % 2 ? wht : red); seg.position.y = 20 + i * 40; seg.rotation.y = Math.PI / 4; tw.add(seg); }
    const deck1 = box(17, 5, 17, wht); deck1.position.y = 78; tw.add(deck1);
    const deck2 = box(10, 4, 10, wht); deck2.position.y = 132; tw.add(deck2);
    const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.7, 48, 6), red); ant.position.y = 186; tw.add(ant);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 0.2, 0.1), toneMapped: false })); tip.position.y = 211; tw.add(tip);
    // Ferris wheel on the promenade
    const fw = new THREE.Group(); fw.position.set(-78, 35, -1280); fw.rotation.y = 0.35; group.add(fw);
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.6, 2.4), toneMapped: false });
    const ring2Mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.4, 2.2, 2.6), toneMapped: false });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(28, 0.55, 8, 64), ringMat); fw.add(ring);
    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(23, 0.35, 6, 56), ring2Mat); fw.add(ring2);
    for (let k = 0; k < 16; k++) {
      const a = (k / 16) * TAU;
      const spoke = box(0.25, 27, 0.25, k % 2 ? ringMat : ring2Mat); spoke.position.set(Math.cos(a) * 13.5, Math.sin(a) * 13.5, 0); spoke.rotation.z = a + Math.PI / 2; fw.add(spoke);
      const pod = box(2.2, 1.8, 2.2, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.5, 0.8), toneMapped: false })); pod.position.set(Math.cos(a) * 28, Math.sin(a) * 28, 1.4); fw.add(pod);
    }
    for (const sx of [-1, 1]) { const leg = box(1.3, 40, 1.3, metalMat); leg.position.set(sx * 9, -17, 0); leg.rotation.z = sx * 0.25; fw.add(leg); }
    // sky koi: a drifting school of warm points above the expressway
    const N = 820, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const s = Math.pow(Math.random(), 0.9), z = 84 - s * 168, prof = Math.sin(Math.pow(1 - s, 0.72) * Math.PI * 0.5);
      const a = Math.random() * TAU, rad = 0.7 + Math.random() * 0.3, x = Math.cos(a) * (15 * prof + 1.2) * rad, y = Math.sin(a) * (11 * prof + 1) * rad;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
      const c = new THREE.Color().setHSL(0.03 + Math.random() * 0.07, 0.95, 0.55 + Math.random() * 0.12); col[i * 3] = c.r * 1.6; col[i * 3 + 1] = c.g * 1.5; col[i * 3 + 2] = c.b * 1.3;
    }
    const kg = new THREE.BufferGeometry(); kg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); kg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const km = new THREE.PointsMaterial({ size: 7.5, map: glowTexture(), vertexColors: true, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true, toneMapped: false, fog: false });
    const koi = new THREE.Points(kg, km); koi.frustumCulled = false; group.add(koi); cityState.skyKoi = koi;
  } else {
    // Alcatraz-like island silhouette and a few far downtown towers for the final bay shot
    for (const [x, z, r, h] of [[-520, -1640, 95, 26], [-600, -1700, 60, 18]]) { const isl = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7, 1), hillMat); isl.position.set(x, h / 2 - 4, z); hills.add(isl); }
  }

  /* ---------- street lamps, pools, wires, rails, gantries ---------- */
  const lampPositions = [];
  for (let s = WORLD_START + 12; s < WORLD_END - 20; s += 27) for (const side of [-1, 1]) {
    if (s > GAP_START - 14 && s < GAP_END + 8) continue;
    if (s > TUNNEL_S - 8) continue;
    lampPositions.push({ s, side });
  }
  const poleGeo = new THREE.CylinderGeometry(0.1, 0.16, 8.2, 8); poleGeo.translate(0, 4.1, 0);
  const armGeo = new THREE.BoxGeometry(2.6, 0.1, 0.1); armGeo.translate(-1.25, 8.1, 0);
  const headGeo = new THREE.BoxGeometry(0.9, 0.12, 0.34);
  const poles = new THREE.InstancedMesh(poleGeo, metalMat, lampPositions.length);
  const arms = new THREE.InstancedMesh(armGeo, metalMat, lampPositions.length);
  const lampColor = city.id === 'tokyo' ? new THREE.Color(0.7, 1.75, 2.5) : new THREE.Color(2.7, 1.85, 0.95);
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshBasicMaterial({ color: lampColor.clone().multiplyScalar(1.0), toneMapped: false }), lampPositions.length);
  refs.lampMats.push({ mat: heads.material, base: lampColor.clone().multiplyScalar(1.3) });
  lampPositions.forEach((o, i) => {
    const x = roadX(o.s) + o.side * (ROAD_HALF + 3.1), y = roadBaseY(o.s) + 0.16, yaw = roadYaw(o.s) + (o.side > 0 ? 0 : Math.PI);
    _dummy.position.set(x, y, -o.s); _dummy.rotation.set(0, yaw, 0); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); poles.setMatrixAt(i, _dummy.matrix); arms.setMatrixAt(i, _dummy.matrix);
    _dummy.position.set(x + Math.cos(yaw) * 2.52, y + 8.05, -o.s - Math.sin(yaw) * 2.52); _dummy.rotation.set(0, yaw, 0); _dummy.updateMatrix(); heads.setMatrixAt(i, _dummy.matrix);
  });
  group.add(poles, arms, heads);
  // light pools on the road
  const poolGeo = new THREE.PlaneGeometry(13, 22); poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTexture(), color: city.id === 'tokyo' ? 0x54c8ff : 0xffb668, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  refs.poolMats.push({ mat: poolMat, base: 0.16 });
  const poolDefs2 = lampPositions.filter(o => o.s < 1310);
  const pools = new THREE.InstancedMesh(poolGeo, poolMat, poolDefs2.length);
  poolDefs2.forEach((o, i) => {
    _dummy.position.set(roadX(o.s) + o.side * 5.8, roadBaseY(o.s) + 0.065, -o.s); _dummy.rotation.set(0, roadYaw(o.s), 0); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); pools.setMatrixAt(i, _dummy.matrix);
  });
  group.add(pools);

  /* ---------- volumetric light: lamp shafts + low bay mist ---------- */
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: lampColor.clone().multiplyScalar(0.2) }, uOpacity: { value: 0 }, uTime: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vWorldPos; varying vec3 vNormal; varying vec2 vUv;
      void main(){
        vUv = uv;
        vec4 wp = vec4(position, 1.0);
        vec3 n = normal;
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          n = mat3(instanceMatrix) * n;
        #endif
        wp = modelMatrix * wp;
        vWorldPos = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * n);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOpacity, uTime;
      varying vec3 vWorldPos; varying vec3 vNormal; varying vec2 vUv;
      float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y); }
      void main(){
        vec3 V = normalize(cameraPosition - vWorldPos);
        // soft cone silhouette: bright where the cone shell turns away from the eye, faded at the rim
        float rim = 1.0 - abs(dot(normalize(vNormal), V));
        float core = pow(clamp(rim, 0.0, 1.0), 1.35);
        // fade at the ground and just below the lamp head so no hard cap shows
        float fall = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
        // drifting rain mist streaks inside the beam
        float mist = 0.62 + 0.62 * vnoise(vec2(vWorldPos.x * 0.06 + vWorldPos.z * 0.045, vWorldPos.y * 0.16 - uTime * 0.42));
        float a = core * fall * mist * uOpacity;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor * a, 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const shaftGeo = new THREE.ConeGeometry(5.6, 8.4, 18, 1, true);
  const shafts = new THREE.InstancedMesh(shaftGeo, shaftMat, lampPositions.length);
  lampPositions.forEach((o, i) => {
    const x = roadX(o.s) + o.side * (ROAD_HALF + 3.1), y = roadBaseY(o.s) + 0.16, yaw = roadYaw(o.s) + (o.side > 0 ? 0 : Math.PI);
    // cone apex sits at the lamp head, mouth reaches the road
    _dummy.position.set(x + Math.cos(yaw) * 2.52, y + 8.0 - 4.2, -o.s - Math.sin(yaw) * 2.52);
    _dummy.rotation.set(0, yaw, 0); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); shafts.setMatrixAt(i, _dummy.matrix);
  });
  shafts.frustumCulled = false; shafts.renderOrder = 5; group.add(shafts);

  // low mist banks drifting across the bay (kept to the water side so the road stays clear)
  const mistMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0x8fa6c4) }, uOpacity: { value: 0 }, uTime: { value: 0 } },
    vertexShader: /* glsl */`
      varying vec3 vWorldPos; varying vec2 vUv;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOpacity, uTime;
      varying vec3 vWorldPos; varying vec2 vUv;
      float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y); }
      float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(5.7, 9.1); a *= 0.5; } return s; }
      void main(){
        vec2 p = vWorldPos.xz * 0.0019;
        float n = fbm(p + vec2(uTime * 0.011, uTime * 0.006));
        float n2 = fbm(p * 2.3 - vec2(uTime * 0.017, uTime * 0.004));
        float m = smoothstep(0.42, 0.78, n * 0.7 + n2 * 0.42);
        float edge = smoothstep(0.0, 0.3, vUv.x) * smoothstep(1.0, 0.7, vUv.x) * smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
        gl_FragColor = vec4(uColor * (m * edge * uOpacity), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  for (const d of [
    { y: -0.9, x: -880, z: -1520, w: 1600, h: 1250 },
    { y: 1.5, x: -820, z: -1470, w: 1350, h: 1000 },
    { y: 2.6, x: -760, z: -1520, w: 1100, h: 900 },
  ]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(d.w, d.h), mistMat);
    m.rotation.x = -Math.PI / 2; m.position.set(d.x, d.y, d.z); m.renderOrder = 4; m.frustumCulled = false; group.add(m);
  }

  if (city.rail) {
    const railMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.24, metalness: 0.95, envMapIntensity: 1.5 });
    for (const off of [-0.72, 0.72]) {
      addRibbon(railMat, WORLD_START, RAMP_START - 2, -4.85 + off - 0.045, -4.85 + off + 0.045, 0.042, 6);
    }
    // overhead span wire + hangers along the cable car lane
    const pts = []; for (let s = WORLD_START; s < RAMP_START - 20; s += 12) pts.push(new THREE.Vector3(roadX(s) - 4.85, roadBaseY(s) + 7.0, -s));
    const wire = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x1a1c20 }));
    group.add(wire);
    for (let s = WORLD_START + 30; s < RAMP_START - 40; s += 54) {
      const g = new THREE.Group(); g.position.set(roadX(s) - 4.85, roadBaseY(s), -s); g.rotation.y = roadYaw(s); group.add(g);
      const post = box(0.14, 7.4, 0.14, metalMat); post.position.set(-6.4, 3.7, 0); g.add(post);
      const arm = box(6.6, 0.1, 0.1, metalMat); arm.position.set(-3.2, 7.0, 0); g.add(arm);
      const drop = box(0.04, 0.9, 0.04, metalMat); drop.position.set(0, 6.55, 0); g.add(drop);
    }
  }

  // overhead directional gantries
  const gantryDefs = city.id === 'tokyo'
    ? [[150, 'SHUTO EXPWY', 'BAYSHORE →'], [520, 'TOKYO BAY', 'RAINBOW BRIDGE'], [1180, '湾岸線', 'BAY TUNNEL 4 KM']]
    : [[150, 'EMBARCADERO', 'BAY BRIDGE →'], [520, 'FERRY TERMINAL', 'PIER 39 · AQUATIC PARK'], [1180, 'BAY TUNNEL', 'EASTBOUND · KEEP RIGHT']];
  gantryDefs.forEach(([s, title, sub], gi) => {
    const cx = roadX(s), y = roadBaseY(s), yaw = roadYaw(s);
    const g = new THREE.Group(); g.position.set(cx, y, -s); g.rotation.y = yaw; group.add(g);
    for (const side of [-1, 1]) { const post = box(0.34, 7.6, 0.34, metalMat); post.position.set(side * (ROAD_HALF + 1.2), 3.8, 0); g.add(post); }
    const beam = box(ROAD_HALF * 2 + 3.2, 0.34, 0.42, metalMat); beam.position.set(0, 7.55, 0); g.add(beam);
    const tex = textPlateTexture(title, '#eef3f7', city.id === 'tokyo' ? '#0b3b2e' : '#0b4a36', sub);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9.4, 2.35), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.2, emissive: 0x223322, emissiveIntensity: 0.25, side: THREE.DoubleSide }));
    sign.position.set(gi === 1 ? 2.6 : -1.8, 6.25, 0.24); g.add(sign);
  });

  /* ---------- far skyline fillers behind tunnel/bay ---------- */
  {
    const fillerMats = [city.buildingStyles[0], city.buildingStyles[1], city.buildingStyles[4]].map(st => {
      const asset = facadeAssets(st), map = asset.map.clone(); map.repeat.set(2.4, 8); map.needsUpdate = true;
      const emi = asset.emissive.clone(); emi.repeat.copy(map.repeat); emi.needsUpdate = true;
      const mat = new THREE.MeshStandardMaterial({ map, emissiveMap: emi, emissive: 0xffe6c8, emissiveIntensity: 0.7, roughness: 0.5, metalness: 0.3 });
      refs.buildingMats.push({ mat, base: 0.7 }); return mat;
    });
    // distant cluster straight ahead and to the land side, kept clear of the road corridor
    for (let i = 0; i < 26; i++) {
      const x = rr(42, 330), z = -rr(1660, 2250), w = rr(26, 54), h = rr(65, 190);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w * rr(0.8, 1.3)), fillerMats[i % fillerMats.length]); m.position.set(x, h / 2, z); m.rotation.y = rr(-0.3, 0.3); group.add(m);
    }
    for (let i = 0; i < 14; i++) {
      const x = -rr(130, 360), z = -rr(1800, 2300), w = rr(26, 56), h = rr(55, 140);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), fillerMats[i % fillerMats.length]); m.position.set(x, h / 2, z); group.add(m);
    }
    for (let i = 0; i < 8; i++) { // skyline behind the start
      const x = rr(40, 170), z = rr(360, 520), w = rr(28, 50), h = rr(60, 140);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), fillerMats[i % fillerMats.length]); m.position.set(x, h / 2, z); group.add(m);
    }
  }

  /* ---------- palms / street trees (instanced) ---------- */
  {
    const treeS = [];
    for (let s = 1080; s < 1620; s += 24) if (s < TUNNEL_S - 12) { treeS.push({ s, lat: -ROAD_HALF - 3.4, palm: true }); if (city.id === 'tokyo') treeS.push({ s: s + 10, lat: ROAD_HALF + 3.6, palm: false }); }
    if (city.id === 'tokyo') for (let s = -100; s < 1040; s += 44) treeS.push({ s, lat: ROAD_HALF + 3.8, palm: false });
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.3, 7.0, 7); trunkGeo.translate(0, 3.5, 0);
    const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x5b4636, roughness: 0.9 }), treeS.length);
    const palmCrownGeo = new THREE.SphereGeometry(1, 7, 5); palmCrownGeo.scale(3.3, 0.75, 3.3);
    const leafMat = new THREE.MeshStandardMaterial({ color: city.id === 'tokyo' ? 0x2f7a55 : 0x3e7340, roughness: 0.85, flatShading: true });
    const sakuraMat = new THREE.MeshStandardMaterial({ color: 0xff79b4, roughness: 0.85, flatShading: true, emissive: 0x5c1838, emissiveIntensity: 0.7 });
    const crowns = new THREE.InstancedMesh(palmCrownGeo, leafMat, treeS.length);
    const crowns2 = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(2.3, 1), city.id === 'tokyo' ? sakuraMat : leafMat, treeS.length);
    let c2 = 0;
    treeS.forEach((o, i) => {
      const x = roadX(o.s) + o.lat, y = roadBaseY(o.s) + 0.16, z = -o.s;
      _dummy.position.set(x, y, z); _dummy.rotation.set(0, (i * 1.7) % TAU, 0); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); trunks.setMatrixAt(i, _dummy.matrix);
      if (o.palm) { _dummy.position.set(x, y + 7.2, z); _dummy.rotation.set(0.08 * Math.sin(i), i * 0.7, 0.08 * Math.cos(i)); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); crowns.setMatrixAt(i, _dummy.matrix); crowns2.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); }
      else { _dummy.position.set(x, y + 7.0, z); _dummy.rotation.set(0, i, 0); _dummy.scale.set(1, 1, 1); _dummy.updateMatrix(); crowns2.setMatrixAt(c2++, _dummy.matrix); crowns.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0)); }
    });
    trunks.count = treeS.length; crowns.count = treeS.length; crowns2.count = c2; group.add(trunks, crowns, crowns2);
  }

  /* ---------- waterfront buildings: pier arches + ferry clock tower (SF) / neon pier (Tokyo) ---------- */
  {
    const sF = 1288, cxF = roadX(sF) - 42, zF = -sF, yF = 0.4;
    const pierMat = new THREE.MeshStandardMaterial({ color: city.id === 'tokyo' ? 0x2d3440 : 0xcfc5b2, roughness: 0.74, metalness: 0.05, envMapIntensity: 0.8 });
    const archTex = canvasTexture(512, 256, (g, w, h) => {
      g.fillStyle = city.id === 'tokyo' ? '#3a4350' : '#cfc5b2'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#121a22'; for (let k = 0; k < 5; k++) { const x = k * 102 + 14, ww = 76; g.fillRect(x, 96, ww, 150); g.beginPath(); g.arc(x + ww / 2, 96, ww / 2, Math.PI, 0); g.fill(); g.fillStyle = k % 2 ? '#ffcf85' : '#ffe0a4'; g.fillRect(x + 12, 108, ww - 24, 60); g.fillStyle = '#121a22'; }
      g.fillStyle = 'rgba(20,18,16,.35)'; for (let y = 0; y < h; y += 14) g.fillRect(0, y, w, 2);
    }, { wrap: true });
    const archMat = new THREE.MeshStandardMaterial({ map: archTex, emissiveMap: archTex, emissive: 0xffe8c8, emissiveIntensity: 0.42, roughness: 0.7 }); refs.buildingMats.push({ mat: archMat, base: 0.55 });
    const pier = new THREE.Mesh(new THREE.BoxGeometry(26, 12, 92), pierMat); pier.position.set(cxF, yF + 6, zF); group.add(pier);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(92, 11.5), archMat); face.position.set(cxF + 13.05, yF + 6, zF); face.rotation.y = Math.PI / 2; group.add(face);
    const shed = new THREE.Mesh(new THREE.CylinderGeometry(13.1, 13.1, 92, 12, 1, false, 0, Math.PI), roofMat); shed.rotation.z = Math.PI / 2; shed.rotation.y = Math.PI / 2; shed.scale.set(0.5, 1, 1); shed.position.set(cxF, yF + 12, zF); group.add(shed);
    // clock tower at the outer end of the pier
    const tw = new THREE.Group(); tw.position.set(cxF - 7, yF + 12, zF + 38); group.add(tw);
    const shaft = box(8.2, 24, 8.2, pierMat); shaft.position.y = 12; tw.add(shaft);
    const belfry = box(10, 5.4, 10, city.id === 'tokyo' ? metalMat : paleStoneMat); belfry.position.y = 26.4; tw.add(belfry);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(7.0, 8, 4), city.id === 'tokyo' ? darkConcrete : new THREE.MeshStandardMaterial({ color: 0x5b7a70, roughness: 0.6, metalness: 0.3 })); cap.position.y = 33.1; cap.rotation.y = Math.PI / 4; tw.add(cap);
    const clockTex = canvasTexture(256, 256, (g, w, h) => {
      g.fillStyle = '#f1e8d4'; g.beginPath(); g.arc(128, 128, 116, 0, TAU); g.fill(); g.strokeStyle = '#1c2026'; g.lineWidth = 10; g.stroke();
      g.fillStyle = '#1c2026'; for (let k = 0; k < 12; k++) { const a = k / 12 * TAU; g.fillRect(128 + Math.sin(a) * 92 - 4, 128 - Math.cos(a) * 92 - 12, 8, 24); }
      g.lineWidth = 9; g.strokeStyle = '#1c2026'; g.beginPath(); g.moveTo(128, 128); g.lineTo(128 + 50, 128 - 34); g.stroke(); g.beginPath(); g.moveTo(128, 128); g.lineTo(128 - 12, 128 - 78); g.stroke();
    });
    const clockMat = new THREE.MeshStandardMaterial({ map: clockTex, emissiveMap: clockTex, emissive: 0xfff0d0, emissiveIntensity: 0.9, roughness: 0.5 }); refs.buildingMats.push({ mat: clockMat, base: 0.8 });
    for (const [fx, fz, ry] of [[4.15, 0, Math.PI / 2], [-4.15, 0, -Math.PI / 2], [0, 4.15, 0], [0, -4.15, Math.PI]]) { const c = new THREE.Mesh(new THREE.CircleGeometry(2.6, 28), clockMat); c.position.set(fx, 26.2, fz); c.rotation.y = ry; tw.add(c); }
    // pilings in the water along the promenade
    const pilingMat = new THREE.MeshStandardMaterial({ color: 0x2b221d, roughness: 0.95 });
    for (let s = 1040; s < 1560; s += 16) for (let k = 0; k < 3; k++) { const cx = roadX(s) - 20.6 - k * 1.6, h = 3.2 + ((s + k * 7) % 3) * 0.5; const p = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, h + 1.8, 7), pilingMat); p.position.set(cx, -1.8 + (h + 1.8) / 2, -s); group.add(p); }
  }

  /* ============================================================
     SKY, SUN, FOG, UPDATE
     ============================================================ */
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSun: { value: new THREE.Color() },
      uCloudA: { value: new THREE.Color() }, uCloudB: { value: new THREE.Color() }, uSunDir: { value: new THREE.Vector3(0, 0.2, -1) },
      uNight: { value: night0 }, uTime: { value: 0 }, uStorm: { value: 0.7 },
    },
    vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(5200, 40, 20), skyMat); sky.renderOrder = -10; sky.frustumCulled = false; scene.add(sky);

  const hemi = new THREE.HemisphereLight(0x9fb6e0, 0x2a2320, 1.0); scene.add(hemi);
  const sunLight = new THREE.DirectionalLight(0xffc27d, 2.6);
  sunLight.castShadow = true; sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 1; sunLight.shadow.camera.far = 520; sunLight.shadow.camera.left = -75; sunLight.shadow.camera.right = 75; sunLight.shadow.camera.top = 75; sunLight.shadow.camera.bottom = -75;
  sunLight.shadow.bias = -0.0005; sunLight.shadow.normalBias = 0.05;
  scene.add(sunLight); scene.add(sunLight.target);
  scene.fog = new THREE.FogExp2(0x0a1020, 0.0004);

  // night palette colors (parsed once)
  const pal = city.sky;
  const C = (h) => new THREE.Color(h);
  const nightCols = {
    top: C(pal.topNight), horizon: C(pal.horizonNight), sun: C(pal.sunNight), cloudA: C(pal.cloudNight), cloudB: C(pal.cloudNight).multiplyScalar(0.55),
    fog: C(pal.fogNight), hemiSky: C(pal.hemiSkyNight), hemiGround: C(pal.hemiGroundNight), waterDeep: C(pal.waterNight), waterShallow: C(pal.waterNight).multiplyScalar(1.7),
  };
  const dayCols = {
    top: C(pal.topDay), horizon: C(pal.horizonDay), sun: C(pal.sunDay), cloudA: C(pal.cloudDay), cloudB: C(pal.cloudDay).multiplyScalar(0.38),
    fog: C(pal.fogDay), hemiSky: C(pal.hemiSkyDay), hemiGround: C(pal.hemiGroundDay), waterDeep: C(pal.waterDay).multiplyScalar(0.55), waterShallow: C(pal.waterDay),
  };
  const tmp = new THREE.Color();
  let curTOD = -1, exposure = 1, sunDir = new THREE.Vector3(-0.4, 0.25, -0.85).normalize();
  refs.heroGlassMat = heroGlassMat; refs.darkGlassMat = darkGlassMat;

  function updateTOD(mix) {
    mix = clamp(mix, 0, 1); const night = 1 - mix, dm = smooth(0.06, 0.86, mix);
    curTOD = mix;
    skyMat.uniforms.uTop.value.copy(nightCols.top).lerp(dayCols.top, dm);
    skyMat.uniforms.uHorizon.value.copy(nightCols.horizon).lerp(dayCols.horizon, smooth(0.02, 0.8, mix));
    skyMat.uniforms.uSun.value.copy(nightCols.sun).lerp(dayCols.sun, smooth(0.1, 0.8, mix));
    skyMat.uniforms.uCloudA.value.copy(nightCols.cloudA).lerp(dayCols.cloudA, dm);
    skyMat.uniforms.uCloudB.value.copy(nightCols.cloudB).lerp(dayCols.cloudB, dm);
    skyMat.uniforms.uNight.value = night;
    // low warm sun near the horizon, climbing through the day; moon when night
    const elev = 0.065 + 0.34 * mix, az = city.id === 'tokyo' ? -0.62 : -0.46, a = city.id === 'tokyo' ? 0.82 : 0.98;
    sunDir.set(Math.sin(az) * Math.cos(elev) * a, Math.sin(elev), -Math.cos(az) * Math.cos(elev) * a).normalize();
    skyMat.uniforms.uSunDir.value.copy(sunDir);
    sunLight.color.copy(nightCols.sun).lerp(dayCols.sun, smooth(0.12, 0.8, mix));
    sunLight.intensity = lerp(pal.sunI[1], pal.sunI[0], smooth(0.08, 0.85, mix));
    hemi.color.copy(nightCols.hemiSky).lerp(dayCols.hemiSky, smooth(0.05, 0.9, mix));
    hemi.groundColor.copy(nightCols.hemiGround).lerp(dayCols.hemiGround, smooth(0.05, 0.9, mix));
    hemi.intensity = lerp(pal.hemiI[1], pal.hemiI[0], smooth(0.08, 0.85, mix));
    scene.fog.color.copy(nightCols.fog).lerp(dayCols.fog, smooth(0.08, 0.85, mix));
    scene.fog.density = lerp(0.00058, 0.00033, dm);
    exposure = lerp(pal.exposureNight, pal.exposureDay, smooth(0.08, 0.85, mix));
    // road reflection uniforms
    reflMat.uniforms.uNight.value = night; reflMat.uniforms.uFogColor.value.copy(scene.fog.color); reflMat.uniforms.uFogDensity.value = scene.fog.density;
    reflMat.uniforms.uAsphalt.value.set(city.id === 'tokyo' ? 0x0d111c : 0x13161d).multiplyScalar(lerp(0.78, 1.0, dm));
    // water
    const wu = waterMat.uniforms; wu.uNight.value = night; wu.uSunDir.value.copy(sunDir);
    wu.uDeep.value.copy(nightCols.waterDeep).lerp(dayCols.waterDeep, dm); wu.uShallow.value.copy(nightCols.waterShallow).lerp(dayCols.waterShallow, dm);
    wu.uHorizon.value.copy(scene.fog.color); wu.uSun.value.copy(skyMat.uniforms.uSun.value);
    // buildings: windows light up at night, glass reflects sky in the day
    for (const b of refs.buildingMats) {
      if (b.store) b.mat.emissiveIntensity = lerp(0.4, 1.35, night);
      else b.mat.emissiveIntensity = b.base * lerp(0.2, 1.75, Math.pow(night, 0.8));
    }
    // signs and neon
    for (const s of refs.signMats) {
      if (s.base) { const k = lerp(0.5, 1.45, smooth(0.05, 0.65, night)); s.mat.color.copy(s.base).multiplyScalar(k); }
    }
    for (const l of refs.lampMats) { const k = l.tunnel ? 1.0 : lerp(0.35, 1.35, smooth(0.08, 0.8, night)); l.mat.color.copy(l.base).multiplyScalar(k); }
    for (const p of refs.poolMats) { p.mat.opacity = p.base * lerp(0.1, 1.0, smooth(0.08, 0.72, night)); }
    for (const p of refs.tunnelPools) p.opacity = 0.5;
    // volumetric lamp shafts and bay mist: strong at night, faint in daylight
    const shaftK = smooth(0.1, 0.8, night);
    shaftMat.uniforms.uOpacity.value = lerp(0.02, 0.17, shaftK) * (city.id === 'tokyo' ? 1.0 : 1.05);
    shaftMat.uniforms.uColor.value.copy(lampColor).multiplyScalar(lerp(0.08, 0.18, shaftK));
    mistMat.uniforms.uOpacity.value = lerp(0.045, 0.13, night) * (city.id === 'tokyo' ? 1.1 : 0.9);
    mistMat.uniforms.uColor.value.copy(scene.fog.color).lerp(tmp.set(city.id === 'tokyo' ? 0x9a8fd0 : 0xb9c4d6), 0.3 + 0.25 * night);
    heroGlassMat.opacity = lerp(0.68, 0.46, night); heroGlassMat.color.copy(tmp.set(city.id === 'tokyo' ? 0xffb1d8 : 0x9fd2db)).lerp(tmp.clone().set(0x1b2c44), night * 0.65);
    heroGlassMat.emissive = heroGlassMat.emissive || new THREE.Color(); heroGlassMat.emissive.setRGB(0.05 * night, 0.07 * night, 0.12 * night);
    // distant landmarks
    hillMat.color.set(city.id === 'tokyo' ? 0x241c40 : 0x4a3840).lerp(tmp.set(city.id === 'tokyo' ? 0x6a557f : 0x8a6c66), dm * 0.65);
    if (cityState.skyKoi) cityState.skyKoi.material.opacity = lerp(0.9, 0.3, dm);
    return exposure;
  }
  updateTOD(1 - city.filmDay[0]);

  /* ---------- sky koi / boat / traffic / collapse animation ---------- */
  function updateEnvironment(dt, time, camera) {
    sky.position.copy(camera.position);
    skyMat.uniforms.uTime.value = time;
    waterMat.uniforms.uTime.value = time;
    reflMat.uniforms.uTime.value = time;
    shaftMat.uniforms.uTime.value = time;
    mistMat.uniforms.uTime.value = time;
    // boats sail slowly along the bay
    for (const b of cityState.boats) {
      const d = b.userData; d.z += d.dir * d.speed * dt * 0.25;
      if (d.z > -1180) d.z = -1580; if (d.z < -1800) d.z = -1240;
      b.position.set(d.x + Math.sin(time * 0.05 + d.z) * 12, Math.sin(time * 0.9 + d.x) * 0.18, d.z); b.rotation.y = d.dir > 0 ? 0 : Math.PI; b.rotation.z = Math.sin(time * 0.8 + d.x) * 0.025;
    }
    if (cityState.skyKoi) {
      const g = cityState.skyKoi; const a = time * 0.04 + 2.0;
      g.position.set(Math.cos(a) * 560 + 40, 150 + Math.sin(a * 2) * 14, Math.sin(a) * 620 - 260);
      g.rotation.set(-0.08 + Math.sin(a * 1.3) * 0.08, Math.atan2(-Math.sin(a), Math.cos(a)) + 0.4, Math.sin(a * 0.9) * 0.18, 'YXZ'); g.scale.setScalar(1.05);
    }
    // hold the sun shadow frustum around the car
    if (camera) {
      const fx = camera.userData.shadowFocus || _v1.set(0, 0, 0);
      sunLight.target.position.copy(fx); sunLight.position.copy(fx).addScaledVector(sunDir, 190);
      sunLight.target.updateMatrixWorld();
    }
  }

  function updateTraffic(simTime) {
    for (const t of cityState.traffic) {
      const sRaw = t.baseS + t.dir * t.speed * simTime;
      const s = ((sRaw - MIN_S) % SPAN_S + SPAN_S) % SPAN_S + MIN_S;
      const yaw = roadYaw(s) + (t.dir > 0 ? 0 : Math.PI);
      const y = roadBaseY(s);
      const hidden = (s > GAP_START - 26 && s < GAP_END + 24) || s > TUNNEL_S - 22;
      t.group.visible = !hidden;
      t.group.position.set(roadX(s) + t.lane, y + (t.kind === 'cable' ? 0 : 0.0), -s);
      t.group.rotation.order = 'YXZ'; t.group.rotation.set(0, yaw, 0);
    }
  }

  function applyCollapse(t, driveMode = false) {
    // cracks
    for (const c of cityState.cracks) {
      if (driveMode || t < c.t0) { c.mesh.visible = false; continue; }
      const k = clamp((t - c.t0) / c.dur, 0, 1);
      c.mesh.visible = true; c.mesh.material.opacity = 0.92;
      c.mesh.scale.set(0.6 + 0.65 * smooth(0, 0.45, k), 1, 0.03 + 0.97 * smooth(0, 1, k));
    }
    // slabs and dark voids
    for (const sl of cityState.slabs) {
      if (driveMode || t < sl.t0) {
        sl.pivot.rotation.set(0, roadYaw(sl.sMid), 0); sl.pivot.position.y = sl.baseY + 0.075; sl.holeMat.opacity = 0; sl.pivot.visible = false; continue;
      }
      sl.pivot.visible = true;
      const a = smooth(sl.t0, sl.t0 + 0.9, t), fallT = Math.max(0, t - sl.t0 - 0.58);
      const drop = 0.5 * 9.8 * fallT * fallT * 0.21;
      sl.pivot.rotation.set(sl.side * -0.14 * a, roadYaw(sl.sMid) + fallT * 0.04 * sl.side, sl.side * sl.tilt * a + fallT * 0.06);
      sl.pivot.position.y = sl.baseY + 0.075 - drop;
      sl.holeMat.opacity = smooth(sl.t0 + 0.18, sl.t0 + 0.85, t) * 0.97;
    }
    // skywalk: free support tears away, deck rotates about surviving support, bays detach in stages
    const sk = skywalk, tS = EVENTS.skywalk;
    if (driveMode || t < tS) {
      sk.pivot.rotation.set(0, 0, 0); sk.pivot.position.set(sk.pivotX, sk.yDeck, -SKYWALK_S);
      sk.freeSup.rotation.set(0, 0, 0); sk.freeSup.position.set(sk.freeX, 0, -SKYWALK_S); sk.freeSup.visible = true;
      for (const b of sk.bays) { b.group.position.set(b.x, 0, 0); b.group.rotation.set(0, 0, 0); b.group.visible = true; b.detached = false; b.dy = 0; }
    } else {
      const k = t - tS;
      // support tears away first
      const supK = smooth(0, 0.42, k);
      sk.freeSup.rotation.z = 0.95 * supK + Math.max(0, k - 0.42) * 1.2; sk.freeSup.rotation.x = 0.5 * supK;
      sk.freeSup.position.set(sk.freeX + supK * 0.6, -2.8 * supK - 4.5 * Math.max(0, k - 0.42) ** 2, -SKYWALK_S + supK * 0.8);
      const rot = smooth(0.1, 1.55, k) * -1.05 + Math.max(0, k - 1.55) * -0.04;
      sk.pivot.rotation.z = rot; sk.pivot.rotation.x = Math.sin(k * 2.2) * 0.055 * smooth(0, 0.6, k);
      // the pivot end sags slightly on its support
      sk.pivot.position.y = sk.yDeck - 0.5 * smooth(0.55, 1.5, k);
      for (let i = 0; i < sk.bays.length; i++) {
        const b = sk.bays[i]; const far = i / sk.bays.length; // land-side bays detach first
        const detT = (1 - far) * 0.42 + 0.55 + (i % 3) * 0.07;
        if (k > detT) {
          if (!b.detached) { b.detached = true; b.vx = b.fallDir.x + (i - 5) * 0.25; b.vy = b.fallDir.y; b.vz = b.fallDir.z; b.spin = new THREE.Vector3((rng() - 0.5) * 3, (rng() - 0.5) * 2, (rng() - 0.5) * 4); }
          const dt = k - detT;
          // local bay coordinates relative to pivot; keep gravity in world (pivot is rotated)
          b.group.position.set(b.x + b.vx * dt * 0.55, -0.5 * 9.8 * dt * dt + b.vy * dt * 0.2, b.vz * dt * 0.45);
          b.group.rotation.set(b.spin.x * dt, b.spin.y * dt, b.spin.z * dt);
          if (dt > 2.2) b.group.visible = false;
        } else { b.group.position.set(b.x, 0, 0); b.group.rotation.set(0, 0, 0); b.group.visible = true; }
      }
      // world-space scrape point at the free end of the deck
      const localEnd = new THREE.Vector3(sk.span, -0.3, 0); localEnd.applyAxisAngle(new THREE.Vector3(0, 0, 1), sk.pivot.rotation.z);
      sk.scrapPoint.set(sk.pivotX + localEnd.x, sk.pivot.position.y + localEnd.y, -SKYWALK_S);
    }
    // hero towers
    const tl = towerL, tR = towerR;
    for (const u of tl.units) {
      if (driveMode || t < EVENTS.leftTower) { u.group.position.set(0, u.baseY, 0); u.group.rotation.set(0, 0, 0); continue; }
      // lower floors buckle first; upper floors sink and lean into the street (-X)
      const pk = smooth(EVENTS.leftTower + u.level * 0.022, EVENTS.leftTower + 1.25 + u.level * 0.022, t);
      const late = Math.max(0, t - (EVENTS.leftTower + 1.0));
      const fall = late * 0.9;
      u.group.position.set(-pk * (1.2 + u.level * 0.13) - pk * late * 0.45 + Math.sin(u.level * 0.7) * pk * 0.45, u.baseY - pk * (0.35 + u.level * 0.1) - pk * fall * (0.35 + u.level * 0.012) - (u.level < 3 ? pk * 1.4 : 0), Math.sin(u.level * 0.5 + 1.2) * pk * 0.5);
      u.group.rotation.z = pk * (-0.035 - 0.006 * u.level - late * 0.0075) + Math.sin(u.level * 0.9) * pk * 0.018;
      u.group.rotation.x = pk * Math.sin(u.level * 0.8) * 0.03 + pk * late * 0.002 * (u.level % 3 - 1);
      u.group.rotation.y = pk * Math.sin(u.level * 1.3) * 0.035;
    }
    tl.crown.position.x = -smooth(EVENTS.leftTower + 0.3, EVENTS.leftTower + 2.0, t) * 2.0; tl.crown.position.y = tl.floors * tl.fh + 0.25 - smooth(EVENTS.leftTower + 0.3, EVENTS.leftTower + 2.2, t) * 2.5;
    for (const u of tR.units) {
      if (driveMode || t < EVENTS.rightTower) { u.group.position.set(0, u.baseY, 0); u.group.rotation.set(0, 0, 0); continue; }
      const k = t - EVENTS.rightTower;
      // glass sheds along a diagonal wave before the frame goes: each floor shifts late
      const late = smooth(0.55 + u.level * 0.028, 1.5 + u.level * 0.03, k);
      const fallK = Math.max(0, k - (1.0 + u.level * 0.02));
      u.group.position.set(late * (0.55 + u.level * 0.05) + late * fallK * 0.2, u.baseY - late * (0.15 + u.level * 0.04) - late * fallK * fallK * 0.1, Math.sin(u.level * 0.6) * late * 0.4);
      u.group.rotation.z = late * (0.012 + 0.0035 * u.level) + late * fallK * 0.003;
      u.group.rotation.x = late * Math.sin(u.level * 0.7) * 0.02;
      u.group.rotation.y = late * Math.sin(u.level * 0.5) * 0.022;
    }
    for (let c = 0; c < tR.cols.length; c++) {
      const g = tR.cols[c]; const k = driveMode || t < EVENTS.rightTower + 0.25 ? 0 : smooth(0.25, 1.2, t - EVENTS.rightTower);
      g.rotation.z = k * (0.07 + 0.035 * Math.sin(c * 1.9)); g.rotation.x = k * 0.03 * Math.cos(c * 1.3);
    }
    // crown cap follows the roof units
    if (driveMode || t < EVENTS.rightTower) { tR.cap.position.set(0, tR.floors * tR.fh + 4.5, 0); tR.spire.position.set(0, tR.floors * tR.fh + 21, 0); tR.capLight.position.set(0, tR.floors * tR.fh + 33.3, 0); }
    else { const k = smooth(0.6, 2.3, t - EVENTS.rightTower); tR.cap.position.set(k * 3.0, tR.floors * tR.fh + 4.5 - k * 4.2, 0); tR.cap.rotation.z = -k * 0.3; tR.spire.position.set(k * 4.5, tR.floors * tR.fh + 21 - k * 8, 0); tR.spire.rotation.z = -k * 0.42; tR.capLight.position.set(k * 5.6, tR.floors * tR.fh + 33.3 - k * 10, 0); }
    // fire lights
    const fireK = driveMode ? 0 : smooth(EVENTS.ignLeft, EVENTS.ignLeft + 0.7, t);
    const fireK2 = driveMode ? 0 : smooth(EVENTS.ignRight, EVENTS.ignRight + 0.8, t);
    emberLightL.intensity = fireK * (260 + Math.sin(t * 19) * 55 + Math.sin(t * 31.7) * 34);
    emberLightR.intensity = fireK2 * (170 + Math.sin(t * 23 + 1) * 42 + Math.sin(t * 37) * 24);
  }
  applyCollapse(-1, true);

  /* ---------- dispose ---------- */
  function dispose() {
    scene.remove(group); scene.remove(sky); scene.remove(hemi); scene.remove(sunLight); scene.remove(sunLight.target);
    if (reflector.getRenderTarget) reflector.getRenderTarget().dispose();
    group.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { const mats = Array.isArray(o.material) ? o.material : [o.material]; for (const m of mats) { for (const k of ['map', 'emissiveMap']) if (m[k] && m[k].isTexture) m[k].dispose(); m.dispose(); } }
    });
    sky.geometry.dispose(); sky.material.dispose();
  }

  return {
    city, group, sky, skyMat, sunLight, hemi, reflector, reflMat, waterMat, anchors, cityState, refs,
    get exposure() { return exposure; }, get sunDir() { return sunDir; },
    updateTOD, updateEnvironment, updateTraffic, applyCollapse, dispose,
    get counts() { return { firstRow, secondRow, traffic: cityState.traffic.length }; },
  };
}
