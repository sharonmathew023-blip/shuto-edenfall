import { clamp, lerp, smooth, smoother, makePchip, makeEaseKeys } from './util.js';

export const DURATION = 26.0;
export const FPS = 60;
export const FRAMES = 1560;
export const COVER_T = 17.707;
export const SHUTTER = 1 / 110;

/* World dimensions follow the brief: metres, +Y up, forward along -Z, right along +X. */
export const ROAD_HALF = 10;
export const LANE_HW = 3.3;
export const RAMP_START = 816.53;   // 80.46 m launch lip ends at 897.0
export const GAP_START = 896.99;
export const GAP_END = 963.32;
export const LIP_HEIGHT = 2.65;
export const TUNNEL_S = 1470;
export const SAFE_S = 1448;
export const WORLD_START = -330;
export const WORLD_END = 1880;
export const SKYWALK_S = 547;
export const HERO_LEFT = [21.3, 0, -885];
export const HERO_RIGHT = [-48.0, 0, -886];

export const CAR_SPEC = {
  length: 4.76, width: 1.98, height: 1.14,
  hubs: {
    FL: [-0.860, 0.350, -1.273], FR: [0.860, 0.350, -1.273],
    RL: [-0.883, 0.370, 1.361], RR: [0.883, 0.370, 1.361],
  },
  wheelR: 0.365, wheelW: 0.31, wheelbase: 2.634,
};

export const CARS = [
  {
    id: 'aurelia', name: 'AURELIA GT', sub: 'LIQUID YELLOW · MID-ENGINE V8', base: '#ffc400', accent: '#ff5a1f',
    trim: '#121418', style: 'hyper', length: 4.76, width: 2.0, height: 1.12, topSpeed: 88, accel: 24.5, grip: 1.0,
  },
  {
    id: 'kurogane', name: 'KUROGANE RS', sub: 'MIDNIGHT CYAN · TRACK EDITION', base: '#12335f', accent: '#00d9ff',
    trim: '#0b0d12', style: 'wing', length: 4.72, width: 2.04, height: 1.1, topSpeed: 91, accel: 25.5, grip: 1.06,
  },
  {
    id: 'scarlet', name: 'SCARLET 427', sub: 'ROSSO CORSA · FRONT-ENGINE MUSCLE', base: '#d7261c', accent: '#ffb347',
    trim: '#15161a', style: 'muscle', length: 4.92, width: 2.02, height: 1.24, topSpeed: 86, accel: 23.2, grip: 0.94,
  },
  {
    id: 'ghost', name: 'GHOST ZERO', sub: 'PEARL WHITE · ELECTRIC HYPERCAR', base: '#e6ebef', accent: '#36f2ff',
    trim: '#0c1016', style: 'ev', length: 4.78, width: 2.0, height: 1.08, topSpeed: 93, accel: 27.0, grip: 1.04,
  },
];

