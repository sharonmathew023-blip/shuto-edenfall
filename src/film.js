import { clamp, lerp, smooth, smoother } from './util.js';
import {
  DURATION, FPS, FRAMES, COVER_T, CAR_SPEC, SHOTS, shotAt, filmStation, filmCarX, filmCarY, filmPitch, filmAir, filmAirU,
  roadX, roadYaw, roadBaseY, deckY, GAP_START, GAP_END, TUNNEL_S, TAKEOFF_T, LANDING_T, T_KEYS, SKYWALK_S,
} from './config.js';

const HALF_T = Math.abs(CAR_SPEC.hubs.FR[0] - CAR_SPEC.hubs.FL[0]);
const WHEEL_R = CAR_SPEC.wheelR;
const WB = CAR_SPEC.wheelbase;

function yawAtS(s) {
  // car heading from road centreline + lane offset
  const s0 = s - 0.5, s1 = s + 0.5;
  const dx = (roadX(s1) + laneAt(s1)) - (roadX(s0) + laneAt(s0));
  return Math.atan2(-dx, 1);
}
let _laneFn = null;
export function setLaneFn(fn) { _laneFn = fn; }
function laneAt(s) { return _laneFn ? _laneFn(s) : 0; }

export function bhp(s) {
  // brake horsepower helper unused; kept for readability of gear curve
  return s;
}

export function gearInfo(kmh, throttle = 1) {
  const limits = [0, 58, 96, 138, 182, 228, 278, 420];
  let g = 1; while (g < limits.length - 1 && kmh > limits[g]) g++;
  const lo = limits[g - 1], hi = limits[g];
  const frac = clamp((kmh - lo) / (hi - lo), 0, 1);
  const rpm = 1200 + frac * 6400 + (g === 1 ? 0 : 250) + Math.sin(frac * Math.PI) * 250;
  return { gear: g, rpm: clamp(rpm, 900, 8200) };
}

/**
 * Deterministic film data sampled at 60 Hz from the station timing.
 * Rows 0..1559 = 1,560 output frames; row 1560 is the 26.000 s boundary.
 */
export function buildFilmData(city, laneFn) {
  setLaneFn(laneFn);
  const frames = [];
  const phases = [new Float32Array(FRAMES + 1), new Float32Array(FRAMES + 1), new Float32Array(FRAMES + 1), new Float32Array(FRAMES + 1)];
  let prevS = filmStation(0);
  for (let i = 0; i <= FRAMES; i++) {
    const t = i / FPS, s = filmStation(t);
    const x = filmCarX(t), y = filmCarY(t), z = -s;
    const yaw = yawAtS(s);
    const pitch = filmPitch(t);
    const air = filmAir(t);
    const ds = s - prevS; prevS = s;
    // signed curvature and Ackermann steer angle
    let kappa = 0;
    if (!air) {
      const y0 = yawAtS(s - 1.5), y1 = yawAtS(s + 1.5);
      kappa = (y1 - y0) / 3.0;
    }
    let steer = clamp(Math.atan(WB * kappa) * 1.35, -0.32, 0.32);
    // gentle countersteer as the car leaves the lip and a small correction after touchdown
    if (air) { const u = filmAirU(t); steer = lerp(0.045, -0.035, smooth(0.2, 0.9, u)); }
    if (t > LANDING_T) {
      const a = t - LANDING_T;
      steer += Math.exp(-a * 2.6) * Math.sin(a * 9.5) * 0.05 + Math.exp(-a * 1.2) * 0.012;
    }
    // driver's line change under load in the first shear (subtle steering wiggle)
    if (t > 2.7 && t < 4.7) steer += Math.sin((t - 2.7) * 2.1) * 0.022 * Math.sin(clamp((t - 2.7) / 2.0, 0, 1) * Math.PI);
    const speed = Math.abs(ds) * FPS; // m/s
    const kmh = speed * 3.6;
    const g = gearInfo(kmh);
    const prog = smooth(0, 1, Math.pow(clamp(t / DURATION, 0, 1), 0.92));
    const dayMix = lerp(city.filmDay[0], city.filmDay[1], prog);
    frames.push({
      t, s, x, y, z, yaw, pitch, air, u: filmAirU(t), speed, kmh, gear: g.gear, rpm: g.rpm, steer, kappa, dayMix,
      shot: shotAt(t).id,
    });
    // wheel phases: integrate signed distance at each hub along its own rolling direction
    if (i > 0) {
      const prev = frames[i - 1];
      let dL, dR, spinScale = 1;
      if (air) {
        // carry forward angular momentum with slight drag; blend back gradually after touchdown
        dL = dR = speed * (1 / FPS) * (0.985 - 0.015 * clamp(t - TAKEOFF_T, 0, 4) / 4);
      } else {
        const k = Math.abs(kappa), dsAbs = Math.abs(ds), sign = ds >= 0 ? 1 : -1;
        dL = dsAbs * (1 - HALF_T * k) * sign; dR = dsAbs * (1 + HALF_T * k) * sign;
        if (t < LANDING_T + 0.25 && t > LANDING_T) {
          const bl = smooth(0, 0.22, t - LANDING_T); spinScale = lerp(0.9, 1.0, bl);
        }
      }
      // forward travel along -Z: wheel angle.x = -distance / R
      phases[0][i] = phases[0][i - 1] - (dL / WHEEL_R) * spinScale;
      phases[1][i] = phases[1][i - 1] - (dR / WHEEL_R) * spinScale;
      phases[2][i] = phases[2][i - 1] - (dL / WHEEL_R) * spinScale;
      phases[3][i] = phases[3][i - 1] - (dR / WHEEL_R) * spinScale;
    }
  }
  return { frames, phases, city };
}

