import * as THREE from 'three';
import { packVehicle } from './sceneBatches.js';
import { CAR_SPEC } from './config.js';
import { canvasTexture, TAU } from './util.js';

const STATIONS = {
  hyper: [
    [-2.38, 0.56, 0.30, 0.50], [-2.27, 0.78, 0.22, 0.56], [-1.88, 0.92, 0.18, 0.63], [-1.28, 0.97, 0.17, 0.68],
    [-0.70, 0.96, 0.17, 0.72], [0.00, 0.96, 0.18, 0.75], [0.72, 1.00, 0.19, 0.80], [1.34, 1.03, 0.21, 0.85],
    [1.94, 0.97, 0.27, 0.82], [2.28, 0.86, 0.31, 0.76], [2.38, 0.72, 0.35, 0.70],
  ],
  wing: [
    [-2.36, 0.60, 0.27, 0.48], [-2.24, 0.82, 0.20, 0.54], [-1.86, 0.96, 0.16, 0.62], [-1.28, 1.02, 0.15, 0.66],
    [-0.70, 1.0, 0.15, 0.70], [0.0, 1.0, 0.16, 0.73], [0.74, 1.04, 0.17, 0.79], [1.34, 1.06, 0.20, 0.84],
    [1.94, 1.0, 0.26, 0.82], [2.26, 0.88, 0.30, 0.77], [2.36, 0.74, 0.34, 0.72],
  ],
  muscle: [
    [-2.46, 0.72, 0.34, 0.64], [-2.32, 0.88, 0.27, 0.72], [-1.84, 0.96, 0.22, 0.82], [-1.22, 0.99, 0.21, 0.88],
    [-0.52, 0.98, 0.21, 0.89], [0.10, 0.98, 0.22, 0.88], [0.72, 1.01, 0.23, 0.89], [1.35, 1.03, 0.24, 0.92],
    [1.96, 0.99, 0.29, 0.89], [2.34, 0.92, 0.33, 0.84], [2.46, 0.80, 0.37, 0.78],
  ],
  ev: [
    [-2.38, 0.58, 0.30, 0.48], [-2.28, 0.80, 0.21, 0.53], [-1.88, 0.93, 0.17, 0.60], [-1.28, 0.98, 0.16, 0.65],
    [-0.70, 0.96, 0.16, 0.69], [0.00, 0.96, 0.17, 0.72], [0.72, 0.99, 0.18, 0.78], [1.34, 1.01, 0.20, 0.84],
    [1.94, 0.95, 0.26, 0.82], [2.28, 0.85, 0.31, 0.76], [2.38, 0.72, 0.35, 0.70],
  ],
};

const CANOPY = {
  hyper: [[-1.16, 0.26, 0.66], [-0.72, 0.46, 0.79], [-0.2, 0.56, 0.92], [0.24, 0.58, 0.96], [0.76, 0.52, 0.91], [1.2, 0.36, 0.82], [1.52, 0.16, 0.72]],
  wing: [[-1.08, 0.28, 0.64], [-0.66, 0.48, 0.77], [-0.16, 0.58, 0.90], [0.24, 0.60, 0.94], [0.74, 0.54, 0.89], [1.16, 0.38, 0.82], [1.46, 0.18, 0.74]],
  muscle: [[-0.95, 0.26, 0.78], [-0.58, 0.5, 0.88], [-0.12, 0.6, 0.99], [0.34, 0.62, 1.02], [0.84, 0.56, 0.97], [1.26, 0.42, 0.9], [1.58, 0.2, 0.82]],
  ev: [[-1.14, 0.24, 0.62], [-0.7, 0.44, 0.74], [-0.18, 0.56, 0.88], [0.3, 0.58, 0.94], [0.84, 0.5, 0.91], [1.28, 0.34, 0.84], [1.6, 0.14, 0.74]],
};

function superRing(hw, yc, hh, n, p) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU, cx = Math.cos(a), sy = Math.sin(a);
    pts.push([hw * Math.sign(cx) * Math.pow(Math.abs(cx), p), yc + hh * Math.sign(sy) * Math.pow(Math.abs(sy), p)]);
  }
  return pts;
}

