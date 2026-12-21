// Terrain mesh from MapData.heights: chunked for frustum culling, vertex
// coloured by slope / height (grass, dry grass, dirt, rock, sand near water),
// plus an outer "skirt" of hills beyond the playable square so the horizon
// never shows the edge of the world.
//
// AI-art mode (tex/grass, dirt, cliff, paving, mud shipped): the same meshes
// get a per-vertex ground-use splat (terrainSplat.ts) and ONE material that
// blends the two dominant layers of a texture array per fragment (≤ 5 texture
// samples: anti-tiling on each layer, side projections on cliffs), world-
// space UVs, macro variation and height-based transitions. Without the files
// the material stays the procedural vertex-colour one.
import * as THREE from 'three';
import type { MapData } from '../../core/map';
import { terrainHeight } from '../../core/map';
import { NATURE } from '../palette';
import { col } from '../core/geo';
import { fbm2, valueNoise2 } from '../core/noise';
import { onWorldArtQuality, requestGroundSet, worldArtQuality, type TexArraySet } from '../core/worldArt';
import { groundVariant } from '../quality';
import { computeGroundSplat, dryness, FLOW_STRIDE, SPLAT_STRIDE, type GroundSplat } from './terrainSplat';
import { applySkyArtFog, skyArtFogKey } from '../core/skyArtFog';
import { displayMap } from './rimShape';

const DEFAULT_CHUNKS = 4;

let terrainMat: THREE.MeshStandardMaterial | null = null;
let terrainLite: THREE.MeshLambertMaterial | null = null;

/** Uniforms of the textured variant (shared objects: swapping a value never recompiles). */
const artUniforms = {
  uGroundTex: { value: null as THREE.DataArrayTexture | null },
  uWaterLevel: { value: 0 },
  uGrassAvg: { value: new THREE.Color(0.2, 0.3, 0.08) },
  uCliffAvg: { value: new THREE.Color(0.25, 0.23, 0.2) },
  uGrassTexAvg: { value: new THREE.Color(0.2, 0.3, 0.08) },
  /** the Red Cliffs (赤壁) landmark: rock within (x, z, radius) warms to red sandstone; w = strength */
  uRedRock: { value: new THREE.Vector4(0, 0, 1, 0) },
};

/** Tile size (m) per ground layer: grass, dirt, cliff, paving, mud (cliffs: see CLIFF_*). */
export const GROUND_TILE_M = [5.6, 4.6, 14.0, 3.6, 6.0] as const;
/**
 * Cliff strata sample: metres per image along the face and up it. The painted
 * courses are turned to run DOWN the face (long vertical slabs, the fall-line
 * strokes of 披麻皴 / 斧劈皴): laid flat they stacked into horizontal terraces
 * that striped every tall face and the great corner peaks.
 */
const CLIFF_STRATA_M = [26.0, 58.0] as const;
/** Cliff fracture sample: metres per image, turn (degrees) and the distance it has faded out by. */
const CLIFF_FRACTURE_M = 13.0;
const CLIFF_FRACTURE_DEG = 32;
const CLIFF_FRACTURE_FAR = 180.0;

const ART_PARS_VERTEX = /* glsl */ `
#ifdef WORLD_TEX
attribute vec4 aSplat;
attribute vec2 aFlow;
varying vec4 vSplat;
varying vec2 vFlow;
varying vec3 vWNrmT;
#endif`;

const ART_VERTEX = /* glsl */ `
#ifdef WORLD_TEX
vSplat = aSplat;
vFlow = aFlow;
vWNrmT = normalize(mat3(modelMatrix) * objectNormal);
#endif`;

