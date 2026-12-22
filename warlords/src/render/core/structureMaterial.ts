// Textured variant of the static-structure material (AI-art mode): the merged
// world chunks carry a per-vertex surface id ('aSurf', written by the prop
// builders through GeoBuilder.extra) and the fragment shader projects one
// layer of the structure texture array onto each flat-shaded face in world
// space — no mesh UVs needed:
//   vertical faces   u along the face's horizontal tangent, v up (brick courses,
//                    plank strakes and plaster stay level at any wall rotation)
//   sloped faces     u along the eave, v down the slope (roof tiles run down-slope;
//                    continuous across the facets of a curved roof side)
//   horizontal faces u/v in the prop's own frame (decks, stairs, paving follow the prop)
// The texture is normalised by its mean colour and multiplied onto the vertex
// colour, so palette colours (lacquer red walls, glazed gold roofs, kingdom
// tints) survive and the image only adds material detail.
//
// The full shading tiers (not the vertex-fog ones) add relief from the
// luminance of the very same texture sample (screen-space derivatives, no extra
// reads), a roughness that follows the painting, a thin sky sheen on glazed /
// lacquered / bronze parts, round shading of columns and bronzes, and rain
// streaks on plaster (one extra read, plaster only).
import * as THREE from 'three';
import { STRUCT_LAYERS, type TexArraySet } from './worldArt';
import { applySkyArtFog, skyArtFogKey } from './skyArtFog';
import { SKY } from '../palette';

/**
 * Surface ids (integer part of aSurf; the fraction carries the prop yaw).
 * 0 = plain vertex colour. Ids 1..6 index STRUCT_LAYERS + 1; WOOD_V is the
 * planks layer turned 90° (vertical grain: posts, palisades, poles).
 * PROC_DETAIL marks procedural-only detail (painted brick courses) that the
 * textured look replaces: its triangles collapse once the brick texture is in.
 * Ids 9+ are painted materials: they reuse a layer at another scale (or none)
 * and differ in gloss — see MATERIALS.
 */
export const SURF = {
  plain: 0,
  brick: 1,
  plaster: 2,
  roof: 3,
  planks: 4,
  paving: 5,
  stone: 6,
  woodV: 7,
  procDetail: 8,
  /** glazed imperial roof tiles */
  glazed: 9,
  /** lacquered timber: columns, doors, painted beams (round shading from the vertex normals) */
  lacquer: 10,
  /** cast bronze with a verdigris bloom (round shading) */
  bronze: 11,
  /** straw thatch */
  thatch: 12,
  /** heavy cloth / canvas */
  cloth: 13,
  /** white marble: balustrades, terrace mouldings */
  marble: 14,
  /** the brick painting at half size: wainscots of houses */
  smallBrick: 15,
} as const;
export type SurfId = (typeof SURF)[keyof typeof SURF];

/**
 * The yaw fraction lives in [SURF_YAW_LO, SURF_YAW_LO + SURF_YAW_SPAN], well
 * inside (0, 1): the interpolated varying can sit a hair below / above the
 * vertex value, and a fraction packed at exactly 0 would wrap to 0.9999 in
 * fract() — a 7° turn of the world-space UVs, i.e. a texel mosaic.
 */
export const SURF_YAW_LO = 0.02;
export const SURF_YAW_SPAN = 0.96;

/** Pack a surface id + yaw (radians) into the aSurf channel value. */
export function packSurf(id: SurfId, yaw = 0): number {
  if (id === SURF.plain) return 0;
  const t = yaw / (Math.PI * 2);
  return id + SURF_YAW_LO + (t - Math.floor(t)) * SURF_YAW_SPAN;
}

/** Inverse of packSurf (tests / tools). Mirrors the shader's decode. */
export function unpackSurf(v: number): { id: number; yaw: number } {
  const id = Math.floor(v);
  return { id, yaw: ((v - id - SURF_YAW_LO) / SURF_YAW_SPAN) * Math.PI * 2 };
}

/** Metres per texture repeat, per STRUCT_LAYERS entry. */
export const STRUCT_TILE_M = [2.3, 2.8, 1.9, 2.2, 3.0, 3.4] as const;
/**
 * Per surface id: texture layer (−1 none), metres per repeat along u / v, how
 * strongly the painting modulates the colour, relief depth (m per unit of
 * relative luminance; negative where the joints are painted light), roughness,
 * sky sheen (0…1), round (smooth) shading.
 */
