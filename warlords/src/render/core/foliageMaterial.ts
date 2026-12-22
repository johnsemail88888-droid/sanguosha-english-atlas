// Painted foliage: one alpha-tested, diffuse material for every plant (and its
// depth twin for the shadow map). A plant is a trunk plus a few dozen large
// CARDS from the painted atlas (core/foliageAtlas.ts). Each card turns to the
// viewer in the vertex shader — so none is ever seen edge-on and a canopy
// needs few of them — and is lit by the normal of the canopy it belongs to:
// the crown shades as one soft mass, gold where it meets the sun, ink-cool
// inside, glowing where the low sun stands behind the leaves.
import * as THREE from 'three';
import { FOLIAGE_ALPHA_TEST, FOLIAGE_ATLAS_SIZE, FOLIAGE_CELLS, makeFoliageTexture } from './foliageAtlas';
import { sharedUniforms } from './materials';
import { applySkyArtFog, skyArtFogKey } from './skyArtFog';
import { texSizesFor, worldArtQuality } from './worldArt';
import { SUN_DIR } from '../scene/lights';
import { WIND_GLSL, bindWind, windSwayGlsl } from '../react/wind';

/**
 * Per-vertex channels of a foliage geometry:
 *   position / normal   the card's centre and the canopy normal there (solid parts: as usual)
 *   color               leaves: r occlusion, g warmth shift, b which corner (0–3); solid parts: their colour
 *   aCard               x, y  corner offset (in units of the instance's x scale; 0 on solid parts)
 *                       z     how far the card tips towards the eye: 1 fully, 0 only turns about the vertical;
 *                             −1 marks solid geometry (trunk, culms)
 *                       w     flutter phase (+1: a hanging curtain that swings by the hem; +2: undergrowth, green on every tree)
 */
const VERT_PARS = /* glsl */ `
attribute vec4 aCard;
uniform float uTime;
${WIND_GLSL}
`;

const f3 = (v: number): string => v.toFixed(4);

const FLOWER = FOLIAGE_CELLS.blossom;
/** Blossom trees (a tint redder and bluer than green) wear the flowering bough on every card. */
const VERT_FLOWER = /* glsl */ `
#ifdef USE_INSTANCING_COLOR
if (aCard.z >= 0.0 && aCard.w < 2.0 && instanceColor.b > instanceColor.g * 1.02) vMapUv = (vec2(${FLOWER.x.toFixed(1)}, ${FLOWER.y.toFixed(1)}) + vec2(mod(color.b, 2.0), floor(color.b * 0.5)) * ${FLOWER.w.toFixed(1)}) / ${FOLIAGE_ATLAS_SIZE.toFixed(1)};
#endif`;

/** Bends `transformed` (instance space): wind, then the card's corner in the world, facing the eye. */
const VERT_CARD = /* glsl */ `
vec3 cardC = vec3(0.0);
vec3 cardN = vec3(0.0, 1.0, 0.0);
float cardEye = 1.0;
{
  mat3 im = mat3(instanceMatrix);
  vec3 il = vec3(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  vec3 base = instanceMatrix[3].xyz;
  float h = max(position.y, 0.0);
  float ph = base.x * 0.21 + base.z * 0.17;
  float sway = sin(uTime * 1.7 + ph) * 0.6 + sin(uTime * 2.9 + ph * 1.7) * 0.4;
  ${windSwayGlsl('base.xz', 'sway', 'h * h * 0.11')}
  vec3 off = vec3(windOff.x, 0.0, windOff.y);
  cardC = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz + off;
  if (aCard.z >= 0.0) {
    float s = sqrt(il.x);
    vec3 d = cameraPosition - cardC;
    float dist = length(d);
    d /= max(dist, 1e-3);
    vec3 right = normalize(vec3(d.z, 0.0, -d.x) + vec3(1e-4, 0.0, 0.0));
    vec3 up = normalize(mix(vec3(0.0, 1.0, 0.0), cross(d, right), aCard.z));
    vec2 c = aCard.xy;
    float hang = step(1.0, aCard.w) * step(aCard.w, 1.999);
    float t = sin(uTime * 2.3 + aCard.w * 6.2831 + ph * 3.0);
    c += vec2(-c.y, c.x) * (t * mix(0.045, 0.0, hang));
    c.x += t * hang * max(-c.y, 0.0) * 0.16;
    // a camera pushed into a crown sees past the leaves on its lens
    c *= smoothstep(0.5, 1.9, dist);
    off += (right * c.x + up * c.y) * s;
    // the canopy's normal, puffed out a little by the card itself
    vec3 n = normalize(im * (normal / il));
    cardN = normalize(n + (right * c.x + up * c.y) * (0.9 / max(length(aCard.xy), 1e-3)) * 0.5 + d * 0.12);
    // seen through a gap, the far side of a crown is its dark inside
    cardEye = mix(0.55, 1.0, smoothstep(-0.75, 0.25, dot(n, d)));
  }
  transformed += vec3(dot(im[0], off), dot(im[1], off), dot(im[2], off)) / il;
}`;

