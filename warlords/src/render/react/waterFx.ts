// What the reactions do to the river: rings that run out from where a boat goes down or somebody falls in,
// and the light of the fires lying on the water in long broken strokes toward the eye. A few uniforms in the
// water's own shader; no extra pass, no extra draw.
import * as THREE from 'three';

export const WATER_RIPPLES = 6;
export const WATER_FIRES = 5;
/** seconds a ring runs */
const RIPPLE_LIFE = 5;

export const waterFxUniforms = {
  /** x, z, age (s; < 0: free), strength */
  uRipples: { value: Array.from({ length: WATER_RIPPLES }, () => new THREE.Vector4(0, 0, -1, 0)) },
  /** x, height over the water, z, strength */
  uWaterFires: { value: Array.from({ length: WATER_FIRES }, () => new THREE.Vector4(0, 0, 0, 0)) },
};

let active = false;
export const waterFxKey = (): string => (active ? '_rfx' : '');

export const WATER_FX_PARS = /* glsl */ `
#ifdef WATER_FX
uniform vec4 uRipples[${WATER_RIPPLES}];
uniform vec4 uWaterFires[${WATER_FIRES}];
#endif`;

/** After the ripples' `slope` is known: the rings add theirs, and `fxFoam` their crests. */
export const WATER_FX_SLOPE = /* glsl */ `
float fxFoam = 0.0;
#ifdef WATER_FX
for (int i = 0; i < ${WATER_RIPPLES}; i++) {
  vec4 R = uRipples[i];
  if (R.z < 0.0) continue;
  vec2 d = p - R.xy;
  // (never a drawn circle: the front wanders with the ripples it runs over)
  float l = length(d) + (n1.x - 0.5) * 0.9 + (n2.x - 0.5) * 0.7 + 0.25 * sin(atan(d.y, d.x) * 3.0 + R.x);
  float front = 0.6 + R.z * 3.4;
  float env = smoothstep(front + 0.7, front - 0.2, l) * smoothstep(front - 6.5, front - 0.5, l) * exp(-R.z * 0.75) * R.w / (0.7 + l * 0.12);
  if (env < 0.003) continue;
  float ph = (l - R.z * 3.4) * 4.6;
  slope += d / max(l, 0.1) * cos(ph) * env * 0.30;
  // churned white where it went in
  float churn = wNoiseD(p * 2.7 + vec2(R.z * 0.5, -R.z * 0.3)).x * 0.42 + wNoiseD(p * 7.3 - vec2(R.z * 0.6)).x * 0.33 + wNoiseD(p.yx * 19.0 + vec2(R.z)).x * 0.25;
  // the crests: thin, torn into lace
  fxFoam += smoothstep(0.55, 1.0, sin(ph)) * smoothstep(0.46, 0.64, churn) * env * 0.6;
  float held = (1.0 - smoothstep(0.2, 1.6 + R.w + R.z * 0.7, l)) * exp(-R.z * 0.9);
  fxFoam += smoothstep(0.72 - 0.42 * held, 0.86 - 0.3 * held, churn) * smoothstep(0.0, 0.25, held) * min(R.w, 1.0) * 0.6;
}
#endif`;

/** After the colour `c` is known. */
export const WATER_FX_COLOR = /* glsl */ `
#ifdef WATER_FX
{
  vec2 eye = normalize(toCam.xz);
  for (int i = 0; i < ${WATER_FIRES}; i++) {
    vec4 L = uWaterFires[i];
    if (L.w <= 0.0) continue;
    vec2 d = p - L.xz;
    float along = dot(d, eye);
    float across = dot(d, vec2(-eye.y, eye.x)) + (n2.x - 0.5) * 1.5 + slope.x * 2.5;
    // the mirror image: a stroke from under the fire toward the eye, broken up by the ripples
    float w = 1.3 + 0.05 * max(along, 0.0) + 0.2 * L.y;
    float len = 4.0 + 3.0 * L.y;
    float stroke = exp(-across * across / (w * w)) * smoothstep(-2.5, 0.8, along) * (1.0 - smoothstep(len * 0.35, len * 1.5, along));
    stroke *= 0.25 + 1.1 * smoothstep(0.36, 0.80, n2.x * 0.7 + n1.x * 0.35);
    float pool = exp(-dot(d, d) * 0.035);
    float lit = min(1.0, (stroke * 0.75 + pool * 0.22) * L.w) * (0.9 + 0.1 * sin(t * 13.0 + float(i) * 2.0));
    // (gold laid over the blue, not added to it: added, it turns pink)
    c = mix(c, vec3(1.15, 0.36, 0.045) * (0.55 + 0.9 * stroke), lit * 0.8);
  }
}
#endif`;

export function bindWaterFx(shader: { uniforms: Record<string, THREE.IUniform>; fragmentShader: string }): void {
  if (!active) return;
  shader.uniforms.uRipples = waterFxUniforms.uRipples;
  shader.uniforms.uWaterFires = waterFxUniforms.uWaterFires;
  shader.fragmentShader = `#define WATER_FX\n${shader.fragmentShader}`;
}

export class WaterFx {
  private readonly heatAt = new Float32Array(WATER_FIRES);
  private n = 0;
  constructor() {
    active = true;
    this.reset();
  }

  /** Something went into the water. strength ~0.5 a man, ~1.5 a boat. */
  ripple(x: number, z: number, strength: number): void {
    const R = waterFxUniforms.uRipples.value;
    let k = 0;
    for (let i = 0; i < R.length; i++) {
      if (R[i].z < 0) {
        k = i;
        break;
      }
      if (R[i].z > R[k].z) k = i;
    }
    R[k].set(x, z, 0, strength);
  }

  begin(): void {
    this.n = 0;
    for (const f of waterFxUniforms.uWaterFires.value) f.w = 0;
  }
  /** A fire by the water; the nearest few to the camera are mirrored. `rank`: smaller = nearer. */
  fire(x: number, h: number, z: number, strength: number, rank: number): void {
    const F = waterFxUniforms.uWaterFires.value;
    let k = this.n;
    if (this.n < WATER_FIRES) this.n++;
    else {
      k = 0;
      for (let i = 1; i < WATER_FIRES; i++) if (this.heatAt[i] > this.heatAt[k]) k = i;
      if (this.heatAt[k] <= rank) return;
    }
    this.heatAt[k] = rank;
    F[k].set(x, h, z, strength);
  }

  update(dt: number): void {
    for (const r of waterFxUniforms.uRipples.value) {
      if (r.z < 0) continue;
      r.z += dt;
      if (r.z > RIPPLE_LIFE) r.z = -1;
    }
  }

  private reset(): void {
    for (const r of waterFxUniforms.uRipples.value) r.set(0, 0, -1, 0);
    for (const f of waterFxUniforms.uWaterFires.value) f.set(0, 0, 0, 0);
  }

  dispose(): void {
    active = false;
    this.reset();
  }
}