// Texture-array terrain: weights for grass / dirt / cliff / paving / mud, the
// two strongest layers sampled (IQ "technique 3" anti-tiling: two offsets per
// layer, textureGrad so layer / offset switches never break mip selection),
// height-blended by texture luminance for crisp organic borders.
const ART_PARS_FRAGMENT = /* glsl */ `
#ifdef WORLD_TEX
uniform highp sampler2DArray uGroundTex;
uniform float uWaterLevel;
uniform vec3 uGrassAvg;
uniform vec3 uCliffAvg;
uniform vec3 uGrassTexAvg;
uniform vec4 uRedRock;
varying vec4 vSplat;
varying vec2 vFlow;
varying vec3 vWNrmT;
const float G_TILE[5] = float[5](${GROUND_TILE_M.map((t) => t.toFixed(2)).join(', ')});

// arithmetic hash (no sin: cheaper on every GPU and in software rasterisers, and
// stable at large world coordinates)
float gHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float gNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// one projection of one layer. On roads the second sample is the texture
// turned 90° and 'orient' picks the one whose streaks follow the road;
// elsewhere the two samples are anti-tiling offsets. lq: single sample.
vec3 gTex(float layer, vec2 uv, vec2 gx, vec2 gy, float orient, float road, bool lq) {
#ifdef GROUND_LQ
  lq = true;
#endif
  if (lq) {
    // one sample: turned to follow the road where one runs, no anti-tiling pair
    bool turn = road * orient > 0.5;
    return textureGrad(uGroundTex, vec3(turn ? uv.yx : uv, layer), turn ? gx.yx : gx, turn ? gy.yx : gy).rgb;
  }
  // offset index changes about once per tile (IQ technique 3)
  float k = gNoise(uv * 0.85 + layer * 7.31);
  float l = k * 8.0; float i = floor(l); float f = l - i;
  vec2 oa = sin(vec2(3.0, 7.0) * i); vec2 ob = sin(vec2(3.0, 7.0) * (i + 1.0));
  vec3 a = textureGrad(uGroundTex, vec3(uv + oa, layer), gx, gy).rgb;
  vec2 uvB = mix(uv + ob, uv.yx + oa.yx, road);
  vec2 gxB = mix(gx, gx.yx, road); vec2 gyB = mix(gy, gy.yx, road);
  vec3 b = textureGrad(uGroundTex, vec3(uvB, layer), gxB, gyB).rgb;
  float t = mix(smoothstep(0.2, 0.8, f - 0.1 * dot(a - b, vec3(1.0))), orient, road);
  return mix(a, b, t);
}
// cliffs: side projections around the face heading (no stretching on steep faces). The
// painted cliff is a stacked-stone pattern (2 × 2 repeats per image), so it is
// never shown as-is over a whole face: the strata sample turns it 90° and
// stretches it into long slabs running down the face (${CLIFF_STRATA_M[0]} m along × ${CLIFF_STRATA_M[1]} m up per
// image, domain-warped so no joint lines up), and a finer copy turned ${CLIFF_FRACTURE_DEG}°
// crosses them as fractures — its value only — breaking every slab into
// irregular blocks (axe-cut strokes, 斧劈皴) and hiding both repeats. Far away
// the slabs blur into tonal masses with vertical weathering streaks. ≤ 2
// samples per projection; the lateral warp is shared by the projections so
// their slabs line up where they blend.
vec3 gCliffProj(vec2 q, vec2 qx, vec2 qy, float warpV, float detW, float blur, float soften, bool lq) {
#ifdef GROUND_LQ
  lq = true;
#endif
  float wu = gNoise(q * vec2(0.031, 0.013) + 5.3) - 0.5;
  // slabs meander sideways as they run down (warpV) and shift in length (wu)
  vec2 wq = q + vec2(warpV, wu * 30.0);
  const vec2 SM = vec2(${(1 / CLIFF_STRATA_M[0]).toFixed(5)}, ${(1 / CLIFF_STRATA_M[1]).toFixed(5)});
  // image u (along the painted courses) runs up the face, image v across it
  vec2 st = (wq * SM).yx + 0.41;
  vec3 c = textureGrad(uGroundTex, vec3(st, 2.0), (qx * SM).yx * blur, (qy * SM).yx * blur).rgb;
  // soften the painted joints: the regular dark grid is what reads as masonry
  float la = dot(c, vec3(0.333)) / max(dot(uCliffAvg, vec3(0.333)), 0.02);
  c *= mix(1.0, clamp(0.62 / max(la, 0.05), 1.0, 2.2), soften);
  if (!lq && detW > 0.01) {
    const mat2 RT = mat2(${Math.cos((CLIFF_FRACTURE_DEG * Math.PI) / 180).toFixed(4)}, ${Math.sin((CLIFF_FRACTURE_DEG * Math.PI) / 180).toFixed(4)}, ${(-Math.sin((CLIFF_FRACTURE_DEG * Math.PI) / 180)).toFixed(4)}, ${Math.cos((CLIFF_FRACTURE_DEG * Math.PI) / 180).toFixed(4)});
    const float SD = ${(1 / CLIFF_FRACTURE_M).toFixed(5)};
    vec2 dq = RT * (q + vec2(warpV * 0.7, wu * 5.0)) * SD;
    float d = dot(textureGrad(uGroundTex, vec3(dq + vec2(0.17, 0.63), 2.0), RT * qx * SD, RT * qy * SD).rgb, vec3(0.333));
    c *= mix(1.0, clamp(d / max(dot(uCliffAvg, vec3(0.333)), 0.02), 0.45, 1.5), detW);
  }
  // weathering streaks running down the face
  float streak = gNoise(vec2(q.x * 0.085, q.y * 0.012 + wu));
  return c * (0.88 + 0.22 * streak);
}
// one side projection, heading k·45° (k = 0..3): u along the face, v up
vec3 gCliffSide(float k, vec3 p, vec3 dpx, vec3 dpy, float warpV, float detW, float blur, float soften, bool lq) {
  float th = k * 0.78539816;
  vec2 t = vec2(-sin(th), cos(th));
  vec2 q = vec2(dot(p.xz, t) + k * 11.3, p.y);
  return gCliffProj(q, vec2(dot(dpx.xz, t), dpx.y), vec2(dot(dpy.xz, t), dpy.y), warpV, detW, blur, soften, lq);
}
vec3 gCliff(vec3 p, vec3 n, vec3 dpx, vec3 dpy, bool lq) {
  // four side projections every 45°: the two nearest the face's heading,
  // blended only in a narrow band between them — at most 8 % stretch and far
  // less ghosting than two axis projections (whose 45° blend drew an X on the
  // round peaks); still ≤ 2 projections per fragment, mostly 1
  float hl = length(n.xz);
  float f = mod((hl > 1e-4 ? atan(n.z, n.x) : 0.0) / 0.78539816, 4.0);
  float k0 = floor(f);
  float k1 = mod(k0 + 1.0, 4.0);
  float tb = smoothstep(0.34, 0.66, f - k0);
  float dist = length(p - cameraPosition);
  // fracture strength: full up close, a hint at mid range, gone far away
  float detW = 0.8 - 0.45 * smoothstep(10.0, 60.0, dist) - 0.35 * smoothstep(90.0, ${CLIFF_FRACTURE_FAR.toFixed(1)}, dist);
  // far faces: the strata turn into tonal masses (mip bias), never a pattern
  float blur = 1.0 + 2.5 * smoothstep(140.0, 420.0, dist);
  // lateral slab warp down the height, the same for both projections: a broad
  // swing plus a tighter one that pinches and swells the slabs
  float hc = p.x * 0.8 + p.z * 0.6;
  float warpV = (gNoise(vec2(hc * 0.021, p.y * 0.017)) - 0.5) * 12.0 + (gNoise(vec2(hc * 0.047 + 3.7, p.y * 0.041)) - 0.5) * 5.0;
  // joint softening: the painted joints give close rock its definition, but a
  // big face far away would show them as a regular grid (or grain on a peak)
  float soften = 0.5 + 0.35 * smoothstep(40.0, 220.0, dist);
  vec3 c;
  if (tb < 0.01) c = gCliffSide(k0, p, dpx, dpy, warpV, detW, blur, soften, lq);
  else if (tb > 0.99) c = gCliffSide(k1, p, dpx, dpy, warpV, detW, blur, soften, lq);
  else c = mix(gCliffSide(k0, p, dpx, dpy, warpV, detW, blur, soften, lq), gCliffSide(k1, p, dpx, dpy, warpV, detW, blur, soften, lq), tb);
  // 千里江山: with height and distance the photo-like rock gives way to mineral
  // pigments laid in washes — ochre at the foot, malachite on the flanks, azurite
  // toward the crests — with the rock painting left only as soft ink strokes
  // (披麻皴) running down the fall line. No textured curtain on a far face.
  float cAvg = max(dot(uCliffAvg, vec3(0.333)), 0.02);
  float ink = clamp(dot(c, vec3(0.333)) / cAvg, 0.35, 1.6);
  float hc2 = p.z * 0.8 - p.x * 0.6;
  float broad = gNoise(vec2(hc * 0.021 + 1.7, p.y * 0.02)) * 0.6 + gNoise(vec2(hc2 * 0.034 + 4.1, p.y * 0.03 + 2.7)) * 0.4;
  float rise = clamp((p.y - 5.0 + (broad - 0.5) * 34.0) / 78.0, 0.0, 1.0);
  float wash = clamp(smoothstep(22.0, 95.0, dist) * 0.72 + smoothstep(12.0, 48.0, p.y) * 0.5, 0.0, 0.94);
  const vec3 OCHRE = vec3(0.30, 0.205, 0.115);
  const vec3 MALACHITE = vec3(0.105, 0.245, 0.165);
  const vec3 AZURITE = vec3(0.060, 0.170, 0.270);
  vec3 pig = mix(OCHRE, MALACHITE, smoothstep(0.02, 0.38, rise));
  pig = mix(pig, AZURITE, smoothstep(0.42, 0.95, rise));
  // ribs and gullies: vertical tonal bands along the face, light crests over ink-dark folds
  float rb = 0.5 * (gNoise(vec2(hc * 0.055 + warpV * 0.05 + 1.3, p.y * 0.009)) + gNoise(vec2(hc2 * 0.055 + 4.1, p.y * 0.009 + 2.7)));
  float rib = smoothstep(0.34, 0.70, rb);
  float strokes = mix(1.0, ink, mix(0.55, 0.16, smoothstep(60.0, 240.0, dist)));
  pig *= strokes * (0.68 + 0.62 * rib);
  c = mix(c, pig, wash);
  // 赤壁: the landmark's cliffs are red sandstone
  float red = uRedRock.w * (1.0 - smoothstep(uRedRock.z * 0.6, uRedRock.z, length(p.xz - uRedRock.xy)));
  c = mix(c, vec3(0.36, 0.135, 0.075) * strokes * (0.72 + 0.5 * rib), red * 0.75);
  // scrub on the faces that tilt up: grass near the foot, a pale malachite cap wash on the
  // heights (石绿点染) — soft-edged, never a camouflage pattern
  float mn = gNoise(p.xz * 0.045 + p.y * 0.03) * 0.65 + gNoise(p.xz * 0.21 + p.y * 0.13) * 0.35 - 0.5;
  float moss = smoothstep(0.40, 0.66, n.y + mn * mix(0.5, 0.2, wash)) * mix(0.85, 0.62, wash);
  float rock = clamp(ink, 0.55, 1.25);
  vec3 mossC = mix(uGrassTexAvg * vec3(0.8, 0.88, 0.74), vec3(0.20, 0.36, 0.20), wash) * (0.97 + 0.4 * mn) * mix(rock, 1.0, wash * 0.7);
  return mix(c, mossC, moss * (1.0 - red * 0.5));
}
vec3 gLayer(float layer, vec3 p, vec3 n, vec3 dpx, vec3 dpy, float orient, float road, bool lq) {
  if (layer > 1.5 && layer < 2.5) return gCliff(p, n, dpx, dpy, lq);
  // only dirt and paving follow roads
  float r = (layer > 0.5 && layer < 3.5) ? road : 0.0;
  float s = 1.0 / G_TILE[int(layer)];
  vec3 c = gTex(layer, p.xz * s, dpx.xz * s, dpy.xz * s, orient, r, lq);
  // grass seen from afar: a 3.4x larger copy takes over so its blotches never form a grid
  float farG = layer < 0.5 ? smoothstep(18.0, 80.0, length(p - cameraPosition)) : 0.0;
#ifndef GROUND_LQ
  if (farG > 0.01 && !lq) {
    float sf = s * 0.29;
    vec3 cf = textureGrad(uGroundTex, vec3(p.xz * sf + 0.53, 0.0), dpx.xz * sf, dpy.xz * sf).rgb;
    c = mix(c, cf, farG * 0.75);
  }
#endif
  // painterly grass is very saturated: pull it toward the warm late-afternoon palette
  if (layer < 0.5) c = mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 0.8) * vec3(1.04, 1.0, 0.9);
  // and the orange painted dirt toward trodden loess
  else if (layer < 1.5) c = mix(vec3(dot(c, vec3(0.3, 0.59, 0.11))), c, 0.72) * vec3(1.0, 0.98, 0.95);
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
  // organic edge breakup for the painted zones
  float e1 = gNoise(p.xz * 0.23);
  float e2 = gNoise(p.xz * 0.9 + 11.0);
  float edge = (e1 * 0.7 + e2 * 0.3 - 0.5);
  float dirtS = clamp(vSplat.x * 1.15 + edge * 0.55, 0.0, 1.0);
  float paveS = clamp(vSplat.y * 1.2 + edge * 0.35, 0.0, 1.0);
  float mudS = clamp(vSplat.z + edge * 0.45, 0.0, 1.0);
  // slope → cliff (normal.y 0.76 ≈ 40°, 0.56 ≈ 56°), high peaks rockier
  float cliffS = smoothstep(0.76, 0.56, n.y + edge * 0.08);
  cliffS = max(cliffS, smoothstep(34.0, 60.0, p.y) * smoothstep(0.93, 0.8, n.y));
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
  float roadW = clamp(length(vFlow) * 1.6, 0.0, 1.0);
  float orient = smoothstep(-0.3, 0.3, abs(vFlow.x) - abs(vFlow.y));
  // sample budget ≤ 5: the weaker layer drops to one sample next to a cliff,
  // and is skipped entirely where it has no weight
  bool cliffPair = iA > 1.5 && iA < 2.5 || iB > 1.5 && iB < 2.5;
  vec3 cA = gLayer(iA, p, n, dpx, dpy, orient, roadW, false);
  vec3 cB = cA;
  if (wB > 0.015) cB = gLayer(iB, p, n, dpx, dpy, orient, roadW, cliffPair);
  // height blend (luminance as a height proxy): the higher surface wins the border
  float hA = dot(cA, vec3(0.333)) + wA;
  float hB = dot(cB, vec3(0.333)) + wB;
  float ma = max(hA, hB) - 0.14;
  float bA = max(hA - ma, 0.0);
  float bB = max(hB - ma, 0.0);
  vec3 c = (cA * bA + cB * bB) / max(bA + bB, 1e-4);
  // macro variation: lush / dry grass patches (the vertex-colour noise) and broad brightness
  float grassShare = (iA < 0.5 ? bA : 0.0) + (iB < 0.5 ? bB : 0.0);
  grassShare /= max(bA + bB, 1e-4);
  float dry = vSplat.w;
  vec3 dryTint = mix(vec3(0.86, 1.0, 0.82), vec3(1.16, 1.04, 0.66), dry);
  c *= mix(vec3(1.0), dryTint, grassShare * 0.85);
  // (height term: on steep faces the variation runs both ways, not in vertical bands)
  float macro = gNoise(p.xz * 0.011 + p.y * 0.013 + 5.0) * 0.65 + gNoise(p.xz * 0.037 - p.y * 0.041) * 0.35;
  c *= 0.86 + 0.26 * macro;
  // the old vertex colours' brightness as a faint tint keeps shores / high ground readable
  const vec3 LUMA = vec3(0.3, 0.59, 0.11);
  c *= mix(1.0, dot(vColor.rgb, LUMA) / max(dot(uGrassAvg, LUMA), 0.02), 0.15);
  // wet banks darker, river bed tinted by the water above it
  float wet = smoothstep(uWaterLevel + 0.9, uWaterLevel + 0.1, p.y);
  c *= mix(vec3(1.0), vec3(0.72, 0.7, 0.66), wet);
  c *= mix(vec3(1.0), vec3(0.62, 0.72, 0.7), smoothstep(uWaterLevel - 0.2, uWaterLevel - 1.6, p.y));
  // aerial perspective: far ground loses saturation before the fog takes it
  c = mix(c, vec3(dot(c, LUMA)), 0.35 * smoothstep(110.0, 480.0, length(p - cameraPosition)));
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
      shader.uniforms.uGrassAvg = artUniforms.uGrassAvg;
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
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}${ART_PARS_FRAGMENT}`,
      )
      .replace(
        '#include <color_fragment>',
        lite
          ? `#include <color_fragment>
diffuseColor.rgb *= 0.93 + 0.14 * tNoise(vWorldPosT.xz * 0.35);`
          : `#include <color_fragment>
#ifndef WORLD_TEX
{
  vec2 wp = vWorldPosT.xz;
  float n1 = tNoise(wp * 0.35);
  float n2 = tNoise(wp * 2.3);
  float n3 = tNoise(wp * 0.06);
  diffuseColor.rgb *= 0.86 + 0.12 * n1 + 0.08 * n2 + 0.08 * n3;
}
#endif${ART_FRAGMENT}`,
      );
  };
  m.customProgramCacheKey = () => `terrain_v4${lite ? '_lite' : ''}${skyArtFogKey()}`;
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
  // rock on steep slopes and high peaks
  out.lerp(col(NATURE.rock), Math.max(smooth(0.4, 0.6, slope), smooth(26, 38, h)));
  out.lerp(col(NATURE.rockDark), smooth(0.6, 0.85, slope) * 0.6);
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
  const unsubQ = onWorldArtQuality(() => {
    if (activeSet) applyArtDefines(mat, activeSet);
  });
  requestGroundSet((set) => {
    if (disposed) return;
    const splat = computeGroundSplat(map);
    for (const ch of chunks) addSplatAttributes(ch, splat, map.res);
    addSkirtSplat(skirt);
    artUniforms.uGroundTex.value = set.uniform.value;
    artUniforms.uWaterLevel.value = map.waterLevel;
    artUniforms.uGrassAvg.value.copy(col(NATURE.grass));
    const rc = map.regions.find((r) => r.id === 'redcliffs');
    if (rc) artUniforms.uRedRock.value.set(rc.center.x, rc.center.z, Math.max(40, rc.radius * 2.6), 1);
    else artUniforms.uRedRock.value.set(0, 0, 1, 0);
    activeSet = set;
    applyArtDefines(mat, set);
    groundArt = { splat, grassAvg: set.avg[0] };
    for (const cb of groundArtSubs) cb();
    artUniforms.uCliffAvg.value.copy(set.avg[2]);
    artUniforms.uGrassTexAvg.value.copy(set.avg[0]);
    void set.ready.then(() => {
      if (disposed) return;
      artUniforms.uGroundTex.value = set.uniform.value;
      artUniforms.uCliffAvg.value.copy(set.avg[2]);
      artUniforms.uGrassTexAvg.value.copy(set.avg[0]);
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
      }
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    },
  };
}

