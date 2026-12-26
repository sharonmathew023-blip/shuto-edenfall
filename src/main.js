import {addOptics,reducedMotion} from './optics.js';
import * as THREE from 'three';
import { makeSuspension, fitCar } from './suspension.js';
import {trackY} from './config.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GRADE_SHADER, applyGrade } from './grading.js';
import {
  CITIES, CARS, CAR_SPEC, SHOTS, CUTS, DURATION, FPS, FRAMES, COVER_T, EVENTS, TAKEOFF_T, LANDING_T, TUNNEL_S,
  GAP_START, GAP_END, WORLD_START, WORLD_END, SAFE_S, ROAD_HALF, roadX, roadYaw, roadBaseY, deckY, filmLane,
  timeOfDayInfo, shotAt,
} from './config.js';
import { clamp, lerp, damp, smooth, TAU } from './util.js';
import { buildCar, applySteer, applyWheelSpin, setCarPaint } from './car.js';
import { createWorld } from './world.js';
import { buildFilmData, sampleFilm, cameraForShot, gearInfo } from './film.js';
import { FilmFX } from './effects.js';
import { EdenAudio } from './audio.js';
import { exportFilm, downloadBlob, pickCodec } from './exporter.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const TEST = params.has('test');
const HQ = params.has('hq');

/* ============================================================
   RENDERER
   ============================================================ */
const canvas = $('game');
const IS_TOUCH = (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || (navigator.maxTouchPoints || 0) > 0;
if (IS_TOUCH) document.body.classList.add('touch');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !TEST && !IS_TOUCH, powerPreference: 'high-performance', stencil: false, alpha: false });
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 is required');
} catch (err) {
  const f = $('fatal'); f.classList.add('show'); f.textContent = 'EDENFALL could not start: ' + (err && err.message ? err.message : 'WebGL2 is not available') + '. Use a current browser with hardware acceleration.';
  throw err;
}
const MAX_DPR = HQ ? 2 : (IS_TOUCH ? 1.0 : 1.35);
let curDPR = Math.min(window.devicePixelRatio || 1, MAX_DPR);
renderer.setPixelRatio(curDPR);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
// shadows are costly on phone GPUs; touch devices start without them (pass ?hq to force them back)
renderer.shadowMap.enabled = HQ || !IS_TOUCH;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.08, 7600);
camera.layers.enable(1);
camera.layers.enable(2);
camera.userData.shadowFocus = new THREE.Vector3();
// soft bounce from the camera side keeps the hero paint and wet foreground readable at night
const heroFill = new THREE.PointLight(0xffe8cf, 0, 24, 2);
heroFill.layers.set(2); // lights the hero car only, never the street or facades
scene.add(heroFill);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const updateOptics=addOptics(composer,camera,IS_TOUCH&&!HQ);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.42, 0.55, 0.94);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());
const gradePass = new ShaderPass(GRADE_SHADER);
composer.addPass(gradePass);
/* Start equally sharp in both orientations. Scale down only on measured load. */
let qualityScale = 1;
function targetDPR() { return Math.min(window.devicePixelRatio || 1, MAX_DPR) * qualityScale; }
function applyPixelRatio() {
  curDPR = targetDPR();
  renderer.setPixelRatio(curDPR); renderer.setSize(window.innerWidth, window.innerHeight, false);
  composer.setPixelRatio(curDPR); composer.setSize(window.innerWidth, window.innerHeight);
}
let perfAcc = 0, perfN = 0;
function adaptQuality(dt) {
  if(!IS_TOUCH||HQ||state.screen==='cover'||state.exporting||state.garageOpen)return;
  perfAcc += dt; perfN++;
  if (perfAcc < 1.2) return;
  const avg = perfAcc / perfN; perfAcc = 0; perfN = 0;
  let next = qualityScale;
  if (avg > 1 / 38 && qualityScale > 0.55) next = Math.max(0.55, qualityScale - 0.12);
  else if (avg < 1 / 56 && qualityScale < 1) next = Math.min(1, qualityScale + 0.05);
  if (Math.abs(next - qualityScale) > 1e-3) { qualityScale = next; applyPixelRatio(); }
}
function updateGrade() {
  const root=car.root,frame=state.screen==="drive"?state.drive:sampleFilm(filmData,state.filmT).frame;
  world.track.props.focus(-root.position.z,qualityScale);
  world.track.focus(root.position.x,root.position.z,root.rotation.y,
    !!frame.air,
    state.exporting||state.screen==='cover'?1:qualityScale);
  applyGrade(gradePass, { cityId: state.cityId, dayMix: state.dayMix, screen: state.screen, time: state.screen === 'film' ? state.filmT : state.worldTime });
  gradePass.uniforms.uPixel.value.set(1/canvas.width,1/canvas.height);
  updateOptics(car,world.track,state,frame,qualityScale,bloomPass);
}

/* ============================================================
   STATE
   ============================================================ */
const state = {
  screen: 'loading', cover: true, filmT: COVER_T, playing: false, filmDirty: true,
  cityId: params.get('city') === 'sf' ? 'sf' : 'tokyo',
  carIdx: clamp((parseInt(params.get('car'), 10) || 0) | 0, 0, CARS.length - 1),
  timeMode: ['auto', 'day', 'night','route'].includes(params.get('time')) ? params.get('time') : 'auto',
  camMode: 0, garageOpen: false, muted: false, exporting: false,
  dayMix: 0.2, playSeconds:0, worldTime: 0, driveTime: 0, lastExport: null, filmStartHint: true,
  drive: null, speedoDrawn: { kmh: -1, gear: -1, rpm: -1 },
};
const keys = Object.create(null);
let world = null, car = null, fx = null, filmData = null;
let lastNow = 0, toastTimer = 0, exportAbort = null, exportRunning = false;
const audio = new EdenAudio();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q = new THREE.Quaternion();

/* ============================================================
   UI HELPERS
   ============================================================ */
function showToast(text, ms = 2000) {
  const el = $('toast'); if (!el) return;
  el.textContent = text; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
function buildCarPicks(container) {
  container.innerHTML = '';
  CARS.forEach((c, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pick'; b.dataset.car = String(i);
    b.innerHTML = `<span class="sw" style="background:${c.base}"></span><span>${c.name}</span>`;
    container.appendChild(b);
  });
}
function syncPickStates() {
  document.querySelectorAll('[data-city]').forEach(b => b.classList.toggle('on', b.dataset.city === state.cityId));
  document.querySelectorAll('[data-car]').forEach(b => b.classList.toggle('on', parseInt(b.dataset.car, 10) === state.carIdx));
  document.querySelectorAll('[data-time]').forEach(b => b.classList.toggle('on', b.dataset.time === state.timeMode));
  document.querySelectorAll('#camRow [data-cam]').forEach(b => b.classList.toggle('on', parseInt(b.dataset.cam, 10) === state.camMode));
}
function releaseTouch() {
  document.querySelectorAll('#touchCtrl .tc-btn.on').forEach(b => { b.classList.remove('on'); keys[b.dataset.key] = false; });
}
function refreshModeBody() {
  if (state.screen !== 'drive') releaseTouch();
  document.body.classList.remove('mode-cover', 'mode-film', 'mode-drive');
  document.body.classList.add('mode-' + state.screen);
  $('cover').classList.toggle('hidden', state.screen !== 'cover');
  $('filmUI').classList.toggle('hidden', state.screen !== 'film');
  $('driveUI').classList.toggle('hidden', state.screen !== 'drive');
  if (state.screen !== 'drive') { state.garageOpen = false; $('garage').classList.add('hidden'); }
  if (car && state.screen !== 'drive') car.root.visible = true;
  $('filmMute').textContent = state.muted ? 'SOUND OFF' : 'SOUND ON';
  $('driveMute').textContent = state.muted ? 'SOUND OFF' : 'SOUND ON';
}
function updateCoverCopy() {
  const c = CITIES[state.cityId];
  $('coverTagline').textContent = c.tagline; $('coverLede').textContent = c.lede;
  $('coverBadgeSub').textContent = `${c.name} · THE FALL`;
  $('coverChip').textContent = `OFFLINE · WEBGL2 · ${c.region}`;
  $('coverExportBtn').title = 'Export the 26 second film as a 4K60 MP4';
}
function updateGarageCopy() {
  const c = CARS[state.carIdx];
  $('garageCarName').textContent = c.name; $('garageCarSub').textContent = c.sub;
  $('carPickLabel').textContent = c.name;
  $('filmCar').textContent = c.name; $('filmCity').textContent = CITIES[state.cityId].name;
  const sub = `${state.screen === 'drive' ? 'FREE DRIVE' : 'THE FILM'} · ${CITIES[state.cityId].name}`;
  $('driveSub').textContent = sub;
  $('filmSub').textContent = `${CITIES[state.cityId].short} / ${c.name} · 26.0 S FILM`;
}

/* ============================================================
   CAR LIFECYCLE
   ============================================================ */
function disposeCar(c) {
  if (!c) return;
  scene.remove(c.root);
  const mats = new Set(), geos = new Set(), texs = new Set();
  c.root.traverse(o => { if (o.geometry) geos.add(o.geometry); if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach(m => mats.add(m)); } });
  mats.forEach(m => { for (const k in m) { const v = m[k]; if (v && v.isTexture) texs.add(v); } m.dispose(); });
  geos.forEach(g => g.dispose()); texs.forEach(t => t.dispose());
}
function buildCarForCurrent() {
  disposeCar(car);
  car = buildCar(CARS[state.carIdx], CARS[state.carIdx].base);
  car.root.traverse(o => o.layers.enable(2));
  scene.add(car.root);
  if (fx) fx.car = car;
  updateGarageCopy();
  syncPickStates();
}
function selectCar(idx) {
  idx = clamp(idx, 0, CARS.length - 1); if (idx === state.carIdx) return;
  state.carIdx = idx;
  const wasDrive = state.screen === 'drive';
  buildCarForCurrent();
  if (wasDrive) { initDrive(); showToast(`CAR · ${CARS[idx].name}`); }
  else { setFilmTime(state.screen === 'cover' ? COVER_T : state.filmT, { seek: true }); showToast(`CAR · ${CARS[idx].name}`); }
}

