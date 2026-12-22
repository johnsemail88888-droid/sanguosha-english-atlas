// Terrain mesh from MapData.heights: chunked for frustum culling, vertex
// coloured by slope / height (grass, dry grass, dirt, rock, sand near water),
// plus an outer "skirt" of hills beyond the playable square so the horizon
// never shows the edge of the world.
//
// AI-art mode (tex/grass, dirt, cliff, paving, mud shipped): the same meshes
// get a per-vertex ground-use splat (terrainSplat.ts) and ONE material that
// blends the two dominant layers of a texture array per fragment (≤ 5 texture
// samples, plus one of the baked ground map that carries the contact shade and
// every noise the blend needs), world-space UVs, macro variation and height-
// based transitions. Without the files the material stays the procedural
// vertex-colour one, with the same contact shade and roads in its colours.
import * as THREE from 'three';
import type { MapData } from '../../core/map';
import { terrainHeight } from '../../core/map';
import { NATURE } from '../palette';
import { col } from '../core/geo';
import { fbm2, hash2, valueNoise2 } from '../core/noise';
import { onWorldArtQuality, requestGroundSet, worldArtQuality, type TexArraySet } from '../core/worldArt';
import { groundVariant } from '../quality';
import { bakeGroundMap, computeGroundSplat, dryness, FLOW_STRIDE, groundMapAt, groundStamps, ROAD_LATERAL_M, SPLAT_STRIDE, type GroundMap, type GroundSplat } from './terrainSplat';
import { applySkyArtFog, skyArtFogKey } from '../core/skyArtFog';
import { displayMap } from './rimShape';
import { sharedUniforms } from '../core/materials';
import { GROUND_FX_COLOR, GROUND_FX_EMISSIVE, GROUND_FX_PARS_FRAGMENT, bindGroundFx, groundFxKey } from '../react/groundState';

const DEFAULT_CHUNKS = 4;
/** What full contact shade leaves of the ground's colour: cool ink, not black. */
export const CONTACT_TINT = [0.3, 0.4, 0.56] as const;

let terrainMat: THREE.MeshStandardMaterial | null = null;
let terrainLite: THREE.MeshLambertMaterial | null = null;

/** Uniforms of the textured variant (shared objects: swapping a value never recompiles). */
const artUniforms = {
  uGroundTex: { value: null as THREE.DataArrayTexture | null },
  /** baked contact shade / edge noise / broad noise / road distance (terrainSplat.ts bakeGroundMap) */
  uGroundMap: { value: null as THREE.DataTexture | null },
  uGroundMapS: { value: 1 / 320 },
  uWaterLevel: { value: 0 },
  uCliffAvg: { value: new THREE.Color(0.25, 0.23, 0.2) },
  uGrassTexAvg: { value: new THREE.Color(0.2, 0.3, 0.08) },
  uRidgeAvg: { value: 1 },
  /** the Red Cliffs (赤壁) landmark: rock within (x, z, radius) warms to red sandstone; w = strength */
  uRedRock: { value: new THREE.Vector4(0, 0, 1, 0) },
};

/** Tile size (m) per ground layer: grass, dirt, cliff, paving, mud (cliffs: see CLIFF_*, RIDGE_M). */
export const GROUND_TILE_M = [4.6, 5.2, 14.0, 2.7, 5.4] as const;
/**
 * Cliff strata sample: metres per image along the face and up it. The painted
 * courses are turned to run DOWN the face (long vertical slabs, 斧劈皴): laid
 * flat they stacked into horizontal terraces. Only the rock within reach of the
 * player shows them: farther off the ridge painting takes over.
 */
const CLIFF_STRATA_M = [24.0, 42.0] as const;
/** Cliff fracture sample: metres per image and turn (degrees). */
const CLIFF_FRACTURE_M = 13.0;
const CLIFF_FRACTURE_DEG = 32;
/** Far faces: metres per image of the brush-painted spurs (披麻皴), along the face and up it. */
const RIDGE_M = [66.0, 74.0] as const;
/** Distance band over which solid rock turns into the painted ridges. */
const RIDGE_NEAR = 26.0;
const RIDGE_FAR = 60.0;
/** … and how much farther out the crags inside the map keep their stone (m). */
const CRAG_EXTRA = 45.0;

/** Mineral pigments of the ranges (linear): ochre foot, malachite flanks, azurite heights, pale mist-lit crests, ink folds. */
const PIGMENT = {
  ochre: [0.27, 0.215, 0.135],
  malachite: [0.085, 0.275, 0.175],
  azurite: [0.045, 0.155, 0.27],
  crest: [0.5, 0.56, 0.4],
  ink: [0.022, 0.05, 0.075],
  red: [0.46, 0.13, 0.055],
} as const;
/** Grass washes (× the painting): cool malachite where it grows lush, straw gold where it is dry. */
export const GRASS_LUSH = [0.74, 0.91, 0.96] as const;
export const GRASS_DRY = [1.52, 1.09, 0.58] as const;
/** Share of the painted grass's saturation kept (it is close to neon under the gold sun). */
export const GRASS_SAT = 0.72;
const v3 = (c: readonly number[]): string => `vec3(${c.map((x) => x.toFixed(4)).join(', ')})`;

const ART_PARS_VERTEX = /* glsl */ `
#ifdef WORLD_TEX
attribute vec4 aSplat;
attribute vec2 aFlow; // road strength, relief (−1 fold … 1 crest)
varying vec4 vSplat;
varying vec2 vRoadRel;
varying vec3 vWNrmT;
#endif`;

const ART_VERTEX = /* glsl */ `
#ifdef WORLD_TEX
vSplat = aSplat;
vRoadRel = aFlow;
vWNrmT = normalize(mat3(modelMatrix) * objectNormal);
#endif`;

