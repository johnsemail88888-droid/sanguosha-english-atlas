// The painted light of everything that lives and fights: AI-art bodies, their
// weapons and mounts, and the procedural bodies share it, so one look holds the
// cast together and lifts it off the scenery. A handful of instructions on top
// of the standard material, all from lights the shader already has:
//   • paint values — whites stop short of paper white (a white robe keeps its
//     folds in the low sun), colours a touch richer;
//   • shade reads as cool ink blue, never as black;
//   • a gold rim where the sun grazes the outline, a thin cool one from the sky;
//   • an ink contour where the outline turns away from the light.
// Kingdom colours keep their hue: nothing here tints the lit side.

type Shader = { vertexShader?: string; fragmentShader: string; uniforms?: Record<string, { value: unknown }> };

/** Linear luminance from which whites are compressed, and how hard. */
export const WHITE_KNEE = 0.17;
export const WHITE_ROLL = 1.8;

const ALBEDO = /* glsl */ `
{
  float lkL = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  // dark armour is lifted off black so a far fighter keeps a body, not a hole
  // (near by only a little: brows and eye lines must stay ink)
  diffuseColor.rgb *= 1.0 + mix(0.16, 0.55, smoothstep(5.0, 18.0, length(vViewPosition))) * (1.0 - smoothstep(0.015, 0.09, lkL));
  // dull colours come up, strong ones are held back (a red face or a green robe never goes neon)
  float lkMx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  float lkSat = (lkMx - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(lkMx, 1e-3);
  diffuseColor.rgb = max(mix(vec3(lkL), diffuseColor.rgb, mix(1.2, 0.96, smoothstep(0.35, 0.95, lkSat))), vec3(0.0)) / (1.0 + max(lkL - ${WHITE_KNEE.toFixed(2)}, 0.0) * ${WHITE_ROLL.toFixed(2)});
}`;

/** Held weapons: dark blued steel under the evening sun (it turned plain grey to brass); gilt and lacquer keep their colour. */
const GUN_ALBEDO = /* glsl */ `
{
  float gaMx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  float gaSat = (gaMx - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(gaMx, 1e-3);
  float gaSteel = 1.0 - smoothstep(0.24, 0.46, gaSat);
  float gaL = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.76, 0.89, 1.08), vec3(0.95, 0.98, 1.02), smoothstep(0.1, 0.35, gaL)) * mix(gaL, min(gaL, 0.34), 0.6) * 0.66, gaSteel);
}`;

const LIGHT = /* glsl */ `
#if NUM_DIR_LIGHTS > 0 && NUM_HEMI_LIGHTS > 0
{
  vec3 lkV = normalize(vViewPosition);
  float lkF = 1.0 - clamp(abs(dot(normal, lkV)), 0.0, 1.0);
  float lkS = dot(normal, directionalLights[0].direction);
  float lkU = dot(normal, hemisphereLights[0].direction) * 0.5 + 0.5;
  float lkLit = smoothstep(-0.2, 0.45, lkS);
  // shade side: the sky's blue soaks into the paint
  outgoingLight += diffuseColor.rgb * vec3(0.09, 0.16, 0.27) * (1.0 - lkLit) * (0.35 + 0.65 * lkU);
  // white cloth: its shade is a clean cool grey (gold bounce turned a white cape half beige)
  float lkDx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  // (warm pale paint is skin or silk, not white)
  float lkW = (1.0 - smoothstep(0.12, 0.3, (lkDx - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(lkDx, 1e-3) + 1.2 * max(diffuseColor.r - diffuseColor.b, 0.0) / max(lkDx, 1e-3))) * smoothstep(0.14, 0.32, lkDx);
  float lkO = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
  outgoingLight = mix(outgoingLight, lkO * mix(vec3(0.95, 1.01, 1.1), vec3(1.05, 1.0, 0.95), lkLit) * 1.06, lkW * (0.85 - 0.12 * lkLit)) + diffuseColor.rgb * vec3(0.1, 0.11, 0.125) * lkW * (1.0 - lkLit);
  // white plate keeps its scales in full sun
  outgoingLight /= 1.0 + max(lkO - 0.46, 0.0) * 1.25 * lkW;
  // far off a fighter is lifted against the scenery and drawn with a brighter edge
  float lkD = smoothstep(9.0, 34.0, length(vViewPosition));
  outgoingLight *= 1.0 + 0.28 * lkD;
  float lkR = lkF * lkF * lkF * (1.0 + 0.8 * lkD);
  // full strength against the light, a trace with the sun at the viewer's back
  float lkB = 0.6 - 0.5 * dot(lkV, directionalLights[0].direction);
  outgoingLight += lkR * (vec3(1.0, 0.56, 0.2) * (lkLit * lkB * RIM_WARM) + vec3(0.07, 0.13, 0.22) * (1.0 - lkLit) * lkU);
}
#endif
`;