/* ============================================================
   WORLD LIFECYCLE
   ============================================================ */
function rebuildWorld() {
  if (world) { try { world.dispose(); } catch (e) { console.warn(e); } }
  world = createWorld(scene, state.cityId, IS_TOUCH&&!HQ);
  world.cityId = state.cityId;
  filmData = buildFilmData(world.city, filmLane);
  if (fx) { fx.world = world; fx.car = car; } else { fx = new FilmFX(scene, world, car); }
  updateCoverCopy(); updateGarageCopy();
  state.dayMix = initialDayMix();
  world.updateTOD(state.dayMix);
  world.updateEnvironment(0.016, state.worldTime, camera);
}
function initialDayMix() {
  if (state.timeMode === 'day') return 1; if (state.timeMode === 'night') return 0.1;
  return lerp(world.city.filmDay[0], world.city.filmDay[1], smooth(0, 1, Math.pow(COVER_T / DURATION, 0.92)));
}
function selectCity(id) {
  if (!CITIES[id] || id === state.cityId) return;
  state.cityId = id; rebuildWorld();
  if (state.screen === 'drive') { refreshModeBody(); initDrive(); }
  else { refreshModeBody(); setFilmTime(state.screen === 'cover' ? COVER_T : state.filmT, { seek: true }); }
  showToast(`CITY · ${CITIES[id].name}`, 1800);
}
function selectTimeMode(mode) {
  if (!['auto', 'day', 'night','route'].includes(mode)) return;
  state.timeMode = mode; syncPickStates();
  const label = mode === 'route' ? 'ROUTE' : mode === 'day' ? 'DAY' : 'NIGHT';
  $('timeCycleBtn').textContent = timeBtnLabel();
  if (state.screen === 'drive') { initDriveDay(); }
  else { setFilmTime(state.screen === 'cover' ? COVER_T : state.filmT, { seek: true }); }
  showToast(mode === 'auto' ? 'TIME · 25 MINUTE CYCLE' : `TIME · ${label}`);
}

/* ============================================================
   FILM RENDERING
   ============================================================ */