// Texture-array terrain: weights for grass / dirt / cliff / paving / mud, the
// two strongest layers sampled, height-blended by texture luminance for crisp
// organic borders. Every noise the ground needs comes out of ONE read of the
// baked ground map (contact shade, edge breakup, broad variation, distance to
// the road's centre line); explicit gradients everywhere, so layer / scale
// switches never break mip selection.
const ART_PARS_FRAGMENT = /* glsl */ `
#ifdef WORLD_TEX
uniform highp sampler2DArray uGroundTex;
uniform sampler2D uGroundMap;
uniform float uGroundMapS;
uniform float uWaterLevel;
uniform vec3 uCliffAvg;
uniform vec3 uGrassTexAvg;
uniform float uRidgeAvg;
uniform vec4 uRedRock;
varying vec4 vSplat;
varying vec2 vRoadRel;
varying vec3 vWNrmT;
const float G_TILE[5] = float[5](${GROUND_TILE_M.map((t) => t.toFixed(2)).join(', ')});
const vec3 G_LUMA = vec3(0.3, 0.59, 0.11);

// flat layers: the painting, crossed with a turned, 2.4x larger copy of itself where m says so
// (patches near the camera, everywhere far away) — no repeat to be seen, one sample over most
// of the near ground. lq: single sample.
vec3 gPair(float layer, vec2 uv, vec2 gx, vec2 gy, float m, bool lq) {
#ifdef GROUND_LQ
  lq = true;
#endif
  if (lq || m < 0.02) return textureGrad(uGroundTex, vec3(uv, layer), gx, gy).rgb;
  const mat2 R = mat2(0.331, 0.249, -0.249, 0.331);
  vec3 b = textureGrad(uGroundTex, vec3(R * uv + 0.37, layer), R * gx, R * gy).rgb;
  if (m > 0.98) return b;
  return mix(textureGrad(uGroundTex, vec3(uv, layer), gx, gy).rgb, b, m);
}
// solid rock within reach: the stacked-stone painting turned to run down the face in long slabs,
// crossed by a finer copy turned ${CLIFF_FRACTURE_DEG}° (its value only) that breaks them into blocks
vec3 gRockProj(vec2 q, vec2 qx, vec2 qy, vec2 warp, float detW) {
  const vec2 SM = vec2(${(1 / CLIFF_STRATA_M[0]).toFixed(5)}, ${(1 / CLIFF_STRATA_M[1]).toFixed(5)});
  vec3 c = textureGrad(uGroundTex, vec3(((q + warp * vec2(14.0, 24.0)) * SM).yx + 0.41, 2.0), (qx * SM).yx, (qy * SM).yx).rgb;
  // soften the painted joints: the regular dark grid is what reads as masonry
  float avg = max(dot(uCliffAvg, vec3(0.333)), 0.02);
  c *= mix(1.0, clamp(0.62 * avg / max(dot(c, vec3(0.333)), 0.01), 1.0, 2.2), 0.55);
#ifndef GROUND_LQ
  if (detW > 0.01) {
    const mat2 RT = mat2(${Math.cos((CLIFF_FRACTURE_DEG * Math.PI) / 180).toFixed(4)}, ${Math.sin((CLIFF_FRACTURE_DEG * Math.PI) / 180).toFixed(4)}, ${(-Math.sin((CLIFF_FRACTURE_DEG * Math.PI) / 180)).toFixed(4)}, ${Math.cos((CLIFF_FRACTURE_DEG * Math.PI) / 180).toFixed(4)});
    const float SD = ${(1 / CLIFF_FRACTURE_M).toFixed(5)};
    float d = dot(textureGrad(uGroundTex, vec3(RT * (q + warp * 9.0) * SD + vec2(0.17, 0.63), 2.0), RT * qx * SD, RT * qy * SD).rgb, vec3(0.333));
    c *= mix(1.0, clamp(d / avg, 0.45, 1.5), detW);
  }
#endif
  return c;
}
// one side projection, heading k·45° (k = 0..3): u along the face, v up. rgb: rock, a: ridge tone (1 = mean)
vec4 gCliffSide(float k, vec3 p, vec3 dpx, vec3 dpy, vec2 warp, float rock, float detW) {
  float th = k * 0.78539816;
  vec2 t = vec2(-sin(th), cos(th));
  vec2 q = vec2(dot(p.xz, t) + k * 19.3, p.y);
  vec2 qx = vec2(dot(dpx.xz, t), dpx.y);
  vec2 qy = vec2(dot(dpy.xz, t), dpy.y);
  vec4 r = vec4(uCliffAvg, 1.0);
  if (rock > 0.01) r.rgb = gRockProj(q, qx, qy, warp, detW);
  if (rock < 0.99) {
    const vec2 SR = vec2(${(1 / RIDGE_M[0]).toFixed(5)}, ${(-1 / RIDGE_M[1]).toFixed(5)});
    // (the ridge painting lives in the cliff layer's alpha: core/worldArt.ts RIDGE_FILE)
    float a = textureGrad(uGroundTex, vec3((q + warp * vec2(26.0, 18.0)) * SR, 2.0), qx * SR, qy * SR).a;
    r.a = a * a / uRidgeAvg;
  }
  return r;
}
vec3 gCliff(vec3 p, vec3 n, vec3 dpx, vec3 dpy, float dist) {
  // a skewed slice through the ground map: noise that varies along a face and up it
  const mat3x2 SK = mat3x2(1.0, 0.0, 0.37, -0.61, 0.0, 1.0);
  vec4 nz = textureGrad(uGroundMap, SK * p * uGroundMapS + 0.5, SK * dpx * uGroundMapS, SK * dpy * uGroundMapS);
  vec2 warp = vec2(nz.b, 1.0 - nz.b) - 0.5;
  // four side projections every 45°: the two nearest the face's heading, blended only in a
  // narrow band between them — at most 8 % stretch, mostly 1 projection per fragment
  float f = mod((dot(n.xz, n.xz) > 1e-8 ? atan(n.z, n.x) : 0.0) / 0.78539816, 4.0);
  float k0 = floor(f);
  float k1 = mod(k0 + 1.0, 4.0);
  float tb = smoothstep(0.36, 0.64, f - k0);
  vec2 ap = abs(p.xz);
  float inside = smoothstep(-6.0, -20.0, max(max(ap.x, ap.y), 0.62 * (ap.x + ap.y)) - 0.5 / uGroundMapS);
  float rock = 1.0 - smoothstep(${RIDGE_NEAR.toFixed(1)}, ${RIDGE_FAR.toFixed(1)}, dist - inside * ${CRAG_EXTRA.toFixed(1)} + max(p.y - 24.0, 0.0) * 0.8 * (1.0 - inside) + (nz.g - 0.5) * 14.0);
  // the finer fracture copy only where its blocks can be made out
  float detW = 0.75 * smoothstep(0.6, 0.9, rock) * (1.0 - smoothstep(24.0, 40.0, dist));
  // (a loop, not two or four calls: GLSL inlines every call, and the copies cost a real GPU
  // several ms a frame whether their branch is taken or not)
  vec4 s = vec4(0.0);
  for (int i = 0; i < 2; i++) {
    float wk = i == 0 ? 1.0 - tb : tb;
    if (wk > 0.01) s += wk * gCliffSide(i == 0 ? k0 : k1, p, dpx, dpy, warp, rock, detW);
  }
  s /= (tb < 0.01 || tb > 0.99) ? max(tb, 1.0 - tb) : 1.0;
  // 千里江山: mineral pigments laid in washes — ochre at the foot, malachite on the flanks,
  // azurite toward the crests — under brushed spurs: ink gathers in the folds, crests stay pale
  float rise = clamp((p.y - 6.0 + (nz.b - 0.5) * 46.0 + (nz.g - 0.5) * 7.0) / 84.0, 0.0, 1.0);
  float red = uRedRock.w * (1.0 - smoothstep(uRedRock.z * 0.6, uRedRock.z, length(p.xz - uRedRock.xy)));
  vec3 pig = mix(${v3(PIGMENT.ochre)}, ${v3(PIGMENT.malachite)}, smoothstep(-0.06, 0.15, rise));
  pig = mix(pig, ${v3(PIGMENT.azurite)}, smoothstep(0.34, 0.82, rise));
  // 赤壁: the landmark's cliffs are red sandstone
  pig = mix(pig, ${v3(PIGMENT.red)}, red * (0.85 - 0.35 * rise));
  float tone = s.a * (1.0 + 0.5 * vRoadRel.y);
  vec3 wash = mix(${v3(PIGMENT.ink)}, pig, smoothstep(-0.12, 0.95, tone)) * (0.74 + 0.26 * tone);
  wash = mix(wash, ${v3(PIGMENT.crest)} * 0.45 + pig * 1.1, smoothstep(1.15, 2.2, tone) * 0.6);
  // rock within reach: the same pigments, thinly glazed over the stone
  float rl = clamp(dot(s.rgb, vec3(0.333)) / max(dot(uCliffAvg, vec3(0.333)), 0.02), 0.3, 1.7);
  vec3 stone = mix(s.rgb * vec3(0.96, 1.0, 1.02), pig * rl, 0.16 + 0.5 * rise + 0.4 * red) * (1.0 + 0.4 * vRoadRel.y);
  vec3 c = mix(wash, stone, rock);
  // scrub on the faces that tilt up: grass near the foot, a pale malachite cap wash on the
  // heights (石绿点染) — soft-edged, never a camouflage pattern
  float mn = nz.g * 0.6 + nz.b * 0.4 - 0.5;
  float moss = smoothstep(0.42, 0.68, n.y + mn * 0.5) * 0.85;
  vec3 mossC = mix(uGrassTexAvg * vec3(0.78, 0.9, 0.8), vec3(0.17, 0.35, 0.21), clamp(rise * 1.6, 0.0, 1.0)) * (1.0 + 0.5 * mn);
  mossC *= mix(clamp(tone, 0.45, 1.3), clamp(rl, 0.7, 1.2), rock);
  return mix(c, mossC, moss * (1.0 - red * 0.5));
}
// one of the flat layers (the cliff is laid by gCliff, once per fragment)
vec3 gLayer(float layer, vec3 p, vec3 dpx, vec3 dpy, vec4 gm, float dist, bool lq) {
  float s = 1.0 / G_TILE[int(layer)];
  vec2 uv = p.xz * s;
  vec2 gx = dpx.xz * s;
  vec2 gy = dpy.xz * s;
  if (layer > 2.5 && layer < 3.5) {
    // paving: a crossed copy would ghost the joints — broad wear and dust break the repeat instead
    vec3 c = textureGrad(uGroundTex, vec3(uv, 3.0), gx, gy).rgb;
#ifndef GROUND_LQ
    if (dist < 26.0) {
      // relief: the stones' own luminance as height, lit from the low sun (one more sample, near only)
      float d = dot(textureGrad(uGroundTex, vec3(uv + vec2(-0.0078, 0.0046), 3.0), gx, gy).rgb, G_LUMA);
      c *= 1.0 + clamp((dot(c, G_LUMA) - d) * 5.0, -0.45, 0.5) * (1.0 - smoothstep(12.0, 26.0, dist));
    }
#endif
    float l = dot(c, G_LUMA);
    // worn flags: some lie cooler, some warmer; loess trodden into the hollows, moss where nobody walks
    c = mix(vec3(l), c, 0.8) * mix(vec3(0.86, 0.95, 1.06), vec3(1.16, 1.06, 0.92), smoothstep(0.35, 0.65, gm.b + (gm.g - 0.5) * 0.4));
    c = mix(c, vec3(0.42, 0.30, 0.17) * (0.55 + 1.6 * l), smoothstep(0.52, 0.74, gm.g * 0.75 + (1.0 - gm.b) * 0.3) * 0.55);
    return mix(c, vec3(0.13, 0.19, 0.07) * (0.5 + 2.4 * l), smoothstep(0.35, 0.8, gm.r + (gm.g - 0.5) * 0.7) * 0.5);
  }
  float m = max(smoothstep(0.50, 0.64, gm.g), smoothstep(16.0, 60.0, dist));
  vec3 c = gPair(layer, uv, gx, gy, m, lq);
  // painterly grass is very saturated: pull it toward the warm late-afternoon palette
  if (layer < 0.5) c = mix(vec3(dot(c, G_LUMA)), c, ${GRASS_SAT.toFixed(2)});
  else if (layer < 1.5) c *= vec3(0.92, 1.0, 1.04);
  return c;
}
#endif`;

