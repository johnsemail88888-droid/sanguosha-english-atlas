// The wind everybody sees: one field, sampled the same way by the grass, the reeds, the flags, the
// trees, the flames and the smoke (GLSL windAt) and by the CPU (WindField.sample). It gusts in long
// fronts that roll across the map, and when it turns the new wind arrives as a front: ahead of it the old
// one still blows, along it everything is pressed flat.
//
// A map without a 'wind' thing keeps the breeze it always had (strength 1, gusts at the old pace), so
// nothing outside the reaction maps changes.
import * as THREE from 'three';

/** wind speed (m/s) that counts as strength 1 */
export const WIND_UNIT = 6;
/** turns smaller than this (rad) are followed smoothly; a bigger one arrives as a gust front */
export const FRONT_TURN = 0.35;
/** speed of a gust front (m/s) */
export const FRONT_SPEED = 36;

/** The breeze of a map without wind of its own. */
const REST_X = 0.916;
const REST_Z = 0.401;

export const windUniforms = {
  /** xy: the old wind (x, z; length 1 = 6 m/s), z: the front's place along the new wind (m), w: how hard it hits (0 = none) */
  uWindA: { value: new THREE.Vector4(REST_X, REST_Z, 1e6, 0) },
  /** xy: the new wind, z: gust phase (rad), w: 1 = the map has a real wind (plants lean), 0 = the old breeze (they only sway) */
  uWindB: { value: new THREE.Vector4(REST_X, REST_Z, 0, 0) },
  /** how far the wind has carried a drifting thing since the start (m, x / z; at strength 1 the old 0.87 m/s) */
  uWindRun: { value: new THREE.Vector2() },
};

/** GLSL: `windAt(xz)` → xy the wind's direction there, z its strength (1 = 6 m/s), w the gust 0..1. */
export const WIND_GLSL = /* glsl */ `
uniform vec4 uWindA;
uniform vec4 uWindB;
vec4 windAt(vec2 p) {
  vec2 db = uWindB.xy / max(length(uWindB.xy), 1e-3);
  float s = dot(p, db) - uWindA.z;
  float fr = uWindA.w * exp(-s * s * 0.045);
  vec2 v = mix(uWindB.xy, uWindA.xy, smoothstep(-3.5, 3.5, s) * step(0.001, uWindA.w)) + db * fr * 1.6;
  float k = length(v);
  vec2 d = v / max(k, 1e-3);
  float across = dot(p, vec2(-d.y, d.x));
  float g = 0.5 + 0.5 * sin(dot(p, d) * 0.34 - uWindB.z + 1.6 * sin(across * 0.13 + uWindB.z * 0.11) + 0.8 * sin(across * 0.41));
  return vec4(d, k, max(g * g, fr));
}`;

/** Maps without a wind of their own: the old breeze, from the clock alone. */
export function idleWind(time: number): void {
  windUniforms.uWindB.value.z = time * 1.9;
  windUniforms.uWindRun.value.set(time * 0.8, time * 0.35);
}

export interface WindSample {
  /** direction it blows toward (unit x / z) */
  dx: number;
  dz: number;
  /** strength, 1 = 6 m/s */
  k: number;
  /** gust 0..1 */
  g: number;
}