const SHOT_DESC = {
  0: 'LOW REAR THREE-QUARTER · CABLE CAR PASS',
  1: 'LOW FOLLOW · FIRST FRACTURE CROSSES THE LANE',
  2: 'RISING CHASE · ARCADE, PLAZA, SKYWALK',
  3: 'TIGHT FOLLOW · S-BEND, WATER MAIN, LAUNCH LIP',
  4: 'FRONT TRACKING · TOWERS FALL BEHIND · COVER AT 17.707',
  5: 'LOW REAR · TOUCHDOWN',
  6: 'LOW REAR · WATER FANS, REBOUND, RECOVERY',
  7: 'WATERFRONT · BRIDGE, FERRY CLOCK TOWER, BAY TUNNEL',
};
function filmDayEffective(f) {
  if (state.timeMode === 'day') return 1.0;
  if (state.timeMode === 'night') return 0.08;
  return f.dayMix;
}
function resimulateFX(t) {
  fx.reset();
  const step = 1 / 60; let tt = 0;
  while (tt < t - 1e-6) {
    const d = Math.min(step, t - tt); tt += d;
    const sm = sampleFilm(filmData, tt).frame;
    const cp = cameraForShot(tt, sm);
    fx.step(tt, d, { position: { x: cp.pos[0], y: cp.pos[1], z: cp.pos[2] } });
  }
}
function poseCarFilm(t, f, phases) {
  car.root.visible=car.body.visible=true;
  car.hubs.forEach(h=>h.pivot.visible=true);
  const bounce = f.air ? 0 : Math.exp(-Math.max(0, t - LANDING_T) * 7) * Math.sin(Math.max(0, t - LANDING_T) * 24) * 0.018 + Math.sin(t * 13.1) * 0.0035 * clamp(f.kmh / 220, 0, 1);
  car.root.position.set(f.x, f.y + 0.015 + bounce * 0.18, f.z);
  car.root.rotation.order = 'YXZ'; car.root.rotation.set(f.pitch, f.yaw, 0);
  const roll = clamp(-f.steer * clamp(f.kmh / 170, 0, 1) * 0.42, -0.055, 0.055) + Math.sin(t * 7.3) * 0.004 * clamp(f.kmh / 150, 0, 1);
  const dive = t > LANDING_T ? Math.exp(-(t - LANDING_T) * 7) * Math.sin((t - LANDING_T) * 20) * 0.034 : 0;
  car.body.rotation.z = roll; car.body.rotation.x = dive + (f.air ? Math.sin(t * 3.1) * 0.005 : 0);
  fitCar(car,world.track,null,0,f.air);
  car.body.position.y=.02+bounce*.65;
  applySteer(car, f.steer);
  applyWheelSpin(car, phases);
  const braking = (t > LANDING_T && t < LANDING_T + 0.36) || (t > 20.95 && t < 21.28);
  car.mats.tailMat.color.setRGB(braking ? 6.5 : 3.28, braking ? 0.19 : 0.045, braking ? 0.14 : 0.035);
  car.lights.brakeLight.intensity = braking ? 24 : 0;
  car.lights.tailLight.intensity = braking ? 8 : 5;
}
function applyFilmCamera(t, f) {
  const cp = cameraForShot(t, f);
  camera.position.set(cp.pos[0], cp.pos[1], cp.pos[2]);
  camera.up.set(0, 1, 0); camera.lookAt(cp.look[0], cp.look[1], cp.look[2]);
  if (Math.abs(camera.fov - cp.fov) > 0.01) { camera.fov = cp.fov; camera.updateProjectionMatrix(); }
  if (Math.abs(camera.near - 0.08) > 1e-4) { camera.near = 0.08; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
  const fwd = camera.getWorldDirection(new THREE.Vector3());
  heroFill.position.set(cp.pos[0] + fwd.x * 2.2, cp.pos[1] + 1.35, cp.pos[2] + fwd.z * 2.2);
  heroFill.intensity = lerp(44, 82, 1 - clamp(state.dayMix, 0, 1));
  camera.userData.shadowFocus.set(f.x, f.y + 0.2, f.z);
  return cp;
}
function refreshFilmUI(t, cp) {
  const sh = shotAt(t), idx = sh.id;
  $('shotNum').textContent = String(idx + 1).padStart(2, '0');
  $('shotName').textContent = sh.name;
  $('shotSub').textContent = SHOT_DESC[idx];
  $('filmClock').textContent = fmtClock(t);
  const sc = $('scrub'); if (document.activeElement !== sc || state.playing) sc.value = String(clamp(t, 0, DURATION));
  sc.style.setProperty('--p', (clamp(t, 0, DURATION) / DURATION * 100).toFixed(2) + '%');
  $('filmShotMeta').textContent = `SHOT ${idx + 1} / ${SHOTS.length} · FOV ${Math.round(cp.fov)}° · ${cp.name}`;
  const info = timeOfDayInfo(world.city, state.dayMix);
  $('filmWeather').textContent = `${info.name} · ${info.clock}`;
  if (state.exporting) return;
}
function fmtClock(t) { const m = Math.floor(t / 60), s = t - m * 60; return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`; }

/** Place the whole film world at time t. */
function setFilmTime(t, { seek = false, dt = 0 } = {}) {
  t = clamp(t, 0, DURATION);
  const prev = state.filmT;
  const jump = seek || Math.abs(t - prev) > 0.11 || t < prev - 1e-6;
  if (jump) { resimulateFX(t); state.filmT = t; }
  else state.filmT = t;
  const sm = sampleFilm(filmData, t); const f = sm.frame;
  f.dayMix = filmDayEffective(f);
  state.dayMix = f.dayMix;
  world.updateTOD(state.dayMix);
  poseCarFilm(t, f, sm.phases);
  world.track.skids.film(t,filmData);
  const cp = applyFilmCamera(t, f);
  world.applyCollapse(t, false);
  world.updateTraffic(t);
  world.updateEnvironment(jump ? 0.016 : dt, t, camera);
  fx.setScale(renderer.domElement.height, cp.fov);
  if (!jump && dt > 0) fx.step(t, dt, camera);
  refreshFilmUI(t, cp);
  state.filmDirty = false;
  if (!state.exporting) render();
}
function render() {
  updateGrade();
  composer.render();
}

/* ============================================================
   FILM PLAYBACK / NAVIGATION
   ============================================================ */
function playFilmFromStart() {
  if (state.exporting) return;
  state.screen = 'film'; state.cover = false; state.playing = true; state.filmT = 0;
  audio.init(); audio.setMuted(state.muted);
  world.applyCollapse(-1, true);
  refreshModeBody();
  setFilmTime(0, { seek: true });
  refreshPlayButton();
  state.filmStartHint = true; $('filmHint').classList.remove('off');
  showToast('FILM · PLAYING FROM 00:00', 1500);
}
function refreshPlayButton() {
  const b = $('filmPlay');
  b.innerHTML = state.playing ? '<span style="display:inline-block;width:9px;height:11px;background:currentColor"></span><span>PAUSE</span>' : '<span class="tri"></span><span>PLAY</span>';
}
function toggleFilmPlay() {
  if (state.screen === 'cover') { playFilmFromStart(); return; }
  if (state.screen !== 'film' || state.exporting) return;
  if (!state.playing && state.filmT >= DURATION - 0.01) { state.filmT = 0; setFilmTime(0, { seek: true }); }
  state.playing = !state.playing;
  if (state.playing) audio.init();
  refreshPlayButton();
}
function replayFilm() {
  if (state.exporting) return;
  state.screen = 'film'; state.cover = false; state.playing = true; state.filmT = 0;
  refreshModeBody(); setFilmTime(0, { seek: true }); refreshPlayButton();
}
function goCover() {
  if (state.exporting) return;
  state.screen = 'cover'; state.cover = true; state.playing = false; state.garageOpen = false;
  audio.init(); audio.setMuted(state.muted);
  refreshModeBody(); setFilmTime(COVER_T, { seek: true }); syncPickStates();
  if (window.innerWidth > 760) showToast('COVER · ACTUAL FRAME AT 17.707 S', 1500);
}
function filmCues(prev, t) {
  if (prev < 0 || t <= prev) return;
  const hit = (name, time, strength) => { if (time > prev && time <= t) audio.fireCue(name, time, strength); };
  hit('bell', 1.25, 0.8);
  for (const c of world.cityState.cracks) hit('snap', c.t0, 0.55);
  for (const s of world.cityState.slabs) hit('snap', s.t0 + 0.1, 0.7);
  hit('skywalk', EVENTS.skywalk, 1.0);
  hit('collapse', EVENTS.leftTower, 1.0);
  hit('glass', EVENTS.rightTower + 0.15, 1.0);
  hit('fire', EVENTS.igniteMain, 1.0);
  hit('fire', EVENTS.ignRight + 0.1, 0.7);
  hit('land', LANDING_T, 1.0);
  hit('boom', EVENTS.skywalk + 1.35, 0.55);
}
function filmAudioState(f) {
  return {
    active: true, paused: !state.playing, cover: false, kmh: f.kmh, rpm: f.rpm, gear: f.gear, throttle: state.playing ? 0.86 : 0,
    air: f.air, wet: 1, rain: world.city.rain * (1 - state.dayMix * 0.55), tunnel: f.s > TUNNEL_S - 14 ? 1 : 0, boost: false,
  };
}

/* ============================================================
   DRIVE MODE
   ============================================================ */
const CAM_NAMES = ['CHASE', 'COCKPIT', 'HOOD', 'TOP'];
function camBtnLabel() { return IS_TOUCH ? CAM_NAMES[state.camMode] : 'CAM · ' + CAM_NAMES[state.camMode]; }
function timeBtnLabel() {
  const l=state.timeMode.toUpperCase();
  return IS_TOUCH ? l : 'TIME · ' + l;
}
// Only time spent in free drive advances the clock. Garage, film and export
// leave it untouched, including on car changes and course restarts.
const cycle=[
  [0,360,.50,'MORNING'],[300,720,1,'AFTERNOON'],[600,1020,.78,'SUNSET'],
  [780,1200,.045,'NIGHT'],[1200,1680,.045,'SUNRISE'],[1500,1800,.50,'MORNING']
];
function driveClock(){
  if(state.timeMode!=='auto')return timeOfDayInfo(world.city,state.dayMix);
  const t=state.playSeconds%1500;
  let i=0;while(i<4&&t>=cycle[i+1][0])i++;
  const a=cycle[i],b=cycle[i+1],k=(t-a[0])/(b[0]-a[0]),m=Math.floor(lerp(a[1],b[1],k));
  const clock=String(Math.floor(m/60)%24).padStart(2,'0')+':'+String(m%60).padStart(2,'0');
  return {clock,name:a[3],sun:lerp(a[2],b[2],smooth(0,1,k))};
}
function driveAutoDay(s) {
  if(state.timeMode==='auto')return driveClock().sun;
  const c = world.city;
  return lerp(c.driveDay[0], c.driveDay[1], clamp((s - WORLD_START) / (WORLD_END - WORLD_START), 0, 1));
}
function initDriveDay() {
  const d = state.drive; if (!d) return;
  if (state.timeMode==='auto'||state.timeMode==='route') state.dayMix = driveAutoDay(-d.z);
  else state.dayMix = state.timeMode === 'day' ? 1.0 : 0.08;
  world.updateTOD(state.dayMix);
}
function initDrive() {
  world.updateTraffic(4);
  world.applyCollapse(-1, true);
  const s0 = -46, x0 = roadX(s0) + 2.3, z0 = -s0;
  state.drive = {
    s: s0, x: x0, z: z0, y: roadBaseY(s0) + 0.015, yaw: roadYaw(s0), speed: 0, steer: 0, throttle: 0, brake: 0,
    spins: [0, 0, 0, 0], air: null, airPitch: 0, roll: 0, bodyPitch: 0, bounce: 0, bounceVel: 0, landT: -9,
    suspension: makeSuspension(), impact:0, slip:0, hand:false,
    camPos: new THREE.Vector3(), camLook: new THREE.Vector3(), camSnap: true, dayMix: 0, time: 0, wrapped: false,
  };
  state.camMode = 0; syncPickStates();
  initDriveDay();
  fx.resetDrive(x0, z0);
  world.track.skids.reset();
  $('camBtn').textContent = camBtnLabel();
  const clock=driveClock();
  $('driveClock').textContent=clock.clock;
  $('drivePhase').textContent=clock.name;
  state.speedoDrawn.kmh = -1;
  drawSpeedo(0, 1, 1200);
  poseCarDrive(0.016);
  updateDriveCamera(0.016, true);
  world.updateEnvironment(0.016, state.worldTime, camera);
  if (state.screen === 'drive' && !state.exporting) render();
}
function startDrive() {
  if (state.exporting) return;
  state.screen = 'drive'; state.cover = false; state.playing = false; state.garageOpen = false;
  audio.init(); audio.setMuted(state.muted);
  refreshModeBody(); $('garage').classList.add('hidden');
  initDrive(); syncPickStates(); updateGarageCopy();
  showToast(`FREE DRIVE · ${world.city.name} · ${CARS[state.carIdx].name}`, 2200);
}
function poseCarDrive(dt) {
  const d = state.drive, kmh = Math.abs(d.speed) * 3.6;
  const pitch=d.air ? clamp(Math.atan2(d.air.vy-9.8*d.air.t,Math.max(8,Math.abs(d.speed))),-.22,.2):0;
  car.root.position.set(d.x,d.y,d.z);
  car.root.rotation.set(pitch,d.yaw,0,'YXZ');
  fitCar(car,world.track,d,dt,!!d.air);
  const rollT = clamp(-d.steer * clamp(kmh / 120, 0, 1) * 0.42, -0.06, 0.06);
  d.roll = damp(d.roll, rollT, 6, dt);
  const bpT = (d.brake && d.speed > 1 ? -0.02 : 0) + (d.throttle && d.speed > 1 ? 0.011 : 0) + (d.air ? 0 : 0);
  d.bodyPitch = damp(d.bodyPitch, bpT, 5, dt);
  car.body.rotation.z = d.roll+d.suspension.roll; car.body.rotation.x = d.bodyPitch+d.suspension.pitch;
  car.body.position.y=.02+d.suspension.lift;
  applySteer(car, d.steer);
  applyWheelSpin(car, d.spins);
  const braking = (d.brake > 0 && d.speed > 0.5) || (keys.Space && Math.abs(d.speed) > 2);
  car.mats.tailMat.color.setRGB(braking ? 6.5 : 3.28, braking ? 0.19 : 0.045, braking ? 0.14 : 0.035);
  car.lights.brakeLight.intensity = braking ? 24 : 0;
  car.lights.tailLight.intensity = braking ? 8 : 5;
}
function startAirFromLip(d) {
  const speed=Math.max(d.speed,1);
  const endX=roadX(GAP_END)+clamp(d.x-roadX(GAP_END)-Math.tan(d.yaw)*(GAP_END-GAP_START),-8.6,8.6);
  d.yaw=Math.atan2(d.x-endX,GAP_END-GAP_START);
  const dur = (GAP_END - GAP_START) / (speed*Math.cos(d.yaw));
  const y0 = deckY(GAP_START) + 0.015, yEnd = roadBaseY(GAP_END) + 0.015;
  const vy = (yEnd - y0 + 4.9 * dur * dur) / dur;
  d.air = { t: 0, dur, vy, y0, fx: -Math.sin(d.yaw), fz: -Math.cos(d.yaw) };
  d.y = y0; d.bounceVel = -0.5;
  showToast('LAUNCH · HOLD THE LINE', 1200);
  audio.fireCue('snap', state.worldTime, 0.9);
}
function stepDrivePhysics(dt) {
  const d = state.drive, def = CARS[state.carIdx], city = world.city;
  dt = Math.min(dt, 0.045);
  const sl = keys.KeyA || keys.ArrowLeft ? 1 : 0, sr = keys.KeyD || keys.ArrowRight ? 1 : 0;
  const th = keys.KeyW || keys.ArrowUp ? 1 : 0, br = keys.KeyS || keys.ArrowDown ? 1 : 0, hb = !!keys.Space;
  d.throttle=th; d.brake=br; d.hand=hb;
  const loose=hb?1:Math.max(0,Math.abs(d.steer*d.speed)-6)*.044;
  const tail=clamp(loose*d.steer*2.9,-.34,.34)*smooth(5,22,Math.abs(d.speed));
  d.slip=damp(d.slip,d.air?0:tail,hb?6:5.7*def.grip,dt);
  const R = CAR_SPEC.wheelR, WB = CAR_SPEC.wheelbase;
  if (d.air) {
    const a = d.air; a.t += dt;
    d.x += a.fx * d.speed * dt; d.z += a.fz * d.speed * dt;
    d.s=-d.z; d.y = a.y0 + a.vy * a.t - 4.9 * a.t * a.t;
    d.steer = damp(d.steer, 0, 2.2, dt);
    for (let i = 0; i < 4; i++) d.spins[i] -= (d.speed / R) * 0.94 * dt;
    const s = -d.z;
    if (a.t >= a.dur || d.y <= roadBaseY(Math.max(GAP_END, s)) + 0.015) {
      d.y = roadBaseY(Math.max(GAP_END, s)) + 0.015; d.z = Math.min(d.z, -GAP_END - 0.3);
      d.air = null; d.landT = d.time; d.s=-d.z; d.bounceVel = -1.4; d.impact=.74;
      // landing fans
      const fwdx = -Math.sin(d.yaw), fwdz = -Math.cos(d.yaw), rx = Math.cos(d.yaw), rz = -Math.sin(d.yaw);
      fx._waterBurst(d.x - rx * 0.86 + fwdx * 1.3, d.y + 0.03, d.z - rz * 0.86 + fwdz * 1.3, fwdx, fwdz, -rx, -rz, 21, 95, fx.fxRng);
      fx._waterBurst(d.x + rx * 0.86 + fwdx * 1.3, d.y + 0.03, d.z + rz * 0.86 + fwdz * 1.3, fwdx, fwdz, rx, rz, 21, 95, fx.fxRng);
      audio.fireCue('land', d.time, 0.95);
      showToast('TOUCHDOWN · CLEAN LANDING', 1200);
    }
    return;
  }
  // steering with speed-sensitive lock, rack response and self-centering
  const maxSteer = lerp(0.55, 0.105, clamp(Math.abs(d.speed) / 76, 0, 1));
  const target = (sl - sr) * maxSteer;
  d.steer = damp(d.steer, target, sl || sr ? 5.4 : 7.5, dt);
  // longitudinal
  const top = def.topSpeed;
  if (th) {
    if (d.speed < 0) d.speed += 30 * dt;
    else d.speed += def.accel * (1 - Math.pow(clamp(d.speed / top, 0, 1), 1.6)) * dt * (hb ? 0.35 : 1);
  }
  if (br) {
    if (d.speed > 0.4) d.speed -= 46 * dt;
    else d.speed = Math.max(-13, d.speed - 9.5 * dt);
  }
  if (!th && !br) d.speed -= Math.sign(d.speed) * Math.min(Math.abs(d.speed), (2.0 + 0.0007 * d.speed * d.speed) * dt);
  if (hb) d.speed -= Math.sign(d.speed) * Math.min(Math.abs(d.speed), 25 * dt);
  d.speed = clamp(d.speed, -13, top);
  // yaw from front-axle velocity and Ackermann angle
  const yawRate = d.speed / WB * Math.tan(d.steer) * (hb ? 1.55 : 1.0);
  d.yaw += yawRate * dt;
  // integrate along heading
  const forwardX = -Math.sin(d.yaw-d.slip), forwardZ = -Math.cos(d.yaw-d.slip);
  let nx = d.x + forwardX * d.speed * dt, nz = d.z + forwardZ * d.speed * dt;
  const sOld = -d.z, sNew = -nz, cx = roadX(sNew);
  // soft corridor walls at the kerbs
  const lat = nx - cx;
  if (Math.abs(lat) > ROAD_HALF - 0.95) {
    nx = cx + Math.sign(lat) * (ROAD_HALF - 0.95);
    d.impact=Math.max(d.impact,clamp(Math.abs(d.speed*Math.sin(d.yaw-roadYaw(sNew)))*.072,0,.95));
    d.speed *= 0.9; d.steer *= 0.7;
    // steer back along the road
    const along = roadYaw(sNew) + (lat > 0 ? 0.035 : -0.035);
    let dy = along - d.yaw; while (dy > Math.PI) dy -= TAU; while (dy < -Math.PI) dy += TAU;
    d.yaw += dy * Math.min(1, dt * 6); d.bounceVel -= 0.25;
  }
  // loop the boulevard far beyond the tunnel
  if (sNew > WORLD_END - 12) { nx = roadX(WORLD_START + 12) + (nx - roadX(sNew)); nz = -(WORLD_START + 12); d.yaw = roadYaw(WORLD_START + 12); d.x = nx; d.z = nz; d.s = -d.z; d.y = roadBaseY(d.s) + 0.015; d.air = null; showToast('BOULEVARD LOOP · BACK TO THE START', 1700); return; }
  // The two city decks share the same real breach. Stop reverse travel at its far side.
  if (sNew<WORLD_START+2 || (sOld>=GAP_END && sNew<GAP_END+1.5 && sNew<sOld)) {
    nz=sNew<WORLD_START+2?-(WORLD_START+2):-(GAP_END+1.5);d.speed=0;
  }
  if (sOld<GAP_START-.1 && sNew>=GAP_START-.1) {
    if (d.speed*(-forwardZ) >= 38) {
      d.x=nx;d.z=-GAP_START;d.s=GAP_START;startAirFromLip(d);return;
    }
    nz = -(GAP_START - 2.4); d.speed = Math.min(d.speed, 1.5); nx = roadX(-nz) + clamp(nx - cx, -8.5, 8.5);
    showToast('TOO SLOW · 140 KM/H NEEDED TO CLEAR THE BREACH', 1700);
  }
  d.x = nx; d.z = nz; d.s = -d.z;
  d.y=trackY(d.s,d.x-roadX(d.s));
  // wheel phases: signed distance at each axle / R, negative for forward (-Z)
  const dist = d.speed * dt;
  const halfT = Math.abs(CAR_SPEC.hubs.FR[0] - CAR_SPEC.hubs.FL[0]), kappa = Math.tan(d.steer) / WB * 0.5;
  const dL = dist * (1 - halfT * kappa), dR = dist * (1 + halfT * kappa);
  d.spins[0] -= dL / R; d.spins[1] -= dR / R; d.spins[2] -= dL / R; d.spins[3] -= dR / R;
}
function updateDriveCamera(dt, snap = false) {
  const d = state.drive, kmh = Math.abs(d.speed) * 3.6;
  const fx = -Math.sin(d.yaw), fz = -Math.cos(d.yaw), rx = Math.cos(d.yaw), rz = -Math.sin(d.yaw);
  const cx = d.x, cy = d.y, cz = d.z;
  let px, py, pz, lx, ly, lz, fov;
  const mode = state.camMode;
  // Hide only the shell and wheels. Keep both projectors in the cockpit.
  if(car && car.body.visible===(mode===1)){
    car.body.visible=mode!==1;
    car.hubs.forEach(h=>h.pivot.visible=mode!==1);
  }
  if (mode === 0) {
    // Smooth the boom relative to the vehicle. World-space smoothing alone adds
    // several metres of unintentional pullback at highway speed.
    const speed = clamp(kmh / 300, 0, 1);
    const portrait = clamp((1.22 - camera.aspect) / .7, 0, 1);
    const wide = clamp((camera.aspect - 1.8) / 1.65, 0, 1);
    fov = 54 + 20 * portrait - 13 * wide + 3 * speed;
    // Preserve a margin around both mirrors on tall phones, including at rest.
    const halfAngle = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    const rearDistance = Math.max(3.72 + .33 * speed + .36 * wide,
      1.1 / (halfAngle * camera.aspect * .46));
    const behind = 2.2 + rearDistance;
    const high = 1.96 + .30 * portrait - .16 * wide + .10 * speed;
    const ahead = 5.4 + speed * 2.2;
    px = cx - fx * behind; py = cy + high; pz = cz - fz * behind;
    lx = cx + fx * ahead; ly = cy + .82; lz = cz + fz * ahead;
    if (!snap && !d.camSnap && d.chaseAnchor) {
      _v.set(cx, cy, cz).sub(d.chaseAnchor);
      d.camPos.add(_v); d.camLook.add(_v);
    }
    (d.chaseAnchor ??= new THREE.Vector3()).set(cx, cy, cz);
  } else if (mode === 1) {
    // cockpit: first-person from the driver seat; the car shell is hidden so the cabin does not block the view
    px = cx + rx * -0.33 - fx * 0.05; py = cy + 0.9; pz = cz + rz * -0.33 - fz * 0.05;
    lx = px + fx * 14; ly = py - 0.22; lz = pz + fz * 14;
    fov = 68 + clamp(kmh / 280, 0, 1) * 8;
  } else if (mode === 2) {
    // hood mount: close to the nose, low over the road
    px = cx + fx * 0.42 - rx * 0.36; py = cy + 1.19; pz = cz + fz * 0.42 - rz * 0.36;
    lx = px + fx * 24; ly = py - 1.35; lz = pz + fz * 24; fov = 63;
  } else {
    // top-down: above the car, slightly behind, road scrolls up the screen
    px = cx - fx * 2.2; py = cy + 13.0; pz = cz - fz * 2.2;
    lx = cx + fx * 3.0; ly = cy; lz = cz + fz * 3.0; fov = 45;
  }
  if (snap || mode === 1 || d.camSnap || !Number.isFinite(d.camPos.x) || d.camPos.lengthSq() === 0) {
    d.camPos.set(px, py, pz); d.camLook.set(lx, ly, lz); d.camSnap = false;
  } else {
    const kp = 1 - Math.exp(-9.5 * dt), kl = 1 - Math.exp(-12 * dt);
    d.camPos.lerp(_v.set(px, py, pz), kp); d.camLook.lerp(_v2.set(lx, ly, lz), kl);
  }
  camera.position.copy(d.camPos);
  if (mode === 3) camera.up.set(fx, 0, fz); else camera.up.set(0, 1, 0);
  camera.lookAt(d.camLook);
  // Apply vibration after damping, without feeding the impulse into the chase boom.
  if(!reducedMotion.matches && mode!==3 && !state.garageOpen){
    const high=smooth(38,82,Math.abs(d.speed)), hit=d.impact, t=d.time;
    const gain=mode===0?1:.48;
    camera.position.y+=gain*((.012*high+.10*hit)*Math.sin(73*t)+.005*high*Math.cos(41*t));
    camera.translateX(gain*(.009*high+.079*hit)*Math.sin(52.4*t+.8));
    camera.rotateZ(gain*(.0014*high+.017*hit)*Math.sin(43.1*t));
  }
  { const fwd = camera.getWorldDirection(new THREE.Vector3()); heroFill.position.set(d.camPos.x + fwd.x * 2.2, d.camPos.y + 1.35, d.camPos.z + fwd.z * 2.2); heroFill.intensity = lerp(40, 70, 1 - clamp(state.dayMix, 0, 1)); }
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
  camera.userData.shadowFocus.set(d.x, d.y, d.z);
}
function cycleDriveCam() {
  state.camMode = (state.camMode + 1) % 4;
  if (state.drive) state.drive.camSnap = true;
  $('camBtn').textContent = camBtnLabel();
  syncPickStates();
}
function trafficContact(d,dt){
  if(d.air)return;
  const centre=roadX(d.s), direction=roadYaw(d.s);
  const travel=d.speed*Math.cos(d.yaw-direction);
  for(const t of world.cityState.traffic){
    if(!t.group.visible)continue;
    const dz=d.z-t.group.position.z,dx=(d.x-centre)-t.lane;
    const gap=(t.group.userData.len+car.length)*.5-.28;
    const half=(t.kind==='car'?.92:1.23)+car.width*.47;
    if(Math.abs(dz)>gap+.32||Math.abs(dx)>half+.17){
      if(d.touching===t)d.touching=null;
      continue;
    }
    if(Math.abs(dz)>=gap||Math.abs(dx)>=half)continue;
    const closing=travel-.9*t.dir*t.speed;
    const side=Math.abs(dx)>.04?Math.sign(dx):-Math.sign(t.lane);
    if(d.touching!==t){
      const energy=clamp(Math.abs(closing)/54+.014*Math.abs(d.speed*Math.sin(d.yaw-direction)),.06,1);
      d.touching=t; d.impact=Math.max(d.impact,energy);d.bounceVel=-.7*energy;
      d.speed*=1.-.28*energy;
      if(energy>.22)audio.fireCue('snap',d.time,energy*.7);
    }
    const overlap=half-Math.abs(dx);
    if(dz>0 && closing>0 && t.dir>0 && overlap>.23 && gap-dz<overlap+.7){
      // Bumper contact from behind. Keep the slower car in front.
      d.z=t.group.position.z+gap;d.s=-d.z;
      d.speed=Math.min(d.speed,.9*t.speed);
      d.x+=roadX(d.s)-centre;
    }else{
      // Glancing / oncoming contact. Slide towards clear tarmac.
      const push=side*Math.min(overlap,(8+Math.abs(closing)*.42)*dt);
      d.x=centre+clamp(d.x-centre+push,-ROAD_HALF+1,ROAD_HALF-1);
    }
    break;
  }
}
function updateDriveStep(dt) {
  const d = state.drive;
  d.time += dt; state.driveTime = d.time; d.impact*=Math.exp(-dt*8.6);
  stepDrivePhysics(dt);
  world.updateTraffic(d.time*.9+4);
  trafficContact(d,dt);
  poseCarDrive(dt);
  world.track.skids.drive(d,car);
  state.playSeconds=(state.playSeconds+dt)%1500;
  if (state.timeMode==='auto'||state.timeMode==='route') state.dayMix = driveAutoDay(-d.z);
  else { const tgt = state.timeMode === 'day' ? 1.0 : 0.08; state.dayMix = damp(state.dayMix, tgt, 1.6, dt); }
  world.updateTOD(state.dayMix);
  updateDriveCamera(dt);
  world.updateEnvironment(dt, state.worldTime, camera);
  const fx0 = -Math.sin(d.yaw), fz0 = -Math.cos(d.yaw), rx = Math.cos(d.yaw), rz = -Math.sin(d.yaw);
  const grounded = !d.air;
  fx.setScale(renderer.domElement.height, camera.fov);
  fx.stepDrive(dt, state.worldTime, {
    drive:d,small:IS_TOUCH||qualityScale<.8,carX: d.x, carY: d.y, carZ: d.z, fx: fx0, fz: fz0, rx, rz, speed: Math.abs(d.speed), grounded, handbrake: !!keys.Space && Math.abs(d.speed) > 6,
    camera, rainAmt: world.city.rain * (1 - state.dayMix * 0.35), inTunnel: -d.z > TUNNEL_S - 6,
  });
  updateDriveHUD();
  audio.update({
    active: true, paused: false, cover: false, kmh: Math.abs(d.speed) * 3.6, rpm: gearInfo(Math.abs(d.speed) * 3.6, d.throttle).rpm,
    gear: gearInfo(Math.abs(d.speed) * 3.6, d.throttle).gear, throttle: d.throttle, air: !!d.air, wet: 1,
    rain: world.city.rain * (1 - state.dayMix * 0.4), tunnel: -d.z > TUNNEL_S - 10 ? 1 : 0, boost: false,
  });
}
function updateDriveHUD() {
  const d = state.drive, kmh = Math.abs(d.speed) * 3.6, gi = gearInfo(kmh, d.throttle);
  drawSpeedo(kmh, d.speed < -0.5 ? 0 : gi.gear, gi.rpm, d.air);
  const info = driveClock();
  $('driveClock').textContent = info.clock; $('drivePhase').textContent = info.name;
}
function drawSpeedo(kmh, gear, rpm, air = false) {
  const c = $('speedo'), g = c.getContext('2d'), W = c.width, H = c.height, cx = W / 2, cy = H / 2, R = W * 0.43;
  g.clearRect(0, 0, W, H);
  // backing glass disc
  g.beginPath(); g.arc(cx, cy, R + 34, 0, TAU); g.fillStyle = 'rgba(6,9,15,.62)'; g.fill();
  g.lineWidth = 2; g.strokeStyle = 'rgba(255,220,140,.22)'; g.stroke();
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, maxK = 320;
  // track
  g.lineWidth = 13; g.lineCap = 'butt'; g.strokeStyle = 'rgba(255,255,255,.12)';
  g.beginPath(); g.arc(cx, cy, R, a0, a1); g.stroke();
  // speed arc
  const frac = clamp(kmh / maxK, 0, 1);
  const grad = g.createLinearGradient(cx - R, cy + R, cx + R, cy - R); grad.addColorStop(0, '#ffb31f'); grad.addColorStop(0.55, '#ffc400'); grad.addColorStop(1, '#fff2b0');
  g.strokeStyle = grad; g.lineWidth = 14; g.beginPath(); g.arc(cx, cy, R, a0, a0 + (a1 - a0) * frac); g.stroke();
  // ticks + numbers
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let k = 0; k <= maxK; k += 20) {
    const a = a0 + (a1 - a0) * (k / maxK), major = k % 40 === 0, r1 = R - 24, r2 = R - (major ? 44 : 35);
    g.strokeStyle = major ? 'rgba(244,240,230,.86)' : 'rgba(244,240,230,.4)'; g.lineWidth = major ? 4 : 2;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2); g.stroke();
    if (!IS_TOUCH && k % 80 === 0) { g.fillStyle = 'rgba(244,240,230,.74)'; g.font = '700 22px "Courier New", monospace'; g.fillText(String(k), cx + Math.cos(a) * (R - 72), cy + Math.sin(a) * (R - 72)); }
  }
  // needle
  const na = a0 + (a1 - a0) * frac;
  g.strokeStyle = '#fff6da'; g.lineWidth = 5; g.shadowColor = '#ffc400'; g.shadowBlur = 16;
  g.beginPath(); g.moveTo(cx + Math.cos(na) * (R - 96), cy + Math.sin(na) * (R - 96)); g.lineTo(cx + Math.cos(na) * (R - 16), cy + Math.sin(na) * (R - 16)); g.stroke(); g.shadowBlur = 0;
  // Legible on a thumb-sized gauge. Share the arc, needle and RPM bar.
  if (IS_TOUCH) {
    g.fillStyle = '#fff'; g.font = '900 126px Arial, sans-serif';
    g.fillText(String(Math.round(kmh)), cx, cy - 10, 259);
    g.fillStyle = '#eee'; g.font = '700 40px Arial, sans-serif';
    g.fillText(air ? 'AIR · KM/H' : 'KM/H', cx, cy + 68);
    g.fillStyle = '#ffc400'; g.font = '900 61px Arial, sans-serif';
    g.fillText(gear === 0 ? 'R' : String(gear), cx, cy + 153);
  } else {
    g.beginPath(); g.arc(cx, cy, 19, 0, TAU); g.fillStyle = '#12151c'; g.fill(); g.lineWidth = 4; g.strokeStyle = '#ffc400'; g.stroke();
    g.beginPath(); g.arc(cx, cy, 6, 0, TAU); g.fillStyle = '#ffc400'; g.fill();
    // readout
    g.fillStyle = '#fbf8f0'; g.font = '900 88px "Arial Black", Impact, sans-serif'; g.fillText(String(Math.round(kmh)), cx, cy + 92);
    g.fillStyle = 'rgba(244,240,230,.6)'; g.font = '700 18px "Bahnschrift", Arial, sans-serif'; g.fillText(air ? 'AIRBORNE · KM/H' : 'KM/H', cx, cy + 148);
    // gear badge
    g.fillStyle = 'rgba(6,9,15,.8)'; g.strokeStyle = 'rgba(255,196,0,.65)'; g.lineWidth = 2.5; g.fillRect(cx - 34, cy + 166, 68, 48); g.strokeRect(cx - 34, cy + 166, 68, 48);
    g.fillStyle = '#ffc400'; g.font = '900 34px "Arial Black", Impact, sans-serif'; g.fillText(gear === 0 ? 'R' : String(gear), cx, cy + 192);
  }
  // rpm swept bar at the top
  const rf = clamp((rpm - 900) / 7300, 0, 1);
  g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,.15)'; g.beginPath(); g.arc(cx, cy, R + 20, -Math.PI * 0.86, -Math.PI * 0.14); g.stroke();
  g.strokeStyle = rf > 0.86 ? '#ff5138' : '#ffc400'; g.beginPath(); g.arc(cx, cy, R + 20, -Math.PI * 0.86, -Math.PI * 0.86 + Math.PI * 0.72 * rf); g.stroke();
}

/* ============================================================
   EXPORT (4K60 WebCodecs -> MP4)
   ============================================================ */
function setExportModal(show) { $('exportModal').classList.toggle('hidden', !show); }
function setExportUI({ title, desc, stage, pct = 0, frame = 0, frames = FRAMES, elapsed = 0, done = false, error = false, downloadReady = false }) {
  if (title !== undefined) $('exTitle').textContent = title;
  if (desc !== undefined) $('exDesc').textContent = desc;
  if (stage !== undefined) $('exStage').textContent = stage;
  $('exFill').style.width = (clamp(pct, 0, 1) * 100).toFixed(1) + '%';
  $('exPct').textContent = Math.round(pct * 100) + '%';
  $('exFrame').textContent = `FRAME ${Math.min(frame, frames)} / ${frames}`;
  const mm = Math.floor(elapsed / 60), ss = Math.floor(elapsed % 60); $('exElapsed').textContent = `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  const dl = $('exDownload');
  dl.disabled = !(done && downloadReady); dl.style.opacity = dl.disabled ? .45 : 1;
  dl.textContent = error ? 'FAILED' : done ? 'DOWNLOAD MP4' : 'PREPARING…';
  $('exCancel').textContent = done ? 'CLOSE' : 'CANCEL';
  $('exCancel').disabled = false;
}
/**
 * opts: width, height, fps, frames, bitrate, autoDownload, preferredCodec, noModal, returnResult
 */
async function runExport(opts = {}) {
  const width = opts.width || 3840, height = opts.height || 2160, fps = opts.fps || 60, frames = opts.frames ?? FRAMES, bitrate = opts.bitrate || 48_000_000;
  if (exportRunning) return { error: 'export already running' };
  const maxTex = renderer.capabilities.maxTextureSize;
  if (width > maxTex || height > maxTex) {
    const msg = `This GPU supports at most ${maxTex}px render targets; ${width}×${height} is too large.`;
    if (!opts.noModal) { setExportModal(true); setExportUI({ title: '4K60 EXPORT UNAVAILABLE ON THIS GPU', desc: msg, stage: 'ERROR', done: true, error: true }); }
    return { error: msg };
  }
  const pick = await pickCodec(width, height, fps, bitrate, opts.preferredCodec);
  if (!pick) {
    const msg = 'This browser has no usable WebCodecs video encoder. Use current desktop Chrome or Edge for 4K60 MP4 export.';
    if (!opts.noModal) { setExportModal(true); setExportUI({ title: '4K60 EXPORT UNAVAILABLE', desc: msg, stage: 'ERROR', done: true, error: true }); }
    return { error: msg };
  }
  exportRunning = true; state.exporting = true; lastNow = 0;
  const prev = {
    screen: state.screen, filmT: state.filmT, playing: state.playing, cover: state.cover, garageOpen: state.garageOpen,
    pr: renderer.getPixelRatio(), cssW: canvas.clientWidth, cssH: canvas.clientHeight, aspect: camera.aspect, dpr: curDPR,
  };
  if (!opts.noModal) {
    setExportModal(true);
    setExportUI({ title: `Rendering ${width} × ${height} · ${fps} FPS`, desc: `Frame-by-frame master using ${pick.label}. Keep this tab in the foreground. The film is ${(frames / fps).toFixed(1)} s long.`, stage: 'PREPARING ENCODER', pct: 0, frame: 0, frames, elapsed: 0 });
  }
  const t0 = performance.now();
  exportAbort = new AbortController();
  let result = null;
  try {
    // deterministic, fixed-step render at the export resolution
    canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
    renderer.setPixelRatio(1); renderer.setSize(width, height, false);
    composer.setPixelRatio(1); composer.setSize(width, height);
    camera.aspect = width / height; camera.updateProjectionMatrix();
    state.screen = 'film'; state.cover = false; state.playing = false;
    fx.reset(); state.filmT = -1; // force a clean reset on the first frame
    const renderFrame = async (i) => {
      const t = i / fps;
      if (i === 0) setFilmTime(0, { seek: true });
      else setFilmTime(t, { seek: false, dt: 1 / fps });
      fx.setScale(height, camera.fov);
      updateGrade();
      composer.render();
      if (i % 6 === 0 && !opts.noModal) setExportUI({ stage: `RENDERING · ${pick.label}`, frame: i + 1, frames, pct: (i + 1) / frames, elapsed: (performance.now() - t0) / 1000 });
    };
    renderFrame.canvas = canvas;
    const res = await exportFilm({
      renderFrame, width, height, fps, frames, bitrate, signal: exportAbort.signal, preferredCodec: opts.preferredCodec,
      onProgress: (p, done, total) => {
        if (opts.onProgress) opts.onProgress(p, done, total);
        if (!opts.noModal && done % 12 === 0) setExportUI({ stage: `ENCODING · ${pick.label}`, frame: done, frames: total, pct: p, elapsed: (performance.now() - t0) / 1000 });
      },
    });
    const name = `shuto-edenfall-${state.cityId}-${CARS[state.carIdx].id}-${width}x${height}-${fps}fps.mp4`;
    state.lastExport = { blob: res.blob, name, codec: res.codec, width, height, fps, frames };
    result = { blob: res.blob, name, codec: res.codec, size: res.blob.size, width, height, fps, frames };
    if (opts.autoDownload !== false) downloadBlob(res.blob, name);
    if (!opts.noModal) {
      setExportUI({ title: '4K60 MASTER READY', desc: `${name} · ${(res.blob.size / 1048576).toFixed(1)} MB · ${res.codec}. The download has started. If your browser blocked it, use the button below.`, stage: 'COMPLETE', pct: 1, frame: frames, frames, elapsed: (performance.now() - t0) / 1000, done: true, downloadReady: true });
    }
  } catch (err) {
    const aborted = err && err.name === 'AbortError';
    result = { error: aborted ? 'cancelled' : (err && err.message ? err.message : String(err)) };
    if (!opts.noModal) setExportUI({ title: aborted ? 'EXPORT CANCELLED' : 'EXPORT FAILED', desc: aborted ? 'No file was saved. You can start the export again at any time.' : (err && err.message ? err.message : 'Unknown encoder error.'), stage: aborted ? 'CANCELLED' : 'ERROR', elapsed: (performance.now() - t0) / 1000, done: true, error: true });
  } finally {
    exportAbort = null; exportRunning = false; state.exporting = false;
    canvas.style.width = ''; canvas.style.height = '';
    renderer.setPixelRatio(prev.pr); renderer.setSize(prev.cssW || window.innerWidth, prev.cssH || window.innerHeight, false);
    composer.setPixelRatio(prev.pr); composer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight; camera.updateProjectionMatrix();
    // restore the interactive state exactly where the user left it
    state.screen = prev.screen; state.cover = prev.cover; state.playing = prev.playing; state.garageOpen = prev.garageOpen;
    refreshModeBody(); syncPickStates();
    if (state.screen === 'drive') {
      initDrive();
    } else if (state.screen === 'cover') {
      setFilmTime(COVER_T, { seek: true });
    } else {
      state.playing = false; refreshPlayButton(); setFilmTime(Math.min(prev.filmT, DURATION), { seek: true });
    }
    if (opts.noModal) setExportModal(false);
  }
  return result;
}
function openExportDialog() {
  if (exportRunning) { setExportModal(true); return; }
  setExportModal(true);
  setExportUI({
    title: 'Ready to render 3840 × 2160 · 60 FPS', desc: 'This renders the 26 second film (1,560 frames) from the live world and encodes an MP4 with WebCodecs. Rendering is CPU/GPU heavy and can take several minutes at 4K. Keep the tab in the foreground.', stage: 'READY TO START', pct: 0, frame: 0, frames: FRAMES, elapsed: 0, done: false, downloadReady: false,
  });
  $('exDownload').disabled = false; $('exDownload').style.opacity = 1; $('exDownload').textContent = 'START 4K60 EXPORT';
  $('exCancel').textContent = 'CLOSE';
  state.exportDialogArmed = true;
}
function bindExportModal() {
  $('exCancel').addEventListener('click', () => {
    if (exportRunning && exportAbort) { exportAbort.abort(); return; }
    state.exportDialogArmed = false; setExportModal(false);
  });
  $('exDownload').addEventListener('click', () => {
    if (exportRunning) return;
    if (state.exportDialogArmed) {
      state.exportDialogArmed = false;
      runExport({});
    } else if (state.lastExport) {
      downloadBlob(state.lastExport.blob, state.lastExport.name);
    }
  });
}

/* ============================================================
   EVENT BINDINGS
   ============================================================ */
function bindUI() {
  buildCarPicks($('carPicks')); buildCarPicks($('carPicksDrive'));
  // tick marks on the film timeline
  const ticks = $('ticks'); ticks.innerHTML = '';
  for (const c of CUTS) { if (c <= 0 || c >= DURATION) continue; const i = document.createElement('i'); i.style.left = (c / DURATION * 100) + '%'; ticks.appendChild(i); }
  const ci = document.createElement('i'); ci.className = 'cover'; ci.style.left = (COVER_T / DURATION * 100) + '%'; ticks.appendChild(ci);

  document.querySelectorAll('[data-city]').forEach(b => b.addEventListener('click', () => selectCity(b.dataset.city)));
  document.querySelectorAll('[data-car]').forEach(b => b.addEventListener('click', () => selectCar(parseInt(b.dataset.car, 10))));
  document.querySelectorAll('[data-time]').forEach(b => b.addEventListener('click', () => selectTimeMode(b.dataset.time)));

  $('playBtn').addEventListener('click', playFilmFromStart);
  $('driveBtn').addEventListener('click', startDrive);
  $('coverExportBtn').addEventListener('click', openExportDialog);
  $('exportBtn').addEventListener('click', openExportDialog);
  $('filmPlay').addEventListener('click', toggleFilmPlay);
  $('filmReplay').addEventListener('click', replayFilm);
  $('filmCover').addEventListener('click', goCover);
  $('filmJumpDrive').addEventListener('click', startDrive);
  $('filmCityBtn').addEventListener('click', () => selectCity(state.cityId === 'sf' ? 'tokyo' : 'sf'));
  $('filmCarBtn').addEventListener('click', () => selectCar((state.carIdx + 1) % CARS.length));
  $('filmMute').addEventListener('click', toggleMute);
  $('driveMute').addEventListener('click', toggleMute);
  $('filmHint').addEventListener('click', () => $('filmHint').classList.add('off'));

  const sc = $('scrub');
  sc.addEventListener('pointerdown', () => { if (state.screen === 'film' && state.playing) { state.playing = false; refreshPlayButton(); } });
  sc.addEventListener('input', () => {
    if (state.screen !== 'film' || state.exporting) return;
    state.playing = false; refreshPlayButton();
    setFilmTime(parseFloat(sc.value), { seek: true });
  });

  $('camBtn').addEventListener('click', cycleDriveCam);
  document.querySelectorAll('#camRow [data-cam]').forEach(b => b.addEventListener('click', () => { state.camMode = parseInt(b.dataset.cam, 10); if (state.drive) state.drive.camSnap = true; $('camBtn').textContent = camBtnLabel(); syncPickStates(); }));
  $('timeCycleBtn').addEventListener('click', () => selectTimeMode(state.timeMode==='auto'?'day':state.timeMode==='day'?'night':state.timeMode==='night'?'route':'auto'));
  const toggleGarage = (force) => { if (state.screen !== 'drive') return; state.garageOpen = force ?? !state.garageOpen; if (state.garageOpen) releaseTouch(); $('garage').classList.toggle('hidden', !state.garageOpen); };
  $('driveGarageBtn').addEventListener('click', () => toggleGarage());
  $('garageClose').addEventListener('click', () => toggleGarage(false));
  $('driveFilmBtn').addEventListener('click', () => { if (state.exporting) return; toggleGarage(false); goCover(); });
  $('driveRestart').addEventListener('click', () => { toggleGarage(false); initDrive(); showToast('RUN RESTARTED', 1400); });
  $('driveCoverBtn').addEventListener('click', () => { toggleGarage(false); goCover(); });

  bindExportModal();

  window.addEventListener('keydown', (e) => {
    const k = e.code;
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k)) {
      keys[k] = true;
      if (state.screen === 'drive' || k === 'Space') e.preventDefault();
    }
    if (e.repeat) return;
    if (state.exporting) return;
    if (k === 'Enter' && state.screen === 'cover') { playFilmFromStart(); return; }
    if (state.screen === 'film') {
      if (k === 'Space') { toggleFilmPlay(); e.preventDefault(); }
      else if (k === 'ArrowLeft') { state.playing = false; refreshPlayButton(); setFilmTime(state.filmT - 1 / FPS * 6, { seek: true }); e.preventDefault(); }
      else if (k === 'ArrowRight') { state.playing = false; refreshPlayButton(); setFilmTime(state.filmT + 1 / FPS * 6, { seek: true }); e.preventDefault(); }
      else if (k === 'Home') { state.playing = false; refreshPlayButton(); setFilmTime(0, { seek: true }); }
      else if (k === 'KeyM') toggleMute();
      else if (k === 'Escape') goCover();
    } else if (state.screen === 'drive') {
      if (k === 'KeyC') cycleDriveCam();
      else if (k === 'KeyT') selectTimeMode(state.timeMode==='auto'?'day':state.timeMode==='day'?'night':state.timeMode==='night'?'route':'auto');
      else if (k === 'KeyM') toggleMute();
      else if (k === 'KeyR') { initDrive(); showToast('RUN RESTARTED', 1200); }
      else if (k === 'Escape') { if (state.garageOpen) toggleGarage(false); else goCover(); }
    } else if (state.screen === 'cover') {
      if (k === 'Space') { playFilmFromStart(); e.preventDefault(); }
      else if (k === 'KeyM') toggleMute();
    }
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; releaseTouch(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { for (const k in keys) keys[k] = false; releaseTouch(); } });
  // touch controls: hold a button to press its key, release to let go
  document.querySelectorAll('#touchCtrl [data-key]').forEach(b => {
    const k = b.dataset.key;
    const down = (e) => {
      e.preventDefault();
      keys[k] = true; b.classList.add('on');
      if (k === 'Space' || k === 'KeyW') audio.init();
      if (b.setPointerCapture && e.pointerId !== undefined) { try { b.setPointerCapture(e.pointerId); } catch (_) {} }
    };
    const up = (e) => { if (e) e.preventDefault(); keys[k] = false; b.classList.remove('on'); };
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', () => { keys[k] = false; b.classList.remove('on'); });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
  });
}
function toggleMute() {
  if (!audio.ctx) audio.init();
  state.muted = audio.toggleMute();
  refreshModeBody();
  showToast(state.muted ? 'SOUND MUTED' : 'SOUND ON', 1000);
}