function makeLoft(stations, n = 20, p = 0.62) {
  const pos = [], idx = [];
  for (const [z, hw, bot, top] of stations) {
    const yc = (bot + top) / 2, hh = (top - bot) / 2;
    for (const [x, y] of superRing(hw, yc, hh, n, p)) pos.push(x, y, z);
  }
  const m = stations.length;
  for (let i = 0; i < m - 1; i++) {
    for (let k = 0; k < n; k++) {
      const a = i * n + k, b = i * n + ((k + 1) % n), c = (i + 1) * n + k, d = (i + 1) * n + ((k + 1) % n);
      idx.push(a, b, c, b, d, c);
    }
  }
  // Split the painted edges from the end caps to avoid pinched reflections.
  for (const end of [0, m - 1]) {
    const [z, hw, bot, top] = stations[end];
    const ci = pos.length / 3; pos.push(0, (bot + top) / 2, z);
    const rim=pos.length/3;
    for(let k=0;k<n;k++){
      const i=(end*n+k)*3;pos.push(pos[i],pos[i+1],pos[i+2]);
      const a=rim+k,b=rim+(k+1)%n;
      if(end===0)idx.push(ci,b,a);else idx.push(ci,a,b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function makeCanopyLoft(stations, n = 16) {
  const pos = [], idx = [];
  for (const [z, hw, top] of stations) {
    const base = 0.62, yc = (base + top) / 2, hh = (top - base) / 2;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU, cx = Math.cos(a), sy = Math.sin(a);
      // flatter bottom, round top
      const y = yc + hh * Math.sign(sy) * Math.pow(Math.abs(sy), 0.72);
      pos.push(hw * Math.sign(cx) * Math.pow(Math.abs(cx), 0.72), y, z);
    }
  }
  const m = stations.length;
  for (let i = 0; i < m - 1; i++) for (let k = 0; k < n; k++) {
    const a = i * n + k, b = i * n + ((k + 1) % n), c = (i + 1) * n + k, d = (i + 1) * n + ((k + 1) % n);
    idx.push(a, b, c, b, d, c);
  }
  for (const end of [0, m - 1]) {
    const [z, hw, top] = stations[end]; const ci = pos.length / 3; pos.push(0, (0.62 + top) / 2, z);
    for (let k = 0; k < n; k++) { const a = end * n + k, b = end * n + ((k + 1) % n); if (end === 0) idx.push(ci, b, a); else idx.push(ci, a, b); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

let _carbonTex = null;
function carbonTexture() {
  if (_carbonTex) return _carbonTex;
  _carbonTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#0b0d10'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) {
      const on = ((x / 8 + y / 8) & 1) === 0;
      g.fillStyle = on ? 'rgba(70,78,86,.52)' : 'rgba(20,23,27,.6)';
      g.fillRect(x + 1, y + 1, 6, 6);
      g.fillStyle = on ? 'rgba(120,130,140,.26)' : 'rgba(55,60,66,.22)';
      g.fillRect(x + 1, y + 4, 6, 2);
    }
  }, { wrap: true, srgb: true, aniso: 8 });
  return _carbonTex;
}

function buildWheel(R, W, side, caliperMat, rimMat, tireMat, discMat) {
  const wheel = new THREE.Group();
  const tire = new THREE.Mesh(new THREE.CylinderGeometry(R, R, W, 40, 1), tireMat);
  tire.rotation.z = Math.PI / 2; wheel.add(tire);
  // shoulder rings and sidewall embossing
  for (const sx of [-1, 1]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(R * 0.965, 0.016, 8, 40), tireMat);
    ring.rotation.y = Math.PI / 2; ring.position.x = sx * W * 0.5; wheel.add(ring);
    const wall = new THREE.Mesh(new THREE.TorusGeometry(R * 0.77, 0.008, 6, 36), tireMat);
    wall.rotation.y = Math.PI / 2; wall.position.x = sx * (W * 0.5 + 0.002); wheel.add(wall);
  }
  // tread channels (circumferential rings)
  const treadMat=new THREE.MeshStandardMaterial({color:0x050607,roughness:.95});
  for (const gx of [-0.085, 0, 0.085]) {
    const groove = new THREE.Mesh(new THREE.TorusGeometry(R + 0.001, 0.007, 5, 44), treadMat);
    groove.rotation.y = Math.PI / 2; groove.position.x = gx; wheel.add(groove);
  }
  // rim barrel + outer lip
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.252, 0.252, W * 0.84, 32, 1, true), rimMat);
  barrel.rotation.z = Math.PI / 2; wheel.add(barrel);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.253, 0.018, 8, 36), rimMat);
  lip.rotation.y = Math.PI / 2; lip.position.x = side * W * 0.46; wheel.add(lip);
  const faceX = side * W * 0.39;
  const nSpokes = 10;
  for (let i = 0; i < nSpokes; i++) {
    const a = (i / nSpokes) * TAU;
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.225, 0.026), rimMat);
    spoke.position.set(faceX, Math.cos(a) * 0.118, Math.sin(a) * 0.118);
    spoke.rotation.x = a; wheel.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.075, 0.09, 16), rimMat);
  hub.rotation.z = Math.PI / 2; hub.position.x = faceX + side * 0.025; wheel.add(hub);
  // valve stem on the rim
  const valve = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.055, 8), new THREE.MeshStandardMaterial({ color: 0x181a1e, metalness: 0.8, roughness: 0.3 }));
  valve.position.set(faceX + side * 0.015, 0.16, 0.12); valve.rotation.z = 0.35; wheel.add(valve);
  // ventilated brake disc spins with the wheel
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.028, 32), discMat);
  disc.rotation.z = Math.PI / 2; disc.position.x = side * W * 0.08; wheel.add(disc);
  const hat = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.06, 20), rimMat);
  hat.rotation.z = Math.PI / 2; hat.position.x = side * W * 0.12; wheel.add(hat);
  return wheel;
}