/**
 * What a body wears, read back from its paint: the files carry colour only, so
 * armour, leather, cloth and skin all shone alike. Per texel, from hue and
 * saturation: steel (grey), gold, dark lacquer and leather, skin; the rest is
 * cloth. x steel, y gold, z how glossy the dark parts are (per model, below).
 */
export type Wear = readonly [steel: number, gold: number, dark: number];
export const DEFAULT_WEAR: Wear = [0.55, 0.85, 0.5];
/** Models whose greys are cloth, or whose yellows are, or that are plate from head to foot. */
export const WEAR: Readonly<Record<string, Wear>> = {
  caocao: [0.8, 1, 0.9],
  daqiao: [0, 0.5, 0.2],
  diaochan: [0.9, 0.9, 0.75],
  guojia: [0, 0.6, 0.3],
  huanggai: [0.5, 0.8, 0.95],
  huatuo: [0, 0.3, 0.3],
  lubu: [1, 1, 0.9],
  lumeng: [0, 0.4, 0.5],
  luxun: [0.7, 0.2, 0.5],
  machao: [1, 0.9, 0.8],
  menghuo: [0, 0.4, 0.2],
  npc_barbarian: [0, 0.2, 0.2],
  npc_yellowTurban: [0, 0, 0.2],
  qun: [0.9, 0.5, 0.4],
  shu: [0.9, 0.7, 0.4],
  simayi: [0.4, 0.9, 0.35],
  sunquan: [0.4, 0.9, 0.5],
  wei: [0.8, 1, 0.95],
  wu: [0.5, 0.7, 0.4],
  xiahoudun: [0.8, 0.9, 0.8],
  xiahouyuan: [0.3, 0.6, 0.4],
  yuanshao: [1, 1, 0.6],
  zhangfei: [0.5, 0.5, 0.75],
  zhangjiao: [0, 0.25, 0.4],
  zhangliao: [0.8, 0.8, 0.8],
  zhaoyun: [0.9, 1, 0.5],
  zhenji: [0.25, 0.8, 0.5],
  zhouyu: [0.9, 1, 0.5],
  zhugeliang: [0, 0.6, 0.5],
};

const WEAR_GLSL = /* glsl */ `
#ifdef USE_MAP
{
  vec3 wc = sqrt(clamp(diffuseColor.rgb, 0.0, 1.0));
  float wMx = max(wc.r, max(wc.g, wc.b));
  float wMn = min(wc.r, min(wc.g, wc.b));
  float wSat = (wMx - wMn) / max(wMx, 1e-3);
  float wHue = (wc.g - wc.b) / max(wc.r - wc.b, 1e-3); // among warm colours: 0 red, 1 yellow
  float wWarm = step(wc.g, wc.r) * step(wc.b, wc.g + 0.02);
  float wGold = wWarm * smoothstep(0.5, 0.66, wHue) * (1.0 - smoothstep(0.92, 1.0, wHue)) * smoothstep(0.24, 0.42, wSat) * smoothstep(0.38, 0.55, wMx) * uWear.y;
  // (paper white is cloth more often than steel)
  float wSteel = (1.0 - smoothstep(0.1, 0.22, wSat)) * smoothstep(0.26, 0.42, wMx) * (1.0 - 0.88 * smoothstep(0.8, 0.92, wMx)) * uWear.x;
  float wDark = (1.0 - smoothstep(0.2, 0.42, wMx)) * uWear.z;
  lkSkin = wWarm * smoothstep(0.46, 0.64, wc.r) * smoothstep(0.14, 0.22, wSat) * (1.0 - smoothstep(0.42, 0.55, wSat)) * (1.0 - smoothstep(0.62, 0.72, wHue)) * (1.0 - wGold);
  lkMetal = max(wGold, wSteel);
  // plate is darker than the white cloth over it
  diffuseColor.rgb *= 1.0 - 0.34 * wSteel * (1.0 - wGold);
  roughnessFactor = mix(mix(mix(0.86, 0.46, wDark), 0.36, lkMetal), 0.58, lkSkin);
  metalnessFactor = lkMetal * 0.62;
}
#endif
`;