export function sampleFilm(data, t) {
  const f = clamp(t, 0, DURATION) * FPS;
  const i0 = Math.min(FRAMES, Math.floor(f)), i1 = Math.min(FRAMES, i0 + 1), k = clamp(f - i0, 0, 1);
  const a = data.frames[i0], b = data.frames[i1];
  const ph = [0, 1, 2, 3].map(j => lerp(data.phases[j][i0], data.phases[j][i1], k));
  const frame = {
    t, s: lerp(a.s, b.s, k), x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k),
    yaw: lerp(a.yaw, b.yaw, k), pitch: lerp(a.pitch, b.pitch, k), air: a.air, u: lerp(a.u, b.u, k),
    speed: lerp(a.speed, b.speed, k), kmh: lerp(a.kmh, b.kmh, k), gear: a.gear, rpm: lerp(a.rpm, b.rpm, k),
    steer: lerp(a.steer, b.steer, k), kappa: lerp(a.kappa, b.kappa, k), dayMix: lerp(a.dayMix, b.dayMix, k), shot: a.shot,
  };
  return { frame, phases: ph };
}

/* ============================================================
   CAMERA DIRECTION
   The car pose stays continuous across cuts; the camera cuts cleanly at shot boundaries.
   ============================================================ */
export function cameraForShot(t, f) {
  // forward/right basis of the car (ignores pitch)
  const fx = -Math.sin(f.yaw), fz = -Math.cos(f.yaw);
  const rx = Math.cos(f.yaw), rz = -Math.sin(f.yaw);
  const car = { x: f.x, y: f.y, z: f.z };
  const shot = shotAt(t).id;
  let bx, by, bz, lx, ly, lz, fov, k = 0, name = SHOTS[shot].name;
  const setLook = (along, side, up) => { lx = car.x + fx * along + rx * side; ly = car.y + up; lz = car.z + fz * along + rz * side; };
  const setPos = (behind, side, up) => { bx = car.x - fx * behind + rx * side; by = car.y + up; bz = car.z - fz * behind + rz * side; };

  if (shot === 0) {
    k = smoother(t / 2.28);
    setPos(lerp(7.7, 7.0, k), lerp(2.5, 3.0, k), lerp(1.05, 1.25, k));
    setLook(lerp(8, 10, k), 0.25, 0.82); fov = lerp(54, 50, k);
  } else if (shot === 1) {
    k = smoother((t - 2.28) / (5.52 - 2.28));
    setPos(lerp(5.9, 6.8, k), lerp(3.7, 2.3, k), lerp(1.0, 1.55, k));
    setLook(lerp(6.5, 8.0, k), lerp(0.2, -0.1, k), 0.72); fov = lerp(52, 50, k);
  } else if (shot === 2) {
    k = smoother((t - 5.52) / (9.54 - 5.52));
    // rise behind the car, pass the arcade and plaza, then swing ahead/left to look back
    // at the skywalk as its free support tears away and the deck rotates down behind the car.
    const back = smooth(6.5, 7.75, t);
    // Swing ahead while the deck is still intact, clear it, then back up and look back at
    // the failing skywalk with the hero car approaching and passing underneath.
    const ahead = lerp(-7.5, 18.5, back) - smooth(8.4, 9.6, t) * 5.5;
    const side = lerp(lerp(1.8, -1.8, k), -2.9, back) + smooth(8.4, 9.6, t) * 0.4;
    const high = lerp(2.35, 2.25, back);
    bx = car.x + fx * ahead + rx * side; by = car.y + high; bz = car.z + fz * ahead + rz * side;
    const swX = roadX(SKYWALK_S) + 2.0, swY = 7.0, swZ = -SKYWALK_S;
    lx = lerp(car.x + fx * 7.2 + rx * 0.2, swX + 3.0, back);
    ly = lerp(car.y + 1.05, swY + 0.5, back);
    lz = lerp(car.z + fz * 7.2, swZ, back);
    fov = lerp(55, 53, back);
  } else if (shot === 3) {
    k = smoother((t - 9.54) / (15.17 - 9.54));
    setPos(lerp(6.5, 7.2, k), lerp(-1.2, 0.0, k), lerp(1.1, 0.86, k));
    setLook(lerp(10, 7.5, k), 0, 0.88); fov = lerp(52, 43, k);
  } else if (shot === 4) {
    // signature front three-quarter tracking shot, car in the lower middle to right
    k = smoother(clamp((t - 15.17) / (18.067 - 15.17), 0, 1));
    // Front three-quarter from the car's right front corner. Aiming slightly past the car to
    // its +X side places the car low-right while the pale burning hotel sits screen-left and
    // the dark braced tower sits screen-right, with the street canyon between them.
    const ahead = lerp(8.1, 7.1, k), side = lerp(1.95, 1.72, k), high = lerp(1.86, 1.66, k);
    bx = car.x + fx * ahead + rx * side; by = car.y + high; bz = car.z + fz * ahead + rz * side;
    const aim = lerp(1.75, 2.1, k);
    lx = car.x + fx * 0.3 + rx * aim; ly = car.y + lerp(1.6, 1.95, k); lz = car.z + fz * 0.3 + rz * aim;
    fov = lerp(57, 55, k);
    const cover = clamp(1 - Math.abs(t - COVER_T) / 0.24, 0, 1);
    bx += rx * cover * 0.08; by += cover * 0.05;
  } else if (shot === 5) {
    k = smoother(clamp((t - 18.067) / (18.23 - 18.067), 0, 1));
    setPos(6.6, 1.45, 0.82); setLook(6.2, 0.1, 0.72); fov = 50;
    if (t > LANDING_T) { const a = t - LANDING_T; ly += Math.exp(-a * 9) * Math.sin(a * 30) * 0.035; }
  } else if (shot === 6) {
    k = smoother((t - 18.23) / (21.65 - 18.23));
    setPos(lerp(6.8, 7.7, k), lerp(1.8, 2.25, k), lerp(0.95, 1.25, k));
    setLook(lerp(8.2, 8.8, k), 0.1, 0.82); fov = lerp(50, 54, k);
  } else {
    k = smoother(clamp((t - 21.65) / (26 - 21.65), 0, 1));
    const behind = lerp(8.4, 10, k), side = lerp(2.8, 3.35, k), high = lerp(2.3, 1.15, k);
    // the camera settles just outside the portal while the car goes on into the lit tunnel
    const settle = smooth(0.4, 1.0, k);
    const camS = lerp(f.s - behind, TUNNEL_S - 16.5, settle);
    bx = roadX(camS) + side; bz = -camS; by = roadBaseY(camS) + high;
    const lookBlend = lerp(0.0, 1.0, smooth(0.55, 1.0, k));
    lx = lerp(car.x + fx * 8.5, car.x, lookBlend); ly = lerp(car.y + 0.86, car.y + 0.68, lookBlend); lz = lerp(car.z + fz * 8.5, car.z, lookBlend);
    fov = lerp(54, 50, k);
  }
  return { pos: [bx, by, bz], look: [lx, ly, lz], fov, shot, name };
}

export function shotProgress(t) { const sh = shotAt(t); return { shot: sh, local: clamp((t - sh.start) / (sh.end - sh.start), 0, 1) }; }
export { COVER_T };