const sstep = (a: number, b: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Yaw (the game's convention: 0 looks along −Z) → the direction on the ground. */
export function yawDir(yaw: number, out: { x: number; z: number }): void {
  out.x = -Math.sin(yaw);
  out.z = -Math.cos(yaw);
}

export class WindField {
  /** target of the running turn */
  private yaw = 0;
  private speed = 0;
  private ax = REST_X;
  private az = REST_Z;
  private bx = REST_X;
  private bz = REST_Z;
  private phase = 0;
  private front = 1e6;
  private hit = 0;
  live = false;
  private readonly d = { x: 0, z: 0 };
  /** the air holds its breath: every flag hangs until the new wind comes */
  still = false;

  /** how far the map reaches along the new wind (m) */
  private reach = 0;

  /** `half`: half the map's side (m) */
  constructor(private readonly half: number) {}

  /** The wind the map starts with. */
  start(yaw: number, speed: number): void {
    this.live = true;
    this.yaw = yaw;
    this.speed = speed;
    yawDir(yaw, this.d);
    const k = speed / WIND_UNIT;
    this.ax = this.bx = this.d.x * k;
    this.az = this.bz = this.d.z * k;
    this.front = 1e6;
    this.hit = 0;
    this.write();
  }

  /** The 'wind' thing says so (every frame): small changes are eased in, a real turn sweeps over the map. */
  aim(yaw: number, speed: number): void {
    if (!this.live) return this.start(yaw, speed);
    const turn = Math.abs(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)));
    if (turn > FRONT_TURN && this.hit <= 0 && speed > 0.3) this.sweep(yaw, speed);
    this.yaw = yaw;
    this.speed = speed;
  }

  /** The front enters from upwind. */
  private sweep(yaw: number, speed: number): void {
    this.ax = this.bx;
    this.az = this.bz;
    yawDir(yaw, this.d);
    const k = speed / WIND_UNIT;
    this.bx = this.d.x * k;
    this.bz = this.d.z * k;
    this.reach = this.half * (Math.abs(this.d.x) + Math.abs(this.d.z));
    this.front = -this.reach - 8;
    this.hit = 1;
    this.still = false;
  }

  /** Is a front on its way over the map? */
  get turning(): boolean {
    return this.hit > 0;
  }
  /** the front's place along the new wind (m) */
  get frontAt(): number {
    return this.front;
  }

  update(dt: number): void {
    const u = windUniforms;
    if (!this.live) {
      // (nobody has said what the wind does: the breeze of the other maps)
      this.phase += dt * 1.9;
      u.uWindRun.value.x += 0.8 * dt;
      u.uWindRun.value.y += 0.35 * dt;
      return this.write();
    }
    yawDir(this.yaw, this.d);
    const k = this.speed / WIND_UNIT;
    if (this.hit > 0) {
      this.front += dt * Math.max(FRONT_SPEED, this.reach / 3);
      if (this.front > this.reach + 8) {
        this.hit = 0;
        this.ax = this.bx;
        this.az = this.bz;
        this.front = 1e6;
      }
    } else {
      const e = 1 - Math.exp(-dt * (this.still ? 6 : 1.6));
      const c = this.still ? k * 0.02 : k;
      this.bx += (this.d.x * c - this.bx) * e;
      this.bz += (this.d.z * c - this.bz) * e;
      this.ax = this.bx;
      this.az = this.bz;
    }
    const now = Math.hypot(this.bx, this.bz);
    this.phase += dt * (0.7 + 1.5 * Math.min(2, now));
    u.uWindRun.value.x += this.bx * 1.6 * dt;
    u.uWindRun.value.y += this.bz * 1.6 * dt;
    this.write();
  }

  private write(): void {
    const u = windUniforms;
    u.uWindA.value.set(this.ax, this.az, this.front, this.hit);
    u.uWindB.value.set(this.bx, this.bz, this.phase, this.live ? 1 : 0);
  }

  /** CPU twin of the shader's windAt(). */
  sample(x: number, z: number, out: WindSample): WindSample {
    const bl = Math.max(Math.hypot(this.bx, this.bz), 1e-3);
    const dbx = this.bx / bl;
    const dbz = this.bz / bl;
    const s = x * dbx + z * dbz - this.front;
    const fr = this.hit * Math.exp(-s * s * 0.045);
    const old = this.hit > 0.001 ? sstep(-3.5, 3.5, s) : 0;
    const vx = this.bx + (this.ax - this.bx) * old + dbx * fr * 1.6;
    const vz = this.bz + (this.az - this.bz) * old + dbz * fr * 1.6;
    const k = Math.hypot(vx, vz);
    const q = Math.max(k, 1e-3);
    out.dx = vx / q;
    out.dz = vz / q;
    out.k = k;
    const across = x * -out.dz + z * out.dx;
    const g = 0.5 + 0.5 * Math.sin((x * out.dx + z * out.dz) * 0.34 - this.phase + 1.6 * Math.sin(across * 0.13 + this.phase * 0.11) + 0.8 * Math.sin(across * 0.41));
    out.g = Math.max(g * g, fr);
    return out;
  }

  /** Back to the breeze of ordinary maps (renderer teardown). */
  dispose(): void {
    this.live = false;
    this.ax = this.bx = REST_X;
    this.az = this.bz = REST_Z;
    this.front = 1e6;
    this.hit = 0;
    this.write();
  }
}

/**
 * GLSL statement(s) for a plant that sways about its foot: `off` (vec2, x / z) from its foot `p` (xz), its
 * phase wobble `sway` (−1..1) and `h2`, how much of the bend is due at this vertex. In a real wind it leans
 * with it and the gusts roll through; in the old breeze it only sways, exactly as before.
 */
export const windSwayGlsl = (p: string, sway: string, h2: string): string =>
  `vec4 wa = windAt(${p});
vec2 windOff = wa.xy * (wa.z * 0.87 * (${sway} * mix(1.0, 0.45 + 0.4 * wa.w, uWindB.w) + uWindB.w * (0.35 + 0.95 * wa.w)) * (${h2}));`;

/** Hand the wind uniforms to a program that includes WIND_GLSL. */
export function bindWind(shader: { uniforms: Record<string, THREE.IUniform> }): void {
  shader.uniforms.uWindA = windUniforms.uWindA;
  shader.uniforms.uWindB = windUniforms.uWindB;
}