/**
 * A surface that is seen cannot look away: where a cape's lining pokes through in
 * motion its normals point into the body, and it was lit as torn, near-black shards.
 */
const FACING = /* glsl */ `
{
  vec3 fcV = normalize(vViewPosition);
  float fcN = dot(normal, fcV);
  if (fcN < 0.0) normal = normalize(normal - 1.8 * fcN * fcV);
}
`;

/** Relief from the paint itself: seams, scales and embroidery catch the light (view-space bump, no extra texture). */
const RELIEF = /* glsl */ `
#ifdef USE_MAP
{
  vec2 rdx = dFdx(vMapUv);
  vec2 rdy = dFdy(vMapUv);
  // gone where a pixel covers several texels (it would only sparkle)
  float rk = 1.0 - smoothstep(0.0012, 0.0042, max(length(rdx), length(rdy)));
  if (rk > 0.0) {
    const vec3 rl = vec3(0.35, 0.5, 0.15);
    vec2 re = vec2(0.0011, 0.0);
    // height gradient in texture space, turned into the view by the screen derivatives
    float rh = sqrt(dot(texture2D(map, vMapUv).rgb, rl));
    vec2 rg = vec2(sqrt(dot(texture2D(map, vMapUv + re.xy).rgb, rl)) - rh, sqrt(dot(texture2D(map, vMapUv + re.yx).rgb, rl)) - rh) / re.x;
    vec3 rsx = dFdx(vViewPosition);
    vec3 rsy = dFdy(vViewPosition);
    vec3 r1 = cross(rsy, normal);
    vec3 r2 = cross(normal, rsx);
    float rdet = dot(rsx, r1) * faceDirection;
    vec2 rd = clamp(vec2(dot(rg, rdx), dot(rg, rdy)), -0.6, 0.6) * RELIEF_M * rk * (1.0 - lkSkin);
    normal = normalize(abs(rdet) * normal + sign(rdet) * (rd.x * r1 + rd.y * r2));
  }
}
#endif
`;

const OCCLUDE = /* glsl */ `
#ifdef LK_AO
{
  // (gamma: open skin stays bright, folds go deep)
  // (white cloth glows through: its folds never go dark)
  float lkP = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  float lkQ = (1.0 - smoothstep(0.12, 0.3, (lkP - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(lkP, 1e-3))) * smoothstep(0.14, 0.32, lkP);
  float lkOc = mix(mix(0.34, 0.7, max(lkQ, lkSkin)), 1.0, smoothstep(0.12, 0.78, vLkAo));
  reflectedLight.indirectDiffuse *= lkOc;
  reflectedLight.directDiffuse *= mix(1.0, lkOc, 0.45);
  reflectedLight.directSpecular *= lkOc;
}
#endif
`;

/** What polished surfaces mirror: a painted sky, the gold horizon, warm ground; and skin's soft red edge of shade. */
const SHEEN = /* glsl */ `
#if NUM_DIR_LIGHTS > 0 && NUM_HEMI_LIGHTS > 0 && defined( USE_MAP )
{
  vec3 shV = normalize(vViewPosition);
  vec3 shR = reflect(-shV, normal);
  float shY = dot(shR, hemisphereLights[0].direction);
  float shF = pow(1.0 - clamp(dot(normal, shV), 0.0, 1.0), 4.0);
  vec3 shEnv = mix(vec3(0.13, 0.08, 0.05), vec3(0.42, 0.6, 0.82), smoothstep(-0.15, 0.7, shY)) + vec3(0.8, 0.54, 0.3) * exp(-(shY - 0.12) * (shY - 0.12) * 46.0);
  float shO = 1.0;
  #ifdef LK_AO
  shO = smoothstep(0.2, 0.8, vLkAo);
  #endif
  float shG = clamp(1.0 - roughnessFactor, 0.0, 1.0);
  outgoingLight += shEnv * shO * (diffuseColor.rgb * lkMetal * 1.05 + vec3(0.05 * lkMetal + (0.03 + 0.3 * shF) * shG * shG));
  float shS = dot(normal, directionalLights[0].direction);
  // polished plate keeps its engraving: highlights roll off instead of burning out
  float shL = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
  outgoingLight /= 1.0 + max(shL - 0.42, 0.0) * 1.1 * lkMetal;
  // faces: the cleanest, lightest part of the figure — a soft front light of their own, sunburn held back
  outgoingLight += diffuseColor.rgb * vec3(0.12, 0.045, 0.03) * lkSkin * exp(-(shS - 0.02) * (shS - 0.02) * 9.0);
  outgoingLight += diffuseColor.rgb * lkSkin * (0.12 + 0.2 * clamp(dot(normal, shV), 0.0, 1.0));
  outgoingLight = mix(outgoingLight, vec3(dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.06, 0.99, 0.95), 0.2 * lkSkin);
}
#endif
`;

