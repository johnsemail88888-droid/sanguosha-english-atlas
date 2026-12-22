// Pooled one-shot meshes: expanding ground rings, discs, melee slash arcs,
// shockwave shells, light pillars — all drawn as brush strokes (one shared
// bristle texture, core/inkAtlas.ts) — plus a fixed pool of flash lights.
import * as THREE from 'three';
import { brushTexture } from '../core/inkAtlas';

const DISC_VERT = /* glsl */ `
uniform float uLift; // > 0: a cone, the rim raised by this much of the radius (a cut faces its viewers)
varying vec2 vLocal;
void main() {
  vLocal = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, length(position.xy) * uLift, 1.0);
}`;

// A ring is one turn of a loaded brush (圆相), an arc a single cut: colour rides on the outer
// edge — which stays exactly at the radius —, a band of ink wash trails inside it, and the
// bristles run dry with the length of the stroke and with its age (飞白).
const DISC_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uInner;   // ring inner radius fraction (0 = filled disc)
uniform float uSoft;
uniform float uArc;     // half-angle (rad); >= 3.1 = full circle
uniform float uAge;     // 0..1
uniform float uSeed;    // where the brush touches down (turns) / the bristle row
uniform float uCut;     // 0: wave front; ±1: a cut swept across the arc from one end to the other
uniform float uInk;     // opacity of the ink wash
uniform sampler2D uBrush;
varying vec2 vLocal;
void main() {
  float r = length(vLocal);
  if (r > 1.0) discard;
  float w = 1.0 - max(uInner, 0.0);
  float v = 1.0 - (1.0 - r) / w; // 0 inner edge … 1 outer edge
  if (v < -0.25) discard;
  float ang = atan(vLocal.x, vLocal.y); // 0 along local +Y (forward)
  bool full = uArc >= 3.1;
  float s = full ? fract(ang * 0.159155 + uSeed) : ang / uArc * 0.5 + 0.5;
  if (s < 0.0 || s > 1.0) discard;
  float len = full ? 6.0 : max(1.0, uArc * 2.0);
  vec4 b = texture2D(uBrush, vec2(s * len * 0.35 + uSeed, clamp(v, 0.02, 0.98)));
  float dry = 0.2 + uAge * 0.5;
  float a = 1.0;
  if (uCut != 0.0) {
    // the blade crosses in the first third; the stroke is thin where it lands and leaves
    float k = uCut > 0.0 ? s : 1.0 - s;
    float head = min(1.02, uAge * 3.4 + 0.12);
    if (k > head) discard;
    float q = clamp(k / head, 0.0, 1.0);
    float thin = min(1.0, 1.6 * pow(q, 0.6) * pow(1.0 - q, 0.35));
    v = 1.0 - (1.0 - v) / max(thin, 0.05);
    dry += (head - k) * 0.34;
  } else if (full) {
    dry += s * 0.3;
    a = smoothstep(0.0, 0.015, s) * (1.0 - smoothstep(0.97, 1.0, s));
  } else {
    a = smoothstep(0.0, 0.06, s) * (1.0 - smoothstep(0.94, 1.0, s));
  }
  float wob = (b.g - 0.5) * 0.35;
  float body = smoothstep(0.0, max(uSoft, 0.06) * 2.0, v + wob) * (1.0 - smoothstep(0.96, 1.0, v));
  // bristles: the outer edge holds its ink longest
  float inkD = b.r * 1.15 - 0.02 + v * v * 0.34;
  body *= smoothstep(dry, dry + 0.22, inkD);
  a *= body * uAlpha;
  if (a < 0.004) discard;
  float edge = smoothstep(0.45, 0.92, v);
  vec3 col = uColor * (0.2 + 0.55 * edge) * (0.8 + 0.3 * b.g);
  gl_FragColor = vec4(col * min(a, 1.4), min(1.0, a) * mix(uInk, 0.8, edge));
}`;

// Shockwave shell: only its outline is drawn, one broken brush turn around it.
const SPHERE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uAge;
uniform float uSeed;
uniform sampler2D uBrush;
varying vec3 vN;
varying vec3 vV;
void main() {
  vec3 n = normalize(vN);
  float f = 1.0 - abs(dot(n, normalize(vV)));
  float s = atan(n.y, n.x) * 0.159155 + 0.5;
  vec4 b = texture2D(uBrush, vec2(s * 2.0 + uSeed, clamp(f * f, 0.02, 0.98)));
  float band = f * f * f;
  float dry = 0.18 + uAge * 0.5;
  float ink = smoothstep(0.22, 0.6, band) * smoothstep(dry, dry + 0.3, b.r * 0.75 + band * 0.35);
  float a = (ink * 0.85 + band * 0.12) * uAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor * a, min(1.0, a) * 0.3);
}`;