export const CITIES = {
  sf: {
    id: 'sf', name: 'SAN FRANCISCO', region: 'EMBARCADERO · CALIFORNIA', short: 'SF',
    tagline: 'The bay is rising. Outrun the fracture.',
    lede: 'A storm-lit boulevard, a breaking skywalk and a leap across the breached waterfront.',
    tunnel: 'BAY TUNNEL', tunnelSub: 'EMBARCADERO · EASTBOUND', skywalk: 'GLASS SKYWALK', bridge: 'GOLDEN GATE',
    filmDay: [0.88, 0.065], driveDay: [0.86, 0.08], rain: 0.38, wet: 1.0, rail: true, cableCar: true, baySide: -1,
    seed: 20261215,
    timeNames: ['NIGHTFALL', 'BLUE HOUR', 'GOLDEN HOUR'],
    sky: {
      topDay: '#2c6ab5', topNight: '#050a1c', horizonDay: '#ffd09a', horizonNight: '#1c2d54',
      sunDay: '#fff0d8', sunNight: '#a8c2ff', cloudDay: '#d6d6e2', cloudNight: '#111a33',
      fogDay: '#c4c2c8', fogNight: '#101c36', hemiSkyDay: '#dbe8ff', hemiSkyNight: '#425a9e',
      hemiGroundDay: '#897966', hemiGroundNight: '#1b2130', exposureDay: 0.96, exposureNight: 1.12,
      sunI: [3.5, 0.7], hemiI: [1.35, 1.15], wetTint: '#0b0e16', waterDay: '#1d5a66', waterNight: '#081a2c',
    },
    signs: ['HOTEL', 'CAFE', 'MARKET', 'BAY BOOKS', 'OYSTER BAR', 'NOODLE', 'FERRY', 'GALLERY', 'COFFEE', 'SEAFOOD'],
    signColors: ['#ffb347', '#ff5b3d', '#ffd27a', '#5fe8ff', '#ff7f6e', '#9af2c1'],
    buildingStyles: ['sfGlass', 'sfDeco', 'sfBrick', 'sfCream', 'sfVictorian', 'sfHotel', 'sfGlass'],
  },
  tokyo: {
    id: 'tokyo', name: 'TOKYO', region: 'SHUTO CORRIDOR · TOKYO BAY', short: 'TYO',
    tagline: 'Neon rain. Red sky at dawn. No brakes.',
    lede: 'A midnight expressway canyon that breaks into first light over Tokyo Bay.',
    tunnel: 'TOKYO BAY TUNNEL', tunnelSub: 'BAYSHORE ROUTE · 湾岸線', skywalk: 'NEON SKYWALK', bridge: 'RAINBOW BRIDGE',
    filmDay: [0.035, 0.83], driveDay: [0.045, 0.82], rain: 0.95, wet: 1.0, rail: false, cableCar: false, baySide: -1,
    seed: 771203,
    timeNames: ['MIDNIGHT', 'PRE-DAWN', 'FIRST LIGHT'],
    sky: {
      topDay: '#2f6fbd', topNight: '#070720', horizonDay: '#ffe0c8', horizonNight: '#35205c',
      sunDay: '#fff0e0', sunNight: '#b2b8ff', cloudDay: '#e2ddea', cloudNight: '#1a1238',
      fogDay: '#cfcbdc', fogNight: '#181132', hemiSkyDay: '#d8e4ff', hemiSkyNight: '#514698',
      hemiGroundDay: '#80708a', hemiGroundNight: '#211a33', exposureDay: 0.94, exposureNight: 1.12,
      sunI: [3.3, 0.72], hemiI: [1.32, 1.18], wetTint: '#080b16', waterDay: '#34506f', waterNight: '#071024',
    },
    signs: ['カラオケ', '居酒屋', 'ラーメン', '寿司', 'ホテル', '漫画', '東京', 'ネオン', 'KARAOKE 24H', 'SYNTH', '零-ZERO', 'MANGA', 'SHUTO', 'EDENFALL', '未来', '夜露', 'HYPER', 'RAMEN'],
    signColors: ['#19e6ff', '#ff2bd6', '#ffb340', '#ff4466', '#a27bff', '#67ffa1'],
    buildingStyles: ['tyoGlass', 'tyoDark', 'tyoShop', 'tyoResi', 'tyoGlass', 'tyoOffice', 'tyoShop'],
  },
};

/* Road centreline: smooth S-bends, then the causeway swings out along the bay toward the tunnel. */
const _roadX = makeEaseKeys([
  [-400, 0], [-220, -4.4], [-50, 0], [78, 2.6], [217, -3.1], [388, 5.8], [520, 0], [650, 5.6], [790, 4.6],
  [840, 2.2], [886, 0.8], [963.32, 0.8], [1080, 4.3], [1220, 18.0], [1360, 20.5], [1500, 25.4], [1600, 26.4], [1950, 28],
]);
export const roadX = (s) => _roadX(s);
export const roadDX = (s) => (_roadX(s + 0.5) - _roadX(s - 0.5));
export const roadYaw = (s) => Math.atan2(-roadDX(s), 1);

const _baseY = makeEaseKeys([[-400, 0],[-165,1.55],[-25,0],[105,1.18],[240,.02],[370,.92],[505,0],[730,0],[980,0],[1100,1.8],[1170,1.4],[1400,6.0],[1950,6.0]]);
export const roadBaseY = (s) => _baseY(s);
export const rampLift = (s) => (s <= RAMP_START ? 0 : s >= GAP_START ? LIP_HEIGHT : LIP_HEIGHT * smooth(RAMP_START, GAP_START, s));
/** Surface height for normal road. Does not include the launch lip. */
export const roadSurfaceY = (s) => roadBaseY(s);
/** Height of the film deck, including the ramp, ignoring the gap. */
export const deckY = (s) => roadBaseY(s) + rampLift(s);

// Crossfall from signed curvature, softened over a 36 m chord so the
// outside shoulder climbs progressively and the two jump lips stay level.
export function gradeBank(s) {
  const k=(roadX(s+18)+roadX(s-18)-2*roadX(s))/324;
  return -.052*Math.tanh(530*k)*(1-smooth(770,820,s)+smooth(975,1030,s))*(1-smooth(1400,1460,s));
}
export function trackY(s,lateral=0) {
  const centre=s<=GAP_START?deckY(s):roadBaseY(s);
  const open=1-smooth(808,841,s)+smooth(979,1010,s);
  const belt=Math.sin(.65*s+.12*lateral)*.006+Math.sin(s*.288-.3*lateral)*.011;
  const joint=Math.exp(-Math.pow(((s+1014)%52-26)*1.04,2))*.029;
  return centre+.016+gradeBank(s)*lateral+open*(belt+joint-.00018*lateral*lateral);
}

