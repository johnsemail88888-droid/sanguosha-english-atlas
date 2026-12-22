// One shader for everything that reacts: the vertex part moves, sinks, breaks, swings and opens a thing from
// its row of a small data texture, the fragment part chars it from the foot up, lets embers glow in the
// cracks, wets it, and eats holes into cloth and straw. It is added to the world's own materials, so a boat
// on fire is the same painted timber as the houses.
import * as THREE from 'three';
import { makeWorldMaterial, sharedUniforms } from '../core/materials';
import { makeStructureMaterial } from '../core/structureMaterial';
import { PART } from './thingModels';

/** Texels per thing in the state texture. */
export const THING_TEXELS = 6;
/** floats per thing */
export const THING_STRIDE = THING_TEXELS * 4;

/** Where each value sits in a thing's row. */
export const T = {
  x: 0, y: 1, z: 2, height: 3,
  cos: 4, sin: 5, half: 6, param: 7,
  qx: 8, qy: 9, qz: 10, qw: 11,
  dx: 12, dy: 13, dz: 14, broken: 15,
  burn: 16, char: 17, wet: 18, away: 19,
  split: 20, bend: 21, open: 22, swing: 23,
} as const;

const f1 = (v: number): string => v.toFixed(1);

const PARS_VERTEX = /* glsl */ `
attribute vec3 aThing; // row, part, glow
uniform highp sampler2D uThings;
varying vec4 vThing;   // burn, char, wet, away
varying vec4 vThingL;  // rest position (m), height 0..1
varying vec2 vThingP;  // part is skin, glow
vec4 thingTexel(int i) { return texelFetch(uThings, ivec2(i, int(aThing.x + 0.5)), 0); }
vec3 thingTurn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 thingMove(vec3 p) {
  vec4 a = thingTexel(0);
  vec4 b = thingTexel(1);
  vec4 q = thingTexel(2);
  vec4 d = thingTexel(3);
  vec4 s = thingTexel(5);
  float part = aThing.y;
  vec3 l = p - a.xyz;
  l = vec3(l.x * b.x - l.z * b.y, l.y, l.x * b.y + l.z * b.x);
  if (abs(part - ${f1(PART.whole)}) < 0.5 && d.w > 0.5) return a.xyz;
  if (abs(part - ${f1(PART.wreck)}) < 0.5 && d.w < 0.5) return a.xyz;
  if (abs(part - ${f1(PART.fixed)}) < 0.5) return p;
  if (part > ${f1(PART.leafL - 0.5)} && part < ${f1(PART.leafR + 0.5)}) {
    // the leaves turn on the posts
    float side = part < ${f1(PART.leafL + 0.5)} ? -1.0 : 1.0;
    float h = side * (b.z - 0.3);
    float an = -side * s.z;
    vec2 r = vec2(l.x - h, l.z);
    l.xz = vec2(h, 0.0) + vec2(r.x * cos(an) + r.y * sin(an), -r.x * sin(an) + r.y * cos(an));
  } else if (abs(part - ${f1(PART.swing)}) < 0.5) {
    // hangs from (0, param): swings about its own x
    vec2 r = vec2(l.y - b.w, l.z);
    l.yz = vec2(b.w, 0.0) + vec2(r.x * cos(s.w) - r.y * sin(s.w), r.x * sin(s.w) + r.y * cos(s.w));
  }
  // a hull whose back is broken: the ends stand up, the middle goes under
  float ax = abs(l.x);
  float k = smoothstep(0.0, 0.35, ax) * sign(l.x);
  float an = s.x * k;
  // what stood on her deck falls in on itself
  float up = max(0.0, l.y - 1.0) * min(1.0, abs(s.x) * 5.0);
  l.y -= up * 0.52;
  l.xz += vec2(sin(l.y * 7.0 + l.z * 2.0), cos(l.y * 6.0 + l.x * 1.7)) * min(up, 1.4) * 0.16;
  l.xy = vec2(l.x * cos(an) - l.y * sin(an), l.x * sin(an) + l.y * cos(an));
  l.x += k * abs(s.x) * 0.9;
  // a bridge cut loose: it falls from the end where the ropes went, and lies in the water
  if (abs(s.y) > 0.001) {
    float side = sign(s.y);
    float u = clamp((l.x * side + b.z) / (2.0 * b.z), 0.0, 1.0); // 1 at the cut end
    float f = smoothstep(0.0, 1.0, abs(s.y) * 1.7 - (1.0 - u) * 0.7) * smoothstep(0.0, 0.07, u);
    float lie = b.w + 0.10 * sin(l.x * 1.3) + 0.35 * max(l.y, 0.0) * (1.0 - 0.6 * f) - 0.25 * u;
    float slope = smoothstep(0.55, 0.0, u);
    l.y = mix(l.y, mix(lie, l.y * 0.5 + b.w * (1.0 - slope), slope), f);
    l.z += f * (sin(l.x * 0.31 + 1.0) * 1.5 + sin(l.x * 0.9) * 0.35) * u;
    l.x -= side * f * u * 1.6;
  }
  l = thingTurn(q, l);
  return a.xyz + d.xyz + vec3(l.x * b.x + l.z * b.y, l.y, -l.x * b.y + l.z * b.x);
}`;

const VERTEX = /* glsl */ `
transformed = thingMove(position);
{
  vec4 a = thingTexel(0);
  vThing = thingTexel(4);
  vThingL = vec4(position, clamp((position.y - a.y) / max(a.w, 0.2), -1.0, 1.0));
  vThingP = vec2(step(${f1(PART.skin - 0.5)}, aThing.y), aThing.z);
}`;