interface SurfMaterial {
  layer: number;
  u: number;
  v: number;
  contrast: number;
  bump: number;
  rough: number;
  sheen: number;
  round?: boolean;
}
const layerMat = (layer: number, contrast: number, bump: number, rough: number, sheen = 0): SurfMaterial => ({ layer, u: STRUCT_TILE_M[layer], v: STRUCT_TILE_M[layer], contrast, bump, rough, sheen });
const NO_TEX = { layer: -1, u: 1, v: 1, contrast: 0, bump: 0 };
export const MATERIALS: readonly SurfMaterial[] = [
  { ...NO_TEX, rough: 0.86, sheen: 0 }, // plain
  layerMat(0, 0.95, -0.02, 0.88), // brick (light mortar: recessed)
  layerMat(1, 0.85, 0.02, 0.95), // plaster
  layerMat(2, 1.0, 0.03, 0.72, 0.08), // roof tiles
  layerMat(3, 0.9, 0.01, 0.84), // planks
  layerMat(4, 0.85, 0.02, 0.82), // paving
  layerMat(5, 0.85, 0.03, 0.9), // stone
  layerMat(3, 0.9, 0.01, 0.84), // planks, vertical grain
  { ...NO_TEX, rough: 0.9, sheen: 0 }, // procDetail
  { layer: 2, u: 1.9, v: 1.9, contrast: 0.85, bump: 0.03, rough: 0.4, sheen: 0.5 }, // glazed
  { layer: -1, u: 1, v: 1, contrast: 0, bump: 0, rough: 0.42, sheen: 0.4, round: true }, // lacquer
  { layer: 1, u: 0.9, v: 1.6, contrast: 0.9, bump: 0.006, rough: 0.4, sheen: 0.6, round: true }, // bronze
  { layer: 3, u: 0.42, v: 2.6, contrast: 0.42, bump: 0.02, rough: 0.96, sheen: 0 }, // thatch (planks grain squeezed into straw, across the slope)
  { layer: 1, u: 1.4, v: 1.4, contrast: 0.9, bump: 0.03, rough: 0.95, sheen: 0 }, // cloth
  { layer: 1, u: 1.7, v: 1.1, contrast: 0.8, bump: 0.008, rough: 0.55, sheen: 0.15 }, // marble
  { layer: 0, u: 1.15, v: 1.15, contrast: 0.9, bump: -0.01, rough: 0.88, sheen: 0 }, // smallBrick
];
const N_SURF = MATERIALS.length;
const glslArr = (f: (m: SurfMaterial) => number): string => `float[${N_SURF}](${MATERIALS.map((m) => f(m).toFixed(4)).join(', ')})`;
const skyRgb = (hex: string): string => {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};

const uniforms = {
  uStructTex: { value: null as THREE.DataArrayTexture | null },
  uStructAvg: { value: STRUCT_LAYERS.map(() => new THREE.Color(0.5, 0.5, 0.5)) },
  uStructHas: { value: STRUCT_LAYERS.map(() => 0) },
};

const PARS_VERTEX = /* glsl */ `
attribute float aSurf;
uniform float uStructHas[${STRUCT_LAYERS.length}];
varying float vSurf;
varying vec3 vSPos;
varying vec3 vSNrm;`;

// procedural-only detail (brick courses): degenerate once the brick texture draws the real mortar
const COLLAPSE_VERTEX = /* glsl */ `
if (aSurf > ${SURF.procDetail.toFixed(1)} && aSurf < ${(SURF.procDetail + 1).toFixed(1)} && uStructHas[0] > 0.5) transformed = vec3(0.0);`;

const VERTEX = /* glsl */ `
vSurf = aSurf;
vSPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vSNrm = normalize(mat3(modelMatrix) * objectNormal);`;

const PARS_FRAGMENT = /* glsl */ `
uniform highp sampler2DArray uStructTex;
uniform vec3 uStructAvg[${STRUCT_LAYERS.length}];
uniform float uStructHas[${STRUCT_LAYERS.length}];
varying float vSurf;
varying vec3 vSPos;
varying vec3 vSNrm;
const float S_LAYER[${N_SURF}] = ${glslArr((m) => m.layer)};
const float S_TILE_U[${N_SURF}] = ${glslArr((m) => 1 / m.u)};
const float S_TILE_V[${N_SURF}] = ${glslArr((m) => 1 / m.v)};
const float S_CONTRAST[${N_SURF}] = ${glslArr((m) => m.contrast)};
#ifndef FOG_VERTEX_COLOR
#define STRUCT_FULL
const float S_BUMP[${N_SURF}] = ${glslArr((m) => m.bump)};
const float S_ROUGH[${N_SURF}] = ${glslArr((m) => m.rough)};
const float S_SHEEN[${N_SURF}] = ${glslArr((m) => m.sheen)};
const float S_ROUND[${N_SURF}] = ${glslArr((m) => (m.round ? 1 : 0))};
float sHeight = 0.0;
float sLum = 1.0;
int sIdx = 0;
#endif`;

