// River water at MapData.waterLevel, painted: jade shallows to deep blue-green,
// long calm brush ripples that reflect the painted sky by direction (the fog's
// sky LUT) over the dark foot of the ranges, a gold glitter path under the sun,
// and thin foam lines that follow the bank at a constant width. Only cells
// near / below the water level get geometry; per vertex: depth, distance to the
// shoreline and the shade under hulls and bridges. No extra render passes.
import * as THREE from 'three';
import type { MapData, MapProp } from '../../core/map';
import { SKY } from '../palette';
import { col } from '../core/geo';
import { sharedUniforms } from '../core/materials';
import { applySkyArtFog, skyArtFogKey } from '../core/skyArtFog';
import { WATER_FX_COLOR, WATER_FX_PARS, WATER_FX_SLOPE, bindWaterFx, waterFxKey } from '../react/waterFx';

/** Elevation (rad) the glitter path answers to: the painted sun hangs lower than the key light. */
const GLITTER_EL = 0.34;

const VERT = /* glsl */ `
attribute float aDepth;
attribute float aShore;
attribute float aShade;
uniform float uTime;
varying float vDepth;
varying float vShore;
varying float vShade;
varying vec3 vWorld;
#include <fog_pars_vertex>
#if defined(USE_FOG) && defined(FOG_VERTEX_COLOR)
varying vec3 vRefl;
#endif
void main() {
  vDepth = aDepth;
  vShore = aShore;
  vShade = aShade;
  vec3 p = position;
  p.y += (sin(p.x * 0.35 + uTime * 1.1) + cos(p.z * 0.3 + uTime * 0.9)) * 0.018;
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
#if defined(USE_FOG) && defined(FOG_VERTEX_COLOR)
  // cheap tiers: the sky in the mirror direction, per vertex
  vec3 rv = wp.xyz - cameraPosition;
  rv.y = max(abs(rv.y), length(rv.xz) * 0.12);
  vRefl = fogSkyColorDir(normalize(rv));
#endif
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uShallow;
uniform vec3 uDeep;
uniform vec3 uRange;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
varying float vDepth;
varying float vShore;
varying float vShade;
varying vec3 vWorld;
#include <fog_pars_fragment>
#if defined(USE_FOG) && defined(FOG_VERTEX_COLOR)
varying vec3 vRefl;
#endif
${WATER_FX_PARS}

float wHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// value noise and its gradient in one go (x: value, yz: d/dp)
vec3 wNoiseD(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  float a = wHash(i); float b = wHash(i + vec2(1.0, 0.0)); float c = wHash(i + vec2(0.0, 1.0)); float d = wHash(i + vec2(1.0, 1.0));
  float k = a - b - c + d;
  return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2(b - a, c - a) + k * u.yx));
}

void main() {
  vec2 p = vWorld.xz;
  float t = uTime;
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 V = toCam / dist;
  // two sets of long flat ripples lying across the current, sliding past each other
  const vec2 S1 = vec2(0.17, 0.44);
  const vec2 S2 = vec2(0.46, 1.9);
  const mat2 R2 = mat2(0.943, -0.333, 0.333, 0.943);
  vec3 n1 = wNoiseD(p * S1 + vec2(t * 0.10, t * 0.07));
  vec3 n2 = wNoiseD((R2 * p) * S2 + vec2(-t * 0.26, t * 0.13) + n1.x * 0.8);
  vec2 slope = n1.yz * S1 * 0.15 + (n2.yz * S2) * R2 * 0.075 * (1.0 - smoothstep(12.0, 110.0, dist) * 0.8);
#ifndef FOG_VERTEX_COLOR
  // wading, the eye is a metre above it: small ripples of its own near the camera, or the long strokes smear
  float close = 1.0 - smoothstep(3.0, 17.0, dist);
  if (close > 0.0) {
    const vec2 S3 = vec2(1.7, 5.4);
    vec3 n3 = wNoiseD((R2 * p) * S3 + vec2(t * 0.55, -t * 0.34) + n2.x * 1.1);
    slope += (n3.yz * S3) * R2 * 0.026 * close;
    n2.x = mix(n2.x, n2.x * 0.45 + n3.x * 0.55, close);
  }
#endif
  float shoal = smoothstep(0.0, 2.2, vShore);
  slope *= 0.35 + 0.65 * shoal;
${WATER_FX_SLOPE}
  // seen at a glance only the gentle faces show: no mirror direction dips under the horizon
  slope /= 1.0 + length(slope) / (0.02 + V.y * 0.45);
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  vec3 r = reflect(-V, n);
  r.y = abs(r.y) + 0.015;
  vec2 rh = r.xz / max(length(r.xz), 1e-3);
#if defined(USE_FOG) && !defined(FOG_VERTEX_COLOR)
  vec3 sky = fogSkyColorDir(normalize(r));
#elif defined(USE_FOG)
  vec3 sky = vRefl;
#else
  vec3 sky = uSunColor * 0.5;
#endif
  // the ranges stand round the valley: low mirror directions meet their dark, uneven flanks first
  float ridge = 0.17 + 0.05 * sin(rh.x * 11.0 + 1.0) + 0.04 * sin(rh.y * 19.0 + 2.0);
  float soft = 0.10 + 0.20 * smoothstep(12.0, 75.0, dist);
  vec3 refl = mix(uRange + sky * 0.22, sky, smoothstep(ridge - soft, ridge + soft * 1.3, r.y));
  // jade shallows over silt, deep blue-green in the channel, brushed lighter and darker by the ripples
  float deep = 1.0 - exp(-max(vDepth, 0.0) * 2.8);
  vec3 body = mix(uShallow, uDeep, deep) * (0.80 + 0.40 * n1.x);
  // the gold path's bearing
  vec2 sh = normalize(uSunDir.xz);
  float path = smoothstep(0.955, 0.999, dot(rh, sh));
  // the mirror keeps the water's own jade: warm sky is a glaze on it, not brass
  refl = mix(refl, refl * vec3(0.62, 0.92, 1.0), 0.75 * (1.0 - path));
  float facing = clamp(dot(n, V), 0.0, 1.0);
  float fres = 0.05 + 0.72 * pow(1.0 - facing, 3.4);
  vec3 c = mix(body, refl, fres);
  // hulls, piers and bridge decks: their dark reflection
  c = mix(c, uDeep * 0.35, vShade * 0.62);
  // gold path under the sun: broken into brush dashes by the ripples
  float el = (r.y - ${Math.sin(GLITTER_EL).toFixed(4)}) / 0.30;
  float dash = smoothstep(0.52, 0.74, n2.x * 0.72 + n1.x * 0.34);
  c += uSunColor * vec3(1.0, 0.72, 0.34) * path * exp(-el * el) * (0.10 + 1.7 * dash) * (1.0 - vShade) * shoal;
  // foam: a thin line breathing at the water's edge and a fainter broken one further out
  float wob = (n1.x - 0.5) * 0.9 + (n2.x - 0.5) * 0.25;
  float d = vShore + wob;
  float w = 0.035 + 0.0017 * dist;
  float l1 = (1.0 - smoothstep(w * 0.6, w * 1.7, abs(d - 0.26 - 0.13 * sin(t * 0.8 + p.x * 0.11)))) * (0.45 + 0.75 * smoothstep(0.25, 0.6, n2.x));
  float l2 = (1.0 - smoothstep(w * 0.4, w * 1.3, abs(d - 1.15 - 0.22 * sin(t * 0.55 + p.x * 0.07 + 1.7)))) * smoothstep(0.45, 0.75, n1.x * 0.7 + n2.x * 0.45) * 0.45 * smoothstep(5.0, 22.0, dist);
${WATER_FX_COLOR}
  float foam = clamp(max(max(l1 * 0.85, l2), min(fxFoam, 0.95)), 0.0, 1.0) * (1.0 - smoothstep(90.0, 260.0, dist) * 0.6);
  c = mix(c, vec3(0.86, 0.84, 0.74), foam);
  // the edge thins out over the wet silt instead of ending in a line
  float edge = smoothstep(-0.15, 0.85, vShore + wob * 0.5);
  float alpha = edge * mix(0.5, 0.97, max(deep, fres));
  gl_FragColor = vec4(c, max(alpha, foam * smoothstep(-0.25, 0.1, vShore)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

/** Water colours (linear). */
const JADE = new THREE.Color().setRGB(0.07, 0.19, 0.125);
const DEEP = new THREE.Color().setRGB(0.008, 0.052, 0.066);
const RANGE = new THREE.Color().setRGB(0.022, 0.075, 0.082);

/** Hulls, decks and piers over the water: how dark their reflection lies at (x, z), 0..1. */
function waterShade(map: MapData): (x: number, z: number) => number {
  const over: Pick<MapProp, 'x' | 'z' | 'rot' | 'sx' | 'sz'>[] = map.props.filter((p) => p.type === 'ship' || p.type === 'bridge' || p.type === 'dock');
  for (const t of map.things ?? []) if (t.type === 'boat' || t.type === 'strawBoat' || t.type === 'ropeBridge') over.push(t);
  return (x, z) => {
    let s = 0;
    for (const p of over) {
      const c = Math.cos(p.rot);
      const n = Math.sin(p.rot);
      const ox = x - p.x;
      const oz = z - p.z;
      const ax = Math.abs(ox * c - oz * n) - p.sx / 2;
      const az = Math.abs(ox * n + oz * c) - p.sz / 2;
      const d = ax > 0 && az > 0 ? Math.hypot(ax, az) : Math.max(ax, az);
      s = Math.max(s, 1 - Math.max(0, Math.min(1, (d + 0.5) / 3.2)));
    }
    return s;
  };
}

/** Signed distance (m, + in the water, clamped to ±R) from every grid node near the water to the shoreline. */
export function shoreDistance(map: MapData, R = 6): Float32Array {
  const n = map.res + 1;
  const cell = map.size / map.res;
  const H = map.heights;
  const wl = map.waterLevel;
  const out = new Float32Array(n * n);
  for (let k = 0; k < out.length; k++) out[k] = H[k] <= wl ? R : -R;
  const reach = Math.ceil(R / cell);
  const put = (x: number, z: number): void => {
    // (x, z): a shoreline point in grid units
    for (let j = Math.max(0, Math.floor(z) - reach); j <= Math.min(n - 1, Math.ceil(z) + reach); j++)
      for (let i = Math.max(0, Math.floor(x) - reach); i <= Math.min(n - 1, Math.ceil(x) + reach); i++) {
        const d = Math.hypot(i - x, j - z) * cell;
        const k = j * n + i;
        if (d < Math.abs(out[k])) out[k] = out[k] > 0 ? d : -d;
      }
  };
  const cut = (a: number, b: number): number => (wl - a) / (b - a);
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const h = [H[j * n + i], H[j * n + i + 1], H[(j + 1) * n + i + 1], H[(j + 1) * n + i]];
      const pts: [number, number][] = [];
      const corner: [number, number][] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      for (let e = 0; e < 4; e++) {
        const f = (e + 1) % 4;
        if (h[e] <= wl === h[f] <= wl) continue;
        const t = cut(h[e], h[f]);
        pts.push([corner[e][0] + (corner[f][0] - corner[e][0]) * t, corner[e][1] + (corner[f][1] - corner[e][1]) * t]);
      }
      for (let q = 0; q + 1 < pts.length; q += 2)
        for (let s = 0; s <= 3; s++) put(pts[q][0] + ((pts[q + 1][0] - pts[q][0]) * s) / 3, pts[q][1] + ((pts[q + 1][1] - pts[q][1]) * s) / 3);
    }
  return out;
}

export interface WaterMesh {
  mesh: THREE.Mesh | null;
  dispose(): void;
}

export function buildWater(map: MapData, sunDir: THREE.Vector3): WaterMesh {
  const n = map.res + 1;
  const cell = map.size / map.res;
  const half = map.size / 2;
  const wl = map.waterLevel;
  const H = map.heights;
  const step = map.res > 160 ? 2 : 1;
  const hAt = (ix: number, iz: number): number => H[Math.min(map.res, iz) * n + Math.min(map.res, ix)];
  const pos: number[] = [];
  const depth: number[] = [];
  const shore: number[] = [];
  const shade: number[] = [];
  const dist = shoreDistance(map);
  const dAt = (ix: number, iz: number): number => dist[Math.min(map.res, iz) * n + Math.min(map.res, ix)];
  const shadeAt = waterShade(map);
  let any = false;
  for (let iz = 0; iz < map.res; iz += step) {
    for (let ix = 0; ix < map.res; ix += step) {
      const i1 = Math.min(map.res, ix + step);
      const z1 = Math.min(map.res, iz + step);
      const hs = [hAt(ix, iz), hAt(i1, iz), hAt(ix, z1), hAt(i1, z1)];
      if (Math.min(...hs) > wl + 0.05) continue;
      any = true;
      const x0 = -half + ix * cell;
      const xx = -half + i1 * cell;
      const zz0 = -half + iz * cell;
      const zz = -half + z1 * cell;
      const quad: [number, number, number, number][] = [
        [x0, zz0, hs[0], dAt(ix, iz)],
        [x0, zz, hs[2], dAt(ix, z1)],
        [xx, zz0, hs[1], dAt(i1, iz)],
        [xx, zz0, hs[1], dAt(i1, iz)],
        [x0, zz, hs[2], dAt(ix, z1)],
        [xx, zz, hs[3], dAt(i1, z1)],
      ];
      for (const [x, z, h, d] of quad) {
        pos.push(x, wl, z);
        depth.push(wl - h);
        shore.push(d);
        shade.push(shadeAt(x, z));
      }
    }
  }
  if (!any) return { mesh: null, dispose: () => undefined };
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
  g.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 1));
  g.setAttribute('aShade', new THREE.Float32BufferAttribute(shade, 1));
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uShallow: { value: JADE.clone() },
        uDeep: { value: DEEP.clone() },
        uRange: { value: RANGE.clone() },
        uSunColor: { value: col(SKY.sun).clone() },
        uSunDir: { value: sunDir.clone().normalize() },
      },
    ]),
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  mat.uniforms.uTime = sharedUniforms.uTime;
  mat.onBeforeCompile = (shader) => {
    applySkyArtFog(shader, mat);
    bindWaterFx(shader);
  };
  mat.customProgramCacheKey = () => `water_v3${waterFxKey()}${skyArtFogKey()}`;
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'water';
  mesh.renderOrder = 2;
  mesh.receiveShadow = false;
  return {
    mesh,
    dispose(): void {
      g.dispose();
      mat.dispose();
    },
  };
}