/* ============================================================
   RESIZE + MAIN LOOP
   ============================================================ */
function onResize() {
  if (state.exporting) return;
  const w = window.innerWidth, h = window.innerHeight;
  if (!w || !h) return;
  if (IS_TOUCH && (camera.aspect > 1) !== (w > h)) releaseTouch();
  curDPR = targetDPR();
  renderer.setPixelRatio(curDPR); renderer.setSize(w, h, false);
  composer.setPixelRatio(curDPR); composer.setSize(w, h);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (state.screen === 'cover') setFilmTime(COVER_T, { seek: true });
  else if (state.screen === 'film' && !state.playing) setFilmTime(state.filmT, { seek: true });
  else if (state.screen === 'drive' && state.drive) { state.drive.camSnap = true; }
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 220));
if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

function frame(now) {
  requestAnimationFrame(frame);
  if (state.exporting) return;
  const rawDt = lastNow ? Math.min(0.06, Math.max(0.001, (now - lastNow) / 1000)) : 0.016; lastNow = now;
  adaptQuality(rawDt);
  state.worldTime += rawDt;
  if (state.screen === 'cover') {
    // clean, genuine cover frame: the world is held at 17.707 s
    audio.update({ active: true, cover: true, paused: true, kmh: 0, rpm: 1200, gear: 1 });
    return; // no redraw needed unless the user changes city/car/time
  }
  if (state.screen === 'film') {
    if (state.playing) {
      const prev = state.filmT;
      let t = prev + rawDt;
      if (t >= DURATION - 0.0002) { t = DURATION; state.playing = false; refreshPlayButton(); }
      if (prev < 3.6 && t >= 3.6) $('filmHint').classList.add('off');
      const sm = sampleFilm(filmData, t).frame;
      filmCues(prev, t);
      setFilmTime(t, { dt: rawDt });
      audio.update(filmAudioState(sm));
    } else {
      const sm = sampleFilm(filmData, state.filmT).frame;
      audio.update(filmAudioState(sm));
    }
    return;
  }
  if (state.screen === 'drive') {
    if (!state.garageOpen) updateDriveStep(rawDt);
    else updateDriveCamera(rawDt);
    fx.setScale(renderer.domElement.height, camera.fov);
    render();
  }
}

