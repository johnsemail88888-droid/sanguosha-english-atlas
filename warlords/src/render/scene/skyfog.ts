// Sky-matched fog. Distant geometry fades into the SAME colour the sky dome
// shows in that view direction (horizon haze → zenith gradient + sun glow),
// so mountains and the far plane never show a pale silhouette or a hard clip
// edge. Implemented by overriding three's fog shader chunks (installed once;
// only affects materials with fog enabled). Materials that define FOG_MAX
// (characters) clamp the fog factor to it.
//
// AI-art sky (env/sky.webp): the world materials (terrain, structures, props,
// vegetation, water) compile a SKY_ART_FOG variant that reads the fog colour
// from a small direction LUT of the painted panorama (blurred, pre-compensated
// for the tone mapping like the dome), so a peak rising into the painted sky
// fades into exactly the colour behind it instead of a pale column. Until the
// painting has decoded the LUT holds the procedural gradient (same look as
// the chunk below). Other materials keep the procedural gradient.
import * as THREE from 'three';
import { SKY } from '../palette';

let installed = false;

/**
 * Aerial perspective: a thin, blue-tinted veil of the sky colour that starts long
 * before the draw-distance fog and is thickest on the valley floor, so the ranges
 * step back in tonal layers with mist lying at their feet (the empty bands between
 * the ridges of an ink landscape). Shares the fog's direction / depth: a handful of
 * extra instructions, no texture read. Characters get a fraction of it (FOG_MAX).
 */
export const AERIAL = {
  /** metres in front of the camera that stay perfectly clear */
  clear: 48,
  /** density per metre beyond that */
  density: 0.0033,
  /** strongest share of the veil */
  max: 0.55,
  /** share left high above the valley floor, and the height (1/m) it thins out over */
  high: 0.4,
  thin: 0.03,
  /** tint of the veil (× the sky colour behind) */
  tint: [0.84, 0.98, 1.1],
  /** characters: share of the veil they receive (they must stay readable) */
  characters: 0.35,
} as const;

/** GLSL: the veil's share for a point `dist` m away at world height `wy`. */
export const AERIAL_GLSL = /* glsl */ `
float aerialShare(float dist, float wy) {
  float a = 1.0 - exp(-max(dist - ${AERIAL.clear.toFixed(1)}, 0.0) * ${AERIAL.density.toFixed(5)});
  return a * ${AERIAL.max.toFixed(3)} * mix(${AERIAL.high.toFixed(3)}, 1.0, exp(-max(wy - 3.0, 0.0) * ${AERIAL.thin.toFixed(4)}));
}`;

const lin = (hex: string): string => {
  const c = new THREE.Color(hex); // linear working space
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};

/** GLSL for the sky colour in a world direction (keep in sync with scene/sky.ts). */
export function skyFogGlsl(sunDir: THREE.Vector3): string {
  const s = sunDir.clone().normalize();
  return /* glsl */ `
vec3 skyFogColor(vec3 d) {
  float h = clamp(d.y, -0.2, 1.0);
  float t = pow(clamp(h, 0.0, 1.0), 0.55);
  vec3 c = mix(${lin(SKY.horizon)}, ${lin(SKY.zenith)}, t);
  c = mix(c, ${lin(SKY.haze)}, smoothstep(0.08, -0.12, h));
  float sd = max(dot(d, vec3(${s.x.toFixed(4)}, ${s.y.toFixed(4)}, ${s.z.toFixed(4)})), 0.0);
  c += ${lin(SKY.sun)} * (pow(sd, 6.0) * 0.28);
  return c;
}`;
}

/** Replace three's fog chunks with the sky-matched version (idempotent). */
export function installSkyFog(sunDir: THREE.Vector3): void {
  if (installed) return;
  installed = true;
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  // FOG_VERTEX_COLOR (the 极速 / 流畅 tiers, core/skyArtFog.ts setVertexFog): the
  // sky colour is looked up per VERTEX and interpolated — the per-pixel
  // direction (atan / asin / a LUT read) was a large share of a software
  // rasteriser's frame; the fog amount stays per pixel.
  const skyArtLut = /* glsl */ `
  uniform sampler2D uFogSkyTex;
  uniform vec4 uFogSkyMap;
  vec3 fogSkyColorDir(vec3 d) {
    float u = fract(uFogSkyMap.x - atan(d.x, d.z) * 0.15915494);
    float v = clamp((asin(clamp(d.y, -1.0, 1.0)) + uFogSkyMap.y) * uFogSkyMap.z, 0.0, 1.0);
    return texture2D(uFogSkyTex, vec2(u, v)).rgb * uFogSkyMap.w;
  }`;
  const procedural = /* glsl */ `
  ${skyFogGlsl(sunDir)}
  vec3 fogSkyColorDir(vec3 d) {
    return skyFogColor(d);
  }`;
  C.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  #ifdef FOG_VERTEX_COLOR
  varying vec3 vFogColor;
  varying float vAerial;
    ${AERIAL_GLSL}
    #ifdef SKY_ART_FOG
    ${skyArtLut}
    #else
    ${procedural}
    #endif
  #else
  varying vec3 vFogView;
  #endif
#endif`;
  C.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  #ifdef FOG_VERTEX_COLOR
  {
    vec3 fogW = (vec4(mvPosition.xyz, 0.0) * viewMatrix).xyz;
    float fogD = length(fogW);
    vFogColor = fogSkyColorDir(fogW / max(fogD, 1e-3));
    vAerial = aerialShare(fogD, cameraPosition.y + fogW.y);
  }
  #else
  vFogView = mvPosition.xyz;
  #endif
#endif`;
  C.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  #ifdef FOG_VERTEX_COLOR
  varying vec3 vFogColor;
  varying float vAerial;
  vec3 fogSkyColor() {
    return vFogColor;
  }
  #else
  varying vec3 vFogView;
    ${AERIAL_GLSL}
    #ifdef SKY_ART_FOG
    ${skyArtLut}
    #else
    ${procedural}
    #endif
  vec3 fogSkyColor() {
    return fogSkyColorDir(normalize((vec4(vFogView, 0.0) * viewMatrix).xyz));
  }
  #endif
#endif`;
  C.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  #ifdef FOG_VERTEX_COLOR
    vec3 fogC = vFogColor;
    float aerial = vAerial;
  #else
    vec3 fogW = (vec4(vFogView, 0.0) * viewMatrix).xyz;
    float fogD = length(fogW);
    vec3 fogC = fogSkyColorDir(fogW / max(fogD, 1e-3));
    float aerial = aerialShare(fogD, cameraPosition.y + fogW.y);
  #endif
  #ifdef FOG_MAX
    // characters: never fully swallowed by fog (a far hero must stay visible on every preset)
    fogFactor = min( fogFactor, FOG_MAX );
    aerial *= ${AERIAL.characters.toFixed(2)};
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogC * vec3(${AERIAL.tint.map((t) => t.toFixed(3)).join(', ')}), aerial );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogC, fogFactor );
#endif`;
}