// Sky, building silhouettes and strip lights fill reflections outside the
// camera. Three prefilters the panorama for the paint, glass and metal lobes.
function skyline(){
  const map=canvasTexture(512,256,(ctx,w,h)=>{
    const sky=ctx.createLinearGradient(0,0,0,h);
    for(const [p,c] of [[0,'#485780'],[.35,'#abbfde'],[.49,'#fbe4c4'],[.6,'#242938'],[1,'#080910']])sky.addColorStop(p,c);
    ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);
    for(let x=0,i=0;x<w;i++){
      let b=12+(i*13)%22,top=36+(i*17)%67;
      if(i%5!==0){
        ctx.fillStyle=['#172437','#26304b','#141a2d'][i%3];ctx.fillRect(x,top,b,145-top);
        ctx.fillStyle=i%2?'#abdeff':'#fff5eb';ctx.fillRect(x+b-3,top,2,131-top);
        ctx.fillStyle=['#929db0','#fcc999','#aabdce','#6a8dc4'][i%4];
        for(let y=top+4;y<127;y+=5) if((y+i)%3===0)ctx.fillRect(x+2,y,b-7,2);
        ctx.fillStyle=i%3===1?'#e56197':'#70d9ff';ctx.fillRect(x+1,122,b-6,4);
      }
      x+=b+1;
    }
  });
  map.mapping=THREE.EquirectangularReflectionMapping;
  return map;
}