const _filmLane = makeEaseKeys([
  [-400, 2.2], [250, 2.2], [330, 3.4], [420, -1.5], [520, 0.5], [600, 1.8], [700, 2.0],
  [820, 0.15], [897, 0.0], [963.32, 0.0], [1050, 0.6], [1150, 2.2], [1520, 2.2], [1950, 2.2],
]);
export const filmLane = (s) => _filmLane(s);

/* Film station timing. The jump is about 66 m across, stretched over ~3.7 s of screen time. */
export const T_KEYS = [
  [0, 0], [2.28, 112], [5.52, 334], [8.60, 570], [9.54, 640], [13.90, 890], [14.30, 897],
  [15.17, 912], [17.707, 957.5], [18.067, 961.55], [18.09, 963.32], [18.23, 977],
  [21.65, 1228], [24.81, SAFE_S], [26, 1520],
];
const _filmS = makePchip(T_KEYS);
export const filmStation = (t) => clamp(_filmS(clamp(t, 0, DURATION)), -60, WORLD_END);
export const stationAt = (t) => filmStation(t);

export const TAKEOFF_T = 14.30;
export const LANDING_T = 18.09;
export const JUMP_APEX = 4.7;

export function filmAir(t) { return t >= TAKEOFF_T && t < LANDING_T; }
export function filmAirU(t) { return clamp((filmStation(t) - GAP_START) / (GAP_END - GAP_START), 0, 1); }
export function filmCarY(t) {
  const s = filmStation(t);
  if (t < TAKEOFF_T) return trackY(s,filmLane(s))-.016;
  if (t >= LANDING_T) return trackY(s,filmLane(s))-.016;
  const u = filmAirU(t);
  const y0 = deckY(GAP_START), y1 = roadBaseY(GAP_END);
  return lerp(y0, y1, u) + 4 * JUMP_APEX * u * (1 - u);
}
export function filmCarX(t) { const s = filmStation(t); return roadX(s) + filmLane(s); }

export function filmPitch(t) {
  const s = filmStation(t);
  if (t < TAKEOFF_T) return Math.atan((deckY(s + 0.8) - deckY(s - 0.8)) / 1.6);
  if (t >= LANDING_T) return 0;
  const u = filmAirU(t);
  return lerp(0.075, -0.055, smooth(0.18, 0.93, u));
}

export const CUTS = [0, 2.28, 5.52, 9.54, 15.17, 18.067, 18.23, 21.65, 26.0];
export const SHOTS = [
  { id: 0, name: 'ACCELERATION', start: 0, end: 2.28 },
  { id: 1, name: 'THE FIRST SHEAR', start: 2.28, end: 5.52 },
  { id: 2, name: 'FALLING GLASS', start: 5.52, end: 9.54 },
  { id: 3, name: 'THE ESCAPE LINE', start: 9.54, end: 15.17 },
  { id: 4, name: 'THE FALL', start: 15.17, end: 18.067 },
  { id: 5, name: 'TOUCHDOWN', start: 18.067, end: 18.23 },
  { id: 6, name: 'LANDING & RECOVERY', start: 18.23, end: 21.65 },
  { id: 7, name: 'A REAL DESTINATION', start: 21.65, end: 26.0 },
];
export function shotAt(t) {
  for (let i = SHOTS.length - 1; i >= 0; i--) if (t >= SHOTS[i].start) return SHOTS[i];
  return SHOTS[0];
}

/* Event times used by destruction, lighting and sound. */
export const EVENTS = {
  crackStart: 2.55, skywalk: 8.25, firstFalls: 6.1, slabStart: 10.1, rampBreak: 12.8,
  leftTower: 15.35, rightTower: 15.95, ignLeft: 15.95, ignRight: 16.55, igniteMain: 17.0,
  land: LANDING_T, safe: 24.81,
};

/* Tokyo and SF share the station timing. Time names and clock come from dayMix. */
export function timeOfDayInfo(city, dayMix) {
  const names = city.timeNames;
  const name = dayMix < 0.3 ? names[0] : dayMix < 0.62 ? names[1] : names[2];
  let clock;
  if (city.id === 'sf') {
    // 17:20 golden hour -> 20:55 night
    const m = Math.round(17 * 60 + 20 + (1 - dayMix) * 215);
    clock = `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  } else {
    // 00:40 midnight -> 05:50 first light
    const m = Math.round(40 + dayMix * 310);
    clock = `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
  return { name, clock };
}