const FRAGMENT = /* glsl */ `
{
  // derivatives in uniform control flow (the surface branch below is per-fragment)
  vec3 sp = vSPos;
  vec3 sdx = dFdx(sp);
  vec3 sdy = dFdy(sp);
  float sid = floor(vSurf);
  int si = clamp(int(sid), 0, ${N_SURF - 1});
  int layer = int(S_LAYER[si]);
#ifdef STRUCT_FULL
  sIdx = si;
#endif
  if (layer >= 0) {
    vec3 n = normalize(vSNrm);
    bool roof = si == ${SURF.roof} || si == ${SURF.glazed} || si == ${SURF.thatch};
    bool vgrain = si == ${SURF.woodV} || si == ${SURF.thatch};
    vec2 uv; vec2 gx; vec2 gy;
    float flatness = abs(n.y);
    vec2 hn = n.xz;
    float hl = length(hn);
    if ((roof && hl < 0.08) || (!roof && flatness > 0.8)) {
      // horizontal: the prop's own frame
      float yaw = (clamp(vSurf - sid, ${SURF_YAW_LO.toFixed(3)}, ${(SURF_YAW_LO + SURF_YAW_SPAN).toFixed(3)}) - ${SURF_YAW_LO.toFixed(3)}) / ${SURF_YAW_SPAN.toFixed(3)} * 6.2831853;
      float c = cos(yaw); float s = sin(yaw);
      mat2 R = mat2(c, s, -s, c);
      uv = R * sp.xz; gx = R * sdx.xz; gy = R * sdy.xz;
    } else {
      // vertical / sloped: u along the horizontal tangent, v up / down the slope
      vec2 h = hn / max(hl, 1e-4);
      vec2 t = vec2(-h.y, h.x);
      uv = vec2(dot(sp.xz, t), sp.y - dot(sp.xz, h));
      gx = vec2(dot(sdx.xz, t), sdx.y - dot(sdx.xz, h));
      gy = vec2(dot(sdy.xz, t), sdy.y - dot(sdy.xz, h));
    }
    vec2 inv = vec2(S_TILE_U[si], S_TILE_V[si]);
    uv *= inv; gx *= inv; gy *= inv;
    if (vgrain) { uv = uv.yx; gx = gx.yx; gy = gy.yx; }
    vec3 tex = textureGrad(uStructTex, vec3(uv, float(layer)), gx, gy).rgb;
    float has = uStructHas[layer];
    vec3 detail = tex / max(uStructAvg[layer], vec3(0.004));
    diffuseColor.rgb *= mix(vec3(1.0), detail, S_CONTRAST[si] * has);
#ifdef STRUCT_FULL
    sLum = mix(1.0, dot(detail, vec3(0.3, 0.59, 0.11)), has);
    // (relief fades out before its detail gets smaller than a pixel: no glitter far away)
    float foot = max(dot(gx, gx), dot(gy, gy));
    sHeight = min(sLum, 2.0) * S_BUMP[si] * (1.0 - smoothstep(1e-6, 4e-5, foot));
    if (si == ${SURF.plaster}) {
      // rain streaks and foot grime: the dark strata of the cliff painting drawn
      // out down the wall, let through where the baked occlusion is
      vec2 sInv = vec2(0.23, 0.045);
      float st = dot(textureGrad(uStructTex, vec3(uv.x * sInv.x / inv.x, uv.y * sInv.y / inv.y, ${STRUCT_LAYERS.length - 1}.0), gx * sInv / inv, gy * sInv / inv).rgb / max(uStructAvg[${STRUCT_LAYERS.length - 1}], vec3(0.004)), vec3(0.3333));
      float shade = 1.0 - smoothstep(0.22, 0.72, vColor.g);
      // (on pale lime only: a red-washed wall keeps its wash)
      float streak = smoothstep(1.05, 0.45, st) * (0.1 + 0.75 * shade * smoothstep(0.08, 0.3, vColor.g)) * uStructHas[${STRUCT_LAYERS.length - 1}];
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.6, 0.62, 0.6), streak);
    }
#endif
  }
}`;