const ART_FRAGMENT = /* glsl */ `
#ifdef WORLD_TEX
{
  vec3 p = vWorldPosT;
  vec3 dpx = dFdx(p);
  vec3 dpy = dFdy(p);
  vec3 n = normalize(vWNrmT);
  float dist = length(p - cameraPosition);
  // r: contact shade, g: edge noise, b: broad noise, a: lateral distance to a road's centre line
  vec4 gm = textureGrad(uGroundMap, p.xz * uGroundMapS + 0.5, dpx.xz * uGroundMapS, dpy.xz * uGroundMapS);
  float edge = gm.g - 0.5;
  // country roads: two pairs of wheel ruts, grass left standing on the crown between them
  float lat = gm.a * ${ROAD_LATERAL_M.toFixed(1)} + edge * 0.7;
  float road = clamp(vRoadRel.x * 1.6, 0.0, 1.0);
  vec2 rd = abs(vec2(lat) - vec2(0.95, 2.7));
  float rut = max(1.0 - smoothstep(0.10, 0.42, rd.x), 0.75 * (1.0 - smoothstep(0.08, 0.40, rd.y))) * road;
  float crown = (1.0 - smoothstep(0.18, 0.62, lat)) * road * smoothstep(-0.12, 0.10, edge);
  float dirtS = clamp(vSplat.x * 1.2 + edge * 0.95 - crown * 0.85 - 0.06, 0.0, 1.0);
  float paveS = clamp(vSplat.y * 1.25 + edge * 0.55, 0.0, 1.0);
  float mudS = clamp(vSplat.z + edge * 0.6, 0.0, 1.0);
  // slope → cliff (normal.y 0.76 ≈ 40°, 0.56 ≈ 56°), high peaks rockier
  float cliffS = smoothstep(0.76, 0.56, n.y + edge * 0.10);
  cliffS = max(cliffS, smoothstep(34.0, 60.0, p.y) * smoothstep(0.96, 0.84, n.y));
  // priority: cliff > paving > dirt > mud > grass
  float rest = 1.0;
  float wc = cliffS; rest -= wc;
  float wp = paveS * rest; rest -= wp;
  float wd = dirtS * rest; rest -= wd;
  float wm = mudS * rest; rest -= wm;
  float wg = max(rest, 0.0);
  float w[5] = float[5](wg, wd, wc, wp, wm);
  // two strongest layers
  float iA = 0.0; float wA = w[0];
  for (int i = 1; i < 5; i++) if (w[i] > wA) { wA = w[i]; iA = float(i); }
  float iB = iA < 0.5 ? 1.0 : 0.0; float wB = -1.0;
  for (int i = 0; i < 5; i++) if (float(i) != iA && w[i] > wB) { wB = w[i]; iB = float(i); }
  wB = max(wB, 0.0);
  // sample budget ≤ 5: the weaker layer drops to one sample next to a cliff,
  // and is skipped entirely where it has no weight
  bool cliffA = iA > 1.5 && iA < 2.5;
  bool cliffB = iB > 1.5 && iB < 2.5 && wB > 0.015;
  vec3 cC = vec3(0.0);
  if (cliffA || cliffB) cC = gCliff(p, n, dpx, dpy, dist);
  vec3 cA = cC;
  vec3 cB = cC;
  for (int i = 0; i < 2; i++) {
    if (i == 0 ? cliffA : (cliffB || wB <= 0.015)) continue;
    vec3 cF = gLayer(i == 0 ? iA : iB, p, dpx, dpy, gm, dist, i == 1 && cliffA);
    if (i == 0) cA = cF;
    else cB = cF;
  }
  if (wB <= 0.015) cB = cA;
  // height blend (luminance as a height proxy): the higher surface wins the border
  float hA = dot(cA, vec3(0.8)) + wA;
  float hB = dot(cB, vec3(0.8)) + wB;
  float ma = max(hA, hB) - 0.17;
  float bA = max(hA - ma, 0.0);
  float bB = wB > 0.015 ? max(hB - ma, 0.0) : 0.0;
  float inv = 1.0 / max(bA + bB, 1e-4);
  vec3 c = (cA * bA + cB * bB) * inv;
  // macro variation: lush / dry grass patches (the vertex-colour noise) and broad brightness
  float grassShare = ((iA < 0.5 ? bA : 0.0) + (iB < 0.5 ? bB : 0.0)) * inv;
  float dirtShare = ((iA > 0.5 && iA < 1.5 ? bA : 0.0) + (iB > 0.5 && iB < 1.5 ? bB : 0.0)) * inv;
  vec3 dryTint = mix(${v3(GRASS_LUSH)}, ${v3(GRASS_DRY)}, clamp(vSplat.w + (gm.b - 0.5) * 0.9, 0.0, 1.0));
  c *= mix(vec3(1.0), dryTint, grassShare);
  // ruts: damp and dark at the bottom, a dry lit lip beside them
  c *= mix(vec3(1.0), vec3(0.66, 0.62, 0.60), rut * dirtShare);
  c *= 1.0 + 0.10 * dirtShare * road * smoothstep(0.62, 0.42, min(rd.x, rd.y));
  c *= 0.84 + 0.32 * gm.b;
  // the hills' own modelling: crests catch the light, folds hold ink
  c *= 1.0 + 0.35 * vRoadRel.y * (1.0 - cliffS);
  // wet banks darker, river bed tinted by the water above it
  float wet = smoothstep(uWaterLevel + 0.9, uWaterLevel + 0.1, p.y);
  c *= mix(vec3(1.0), vec3(0.66, 0.68, 0.66), wet);
  c *= mix(vec3(1.0), vec3(0.62, 0.76, 0.72), smoothstep(uWaterLevel - 0.2, uWaterLevel - 1.6, p.y));
  // contact shade at the foot of everything that stands here: a cool ink-blue wash
  c *= mix(vec3(1.0), ${v3(CONTACT_TINT)}, gm.r);
  diffuseColor.rgb = c;
}
#endif`;