function addSplatAttributes(ch: ChunkInfo, g: GroundSplat, res: number): void {
  const n = res + 1;
  const count = ch.w * ch.d;
  const splat = new Float32Array(count * 4);
  const flow = new Float32Array(count * 2);
  for (let j = 0; j < ch.d; j++) {
    for (let i = 0; i < ch.w; i++) {
      const src = (ch.z0 + j) * n + (ch.x0 + i);
      const dst = j * ch.w + i;
      for (let c = 0; c < 4; c++) splat[dst * 4 + c] = g.splat[src * SPLAT_STRIDE + c];
      flow[dst * 2] = g.flow[src * FLOW_STRIDE];
      flow[dst * 2 + 1] = g.flow[src * FLOW_STRIDE + 1];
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
  const aFlow = new THREE.BufferAttribute(new Float32Array(P.count * 2), 2);
  for (const t of tiles) {
    t.geometry.setAttribute('aSplat', aSplat);
    t.geometry.setAttribute('aFlow', aFlow);
  }
}

/**
 * Coarse hills around the playable square, fading from the edge heights into
 * rolling ridges. Split into tiles (one vertex grid, an index per tile) so the
 * frustum / draw-distance culling drops what the view cannot reach: sectors,
 * finer near the map (SKIRT_BANDS).
 */
function buildSkirt(map: MapData): THREE.Mesh[] {
  const half = map.size / 2;
  const cell = 20;
  const cellsIn = Math.ceil(half / cell);
  const inner = cellsIn * cell;
  const ext = 1400;
  const count = Math.ceil((ext - inner) / cell);
  const N = (cellsIn + count) * 2;
  const origin = -(cellsIn + count) * cell;
  const verts = N + 1;
  const pos = new Float32Array(verts * verts * 3);
  const clr = new Float32Array(verts * verts * 3);
  const tmpC = new THREE.Color();
  const edgeClampH = (x: number, z: number): number => {
    const cx = Math.max(-half, Math.min(half, x));
    const cz = Math.max(-half, Math.min(half, z));
    return terrainHeight(map, cx, cz);
  };
  for (let j = 0; j <= N; j++) {
    for (let i = 0; i <= N; i++) {
      const x = origin + i * cell;
      const z = origin + j * cell;
      const k = (j * verts + i) * 3;
      const out = Math.max(Math.abs(x), Math.abs(z)) - half; // distance beyond the edge
      let y: number;
      if (out <= 0) y = terrainHeight(map, x, z) - 0.6;
      else {
        const edgeH = edgeClampH(x, z);
        const hills = 18 + fbm2(x * 0.004, z * 0.004, 4) * 90 * smooth(0, 500, out);
        const t = smooth(0, 160, out);
        y = edgeH * (1 - t) + hills * t;
      }
      pos[k] = x;
      pos[k + 1] = y;
      pos[k + 2] = z;
      terrainColor(y, out > 0 ? 0.15 : 0.05, x, z, map.waterLevel, tmpC);
      clr[k] = tmpC.r;
      clr[k + 1] = tmpC.g;
      clr[k + 2] = tmpC.b;
    }
  }
  const idx: number[] = [];
  const tileOf: number[] = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const x0 = origin + i * cell;
      const z0 = origin + j * cell;
      // skip cells fully inside the playable square (shrunk by one cell)
      if (x0 >= -half + cell && x0 + cell <= half - cell && z0 >= -half + cell && z0 + cell <= half - cell) continue;
      const a = j * verts + i;
      const b = a + 1;
      const c = a + verts;
      const e = c + 1;
      idx.push(a, c, b, b, c, e);
      tileOf.push(skirtTile(x0 + cell / 2, z0 + cell / 2, half));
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