const onBeforeCompile = function (this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms): void {
  applySkyArtFog(shader, this);
  shader.uniforms.uTime = sharedUniforms.uTime;
  bindWind(shader);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_PARS}\nvarying vec3 vLeaf;`)
    // the card is placed before the normal is worked out: it needs both
    .replace('#include <beginnormal_vertex>', `vec3 transformed = vec3(position);\n${VERT_CARD}\n#include <beginnormal_vertex>`)
    .replace('#include <begin_vertex>', '')
    .replace(
      '#include <defaultnormal_vertex>',
      `#include <defaultnormal_vertex>
if (aCard.z >= 0.0) transformedNormal = (viewMatrix * vec4(cardN, 0.0)).xyz;`,
    )
    .replace('#include <uv_vertex>', `#include <uv_vertex>${VERT_FLOWER}`)
    .replace(
      '#include <color_vertex>',
      `vColor = vec4(1.0);
if (aCard.z >= 0.0) {
  #ifdef USE_INSTANCING_COLOR
  vColor.rgb = aCard.w < 2.0 ? instanceColor.rgb : vec3(0.150, 0.250, 0.105);
  #endif
  vLeaf = vec3(1.0, color.g, color.r);
} else {
  vColor.rgb = color;
  vLeaf = vec3(0.0);
}`,
    )
    .replace(
      '#include <worldpos_vertex>',
      `vLeaf.z *= cardEye;
#include <worldpos_vertex>
#ifdef USE_SHADOWMAP
// shadow is taken per card, a step towards the sun: calm dapples instead of card edges cutting each other
if (aCard.z >= 0.0) worldPosition.xyz = mix(worldPosition.xyz, cardC, 0.6) + vec3(${f3(SUN_DIR.x)}, ${f3(SUN_DIR.y)}, ${f3(SUN_DIR.z)}) * 0.9;
#endif`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vLeaf;')
    .replace(
      '#include <map_fragment>',
      `vec4 paint = texture2D(map, vMapUv);
diffuseColor.a = paint.a;
{
  // two pigments in every leaf: mineral green in its shade, gold-green where it is young and lit
  float warm = clamp(paint.g + vLeaf.y, 0.0, 1.0);
  float green = step(vColor.r, vColor.g);
  vec3 wash = mix(mix(vec3(1.00, 0.84, 0.82), vec3(0.70, 0.98, 0.94), green), vec3(1.30, 1.04, 0.70), warm);
  diffuseColor.rgb *= paint.r * 1.35 * mix(vec3(1.0), wash * mix(vec3(0.76, 0.93, 1.04), vec3(1.0), vLeaf.z) * vLeaf.z, vLeaf.x);
}`,
    )
    .replace(
      '#include <lights_fragment_end>',
      `#include <lights_fragment_end>
#if NUM_DIR_LIGHTS > 0
{
  // the low sun behind a leaf: it glows through, strongest looking towards the light
  float to = max(dot(geometryViewDir, -directLight.direction), 0.0);
  float thru = vLeaf.x * paint.b * vLeaf.z * (0.16 + 1.9 * to * to * to);
  // (a leaf in the crown's own shadow still passes on some of the light behind it)
  vec3 behind = mix(directLight.color, directionalLights[0].color, 0.3 * to);
  reflectedLight.directDiffuse += behind * diffuseColor.rgb * vec3(1.28, 1.02, 0.50) * (thru * RECIPROCAL_PI);
}
#endif`,
    );
};

const depthBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms): void => {
  shader.uniforms.uTime = sharedUniforms.uTime;
  bindWind(shader);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERT_PARS}\nattribute vec3 color;`)
    .replace('#include <uv_vertex>', `#include <uv_vertex>${VERT_FLOWER}`)
    .replace('#include <begin_vertex>', `vec3 transformed = vec3(position);\n${VERT_CARD}`);
};

let mat: THREE.MeshLambertMaterial | null = null;
let depthMat: THREE.MeshDepthMaterial | null = null;
let tex: THREE.DataTexture | null = null;

function atlas(): THREE.DataTexture {
  // phones take the half-size atlas, like the other world textures
  if (!tex) tex = makeFoliageTexture(texSizesFor(worldArtQuality()).props < 512 ? 1 : 0);
  return tex;
}

/** The leaf / bark material of the painted plants (diffuse only: the same on every tier). */
export function paintedFoliageMaterial(): THREE.MeshLambertMaterial {
  if (!mat) {
    mat = new THREE.MeshLambertMaterial({ map: atlas(), alphaTest: FOLIAGE_ALPHA_TEST, vertexColors: true });
    mat.name = 'paintedFoliage';
    mat.shadowSide = THREE.DoubleSide;
    mat.onBeforeCompile = onBeforeCompile;
    mat.customProgramCacheKey = () => `paintedFoliage_v1${skyArtFogKey()}`;
  }
  return mat;
}

/** Its shadow-map twin: the same cards, turned to the sun, alpha tested. */
export function paintedFoliageDepthMaterial(): THREE.MeshDepthMaterial {
  if (!depthMat) {
    depthMat = new THREE.MeshDepthMaterial({ map: atlas(), alphaTest: FOLIAGE_ALPHA_TEST });
    depthMat.name = 'paintedFoliageDepth';
    depthMat.onBeforeCompile = depthBeforeCompile;
    depthMat.customProgramCacheKey = () => 'paintedFoliageDepth_v1';
  }
  return depthMat;
}

/** Dispose the shared foliage materials and their texture (renderer teardown). */
export function disposeFoliageMaterials(): void {
  mat?.dispose();
  depthMat?.dispose();
  tex?.dispose();
  mat = null;
  depthMat = null;
  tex = null;
}