/* ============================================================
   BOOT
   ============================================================ */
function boot() {
  if (params.has('dpr')) curDPR = Math.min(2, Math.max(0.5, parseFloat(params.get('dpr')) || 1));
  if (params.has('dpr')) { renderer.setPixelRatio(curDPR); composer.setPixelRatio(curDPR); onResize(); }
  buildCarForCurrent();
  rebuildWorld();
  bindUI();
  refreshPlayButton();
  state.screen = 'cover'; state.cover = true; state.playing = false;
  refreshModeBody(); syncPickStates();
  $('timeCycleBtn').textContent = timeBtnLabel();
  setFilmTime(COVER_T, { seek: true });
  // wait one frame so fonts/layout settle, then reveal the cover
  requestAnimationFrame(() => {
    render();
    requestAnimationFrame(() => {
      const l = $('loader'); l.classList.add('done'); setTimeout(() => { l.style.display = 'none'; }, 700);
      window.__edenReady = true;
      document.body.classList.add('ready');
      if (!IS_TOUCH) showToast('COVER · ACTUAL FRAME AT 17.707 S · PRESS PLAY FILM', 2600);
    });
  });
  requestAnimationFrame(frame);
}

/* debug + QA surface (read-only helpers for tests; no gameplay shortcuts are hidden here) */
window.__eden = {
  state, keys, CITIES, CARS, SHOTS, EVENTS, audio,
  get world() { return world; }, get car() { return car; }, get fx() { return fx; }, get renderer() { return renderer; }, get camera() { return camera; }, get composer() { return composer; }, get filmData() { return filmData; },
  startFilm: playFilmFromStart, toggleFilmPlay, replayFilm, goCover, startDrive, selectCity, selectCar, selectTimeMode, cycleDriveCam, initDrive,
  setFilmTime, render, sampleFilm: (t) => sampleFilm(filmData, t), cameraForShot,
  stepDrive: (seconds, over = {}) => { const saved = {}; for (const k in over) { saved[k] = keys[k]; keys[k] = over[k]; } const n = Math.max(1, Math.round(seconds / 0.016)); for (let i = 0; i < n; i++) { state.worldTime += seconds / n; updateDriveStep(seconds / n); } for (const k in saved) keys[k] = saved[k]; render(); return window.__eden.getDriveInfo(); },
  getDriveInfo() { const d = state.drive; if (!d) return null; const fa = car ? car.hubs.filter(h => h.front).map(h => Number(h.pivot.rotation.y.toFixed(3))) : []; return { x: +d.x.toFixed(2), z: +d.z.toFixed(2), s: +(-d.z).toFixed(1), kmh: +(Math.abs(d.speed) * 3.6).toFixed(1), steer: +d.steer.toFixed(3), air: !!d.air, dayMix: +state.dayMix.toFixed(3), camMode: state.camMode, spin: d.spins.map(v => +v.toFixed(2)), frontAngles: fa }; },
  get info() { return { city: state.cityId, car: CARS[state.carIdx].id, screen: state.screen, filmT: +state.filmT.toFixed(3), playing: state.playing, dayMix: +state.dayMix.toFixed(3), dpr: renderer.getPixelRatio(), quality: +qualityScale.toFixed(2), size: [renderer.domElement.width, renderer.domElement.height], calls: renderer.info.render.calls, tris: renderer.info.render.triangles, counts: world ? world.counts : null, fx: fx ? { add: fx.add.count, alpha: fx.alpha.count } : null }; },
  runExport, openExportDialog, async exportTest(opts = {}) { return await runExport({ width: opts.width || 640, height: opts.height || 360, fps: opts.fps || 24, frames: opts.frames || 24, bitrate: opts.bitrate || 2_500_000, autoDownload: false, noModal: true, preferredCodec: opts.preferredCodec, returnResult: true }); },
  pickCodec,
};

try { boot(); } catch (err) {
  console.error(err);
  const f = $('fatal'); f.classList.add('show'); f.textContent = 'EDENFALL failed to build: ' + (err && err.message ? err.message : err) + '. Reload, or use a current desktop Chrome or Edge.';
  window.__bootError = String(err && err.stack || err);
}