/** Height of the paint's relief (m). */
const RELIEF_M = 0.0035;

/** Materials read from the paint (armour, leather, skin), relief and baked occlusion, for a textured body or weapon. */
export function applyWear(shader: Shader, wear: Wear, relief: boolean): void {
  if (shader.uniforms) shader.uniforms.uWear = { value: [...wear] };
  if (shader.vertexShader)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n#ifdef LK_AO\nattribute float ao;\nvarying float vLkAo;\n#endif')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef LK_AO\nvLkAo = ao;\n#endif');
  let f = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uWear;\n#ifdef LK_AO\nvarying float vLkAo;\n#endif')
    .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\nfloat lkMetal = 0.0;\nfloat lkSkin = 0.0;\n${WEAR_GLSL}`)
    .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${OCCLUDE}`)
    .replace('#include <opaque_fragment>', `${SHEEN}#include <opaque_fragment>`);
  f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FACING}`);
  if (relief) f = f.replace(FACING, `${FACING}${RELIEF.replace('RELIEF_M', RELIEF_M.toFixed(4))}`);
  shader.fragmentShader = f;
}

/** Add the look to a standard material's fragment shader (from onBeforeCompile). `rim`: strength of the gold rim. */
export function applyCharacterLook(shader: Shader, rim = 1.15, gun = false): void {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <color_fragment>', `#include <color_fragment>${gun ? GUN_ALBEDO : ALBEDO}`)
    .replace('#include <opaque_fragment>', `${LIGHT.replace('RIM_WARM', rim.toFixed(2))}#include <opaque_fragment>`);
}

/** Ink contour: surfaces turning away from the camera darken by up to `k` (put in before the rims, which paint over it). */
export function applyInkEdge(shader: Shader, k: number): void {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    `outgoingLight *= 1.0 - ${k.toFixed(2)} * pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.5);\n#include <opaque_fragment>`,
  );
}

/**
 * First-person weapon: the same light plus what it mirrors — a painted sky, a
 * gold horizon, warm ground — on steel (grey paint) and under lacquer
 * (saturated paint). No environment map, no extra texture reads.
 */
const GUN = /* glsl */ `
#if NUM_HEMI_LIGHTS > 0
{
  vec3 gvV = normalize(vViewPosition);
  vec3 gvR = reflect(-gvV, normal);
  float gvY = dot(gvR, hemisphereLights[0].direction);
  float gvF = pow(1.0 - clamp(dot(normal, gvV), 0.0, 1.0), 4.0);
  vec3 gvEnv = mix(vec3(0.10, 0.06, 0.03), vec3(0.26, 0.42, 0.62), smoothstep(-0.05, 0.75, gvY)) + vec3(1.0, 0.58, 0.22) * exp(-(gvY - 0.16) * (gvY - 0.16) * 70.0) * 0.5;
  float gvMx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  float gvSat = (gvMx - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(gvMx, 1e-3);
  float gvMetal = 1.0 - smoothstep(0.25, 0.6, gvSat);
  outgoingLight += gvEnv * (0.012 + 0.3 * gvF) + gvEnv * diffuseColor.rgb * (0.15 + 0.6 * gvMetal);
}
#endif
`;

export function applyGunLook(shader: Shader): void {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${GUN}#include <opaque_fragment>`);
}
