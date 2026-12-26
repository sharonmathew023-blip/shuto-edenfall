import * as THREE from 'three';
import { clamp, lerp } from './util.js';

/* ============================================================
   COLOR GRADING PASS
   Film-style split toning, saturation, contrast, vignette and fine
   grain. Runs after tone mapping, so it works on display values.
   ============================================================ */
export const GRADE_SHADER = {
  name: 'EdenfallGrade',
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 1.08 },
    uContrast: { value: 1.05 },
    uShadowTint: { value: new THREE.Vector3(1, 1, 1) },
    uHighlightTint: { value: new THREE.Vector3(1, 1, 1) },
    uVignette: { value: 0.24 },
    uGrain: { value: 0.025 },
    uPixel: {value: new THREE.Vector2()},
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main(){
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uSaturation, uContrast, uVignette, uGrain, uTime;
    uniform vec3 uShadowTint, uHighlightTint;
    uniform vec2 uPixel;
    varying vec2 vUv;
    float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // Edge-aware smoothing across thin high-contrast geometry only.
      vec3 n=texture2D(tDiffuse,vUv+vec2(0.,uPixel.y)).rgb;
      vec3 s=texture2D(tDiffuse,vUv-vec2(0.,uPixel.y)).rgb;
      vec3 e=texture2D(tDiffuse,vUv+vec2(uPixel.x,0.)).rgb;
      vec3 w=texture2D(tDiffuse,vUv-vec2(uPixel.x,0.)).rgb;
      vec2 edge=abs(vec2(luma(n-s),luma(e-w)));
      float mixAA=smoothstep(.12,.56,max(edge.x,edge.y));
      c=mix(c,(n+s+e+w)*.25,.285*mixAA);
      // split toning: cool shadows, warm highlights
      c *= mix(uShadowTint, uHighlightTint, smoothstep(0.08, 0.72, luma(c)));
      // small cool lift in the blacks
      c += vec3(0.004, 0.006, 0.011) * (1.0 - c);
      // saturation, then contrast around mid grey
      c = mix(vec3(luma(c)), c, uSaturation);
      c = (c - 0.5) * uContrast + 0.5;
      // vignette
      vec2 q = vUv - 0.5;
      c *= clamp(1.0 - dot(q, q) * uVignette * 2.4, 0.0, 1.0);
      // fine film grain, steady inside each frame
      float g = hash21(floor(vUv * vec2(1920.0, 1080.0)) + floor(uTime * 24.0) * 3.7) - 0.5;
      c += g * uGrain;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};

// Highlight and shadow tints as [night, day] per city.
// Tokyo: magenta highlights over cyan shadows. San Francisco: amber highlights over cool blue shadows.
const TINTS = {
  tokyo: { hi: [[1.05, 0.985, 1.06], [1.03, 1.0, 1.02]], lo: [[0.94, 1.0, 1.08], [0.98, 1.0, 1.02]] },
  sf: { hi: [[1.07, 1.0, 0.93], [1.04, 1.0, 0.96]], lo: [[0.95, 1.0, 1.06], [0.98, 1.0, 1.02]] },
};
const setTint = (target, [night, day], mix) => target.set(
  lerp(night[0], day[0], mix), lerp(night[1], day[1], mix), lerp(night[2], day[2], mix),
);

/** Push the current city, time of day and screen into the grading pass. */
export function applyGrade(pass, { cityId, dayMix, screen, time = 0 }) {
  const u = pass.uniforms;
  const mix = clamp(dayMix, 0, 1);
  const filmLike = screen === 'film' || screen === 'cover';
  const tint = TINTS[cityId] || TINTS.sf;
  setTint(u.uHighlightTint.value, tint.hi, mix);
  setTint(u.uShadowTint.value, tint.lo, mix);
  u.uSaturation.value = lerp(1.12, 1.05, mix) * (filmLike ? 1.0 : 0.97);
  u.uContrast.value = lerp(1.06, 1.03, mix) * (filmLike ? 1.0 : 0.985);
  u.uVignette.value = filmLike ? 0.3 : 0.2;
  u.uGrain.value = filmLike ? 0.03 : 0.018;
  u.uTime.value = time;
}
