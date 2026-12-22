// The wind itself, made visible: a dozen long thin brush strokes that swim past on it — a curl now and then —
// faint in a breeze, thick and fast in a gale and along a gust front; and birds that go up when something
// frightens them out of the bamboo. Both live in the vertex shader; one small draw each.
import * as THREE from 'three';
import { sharedUniforms } from '../core/materials';
import { WIND_GLSL, windUniforms } from './wind';

export const WIND_LINES = 18;
export const BIRDS = 14;

const LINE_VERT = /* glsl */ `
attribute vec2 aAt;   // 0..1 along the stroke, −1 / +1 across
attribute vec4 iSeed; // place in the box, phase
uniform float uTime;
uniform vec2 uWindRun;
uniform float uLines;
${WIND_GLSL}
varying float vA;
const vec3 BOX = vec3(46.0, 7.0, 46.0);
void main() {
  // each stroke lives a few seconds, somewhere in a box around the eye
  float life = 2.6 + 1.6 * iSeed.w;
  float f = uTime / life + iSeed.w * 7.0;
  float n = floor(f);
  f -= n;
  vec3 h = fract(iSeed.xyz + n * vec3(0.37, 0.73, 0.59));
  vec3 c = mod(h * BOX - vec3(cameraPosition.x, 0.0, cameraPosition.z), BOX) - vec3(BOX.x * 0.5, 0.0, BOX.z * 0.5);
  c.xz += cameraPosition.xz;
  c.y = cameraPosition.y - 2.2 + h.y * 4.2;
  vec4 w = windAt(c.xz);
  float s = aAt.x;
  float len = 4.5 + 4.0 * w.z;
  float head = (f * 1.5 - 0.25) * len * 1.7;
  float at = head - (1.0 - s) * len;
  vec2 side = vec2(-w.y, w.x);
  // a wave along it, and on some a loop at the head
  float loop = step(0.62, h.x) * smoothstep(0.55, 1.0, s) * 6.283 * (h.z > 0.5 ? 1.0 : -1.0);
  vec3 q = c;
  q.xz += w.xy * (at + 0.55 * sin(loop)) + side * 0.35 * sin(at * 0.55 + h.z * 6.0);
  q.y += 0.18 * sin(at * 0.8 + h.x * 9.0) + 0.55 * (1.0 - cos(loop)) * step(0.01, abs(loop));
  float wide = 0.010 * sin(3.1416 * s) * (0.6 + 0.8 * min(w.z, 1.6));
  vec3 toCam = cameraPosition - q;
  float d = length(toCam);
  vec3 up = normalize(cross(vec3(w.x, 0.05, w.y), toCam));
  q += up * aAt.y * wide * (1.0 + d * 0.045);
  vA = sin(3.1416 * f) * smoothstep(0.35, 1.3, w.z + w.w * 0.4) * smoothstep(2.0, 5.0, d) * (1.0 - smoothstep(15.0, 24.0, d)) * uLines * sin(3.1416 * clamp(s, 0.0, 1.0));
  gl_Position = vA < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(q, 1.0);
}`;
const LINE_FRAG = /* glsl */ `
varying float vA;
void main() { gl_FragColor = vec4(vec3(0.98, 0.95, 0.86) * vA * 0.34, vA * 0.24); }`;

const BIRD_VERT = /* glsl */ `
attribute vec2 aAt; // wing span −1..1, along the body
attribute vec4 iSeed;
uniform float uTime;
uniform vec4 uFlock; // from, start time
uniform vec2 uAway;
varying float vA;
void main() {
  float t = uTime - uFlock.w - iSeed.w * 0.7;
  vec3 c = uFlock.xyz + vec3(iSeed.x - 0.5, iSeed.y * 0.5, iSeed.z - 0.5) * vec3(5.0, 4.0, 5.0);
  float a = (iSeed.x - 0.5) * 1.3;
  vec2 dir = mat2(cos(a), sin(a), -sin(a), cos(a)) * uAway;
  float run = t * (6.5 + 3.0 * iSeed.y) * smoothstep(0.0, 0.8, t);
  c.xz += dir * run;
  c.y += 7.5 * (1.0 - exp(-t * 0.6)) + t * 0.7 + 0.5 * sin(t * 2.0 + iSeed.z * 9.0);
  float flap = sin(t * (15.0 - 3.0 * iSeed.y) + iSeed.x * 20.0) * 0.8;
  float s = 0.34 + 0.12 * iSeed.z;
  vec3 side = vec3(-dir.y, 0.0, dir.x);
  vec3 p = c + side * aAt.x * s * cos(flap) + vec3(0.0, abs(aAt.x) * sin(flap) * s, 0.0) + vec3(dir.x, 0.0, dir.y) * aAt.y * s;
  vA = step(0.0, t) * (1.0 - smoothstep(5.0, 7.0, t));
  gl_Position = vA < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const BIRD_FRAG = /* glsl */ `