export function buildCar(def, paintHex) {
  const root = new THREE.Group();
  const body = new THREE.Group(); body.position.y = 0.02; root.add(body);
  const style = def.style;
  const R = CAR_SPEC.wheelR, W = CAR_SPEC.wheelW;
  const length = def.length || 4.76, width = def.width || 2.0;
  const scl = length / (STATIONS[style].at(-1)[0]-STATIONS[style][0][0]);

  const paint = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(paintHex), metalness: 0.57, roughness: 0.19, clearcoat: 1.0, clearcoatRoughness: 0.045,
    envMapIntensity: 1.45,
  });
  const carbon = new THREE.MeshStandardMaterial({ color: 0xffffff, map: carbonTexture(), metalness: 0.45, roughness: 0.34, envMapIntensity: 1.1 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x05080e, metalness: 0.35, roughness: 0.035, clearcoat: 1.0, clearcoatRoughness: 0.02, envMapIntensity: 2.0, transparent: true, opacity: 0.95 });
  const black = new THREE.MeshStandardMaterial({ color: 0x0a0c0f, metalness: 0.35, roughness: 0.5 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, metalness: 0.0, roughness: 0.86 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc6ccd4, metalness: 1.0, roughness: 0.16, envMapIntensity: 1.6 });
  const rimMat = new THREE.MeshStandardMaterial({ color: style === 'muscle' ? 0x9a9fa6 : 0x22262d, metalness: 0.92, roughness: 0.22, envMapIntensity: 1.5 });
  const sky=skyline();
  for(const mat of [glass,paint,chrome,rimMat])mat.envMap=sky;
  // The HDR alpha channel stores material tags until the composite pass.
  paint.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',
      '#include <opaque_fragment>\n gl_FragColor.a=.56;');
  };
  const tireMat = rubber;
  const discMat = new THREE.MeshStandardMaterial({ color: 0x80858d, metalness: 0.95, roughness: 0.32 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(def.accent), metalness: 0.6, roughness: 0.28, emissive: new THREE.Color(def.accent).multiplyScalar(0.15), envMapIntensity: 1.3 });
  const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 2.4, 2.7), toneMapped: false });
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.85, 0.045, 0.035), toneMapped: false });
  const accentMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(def.accent).multiplyScalar(1.9), toneMapped: false });

  const add = (mesh, x, y, z, rx = 0, ry = 0, rz = 0, parent = body) => { mesh.position.set(x, y, z); mesh.rotation.set(rx, ry, rz); parent.add(mesh); return mesh; };
  const box = (w, h, d, mat) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);

  // ---- main one-piece shell ----
  const hull = new THREE.Mesh(makeLoft(STATIONS[style], 44, style === 'muscle' ? 0.54 : 0.62), paint);
  hull.scale.set(width / 2.0, 1, scl); body.add(hull);

  // underbody tray
  add(box(width * 0.86, 0.07, length * 0.86, black), 0, 0.155, 0.02);

  // ---- glass canopy, roof and pillars ----
  const canopy = new THREE.Mesh(makeCanopyLoft(CANOPY[style], 36), glass);
  canopy.scale.set(width / 2.0, 1, scl); body.add(canopy);
  // roof spine / black roof panel (keeps the hero's black canopy identity)
  add(box(width * 0.48, 0.04, 0.86, style === 'hyper' ? black : paint), 0, style === 'muscle' ? 1.045 : 0.985, 0.16);
  for (const sx of [-1, 1]) {
    add(box(0.035, 0.035, 0.9, black), sx * width * 0.36, style === 'muscle' ? 0.99 : 0.94, 0.12);
  }

  // ---- aero / trim ----
  add(box(width * 0.96, 0.035, 0.42, carbon), 0, 0.13, -length * 0.5 + 0.15);
  add(box(width * 0.88, 0.025, 0.2, paint), 0, 0.165, -length * 0.5 + 0.26, -0.12);
  for (const sx of [-1, 1]) {
    add(box(0.075, 0.055, 2.42, carbon), sx * (width * 0.5 - 0.02), 0.155, 0.08);
    add(box(0.08, 0.035, 0.3, carbon), sx * width * 0.47, 0.22, -length * 0.5 + 0.32, 0, 0, sx * 0.22);
    // side intakes ahead of the rear wheels
    add(box(0.05, 0.22, style === 'muscle' ? 0.3 : 0.62, black), sx * (width * 0.5 - 0.005), 0.53, style === 'muscle' ? 0.52 : 0.72, 0, 0, sx * 0.05);
    // mirrors
    add(box(0.2, 0.09, 0.13, paint), sx * (width * 0.5 + 0.12), 0.86, -0.42, 0, sx * 0.15, 0);
    add(box(0.12, 0.035, 0.07, black), sx * (width * 0.5 + 0.01), 0.82, -0.4);
  }
  // front grille / intake
  add(box(width * 0.46, 0.16, 0.055, black), 0, 0.31, -length * 0.5 + 0.07);
  for (let i = -2; i <= 2; i++) add(box(0.025, 0.14, 0.065, chrome), i * 0.115, 0.31, -length * 0.5 + 0.055);
  add(box(width * 0.34, 0.06, 0.05, carbon), 0, 0.485, -length * 0.5 + 0.03);

  // ---- rear diffuser with fins and exhausts ----
  add(box(width * 0.84, 0.08, 0.46, carbon), 0, 0.285, length * 0.5 - 0.25, -0.25);
  for (let i = -3; i <= 3; i++) add(box(0.03, 0.16, 0.46, carbon), i * 0.16, 0.25, length * 0.5 - 0.24, -0.25);
  if(style!=='ev')for (const sx of [-1, 1]) {
    add(new THREE.Mesh(new THREE.TorusGeometry(.062,.009,6,24),chrome),sx*.29,.39,length*.5+.06);
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.07, 0.17, 20, 1, true), chrome);
    add(ex, sx * 0.29, 0.39, length * 0.5 - 0.025, Math.PI / 2, 0, 0);
    add(new THREE.Mesh(new THREE.CircleGeometry(0.061, 20), new THREE.MeshBasicMaterial({color:0x08090d})), sx * 0.29, 0.39, length * 0.5 + 0.049);
  }
  // Rear grille and tinted lenses with a hot inner strip
  add(box(width*.72,.182,.04,black),0,.465,length*.5-.014);
  for(const side of [-1,1]){
    for(let j=0;j<3;j++)add(box(.30,.009,.022,carbon),side*width*.272,.422+j*.038,length*.5+.008);
  }
  // tail panel
  add(box(width * 0.78, 0.13, 0.045, carbon), 0, 0.6, length * 0.5 - 0.005);
  add(box(width * 0.58, 0.03, 0.04, tailMat), 0, 0.655, length * 0.5 + 0.018);
  for (const sx of [-1, 1]) {
    add(box(0.18, 0.06, 0.035, tailMat), sx * width * 0.34, 0.625, length * 0.5 + 0.02);
  }
  // rear plate
  const plate = canvasTexture(256, 64, (g, w, h) => {
    g.fillStyle = '#11151c'; g.fillRect(0, 0, w, h); g.strokeStyle = '#c9d2dc'; g.lineWidth = 4; g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = '#f1f4f8'; g.font = '800 34px "Arial Narrow", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('EDENFALL', w / 2, h / 2);
  });
  add(new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.11), new THREE.MeshBasicMaterial({ map: plate })), 0, 0.47, length * 0.5 + 0.012);

  // ---- headlights: sharp DRL blade, twin projectors, dark housings ----
  for (const sx of [-1, 1]) {
    add(box(0.36, 0.075, 0.1, black), sx * width * 0.3, 0.515, -length * 0.5 + 0.115, -0.18);
    add(box(0.33, 0.028, 0.045, headMat), sx * width * 0.3, 0.55, -length * 0.5 + 0.023, -0.2, sx * 0.14);
    add(box(0.06, 0.065, 0.06, headMat), sx * width * 0.24, 0.505, -length * 0.5 + 0.005);
    const proj = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.055, 0.05, 18), chrome);
    add(proj, sx * width * 0.3, 0.505, -length * 0.5 + 0.039, Math.PI / 2, 0, 0);
    add(new THREE.Mesh(new THREE.CircleGeometry(0.044, 18), headMat), sx * width * 0.3, 0.505, -length * 0.5 + 0.012, 0, Math.PI);
  }
  // hood vents
  for (const sx of [-1, 1]) add(box(0.22, 0.022, 0.34, black), sx * 0.32, style === 'muscle' ? 0.87 : 0.70, -0.74, style === 'muscle' ? -0.12 : -0.07);

  // ---- rear wings by family ----
  if (style === 'hyper') {
    for (const sx of [-1, 1]) add(box(0.045, 0.2, 0.16, carbon), sx * 0.52, 0.86, 2.08, -0.15);
    add(box(1.52, 0.035, 0.3, carbon), 0, 0.975, 2.13, -0.13);
    add(box(0.85, 0.03, 0.03, carbon), 0, 0.92, 2.3);
    for (let i = -2; i <= 2; i++) add(box(0.02, 0.09, 0.34, black), i * 0.23, 0.83, 1.52, 0.1);
  } else if (style === 'wing') {
    for (const sx of [-1, 1]) add(box(0.05, 0.42, 0.16, carbon), sx * 0.62, 0.95, 2.04, -0.2);
    add(box(1.92, 0.045, 0.42, carbon), 0, 1.17, 2.13, -0.2);
    for (const sx of [-1, 1]) add(box(0.035, 0.2, 0.48, carbon), sx * 0.95, 1.18, 2.1, -0.2);
    add(box(0.5, 0.08, 0.7, black), 0, 0.94, 0.92, 0.2);
    add(box(0.12, 0.05, 0.42, paint), 0, 1.07, 0.28);
  } else if (style === 'muscle') {
    add(box(1.66, 0.07, 0.24, paint), 0, 0.96, 2.38, -0.25);
    add(box(0.72, 0.14, 0.62, black), 0, 0.94, -1.25, 0.07);
    add(box(0.5, 0.1, 0.36, carbon), 0, 0.9, -2.05, -0.05);
    for (const sx of [-1, 1]) add(box(0.08, 0.09, 0.5, black), sx * 0.85, 0.86, 1.5, 0.03);
  } else {
    add(box(1.6, 0.03, 0.24, carbon), 0, 0.93, 2.13, -0.1);
    add(box(1.5, 0.025, 0.5, carbon), 0, 0.84, 1.32, 0.12);
    for (const sx of [-1, 1]) add(box(0.24, 0.025, 0.05, accentMat), sx * 0.62, 0.885, 2.23);
  }

  // small clean badge on the nose
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 20), accentMat);
  add(badge, 0, style === 'muscle' ? 0.82 : 0.585, -length * 0.5 + 0.42, 0.22, 0, 0);

  // fender lips are formed by the shell shoulders; no external hoops are added

  // ---- hubs: steering pivot -> wheel child, caliper sibling ----
  const hubs = [];
  for (const [name, [hx, hy, hz]] of Object.entries(CAR_SPEC.hubs)) {
    const side = Math.sign(hx); // +1 right side
    const front = hz < 0;
    const pivot = new THREE.Group(); pivot.position.set(hx, hy, hz); root.add(pivot);
    const wheel = buildWheel(R, W, side, caliperMat, rimMat, tireMat, discMat);
    pivot.add(wheel);
    // caliper is fixed to the knuckle (does not spin with the disc)
    const caliper = box(0.075, 0.105, 0.17, caliperMat);
    caliper.position.set(-side * 0.06, 0.085, 0.135); pivot.add(caliper);
    const cal2 = box(0.08, 0.04, 0.18, caliperMat); cal2.position.set(-side * 0.055, 0.13, 0.11); pivot.add(cal2);
    hubs.push({ name, front, left: side < 0, hx, hy, hz, side, pivot, wheel, caliper, radius: R, spin: 0 });
  }

  // ---- lights attached to the car ----
  const headlights = [], beams=[];
  for (const sx of [-1, 1]) {
    const sl = new THREE.SpotLight(0xd8e6ff, 510, 56, 0.31, 0.76, 1.67);
    sl.position.set(sx * 0.6, 0.55, -length * 0.5 - 0.01);
    sl.target.position.set(sx * 0.7, 0.0, -length * 0.5 - 20);
    root.add(sl); root.add(sl.target); headlights.push(sl);
  }
  const tailLight = new THREE.PointLight(0xff1a10, 5, 7, 2); tailLight.position.set(0, 0.7, length * 0.5 + 0.35); root.add(tailLight);
  const brakeLight = new THREE.PointLight(0xff2016, 0, 12, 2); brakeLight.position.set(0, 0.65, length * 0.5 + 0.9); root.add(brakeLight);

  packVehicle(root,body,hubs);
  root.traverse(o => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });

  // ---- volumetric headlight beams: additive cones with soft edges, bright near the lamp and fading out ----
  const beamMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0.55, 0.7, 0.95) }, uOpacity: { value: 0.08 } },
    vertexShader: /* glsl */`
      varying vec3 vWorldPos; varying vec3 vNormal; varying vec2 vUv; varying vec3 vAxis;
      void main(){
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vNormal = mat3(modelMatrix) * normal;
        vAxis = mat3(modelMatrix) * vec3(0.0, 0.0, -1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOpacity;
      varying vec3 vWorldPos; varying vec3 vNormal; varying vec2 vUv; varying vec3 vAxis;
      void main(){
        vec3 V = normalize(cameraPosition - vWorldPos);
        float along=abs(dot(V,normalize(vAxis)));
        float chord=smoothstep(.02,.89,abs(dot(normalize(vNormal),V)));
        float cone=smoothstep(.02,1.,vUv.y)*mix(.52,1.,vUv.y);
        float a=uOpacity*cone*chord*(1.+1.8*along);
        gl_FragColor = vec4(uColor, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const beamGeo = new THREE.CylinderGeometry(.065, 3.7, 23, 24, 1, true);
  beamGeo.rotateX(Math.PI / 2); beamGeo.translate(0, 0, -11.5);beamGeo.scale(1,.45,1);beamMat.forceSinglePass=true;
  for (const sx of [-1, 1]) {
    const beam = new THREE.Mesh(beamGeo, beamMat);
    beam.position.set(sx * 0.6, 0.56, -length * 0.5 + 0.02);
    beam.rotation.x = -0.03;
    beam.renderOrder = 5; beam.frustumCulled = false;
    root.add(beam);beams.push(beam);
  }

  return {
    root, body, hubs, length, width, style, def, paintHex,
    mats: { paint, carbon, glass, black, rubber, chrome, rimMat, discMat, caliperMat, headMat, tailMat, accentMat },
    lights: { headlights, tailLight, brakeLight, beamMat, beams },
    wheelR: R,
  };
}

/**
 * Apply Ackermann steering angles to all hubs. `steer` is the virtual centre-wheel angle in radians
 * (positive = left turn for forward = -Z). Left wheel is the inside wheel on a left turn.
 */
export function applySteer(car, steer) {
  const wb = CAR_SPEC.wheelbase, halfT = Math.abs(CAR_SPEC.hubs.FR[0] - CAR_SPEC.hubs.FL[0]);
  // clamp to a believable maximum steering lock
  const st = Math.max(-0.56, Math.min(0.56, steer));
  let inner, outer;
  if (Math.abs(st) < 1e-4) { inner = outer = st; }
  else {
    const R = wb / Math.tan(Math.abs(st));
    const Ri = Math.max(0.5, R - halfT), Ro = R + halfT;
    inner = Math.sign(st) * Math.atan(wb / Ri);
    outer = Math.sign(st) * Math.atan(wb / Ro);
  }
  for (const h of car.hubs) {
    if (!h.front) { h.pivot.rotation.y = 0; continue; }
    // left turn (st > 0): left wheel is inside, so it turns more
    const ang = st > 0 ? (h.left ? inner : outer) : (h.left ? outer : inner);
    h.pivot.rotation.y = ang;
  }
  return { inner, outer };
}

export function applyWheelSpin(car, phases) {
  for (let i = 0; i < car.hubs.length; i++) {
    const h = car.hubs[i];
    h.spin = phases[i] || 0;
    h.wheel.rotation.x = h.spin;
  }
}

export function setCarPaint(car, hex) {
  car.paintHex = hex;
  car.mats.paint.color.set(hex);
}