/** Terrain material: vertex colours + cheap world-space detail noise in the fragment shader. */
export function terrainMaterial(): THREE.MeshStandardMaterial {
  if (terrainMat) return terrainMat;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  m.name = 'terrain';
  installTerrainShader(m, false);
  terrainMat = m;
  return m;
}

/**
 * Diffuse-only twin of terrainMaterial (the 极速 tier's 'basic' shading):
 * Lambert, the procedural ground only, one detail-noise octave instead of three.
 */
export function terrainMaterialLite(): THREE.MeshLambertMaterial {
  if (terrainLite) return terrainLite;
  const m = new THREE.MeshLambertMaterial({ vertexColors: true });
  m.name = 'terrainLite';
  installTerrainShader(m, true);
  terrainLite = m;
  return m;
}

function installTerrainShader(m: THREE.Material, lite: boolean): void {
  m.onBeforeCompile = (shader) => {
    applySkyArtFog(shader, m);
    const art = m.defines?.WORLD_TEX !== undefined;
    if (art) {
      shader.uniforms.uGroundTex = artUniforms.uGroundTex;
      shader.uniforms.uWaterLevel = artUniforms.uWaterLevel;
      shader.uniforms.uGroundMap = artUniforms.uGroundMap;
      shader.uniforms.uGroundMapS = artUniforms.uGroundMapS;
      shader.uniforms.uRidgeAvg = artUniforms.uRidgeAvg;
      shader.uniforms.uCliffAvg = artUniforms.uCliffAvg;
      shader.uniforms.uGrassTexAvg = artUniforms.uGrassTexAvg;
      shader.uniforms.uRedRock = artUniforms.uRedRock;
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWorldPosT;${ART_PARS_VERTEX}`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>\nvWorldPosT = (modelMatrix * vec4(transformed, 1.0)).xyz;${ART_VERTEX}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWorldPosT;
float tHash(vec2 p) {
  vec2 q = fract(p * vec2(0.1031, 0.1147));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}
float tNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}${GROUND_FX_PARS_FRAGMENT}${ART_PARS_FRAGMENT}`,
      )
      .replace(
        '#include <color_fragment>',
        lite
          ? `#include <color_fragment>
diffuseColor.rgb *= 0.93 + 0.14 * tNoise(vWorldPosT.xz * 0.35);${GROUND_FX_COLOR}`
          : `#include <color_fragment>
#ifndef WORLD_TEX
{
  vec2 wp = vWorldPosT.xz;
  float n1 = tNoise(wp * 0.35);
  float n2 = tNoise(wp * 2.3);
  float n3 = tNoise(wp * 0.06);
  diffuseColor.rgb *= 0.86 + 0.12 * n1 + 0.08 * n2 + 0.08 * n3;
}
#endif${ART_FRAGMENT}${GROUND_FX_COLOR}`,
      )
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${GROUND_FX_EMISSIVE}`);
    bindGroundFx(shader, true);
    shader.uniforms.uFxTime = sharedUniforms.uTime;
  };
  m.customProgramCacheKey = () => `terrain_v6${lite ? '_lite' : ''}${groundFxKey()}${skyArtFogKey()}`;
}

/** Switch the (shared) terrain material to its textured variant / sample count. */
function applyArtDefines(m: THREE.MeshStandardMaterial, set: TexArraySet | null): void {
  const d = (m.defines ??= {});
  const before = `${d.WORLD_TEX !== undefined}${d.GROUND_LQ !== undefined}`;
  // (极速: the procedural ground — vertex colours + a little noise, far cheaper per pixel)
  const v = groundVariant(worldArtQuality());
  if (set && v !== 'plain') d.WORLD_TEX = '';
  else delete d.WORLD_TEX;
  if (set && v === 'lq') d.GROUND_LQ = '';
  else delete d.GROUND_LQ;
  if (`${d.WORLD_TEX !== undefined}${d.GROUND_LQ !== undefined}` !== before) m.needsUpdate = true;
}

const tmpRock = new THREE.Color();
const tmpPig = new THREE.Color();
const tmpPig2 = new THREE.Color();

/** Colour for a terrain sample (linear rgb written into out). */
export function terrainColor(h: number, slope: number, x: number, z: number, water: number, out: THREE.Color): THREE.Color {
  const n = fbm2(x * 0.02, z * 0.02, 3);
  const n2 = valueNoise2(x * 0.11 + 17, z * 0.11 - 5);
  out.copy(col(NATURE.grass));
  // lush vs dry patches
  out.lerp(col(NATURE.grassLush), smooth(0.35, 0.6, n));
  out.lerp(col(NATURE.grassDry), smooth(0.55, 0.8, n) * 0.8);
  // higher ground gets drier
  out.lerp(col(NATURE.grassDry), smooth(10, 22, h) * 0.55);
  // dirt on medium slopes / worn patches
  out.lerp(col(NATURE.dirt), Math.max(smooth(0.22, 0.4, slope), smooth(0.72, 0.85, n2) * 0.6));
  // rock on steep slopes and high peaks; the ranges take the mineral washes of the painted ones
  // (ochre foot, malachite flanks, azurite heights)
  const rock = Math.max(smooth(0.4, 0.6, slope), smooth(26, 38, h));
  if (rock > 0) {
    const rise = (h - 4 + (n - 0.5) * 16) / 84;
    tmpRock.copy(col(NATURE.rock)).lerp(col(NATURE.rockDark), smooth(0.6, 0.85, slope) * 0.6);
    tmpPig.setRGB(...PIGMENT.ochre).lerp(tmpPig2.setRGB(...PIGMENT.malachite), smooth(0.02, 0.3, rise));
    tmpPig.lerp(tmpPig2.setRGB(...PIGMENT.azurite), smooth(0.34, 0.82, rise));
    out.lerp(tmpRock.lerp(tmpPig, smooth(9, 24, h) * 0.85), rock);
  }
  // shores and river bed
  if (water > -50) {
    out.lerp(col(NATURE.sand), smooth(water + 1.4, water + 0.2, h));
    out.lerp(col(NATURE.riverbed), smooth(water - 0.2, water - 1.5, h));
  }
  return out;
}

function smooth(a: number, b: number, v: number): number {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const LOESS = new THREE.Color('#a4865a');
const FLAGS = new THREE.Color('#87837a');

/**
 * The vertex-colour ground's share of the ground-use data (the procedural look: 极速 and the
 * single-file build): trodden loess and paving, relief, and the contact shade at the foot of
 * walls, trees and rocks — baked into the colours, so it costs nothing to draw.
 */
function paintVertex(c: THREE.Color, dirt: number, paving: number, contact: number, relief: number, x: number, z: number): void {
  // brush mottling the 2 m vertices can carry
  const m = valueNoise2(x * 0.19 + 7, z * 0.19 - 3) - 0.5;
  c.multiplyScalar(1 + 0.28 * m);
  c.b *= 1 - 0.3 * m;
  c.lerp(LOESS, Math.min(1, dirt * 1.15) * 0.85);
  c.lerp(FLAGS, Math.min(1, paving * 1.2) * 0.9);
  c.multiplyScalar(1 + 0.4 * relief);
  c.r *= 1 - contact * (1 - CONTACT_TINT[0]);
  c.g *= 1 - contact * (1 - CONTACT_TINT[1]);
  c.b *= 1 - contact * (1 - CONTACT_TINT[2]);
}

/** How far a grid vertex stands proud of (+) or lies below (−) its surroundings, −1..1: crests and folds. */
function reliefAt(hAt: (ix: number, iz: number) => number, ix: number, iz: number, near: number, far: number): number {
  const h = hAt(ix, iz);
  const ring = (r: number): number => (hAt(ix - r, iz) + hAt(ix + r, iz) + hAt(ix, iz - r) + hAt(ix, iz + r)) / 4;
  return Math.max(-1, Math.min(1, (h - ring(2)) / near + (h - ring(5)) / far));
}

export interface TerrainMeshes {
  group: THREE.Group;
  /** The diffuse-only procedural ground (the 极速 tier), swapped in place. */
  setLite(on: boolean): void;
  dispose(): void;
}

/** Ground-use data of the textured terrain for other systems (grass tufts), or null in procedural mode. */
export interface GroundArt {
  splat: GroundSplat;
  /** linear average colour of the grass texture */
  grassAvg: THREE.Color;
}

/** Ground use and the baked ground map (contact shade, noises, road distance) of a terrain. */
export interface GroundBake {
  splat: GroundSplat;
  map: GroundMap;
}

let groundBake: GroundBake | null = null;

/** The ground data of the terrain in the scene, in both looks (null: no terrain built). */
export function currentGroundBake(): GroundBake | null {
  return groundBake;
}

let groundArt: GroundArt | null = null;
const groundArtSubs = new Set<() => void>();

/** The active textured-ground data (null: procedural terrain). */
export function currentGroundArt(): GroundArt | null {
  return groundArt;
}

/** Called when the terrain switches to / refines its textured mode (grass tufts re-scatter). */
export function onGroundArt(cb: () => void): () => void {
  groundArtSubs.add(cb);
  return () => groundArtSubs.delete(cb);
}

interface ChunkInfo {
  geo: THREE.BufferGeometry;
  x0: number;
  z0: number;
  w: number;
  d: number;
}

export interface TerrainOptions {
  /**
   * Chunks per side (default 4 = 80 m squares). Short draw distances (极速)
   * take 8: 40 m squares cull far closer to the view (renderer depthCull).
   */
  chunks?: number;
}

/** Build chunked terrain + outer skirt (the rim beyond the walls in its display shape: rimShape.ts). */
export function buildTerrain(simMap: MapData, opts: TerrainOptions = {}): TerrainMeshes {
  const CHUNKS = Math.max(1, Math.round(opts.chunks ?? DEFAULT_CHUNKS));
  const map = displayMap(simMap);
  const group = new THREE.Group();
  group.name = 'terrain';
  const mat = terrainMaterial();
  const n = map.res + 1;
  const cell = map.size / map.res;
  const half = map.size / 2;
  const H = map.heights;
  const hAt = (ix: number, iz: number): number =>
    H[Math.min(map.res, Math.max(0, iz)) * n + Math.min(map.res, Math.max(0, ix))];
  const tmpC = new THREE.Color();
  const per = Math.ceil(map.res / CHUNKS);
  const chunks: ChunkInfo[] = [];
  const stamps = groundStamps(map);
  const splat = computeGroundSplat(map, stamps);
  const bake = bakeGroundMap(map, stamps);
  const own: GroundBake = { splat, map: bake };
  groundBake = own;
  const relief = new Float32Array(n * n);
  for (let cz = 0; cz < CHUNKS; cz++) {
    for (let cx = 0; cx < CHUNKS; cx++) {
      const x0 = cx * per;
      const z0 = cz * per;
      const x1 = Math.min(map.res, x0 + per);
      const z1 = Math.min(map.res, z0 + per);
      if (x1 <= x0 || z1 <= z0) continue;
      const w = x1 - x0 + 1;
      const d = z1 - z0 + 1;
      const pos = new Float32Array(w * d * 3);
      const nrm = new Float32Array(w * d * 3);
      const clr = new Float32Array(w * d * 3);
      for (let j = 0; j < d; j++) {
        for (let i = 0; i < w; i++) {
          const ix = x0 + i;
          const iz = z0 + j;
          const k = (j * w + i) * 3;
          const x = -half + ix * cell;
          const z = -half + iz * cell;
          const y = hAt(ix, iz);
          pos[k] = x;
          pos[k + 1] = y;
          pos[k + 2] = z;
          const dx = (hAt(ix + 1, iz) - hAt(ix - 1, iz)) / (2 * cell);
          const dz = (hAt(ix, iz + 1) - hAt(ix, iz - 1)) / (2 * cell);
          const len = Math.hypot(dx, 1, dz);
          nrm[k] = -dx / len;
          nrm[k + 1] = 1 / len;
          nrm[k + 2] = -dz / len;
          const slope = 1 - 1 / len;
          terrainColor(y, slope * 2.2, x, z, map.waterLevel, tmpC);
          const v = iz * n + ix;
          const rel = (relief[v] = reliefAt(hAt, ix, iz, 5, 16));
          // (the vertices are 2 m apart: the mean contact shade around each)
          const q = cell * 0.3;
          const shade = (groundMapAt(bake, x - q, z - q, 0) + groundMapAt(bake, x + q, z - q, 0) + groundMapAt(bake, x - q, z + q, 0) + groundMapAt(bake, x + q, z + q, 0)) / 4;
          // (a road's stamp may run up a rock face: nothing is trodden there)
          const flat = 1 - smooth(0.3, 0.55, slope * 2.2);
          paintVertex(tmpC, splat.splat[v * SPLAT_STRIDE] * flat, splat.splat[v * SPLAT_STRIDE + 1] * flat, shade, rel, x, z);
          clr[k] = tmpC.r;
          clr[k + 1] = tmpC.g;
          clr[k + 2] = tmpC.b;
        }
      }
      const idx: number[] = [];
      for (let j = 0; j < d - 1; j++) {
        for (let i = 0; i < w - 1; i++) {
          const a = j * w + i;
          const b = a + 1;
          const c = a + w;
          const e = c + 1;
          // alternate diagonal to reduce directional artefacts
          if ((i + j) % 2 === 0) idx.push(a, c, b, b, c, e);
          else idx.push(a, c, e, a, e, b);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
      g.setAttribute('color', new THREE.BufferAttribute(clr, 3));
      g.setIndex(idx);
      g.computeBoundingSphere();
      chunks.push({ geo: g, x0, z0, w, d });
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      mesh.name = `terrain_${cx}_${cz}`;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
  }
  const skirt = buildSkirt(map);
  for (const m of skirt) group.add(m);

  // AI-art ground: splat attributes + textured program (as soon as the listing is known)
  let disposed = false;
  let activeSet: TexArraySet | null = null;
  let bakeTex: THREE.DataTexture | null = null;
  const unsubQ = onWorldArtQuality(() => {
    if (activeSet) applyArtDefines(mat, activeSet);
  });
  requestGroundSet((set) => {
    if (disposed) return;
    for (const ch of chunks) addSplatAttributes(ch, splat, relief, map.res);
    addSkirtSplat(skirt);
    bakeTex = groundMapTexture(bake);
    artUniforms.uGroundMap.value = bakeTex;
    artUniforms.uGroundMapS.value = 1 / bake.size;
    artUniforms.uGroundTex.value = set.uniform.value;
    artUniforms.uWaterLevel.value = map.waterLevel;
    const rc = map.regions.find((r) => r.id === 'redcliffs');
    if (rc) artUniforms.uRedRock.value.set(rc.center.x, rc.center.z, Math.max(40, rc.radius * 2.6), 1);
    else artUniforms.uRedRock.value.set(0, 0, 1, 0);
    activeSet = set;
    applyArtDefines(mat, set);
    groundArt = { splat, grassAvg: set.avg[0] };
    for (const cb of groundArtSubs) cb();
    artUniforms.uCliffAvg.value.copy(set.avg[2]);
    artUniforms.uGrassTexAvg.value.copy(set.avg[0]);
    artUniforms.uRidgeAvg.value = Math.max(0.05, set.ridgeAvg);
    void set.ready.then(() => {
      if (disposed) return;
      artUniforms.uGroundTex.value = set.uniform.value;
      artUniforms.uCliffAvg.value.copy(set.avg[2]);
      artUniforms.uGrassTexAvg.value.copy(set.avg[0]);
      artUniforms.uRidgeAvg.value = Math.max(0.05, set.ridgeAvg);
      groundArt = { splat, grassAvg: set.avg[0] };
      for (const cb of groundArtSubs) cb();
    });
  });
  let lite = false;
  return {
    group,
    setLite(on: boolean): void {
      if (on === lite || disposed) return;
      lite = on;
      const lm = on ? terrainMaterialLite() : mat;
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = lm;
      });
    },
    dispose(): void {
      disposed = true;
      unsubQ();
      if (activeSet) {
        groundArt = null;
        applyArtDefines(mat, null);
        artUniforms.uGroundTex.value = null;
        artUniforms.uGroundMap.value = null;
      }
      bakeTex?.dispose();
      if (groundBake === own) groundBake = null;
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    },
  };
}

/** The baked ground map as a texture (mirrored beyond the map: the skirt keeps its noise). */
function groundMapTexture(g: GroundMap): THREE.DataTexture {
  const t = new THREE.DataTexture(g.data, g.n, g.n, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

function addSplatAttributes(ch: ChunkInfo, g: GroundSplat, relief: Float32Array, res: number): void {
  const n = res + 1;
  const count = ch.w * ch.d;
  const splat = new Float32Array(count * 4);
  const flow = new Float32Array(count * 2);
  for (let j = 0; j < ch.d; j++) {
    for (let i = 0; i < ch.w; i++) {
      const src = (ch.z0 + j) * n + (ch.x0 + i);
      const dst = j * ch.w + i;
      for (let c = 0; c < 4; c++) splat[dst * 4 + c] = g.splat[src * SPLAT_STRIDE + c];
      // the shader needs how much of a road this is, not where it leads (the ground map has the ruts)
      flow[dst * 2] = Math.hypot(g.flow[src * FLOW_STRIDE], g.flow[src * FLOW_STRIDE + 1]);
      flow[dst * 2 + 1] = relief[src];
    }
  }
  ch.geo.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));
  ch.geo.setAttribute('aFlow', new THREE.BufferAttribute(flow, 2));
}

/** Skirt: no structures out there — only the macro dryness (one attribute pair, shared by the tiles). */
function addSkirtSplat(tiles: readonly THREE.Mesh[]): void {
  if (!tiles.length) return;
  const P = tiles[0].geometry.getAttribute('position') as THREE.BufferAttribute;
  const splat = new Float32Array(P.count * 4);
  for (let i = 0; i < P.count; i++) splat[i * 4 + 3] = dryness(P.getX(i), P.getZ(i), P.getY(i));
  const aSplat = new THREE.BufferAttribute(splat, 4);
  const flow = new Float32Array(P.count * 2);
  const R = tiles[0].geometry.getAttribute('aRelief') as THREE.BufferAttribute;
  for (let i = 0; i < P.count; i++) flow[i * 2 + 1] = R.getX(i);
  const aFlow = new THREE.BufferAttribute(flow, 2);
  for (const t of tiles) {
    t.geometry.setAttribute('aSplat', aSplat);
    t.geometry.setAttribute('aFlow', aFlow);
    t.geometry.deleteAttribute('aRelief');
  }
}

/** Grid lines of the skirt along one axis: 5 m inside the map and near its edge, widening to 160 m at `ext`. */
export function skirtLines(half: number, ext: number): number[] {
  const inside = Math.max(8, Math.round(half / 5));
  const pos: number[] = [];
  for (let i = 0; i <= inside; i++) pos.push((i / inside) * half);
  let step = half / inside;
  for (let v = half; v < ext; ) {
    v = Math.min(ext, v + step);
    pos.push(v);
    if (v - half > 40) step = Math.min(160, step * 1.16);
  }
  return [...pos.slice(1).reverse().map((v) => -v), ...pos];
}

/** One field of peaks: cones on a jittered lattice, faceted by ridges running down from each summit. */
function peakField(x: number, z: number, cell: number, seed: number): number {
  const gx = Math.floor(x / cell);
  const gz = Math.floor(z / cell);
  let best = 0;
  for (let j = gz - 1; j <= gz + 1; j++)
    for (let i = gx - 1; i <= gx + 1; i++) {
      const h0 = hash2(i * 3 + seed, j * 7 - seed);
      const px = (i + 0.15 + 0.7 * hash2(i + seed, j + 17)) * cell;
      const pz = (j + 0.15 + 0.7 * hash2(i - 29, j + seed)) * cell;
      const dx = x - px;
      const dz = z - pz;
      const d = Math.hypot(dx, dz) / cell;
      if (d >= 1) continue;
      const a = Math.atan2(dz, dx);
      // five to seven buttresses per peak, twisting a little on the way down
      const spur = 1 + 0.22 * Math.cos(a * (5 + Math.floor(h0 * 3)) + d * 5 + h0 * 40);
      const h = (0.45 + 0.55 * h0) * (Math.pow(1 - d, 1.35) * 0.55 + 0.45 * Math.max(0, 1 - d * 2.4 * spur));
      if (h > best) best = h;
    }
  return best;
}

/**
 * Height (m) of the outer ranges `out` metres past the map's edge: slender peaks rising in
 * echelon behind the rim (千里江山), sinking into low misty hills farther off. Render only —
 * nothing of the simulation exists out here.
 */
export function rangeHeight(x: number, z: number, out: number): number {
  const near = peakField(x, z, 92, 3);
  const mid = peakField(x + 41, z - 23, 150, 11);
  const lumps = fbm2(x * 0.02, z * 0.02, 3) - 0.5;
  const rise = smooth(4, 70, out);
  const fall = 1 - 0.72 * smooth(260, 620, out);
  const hills = 18 + fbm2(x * 0.004, z * 0.004, 4) * 70 * smooth(0, 500, out);
  return Math.min(166, hills * (0.6 + 0.4 * rise) + (Math.max(near * 92, mid * 128) * rise + lumps * 14) * fall);
}

/**
 * The land around the playable square: the rim falls away behind its crest and
 * the outer ranges stand up behind it. Split into tiles (one vertex grid, an
 * index per tile) so the frustum / draw-distance culling drops what the view
 * cannot reach: sectors, finer near the map (SKIRT_BANDS).
 */
function buildSkirt(map: MapData): THREE.Mesh[] {
  const half = map.size / 2;
  const lines = skirtLines(half, 1400);
  const verts = lines.length;
  const N = verts - 1;
  const pos = new Float32Array(verts * verts * 3);
  const clr = new Float32Array(verts * verts * 3);
  const rel = new Float32Array(verts * verts);
  const tmpC = new THREE.Color();
  const clampE = (v: number): number => Math.max(-half, Math.min(half, v));
  const near = half / Math.max(8, Math.round(half / 5));
  for (let j = 0; j < verts; j++) {
    for (let i = 0; i < verts; i++) {
      const x = lines[i];
      const z = lines[j];
      const k = (j * verts + i) * 3;
      const out = Math.max(Math.abs(x), Math.abs(z)) - half; // distance beyond the edge
      let y: number;
      if (out < -near * 1.5) y = 0; // (never drawn: under the map)
      else {
        // never above the rim's own crest where the two meshes meet: the lowest edge height around
        const ex = clampE(x);
        const ez = clampE(z);
        let e = Infinity;
        for (let q = -1; q <= 1; q += 0.5) e = Math.min(e, terrainHeight(map, clampE(ex + q * near), clampE(ez + q * near)), terrainHeight(map, clampE(ex + q * near), clampE(ez - q * near)));
        const t = smooth(0, 46, out);
        y = out <= 0 ? e - 0.6 : (e - 0.6) * (1 - t) + rangeHeight(x, z, out) * t;
      }
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
    }
  }
  for (let j = 0; j < verts; j++) {
    for (let i = 0; i < verts; i++) {
      const k = (j * verts + i) * 3;
      const x = lines[i];
      const z = lines[j];
      const y = pos[k + 1];
      const out = Math.max(Math.abs(x), Math.abs(z)) - half;
      const h = (a: number, b: number): number => pos[(Math.min(N, Math.max(0, b)) * verts + Math.min(N, Math.max(0, a))) * 3 + 1];
      const span = Math.max(near, lines[Math.min(N, i + 1)] - lines[i], lines[Math.min(N, j + 1)] - lines[j]);
      const r = out > near * 2 ? Math.max(-1, Math.min(1, (y - (h(i - 2, j) + h(i + 2, j) + h(i, j - 2) + h(i, j + 2)) / 4) / (span * 1.3))) : 0;
      rel[j * verts + i] = r;
      const gx = (h(i + 1, j) - h(i - 1, j)) / Math.max(1, lines[Math.min(N, i + 1)] - lines[Math.max(0, i - 1)]);
      const gz = (h(i, j + 1) - h(i, j - 1)) / Math.max(1, lines[Math.min(N, j + 1)] - lines[Math.max(0, j - 1)]);
      terrainColor(y, out > 0 ? (1 - 1 / Math.hypot(gx, 1, gz)) * 2.2 : 0.05, x, z, map.waterLevel, tmpC);
      tmpC.multiplyScalar(1 + 0.4 * r);
      clr[k] = tmpC.r;
      clr[k + 1] = tmpC.g;
      clr[k + 2] = tmpC.b;
    }
  }
  const idx: number[] = [];
  const tileOf: number[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      // skip cells inside the playable square
      if (lines[i] >= -half && lines[i + 1] <= half && lines[j] >= -half && lines[j + 1] <= half) continue;
      const a = j * verts + i;
      const b = a + 1;
      const c = a + verts;
      const e = c + 1;
      // split each cell along its shorter diagonal in height: ridges stay sharp
      if (Math.abs(pos[a * 3 + 1] - pos[e * 3 + 1]) < Math.abs(pos[b * 3 + 1] - pos[c * 3 + 1])) idx.push(a, c, e, a, e, b);
      else idx.push(a, c, b, b, c, e);
      tileOf.push(skirtTile((lines[i] + lines[i + 1]) / 2, (lines[j] + lines[j + 1]) / 2, half));
    }
  }
  // normals over the whole grid (no lighting seams between tiles)
  const whole = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3);
  const aClr = new THREE.BufferAttribute(clr, 3);
  whole.setAttribute('position', aPos);
  whole.setIndex(idx);
  whole.computeVertexNormals();
  const aNrm = whole.getAttribute('normal');
  const aRel = new THREE.BufferAttribute(rel, 1);
  whole.dispose();
  const tiles: THREE.Mesh[] = [];
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let t = 0; t < SKIRT_TILES; t++) {
    const ti: number[] = [];
    for (let k = 0; k < tileOf.length; k++) if (tileOf[k] === t) ti.push(idx[k * 6], idx[k * 6 + 1], idx[k * 6 + 2], idx[k * 6 + 3], idx[k * 6 + 4], idx[k * 6 + 5]);
    if (!ti.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', aPos);
    g.setAttribute('normal', aNrm);
    g.setAttribute('color', aClr);
    g.setAttribute('aRelief', aRel);
    g.setIndex(ti);
    // bounds of this tile's vertices only (the attributes span the whole skirt)
    box.makeEmpty();
    for (const k of ti) box.expandByPoint(v.fromBufferAttribute(aPos, k));
    g.boundingBox = box.clone();
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(g, terrainMaterial());
    mesh.receiveShadow = false;
    mesh.name = `terrain_skirt_${t}`;
    mesh.matrixAutoUpdate = false;
    tiles.push(mesh);
  }
  return tiles;
}

/** Skirt bands (m beyond the playable square's edge): the nearer, the finer the tiles. */
const SKIRT_BANDS: readonly { out: number; sectors: number }[] = [
  { out: 100, sectors: 16 },
  { out: 300, sectors: 16 },
  { out: 700, sectors: 16 },
  { out: Infinity, sectors: 8 },
];
const SKIRT_TILES = SKIRT_BANDS.reduce((n, b) => n + b.sectors, 0);

/** Tile of a skirt cell centred at (x, z): 16 sectors in each band out to 700 m past the edge, 8 beyond. */
export function skirtTile(x: number, z: number, half: number): number {
  const a = Math.atan2(z, x) / (Math.PI * 2) + 0.5; // 0..1
  const out = Math.max(Math.abs(x), Math.abs(z)) - half;
  let first = 0;
  for (const b of SKIRT_BANDS) {
    if (out < b.out) return first + Math.min(b.sectors - 1, Math.floor(a * b.sectors));
    first += b.sectors;
  }
  return first - 1;
}
