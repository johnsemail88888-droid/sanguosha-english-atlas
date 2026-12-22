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

type Shader = { fragmentShader: string };

/** Linear luminance from which whites are compressed, and how hard. */
export const WHITE_KNEE = 0.17;
export const WHITE_ROLL = 1.8;

const ALBEDO = /* glsl */ `
{
  float lkL = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  // dark armour is lifted off black so a far fighter keeps a body, not a hole
  diffuseColor.rgb *= 1.0 + 0.5 * (1.0 - smoothstep(0.015, 0.09, lkL));
  diffuseColor.rgb = max(mix(vec3(lkL), diffuseColor.rgb, 1.16), vec3(0.0)) / (1.0 + max(lkL - ${WHITE_KNEE.toFixed(2)}, 0.0) * ${WHITE_ROLL.toFixed(2)});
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
  float lkR = lkF * lkF * lkF;
  // full strength against the light, a trace with the sun at the viewer's back
  float lkB = 0.6 - 0.5 * dot(lkV, directionalLights[0].direction);
  outgoingLight += lkR * (vec3(1.0, 0.56, 0.2) * (lkLit * lkB * RIM_WARM) + vec3(0.07, 0.13, 0.22) * (1.0 - lkLit) * lkU);
}
#endif
`;

/** Add the look to a standard material's fragment shader (from onBeforeCompile). `rim`: strength of the gold rim. */
export function applyCharacterLook(shader: Shader, rim = 1.15): void {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <color_fragment>', `#include <color_fragment>${ALBEDO}`)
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
  vec3 gvEnv = mix(vec3(0.10, 0.06, 0.03), vec3(0.26, 0.42, 0.62), smoothstep(-0.05, 0.75, gvY)) + vec3(1.0, 0.58, 0.22) * exp(-(gvY - 0.16) * (gvY - 0.16) * 70.0);
  float gvMx = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b));
  float gvSat = (gvMx - min(diffuseColor.r, min(diffuseColor.g, diffuseColor.b))) / max(gvMx, 1e-3);
  float gvMetal = 1.0 - smoothstep(0.25, 0.6, gvSat);
  outgoingLight += gvEnv * (0.035 + 0.55 * gvF) + gvEnv * diffuseColor.rgb * (0.15 + 0.6 * gvMetal);
}
#endif
`;

export function applyGunLook(shader: Shader): void {
  shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `${GUN}#include <opaque_fragment>`);
}