const SPHERE_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vN = normalMatrix * normal;
  vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

// Light pillar: a few upright strokes, dry at the top.
const PILLAR_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uAge;
uniform float uSeed;
uniform sampler2D uBrush;
varying vec2 vUv;
void main() {
  float side = abs(fract(vUv.x * 2.0) * 2.0 - 1.0);
  vec4 b = texture2D(uBrush, vec2(vUv.y * 0.5 - uAge * 0.35 + uSeed, 0.04 + side * 0.9));
  float h = 1.0 - vUv.y;
  float a = uAlpha * h * smoothstep(0.0, 0.04, vUv.y);
  a *= 0.08 + 0.62 * smoothstep(0.0, 0.25, b.r - 0.62 + h * 0.4);
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor * a, min(1.0, a) * 0.25);
}`;
const PILLAR_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/** Strong HDR colours held where the grade still shows their hue (same curve as particles.ts). */
function paintLight(out: THREE.Color, c: THREE.Color): void {
  const top = Math.max(c.r, c.g, c.b);
  const pale = Math.min(c.r, c.g, c.b) / Math.max(top, 1e-3);
  out.copy(c).multiplyScalar((1.4 - 0.55 * pale) / (1 + 0.42 * top));
}

type Kind = 'disc' | 'sphere' | 'pillar';

interface Fx {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  kind: Kind;
  active: boolean;
  age: number;
  life: number;
  r0: number;
  r1: number;
  a0: number;
  a1: number;
  h: number;
  inner0: number;
  inner1: number;
}

export interface RingOptions {
  color: THREE.Color;
  radius0?: number;
  radius1: number;
  life: number;
  alpha?: number;
  alphaEnd?: number;
  /** ring band inner fraction (0 = disc) */
  inner?: number;
  innerEnd?: number;
  soft?: number;
  /** half-angle for arcs (rad) */
  arc?: number;
  /** yaw for arcs (forward = local +Y rotated) */
  yaw?: number;
  /** false: paint more than light — the ink wash inside the ring covers the ground */
  additive?: boolean;
  /** a cut: the arc is swept from one end to the other (+1 / −1 = direction) */
  cut?: number;
  /** tilt of the disc about its forward axis (rad) */
  tilt?: number;
  /** raise the rim into a cone by this fraction of the radius */
  lift?: number;
}

export class FxPool {
  readonly group = new THREE.Group();
  private readonly pool: Fx[] = [];
  private readonly discGeo = new THREE.CircleGeometry(1.004, 48);
  private readonly sphereGeo = new THREE.IcosahedronGeometry(1, 3);
  private readonly pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 16, 1, true);
  private seed = 0;

  constructor() {
    this.group.name = 'fxpool';
    this.pillarGeo.translate(0, 0.5, 0);
  }

  /** One idle instance of every kind (the loading warm-up compiles their programs; see GameRenderer.warmup). */
  prewarm(): void {
    for (const kind of ['disc', 'sphere', 'pillar'] as Kind[]) {
      if (this.pool.some((f) => f.kind === kind)) continue;
      this.get(kind).mesh.visible = false;
    }
  }

  private get(kind: Kind): Fx {
    for (const f of this.pool) if (!f.active && f.kind === kind) return f;
    let mat: THREE.ShaderMaterial;
    let mesh: THREE.Mesh;
    // premultiplied: the colour is added like light, the ink part covers what is behind it
    const common = { transparent: true, depthWrite: false, blending: THREE.NormalBlending, premultipliedAlpha: true };
    const shared = { uColor: { value: new THREE.Color() }, uAlpha: { value: 1 }, uAge: { value: 0 }, uSeed: { value: 0 }, uBrush: { value: brushTexture() } };
    if (kind === 'disc') {
      mat = new THREE.ShaderMaterial({
        vertexShader: DISC_VERT,
        fragmentShader: DISC_FRAG,
        uniforms: {
          ...shared,
          uInner: { value: 0.8 },
          uSoft: { value: 0.1 },
          uArc: { value: 10 },
          uCut: { value: 0 },
          uLift: { value: 0 },
          uInk: { value: 0.5 },
        },
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        ...common,
      });
      mesh = new THREE.Mesh(this.discGeo, mat);
    } else if (kind === 'sphere') {
      mat = new THREE.ShaderMaterial({
        vertexShader: SPHERE_VERT,
        fragmentShader: SPHERE_FRAG,
        uniforms: shared,
        ...common,
      });
      mesh = new THREE.Mesh(this.sphereGeo, mat);
    } else {
      mat = new THREE.ShaderMaterial({
        vertexShader: PILLAR_VERT,
        fragmentShader: PILLAR_FRAG,
        uniforms: shared,
        side: THREE.DoubleSide,
        ...common,
      });
      mesh = new THREE.Mesh(this.pillarGeo, mat);
    }
    mesh.frustumCulled = false;
    mesh.renderOrder = 18;
    const f: Fx = { mesh, mat, kind, active: false, age: 0, life: 1, r0: 0, r1: 1, a0: 1, a1: 0, h: 1, inner0: 0, inner1: 0 };
    this.pool.push(f);
    this.group.add(mesh);
    return f;
  }

  /** Flat ring / disc / slash arc lying on the ground at pos. */
  ring(pos: THREE.Vector3, o: RingOptions): void {
    const f = this.get('disc');
    f.active = true;
    f.age = 0;
    f.life = o.life;
    f.r0 = o.radius0 ?? 0.1;
    f.r1 = o.radius1;
    f.a0 = o.alpha ?? 1;
    f.a1 = o.alphaEnd ?? 0;
    f.inner0 = o.inner ?? 0.82;
    f.inner1 = o.innerEnd ?? f.inner0;
    f.mesh.position.copy(pos);
    // lay flat (local +Y → world forward), then yaw about world Y (order YXZ = Ry·Rx)
    f.mesh.rotation.set(-Math.PI / 2, o.yaw ?? 0, 0, 'YXZ');
    if (o.tilt) f.mesh.rotateY(o.tilt);
    const u = f.mat.uniforms;
    paintLight(u.uColor.value as THREE.Color, o.color);
    u.uSoft.value = o.soft ?? 0.12;
    u.uArc.value = o.arc ?? 10;
    u.uCut.value = o.cut ?? 0;
    u.uLift.value = o.lift ?? 0;
    u.uInk.value = o.additive === false ? 0.85 : 0.58;
    this.reseed(f);
    f.mesh.visible = true;
    this.apply(f);
  }

  /** Expanding fresnel shockwave sphere. */
  sphere(pos: THREE.Vector3, color: THREE.Color, r0: number, r1: number, life: number, alpha = 1): void {
    const f = this.get('sphere');
    f.active = true;
    f.age = 0;
    f.life = life;
    f.r0 = r0;
    f.r1 = r1;
    f.a0 = alpha;
    f.a1 = 0;
    f.mesh.position.copy(pos);
    paintLight(f.mat.uniforms.uColor.value as THREE.Color, color);
    this.reseed(f);
    f.mesh.visible = true;
    this.apply(f);
  }

  /** Vertical light pillar (revive, loot drops, pickups). */
  pillar(pos: THREE.Vector3, color: THREE.Color, radius: number, height: number, life: number, alpha = 1): void {
    const f = this.get('pillar');
    f.active = true;
    f.age = 0;
    f.life = life;
    f.r0 = radius;
    f.r1 = radius * 0.4;
    f.h = height;
    f.a0 = alpha;
    f.a1 = 0;
    f.mesh.position.copy(pos);
    paintLight(f.mat.uniforms.uColor.value as THREE.Color, color);
    this.reseed(f);
    f.mesh.visible = true;
    this.apply(f);
  }

  /** No two strokes alike. */
  private reseed(f: Fx): void {
    this.seed = (this.seed + 0.381966) % 1;
    f.mat.uniforms.uSeed.value = this.seed;
  }

  private apply(f: Fx): void {
    const t = Math.min(1, f.age / f.life);
    const e = 1 - (1 - t) * (1 - t); // ease-out
    const r = f.r0 + (f.r1 - f.r0) * e;
    const a = f.a0 + (f.a1 - f.a0) * t;
    f.mat.uniforms.uAge.value = t;
    if (f.kind === 'disc') {
      f.mesh.scale.set(r, r, r);
      f.mat.uniforms.uAlpha.value = a;
      f.mat.uniforms.uInner.value = f.inner0 + (f.inner1 - f.inner0) * t;
    } else if (f.kind === 'sphere') {
      f.mesh.scale.setScalar(r);
      f.mat.uniforms.uAlpha.value = a;
    } else {
      f.mesh.scale.set(r, f.h * (0.3 + 0.7 * e), r);
      f.mat.uniforms.uAlpha.value = a;
    }
  }

  update(dt: number): void {
    for (const f of this.pool) {
      if (!f.active) continue;
      f.age += dt;
      if (f.age >= f.life) {
        f.active = false;
        f.mesh.visible = false;
        continue;
      }
      this.apply(f);
    }
  }

  dispose(): void {
    for (const f of this.pool) f.mat.dispose();
    this.discGeo.dispose();
    this.sphereGeo.dispose();
    this.pillarGeo.dispose();
  }
}

/** Fixed-size pool of flash point lights (count only changes on quality change). */
export class LightPool {
  private lights: { light: THREE.PointLight; age: number; life: number; peak: number }[] = [];
  private readonly scene: THREE.Scene;
  private next = 0;

  constructor(scene: THREE.Scene, count: number) {
    this.scene = scene;
    this.setCount(count);
  }

  setCount(count: number): void {
    for (const l of this.lights) this.scene.remove(l.light);
    this.lights = [];
    for (let i = 0; i < count; i++) {
      const light = new THREE.PointLight('#ffffff', 0, 20, 1.8);
      light.castShadow = false;
      this.scene.add(light);
      this.lights.push({ light, age: 0, life: 0, peak: 0 });
    }
    this.next = 0;
  }

  flash(pos: THREE.Vector3, color: THREE.Color, intensity: number, distance: number, life: number): void {
    if (!this.lights.length) return;
    // prefer a free light, else the one closest to finishing
    let pick = -1;
    for (let i = 0; i < this.lights.length; i++) if (this.lights[i].age >= this.lights[i].life) pick = i;
    if (pick < 0) {
      pick = this.next;
      this.next = (this.next + 1) % this.lights.length;
    }
    const l = this.lights[pick];
    l.light.position.copy(pos);
    l.light.color.copy(color);
    l.light.distance = distance;
    l.age = 0;
    l.life = life;
    l.peak = intensity;
    l.light.intensity = intensity;
  }

  update(dt: number): void {
    for (const l of this.lights) {
      if (l.age >= l.life) {
        l.light.intensity = 0;
        continue;
      }
      l.age += dt;
      const t = Math.min(1, l.age / l.life);
      l.light.intensity = l.peak * (1 - t) * (1 - t);
    }
  }

  dispose(): void {
    for (const l of this.lights) this.scene.remove(l.light);
    this.lights = [];
  }
}
