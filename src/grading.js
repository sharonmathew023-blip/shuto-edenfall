import * as THREE from 'three';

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
    uGain: { value: new THREE.Vector3(1, 1, 1) },
    uLift: { value: new THREE.Vector3(0, 0, 0) },
    uVignette: { value: 0.24 },
    uGrain: { value: 0.025 },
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
    uniform vec3 uShadowTint, uHighlightTint, uGain, uLift;
    varying vec2 vUv;
    float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // split toning: cool shadows, warm highlights
      c *= mix(uShadowTint, uHighlightTint, smoothstep(0.08, 0.72, luma));
      // lift / gain
      c = c * uGain + uLift * (1.0 - c);
      // saturation
      float l2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l2), c, uSaturation);
      // contrast around mid grey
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

const lerp = (a, b, t) => a + (b - a) * t;

/** Push the current city, time of day and screen into the grading pass. */
export function applyGrade(pass, { cityId, dayMix, screen, time = 0 }) {
  const u = pass.uniforms;
  const mix = Math.max(0, Math.min(1, dayMix));
  const night = 1 - mix;
  const filmLike = screen === 'film' || screen === 'cover';
  // Tokyo: magenta highlights over cyan shadows. San Francisco: amber highlights over cool blue shadows.
  const hiNight = cityId === 'tokyo' ? [1.05, 0.985, 1.06] : [1.07, 1.0, 0.93];
  const hiDay = cityId === 'tokyo' ? [1.03, 1.0, 1.02] : [1.04, 1.0, 0.96];
  const loNight = cityId === 'tokyo' ? [0.94, 1.0, 1.08] : [0.95, 1.0, 1.06];
  const loDay = [0.98, 1.0, 1.02];
  u.uHighlightTint.value.set(
    lerp(hiNight[0], hiDay[0], mix),
    lerp(hiNight[1], hiDay[1], mix),
    lerp(hiNight[2], hiDay[2], mix),
  );
  u.uShadowTint.value.set(
    lerp(loNight[0], loDay[0], mix),
    lerp(loNight[1], loDay[1], mix),
    lerp(loNight[2], loDay[2], mix),
  );
  const gain = filmLike ? 1.0 : 0.98;
  u.uGain.value.set(gain, gain, gain);
  u.uLift.value.set(0.004, 0.006, 0.011); // small cool lift in the blacks
  u.uSaturation.value = lerp(1.12, 1.05, mix) * (filmLike ? 1.0 : 0.97);
  u.uContrast.value = lerp(1.06, 1.03, mix) * (filmLike ? 1.0 : 0.985);
  u.uVignette.value = filmLike ? 0.3 : 0.2;
  u.uGrain.value = filmLike ? 0.03 : 0.018;
  u.uTime.value = time;
}