varying float vA;
void main() { gl_FragColor = vec4(vec3(0.035, 0.034, 0.042) * vA, vA); }`;

function seeds(n: number): THREE.InstancedBufferAttribute {
  const a = new Float32Array(n * 4);
  for (let i = 0; i < a.length; i++) {
    const v = Math.sin((i + 1) * 78.233) * 43758.5453;
    a[i] = v - Math.floor(v);
  }
  return new THREE.InstancedBufferAttribute(a, 4);
}

export class WindLines {
  readonly group = new THREE.Group();
  private readonly lineMat: THREE.ShaderMaterial;
  private readonly birdMat: THREE.ShaderMaterial;
  private readonly lines: THREE.Mesh;
  private readonly birds: THREE.Mesh;
  private birdsUntil = -1;

  constructor() {
    this.group.name = 'windLines';
    const SEG = 22;
    const at: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i <= SEG; i++) at.push(i / SEG, -1, i / SEG, 1);
    for (let i = 0; i < SEG; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('aAt', new THREE.Float32BufferAttribute(at, 2));
    // (three counts vertices by the position)
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((at.length / 2) * 3), 3));
    g.setIndex(idx);
    g.setAttribute('iSeed', seeds(WIND_LINES));
    g.instanceCount = WIND_LINES;
    const common = { transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true, blending: THREE.NormalBlending } as const;
    this.lineMat = new THREE.ShaderMaterial({
      vertexShader: LINE_VERT,
      fragmentShader: LINE_FRAG,
      uniforms: { uTime: sharedUniforms.uTime, uWindRun: windUniforms.uWindRun, uWindA: windUniforms.uWindA, uWindB: windUniforms.uWindB, uLines: { value: 1 } },
      ...common,
    });
    this.lines = new THREE.Mesh(g, this.lineMat);
    const b = new THREE.InstancedBufferGeometry();
    // two wings and a tail
    const w = [-1, -0.12, -0.35, 0.16, 0, -0.1, 1, -0.12, 0.35, 0.16, 0, -0.1, -0.09, -0.05, 0.09, -0.05, 0, 0.5, -0.09, -0.05, 0.09, -0.05, 0, -0.42];
    b.setAttribute('aAt', new THREE.Float32BufferAttribute(w, 2));
    b.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((w.length / 2) * 3), 3));
    b.setAttribute('iSeed', seeds(BIRDS));
    b.instanceCount = BIRDS;
    this.birdMat = new THREE.ShaderMaterial({ vertexShader: BIRD_VERT, fragmentShader: BIRD_FRAG, uniforms: { uTime: sharedUniforms.uTime, uFlock: { value: new THREE.Vector4(0, 0, 0, -1e3) }, uAway: { value: new THREE.Vector2(1, 0) } }, ...common });
    this.birds = new THREE.Mesh(b, this.birdMat);
    this.birds.visible = false;
    for (const m of [this.lines, this.birds]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.renderOrder = 16;
      this.group.add(m);
    }
    this.lines.name = 'wind_lines';
    this.birds.name = 'birds';
  }

  /** 0 none (极速) … 1. */
  setStrength(v: number): void {
    this.lineMat.uniforms.uLines.value = v;
    this.lines.visible = v > 0;
  }

  /** A flock goes up at `p`, away from what scared it. */
  flock(p: THREE.Vector3, awayX: number, awayZ: number): void {
    const l = Math.hypot(awayX, awayZ) || 1;
    (this.birdMat.uniforms.uFlock.value as THREE.Vector4).set(p.x, p.y, p.z, sharedUniforms.uTime.value);
    (this.birdMat.uniforms.uAway.value as THREE.Vector2).set(awayX / l, awayZ / l);
    this.birdsUntil = sharedUniforms.uTime.value + 8;
    this.birds.visible = true;
  }

  update(): void {
    if (this.birds.visible && sharedUniforms.uTime.value > this.birdsUntil) this.birds.visible = false;
  }

  dispose(): void {
    for (const m of [this.lines, this.birds]) m.geometry.dispose();
    this.lineMat.dispose();
    this.birdMat.dispose();
    this.group.removeFromParent();
  }
}