/** Full tiers, after the facet normal: round shading where asked, then relief from the texture's luminance. */
const NORMAL_FRAGMENT = /* glsl */ `
#ifdef STRUCT_FULL
{
  if (S_ROUND[sIdx] > 0.5) normal = normalize((viewMatrix * vec4(normalize(vSNrm), 0.0)).xyz) * faceDirection;
  vec2 dH = vec2(dFdx(sHeight), dFdy(sHeight));
  vec3 sX = dFdx(-vViewPosition);
  vec3 sY = dFdy(-vViewPosition);
  vec3 r1 = cross(sY, normal);
  vec3 r2 = cross(normal, sX);
  float det = dot(sX, r1);
  vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
  // (bounded: a grazing or minified surface never flips its light)
  float gl = length(grad);
  float ad = max(abs(det), 1e-9);
  grad *= min(1.0, 0.85 * ad / max(gl, 1e-9));
  normal = normalize(ad * normal - grad);
}
#endif`;

/** Full tiers: the painting's lights are smoother, its darks rougher. */
const ROUGHNESS_FRAGMENT = /* glsl */ `
#ifdef STRUCT_FULL
roughnessFactor = clamp(S_ROUGH[sIdx] + (1.0 - min(sLum, 1.6)) * 0.22, 0.2, 1.0);
#endif`;

/** Full tiers: a thin reflection of the painted sky on glaze, lacquer and bronze. */
const SHEEN_FRAGMENT = /* glsl */ `
#ifdef STRUCT_FULL
{
  float sheen = S_SHEEN[sIdx];
  if (sheen > 0.0) {
    vec3 sv = normalize(vViewPosition);
    float ndv = clamp(dot(normal, sv), 0.0, 1.0);
    vec3 sr = inverseTransformDirection(reflect(-sv, normal), viewMatrix);
    float f = 0.035 + 0.5 * pow(1.0 - ndv, 4.0);
    vec3 sky = mix(${skyRgb(SKY.horizon)}, ${skyRgb(SKY.zenith)}, smoothstep(0.0, 0.7, sr.y)) * smoothstep(-0.25, 0.1, sr.y);
    // (as dark as the baked occlusion leaves the paint, so passages do not glow)
    totalEmissiveRadiance += sky * (f * sheen * min(sLum, 1.5) * smoothstep(0.0, 0.25, max(vColor.r, max(vColor.g, vColor.b))));
  }
}
#endif`;

let mat: THREE.MeshStandardMaterial | null = null;
let matDouble: THREE.MeshStandardMaterial | null = null;

/** A material of its own that looks like structureMaterial() (react/thingMaterial.ts builds on it). */
export function makeStructureMaterial(double: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.86, metalness: 0 });
  m.name = double ? 'structureDouble' : 'structure';
  if (double) m.side = THREE.DoubleSide;
  m.onBeforeCompile = (shader) => {
    applySkyArtFog(shader, m);
    shader.uniforms.uStructTex = uniforms.uStructTex;
    shader.uniforms.uStructAvg = uniforms.uStructAvg;
    shader.uniforms.uStructHas = uniforms.uStructHas;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${PARS_VERTEX}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>${COLLAPSE_VERTEX}`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>${VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${PARS_FRAGMENT}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>${ROUGHNESS_FRAGMENT}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${NORMAL_FRAGMENT}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${SHEEN_FRAGMENT}`);
  };
  m.customProgramCacheKey = () => `structure_v3${double ? '_ds' : ''}${skyArtFogKey()}`;
  return m;
}

/** The textured structure material (same look as worldMaterial() plus surface detail). */
export function structureMaterial(): THREE.MeshStandardMaterial {
  return (mat ??= makeStructureMaterial(false));
}

/**
 * Double-sided variant (same look as worldMaterialDouble() plus surface detail):
 * the merged 'cloth' chunks — thin cloth, sails, and the roof shells, which are
 * double-sided so a camera pulled into an eave never sees a culled / black face
 * (camera/camOccluders.ts). Plain-surface cloth draws exactly as before.
 */
export function structureMaterialDouble(): THREE.MeshStandardMaterial {
  return (matDouble ??= makeStructureMaterial(true));
}

/** Point the material at a structure texture set (placeholder now, decoded array once ready). */
export function bindStructureSet(set: TexArraySet): void {
  const sync = (): void => {
    uniforms.uStructTex.value = set.uniform.value;
    set.avg.forEach((c, i) => uniforms.uStructAvg.value[i].copy(c));
    set.has.forEach((h, i) => (uniforms.uStructHas.value[i] = h ? 1 : 0));
  };
  sync();
  // until decoded the placeholder is flat: no detail at all
  uniforms.uStructHas.value.fill(0);
  void set.ready.then(sync);
}

export function disposeStructureMaterial(): void {
  mat?.dispose();
  matDouble?.dispose();
  mat = matDouble = null;
  uniforms.uStructTex.value = null;
}