const PARS_FRAGMENT = /* glsl */ `
varying vec4 vThing;
varying vec4 vThingL;
varying vec2 vThingP;
uniform float uFxTime;
vec3 thingGlow = vec3(0.0);
float thingNoise(vec3 p) {
  // cheap, smooth, without a visible lattice: three warped waves
  vec3 q = p + 1.3 * sin(p.yzx * 1.7 + 0.5);
  return 0.5 + 0.17 * (sin(q.x * 2.1 + q.z) + sin(q.y * 2.6 - q.x * 0.7) + sin(q.z * 2.3 + q.y * 1.1));
}`;

const FRAGMENT = /* glsl */ `
{
  float n = thingNoise(vThingL.xyz * 1.9);
  float n2 = thingNoise(vThingL.xyz * 7.3 + 3.0);
  float edge = 0.0;
  if (vThingP.x > 0.5 && vThing.w > 0.0) {
    // cloth and straw go in holes that eat upwards, with a glowing rim
    float hole = vThing.w * 1.55 - 0.28 * vThingL.w - (0.66 * n + 0.34 * n2);
    if (hole > 0.0) discard;
    edge = smoothstep(-0.16, -0.01, hole);
  }
  // char creeps up from the foot
  float ch = smoothstep(0.0, 0.30, vThing.y * 1.75 - 0.55 * max(vThingL.w, 0.0) - 0.40 * n - 0.17 * n2);
  ch = max(ch, edge);
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.010, 0.009, 0.009) + lum * 0.20, ch * 0.95);
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.50, 0.55, 0.60), vThing.z);
  float breath = 0.6 + 0.4 * sin(uFxTime * 3.7 + n * 17.0 + vThingL.x);
  // embers: specks of deep red in glowing patches
  float patchy = smoothstep(0.46, 0.80, n2);
  float cracks = patchy * (0.10 + 0.80 * smoothstep(0.55, 0.85, thingNoise(vThingL.xyz * 21.0))) * ch;
  thingGlow = vec3(1.45, 0.22, 0.015) * cracks * breath * vThing.x
    + vec3(3.0, 0.95, 0.12) * edge * (0.35 + 0.65 * vThing.x)
    // the front of the char itself glows as it climbs, and the fire lights the timber round it
    + vec3(1.9, 0.42, 0.04) * vThing.x * pow(4.0 * ch * (1.0 - ch), 2.0) * 0.6
    + diffuseColor.rgb * vec3(1.3, 0.50, 0.11) * vThing.x * (0.8 + 0.2 * sin(uFxTime * 12.0 + n * 5.0));
  // what shines by itself (a lit lantern, coals): out when it is wet or broken
  if (vThingP.y > 0.5) {
    thingGlow = vColor.rgb * (1.45 + 0.12 * sin(uFxTime * 9.0) + 0.08 * sin(uFxTime * 14.3)) * (1.0 - vThing.z) * (1.0 - ch);
    diffuseColor.rgb *= 0.25;
  }
}`;

export interface ThingUniforms {
  uThings: { value: THREE.DataTexture };
}

function inject(shader: THREE.WebGLProgramParametersWithUniforms, u: ThingUniforms): void {
  shader.uniforms.uThings = u.uThings;
  shader.uniforms.uFxTime = sharedUniforms.uTime;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${PARS_VERTEX}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`)
    // (the painted grain belongs to the timber: it goes down with it)
    .replace('vSPos = (modelMatrix * vec4(transformed, 1.0)).xyz;', 'vSPos = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${PARS_FRAGMENT}`)
    .replace('#include <roughnessmap_fragment>', `${FRAGMENT}\n#include <roughnessmap_fragment>`)
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += thingGlow;');
  // (the diffuse-only materials have no roughness chunk)
  if (!shader.fragmentShader.includes('float edge = 0.0;')) shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>', `${FRAGMENT}\n#include <alphamap_fragment>`);
}

function patch<M extends THREE.Material>(m: M, u: ThingUniforms): M {
  const compile = m.onBeforeCompile;
  const key = m.customProgramCacheKey;
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer);
    inject(shader, u);
  };
  m.customProgramCacheKey = () => `${key.call(m)}_thing1`;
  return m;
}

export type ThingLook = 'structure' | 'world' | 'lite';

/** The materials of the things: made on first use, one pair per look. */
export class ThingMaterials {
  private readonly made = new Map<string, THREE.Material>();
  readonly depth: THREE.MeshDepthMaterial;

  constructor(private readonly u: ThingUniforms) {
    this.depth = new THREE.MeshDepthMaterial();
    this.depth.side = THREE.DoubleSide;
    this.depth.onBeforeCompile = (shader) => {
      shader.uniforms.uThings = u.uThings;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${PARS_VERTEX}`).replace('#include <begin_vertex>', `#include <begin_vertex>${VERTEX}`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>${PARS_FRAGMENT}`)
        .replace(
          '#include <map_fragment>',
          '#include <map_fragment>\nif (vThingP.x > 0.5 && vThing.w > 0.0 && vThing.w * 1.55 - 0.28 * vThingL.w - (0.66 * thingNoise(vThingL.xyz * 1.9) + 0.34 * thingNoise(vThingL.xyz * 7.3 + 3.0)) > 0.0) discard;',
        );
    };
    this.depth.customProgramCacheKey = () => 'thing_depth_1';
  }

  get(look: ThingLook, double: boolean): THREE.Material {
    const k = `${look}${double}`;
    let m = this.made.get(k);
    if (!m) {
      m = patch<THREE.Material>(look === 'structure' ? makeStructureMaterial(double) : makeWorldMaterial(double, look === 'lite'), this.u);
      m.name = `thing_${k}`;
      this.made.set(k, m);
    }
    return m;
  }

  dispose(): void {
    for (const m of this.made.values()) m.dispose();
    this.made.clear();
    this.depth.dispose();
  }
}
