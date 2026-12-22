// Background layer: ink-wash gradient sky dome with sun glow + drifting brush
// clouds, and three rings of layered mountain silhouettes. A group in the main
// scene drawn AFTER the opaque world at the far plane (depth = 1, no depth
// writes, before anything translucent): its fragment shader only runs where no
// world surface was drawn — in a TPS view the ground and buildings cover most
// of the screen, and the painted dome is one of the costlier full-screen
// shaders (a software rasteriser spent ~10 % of a frame on pixels it then
// painted over). The main camera keeps its tight near/far range: every vertex
// of the layer is pushed to the far plane (z = w), so nothing is clipped.
//
// AI-art mode (env/sky.webp shipped): the dome shows the painted panorama
// instead — wrapped once around 360° and squeezed to 80° of elevation (see
// SKY_RAD_PER_IMAGE), turned so the painted sun sits in the scene light's
// azimuth (and as high as the painting allows), its edges matched at load so it
// wraps without a seam (worldArt makePanoramaTileable), the top blended into the painting's zenith
// colour (no pole pinch) and the horizon into the sky-matched fog colour so
// distant terrain melts into it. The painting is pre-compensated for the ACES
// tone mapping so it reads as painted. The mountain rings take its horizon tint.
import * as THREE from 'three';
import { SKY } from '../palette';
import { col, mixCol } from '../core/geo';
import { fbm2, valueNoise2 } from '../core/noise';
import { sharedUniforms } from '../core/materials';
import { SKY_FILE, SKY_RAD_PER_IMAGE, requestSkyArt, setSkySunElevation, withWorldArtListing } from '../core/worldArt';
import {
  activateSkyArtFog,
  applySkyArtFog,
  buildPaintedFogLut,
  disposeSkyArtFog,
  makeSkyFogLutTexture,
  setSkyArtFogGain,
  setSkyArtFogLut,
  skyArtFogKey,
  skyArtFogUniforms,
} from '../core/skyArtFog';

export interface SkyLayer {
  /** add to the main scene (dome + mountain rings; drawn after the opaque world) */
  group: THREE.Group;
  /** direction TO the sun (normalised) */
  sunDir: THREE.Vector3;
  /** centre the dome on the camera (before rendering) */
  sync(main: THREE.PerspectiveCamera): void;
  /** The cheap dome shader (per-vertex sky, one texture read per pixel, no anisotropy): the 极速 / 流畅 tiers. */
  setCheap(on: boolean): void;
  dispose(): void;
}

/** renderOrder of the sky layer: after every opaque world object (translucent ones sort separately). */
export const SKY_RENDER_ORDER = 1e6;

// Shared by both stages: uniforms, the procedural sky and (AI-art mode) the
// painting's mapping helpers. SKY_CHEAP (the 极速 / 流畅 tiers, see
// createSkyLayer's setCheap) evaluates everything but a texture read per
// VERTEX of the dome: its fragment shader is one lookup and a few mixes —
// the full one (atan / asin / derivatives / anisotropic textureGrad, or eight
// noise octaves) cost a software rasteriser ~20 % of a frame.
const SKY_COMMON = /* glsl */ `
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uHaze;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uTime;
${'${SKY_ART_PARS}'}

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { s += noise(p) * a; p *= 2.07; a *= 0.5; }
  return s;
}
// ink-wash sky in direction d (no sun disc): gradient, haze, sun glow, brush clouds
vec3 proceduralSky(vec3 d) {
  float h = clamp(d.y, -0.2, 1.0);
  // ink-wash vertical gradient: warm horizon haze -> muted blue-grey zenith
  float t = pow(clamp(h, 0.0, 1.0), 0.55);
  vec3 c = mix(uHorizon, uZenith, t);
  c = mix(c, uHaze, smoothstep(0.08, -0.12, h));
  // sun glow
  float sd = max(dot(d, uSunDir), 0.0);
  c += uSunColor * (pow(sd, 6.0) * 0.28 + pow(sd, 64.0) * 0.55);
  // brush-stroke clouds: a seamless planar cloud layer, stretched along one axis
  vec2 uv = d.xz / max(d.y + 0.12, 0.04);
  uv = vec2(uv.x * 0.9 + uTime * 0.01, uv.y * 2.6);
  float n = fbm(uv * 0.55 + 7.0);
  float band = smoothstep(0.5, 0.78, n) * smoothstep(0.03, 0.2, h) * smoothstep(0.85, 0.35, h);
  vec3 cloudCol = mix(vec3(0.98, 0.94, 0.86), uSunColor, pow(sd, 3.0) * 0.6);
  c = mix(c, cloudCol, band * 0.55);
  // faint dark ink wash near the top
  c *= 1.0 - smoothstep(0.55, 1.0, h) * 0.12 * fbm(uv * 0.2 + 3.0);
  return c;
}
#ifdef SKY_ART
// the painting's zenith blend and the horizon's fog colour / blend at elevation el, azimuth turns a
float artZenithMix(float el) {
  float topEl = uHorizonV / uVPerRad;
  return smoothstep(topEl - 0.32, topEl - 0.02, el);
}
vec3 artFogColor(float a, float el) {
  return texture2D(uFogSkyTex, vec2(fract(uFogSkyMap.x - a), clamp((el + uFogSkyMap.y) * uFogSkyMap.z, 0.0, 1.0))).rgb * uFogSkyMap.w;
}
float artFogMix(float dy) {
  return smoothstep(0.09, -0.04, dy) * 0.85;
}
#endif`;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
#ifdef SKY_CHEAP
${'${SKY_COMMON}'}
#ifdef SKY_ART
varying vec2 vSkyUv;
varying vec3 vFogCol;
varying vec2 vMix;
#else
varying vec3 vSkyCol;
#endif
#endif
void main() {
  vDir = normalize(position);
#ifdef SKY_CHEAP
  vec3 d = vDir;
  #ifdef SKY_ART
  // SphereGeometry: azimuth atan(x, z) = 2π (uv.x − 1/4) and elevation = π (uv.y − 1/2),
  // both linear across every triangle: u is continuous (the seam column repeats it
  // one whole turn on, which the repeat wrap maps to the same texels)
  float a = uv.x - 0.25;
  float el = (uv.y - 0.5) * 3.14159265;
  vSkyUv = vec2(uSunUV.x + uSunAz / 6.2831853 - a, 1.0 - (uHorizonV - el * uVPerRad));
  vMix = vec2(artZenithMix(el), artFogMix(d.y));
  vFogCol = artFogColor(a, el);
  #else
  vSkyCol = proceduralSky(d);
  #endif
#endif
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_ART_PARS = /* glsl */ `
#ifdef SKY_ART
uniform sampler2D uSkyTex;
uniform vec2 uSunUV;
uniform float uSunAz;
uniform float uVPerRad;
uniform float uHorizonV;
uniform vec3 uArtZenith;
uniform float uExposure;
uniform sampler2D uFogSkyTex;
uniform vec4 uFogSkyMap;
// inverse of three's ACESFilmicToneMapping (what the OutputPass applies), so
// the painting comes out of the tone mapper as painted
vec3 invRRT(vec3 y) {
  vec3 A = 0.983729 * y - 1.0;
  vec3 B = 0.4329510 * y - 0.0245786;
  vec3 C = 0.238081 * y + 0.000090537;
  return (-B - sqrt(max(B * B - 4.0 * A * C, 0.0))) / (2.0 * A);
}
vec3 invACES(vec3 c) {
  // inverses of three's ACESInputMat / ACESOutputMat (precomputed: no per-pixel matrix inversion)
  const mat3 INV_IN = mat3(vec3(1.764741, -0.147028, -0.036337), vec3(-0.675778, 1.160252, -0.162436), vec3(-0.088963, -0.013224, 1.198773));
  const mat3 INV_OUT = mat3(vec3(0.643038, 0.059269, 0.005962), vec3(0.311187, 0.931436, 0.063929), vec3(0.045775, 0.009295, 0.930118));
  c = clamp(c, 0.0, 0.97);
  c = clamp(INV_OUT * c, 0.0, 0.97);
  c = invRRT(c);
  c = max(INV_IN * c, 0.0);
  return c * 0.6 / uExposure;
}
#endif`;

const SKY_FRAG = /* glsl */ `
varying vec3 vDir;
${'${SKY_COMMON}'}
#ifdef SKY_CHEAP
#ifdef SKY_ART
varying vec2 vSkyUv;
varying vec3 vFogCol;
varying vec2 vMix;
#else
varying vec3 vSkyCol;
#endif
#endif

void main() {
#ifdef SKY_CHEAP
  {
    #ifdef SKY_ART
    vec3 c = texture2D(uSkyTex, vSkyUv).rgb;
    c = invACES(mix(c, uArtZenith, vMix.x));
    c = mix(c, vFogCol, vMix.y);
    #else
    vec3 c = vSkyCol;
    // the sun disc stays sharp
    c = mix(c, uSunColor * 1.6, smoothstep(0.9993, 0.9997, dot(normalize(vDir), uSunDir)));
    #endif
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
#endif
  vec3 d = normalize(vDir);
#ifdef SKY_ART
  {
    // azimuth: two branch cuts, keep the derivative without the wrap jump
    float a = atan(d.x, d.z) / 6.2831853;
    float b = fract(a + 1.0);
    vec2 dA = vec2(dFdx(a), dFdy(a));
    vec2 dB = vec2(dFdx(b), dFdy(b));
    vec2 du = -(dot(dA, dA) < dot(dB, dB) ? dA : dB);
    float u = fract(uSunUV.x + uSunAz / 6.2831853 - a); // turning right = azimuth decreasing = u increasing
    float el = asin(clamp(d.y, -1.0, 1.0));
    float v = uHorizonV - el * uVPerRad;
    vec2 dv = -vec2(dFdx(el), dFdy(el)) * uVPerRad;
    // texture space is v-down: flipY is on for canvas textures, so sample at 1 - v. The
    // painting was made tileable at load (makePanoramaTileable), so the repeat wrap at
    // u = 0 / 1 is seamless — also under bilinear / mip filtering
    vec3 c = textureGrad(uSkyTex, vec2(u, 1.0 - v), vec2(du.x, -dv.x), vec2(du.y, -dv.y)).rgb;
    // above the painting's top edge: its zenith colour (no clamp streaks, no pinch at the pole)
    c = mix(c, uArtZenith, artZenithMix(el));
    c = invACES(c);
    // horizon: melt into the sky-matched fog colour the far terrain fades to (the fog LUT of this painting)
    c = mix(c, artFogColor(a, el), artFogMix(d.y));
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
#endif
  vec3 c = proceduralSky(d);
  float sd = max(dot(d, uSunDir), 0.0);
  c = mix(c, uSunColor * 1.6, smoothstep(0.9993, 0.9997, sd));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** Build the background sky + mountain silhouettes. */
export function createSkyLayer(mapSize: number, sunDir: THREE.Vector3): SkyLayer {
  const group = new THREE.Group();
  group.name = 'sky';
  const sunN = sunDir.clone().normalize();

  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT.replace('${SKY_COMMON}', SKY_COMMON).replace('${SKY_ART_PARS}', SKY_ART_PARS),
    fragmentShader: SKY_FRAG.replace('${SKY_COMMON}', SKY_COMMON).replace('${SKY_ART_PARS}', SKY_ART_PARS),
    uniforms: {
      uZenith: { value: col(SKY.zenith).clone() },
      uHorizon: { value: col(SKY.horizon).clone() },
      uHaze: { value: col(SKY.haze).clone() },
      uSunColor: { value: col(SKY.sun).clone() },
      uSunDir: { value: sunN.clone() },
      uTime: sharedUniforms.uTime,
      uSkyTex: { value: null as THREE.Texture | null },
      uSunUV: { value: new THREE.Vector2(0.81, 0.56) },
      uSunAz: { value: Math.atan2(sunN.x, sunN.z) },
      uVPerRad: { value: 1 / SKY_RAD_PER_IMAGE },
      uHorizonV: { value: 0.76 },
      uArtZenith: { value: new THREE.Color(0.05, 0.1, 0.25) },
      uExposure: { value: 1.15 },
      uFogSkyTex: skyArtFogUniforms.uFogSkyTex,
      uFogSkyMap: skyArtFogUniforms.uFogSkyMap,
    },
    side: THREE.BackSide,
    depthWrite: false,
    // at the far plane (SKY_VERT: z = w): drawn only where the world left the cleared depth
    depthTest: true,
    fog: false,
  });
  // (48 rows: the cheap variant interpolates the horizon / zenith blends between them)
  const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 48), skyMat);
  skyMesh.renderOrder = SKY_RENDER_ORDER;
  skyMesh.frustumCulled = false;
  skyMesh.name = 'skyDome';
  // the painted sky is pre-compensated for the renderer's tone mapping exposure
  let paintedFog = false;
  skyMesh.onBeforeRender = (r) => {
    const exposure = r.toneMapping === THREE.ACESFilmicToneMapping ? r.toneMappingExposure : 0.6;
    skyMat.uniforms.uExposure.value = exposure;
    // the painted fog LUT is stored for exposure 1, like the dome's invACES()
    if (paintedFog) setSkyArtFogGain(1 / exposure);
  };
  group.add(skyMesh);

  // Mountain rings: far = pale, near = darker ink. Their feet melt into the sky's own colour
  // behind them (the fog LUT), so range stands behind range in bands of mist.
  const layers: { r: number; h: number; color: string; seed: number; seg: number }[] = [
    { r: 3600, h: 560, color: SKY.mountainFar, seed: 3, seg: 300 },
    { r: 2500, h: 390, color: SKY.mountainMid, seed: 7, seg: 280 },
    { r: 1500 + mapSize * 0.5, h: 230, color: SKY.mountainNear, seed: 11, seg: 260 },
  ];
  // (painted far → near over the dome: all at the far plane, no depth writes, renderOrder decides)
  const mtnMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide, depthWrite: false });
  mtnMat.onBeforeCompile = (shader) => {
    applySkyArtFog(shader, mtnMat);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aMist;
#ifdef SKY_ART_FOG
uniform sampler2D uFogSkyTex;
uniform vec4 uFogSkyMap;
#endif`)
      .replace('#include <project_vertex>', `#include <project_vertex>
gl_Position.z = gl_Position.w;
#ifdef SKY_ART_FOG
{
  vec3 d = normalize((modelMatrix * vec4(transformed, 1.0)).xyz - cameraPosition);
  float u = fract(uFogSkyMap.x - atan(d.x, d.z) * 0.15915494);
  float v = clamp((asin(clamp(d.y, -1.0, 1.0)) + uFogSkyMap.y) * uFogSkyMap.z, 0.0, 1.0);
  vec3 sky = textureLod(uFogSkyTex, vec2(u, v), 0.0).rgb * uFogSkyMap.w;
  vColor.rgb = mix(vColor.rgb * 0.55 + sky * vec3(0.10, 0.13, 0.17), sky, aMist);
}
#endif`);
  };
  mtnMat.customProgramCacheKey = () => `skyMountains_v2${skyArtFogKey()}`;
  const mountains = new THREE.Group();
  mountains.name = 'skyMountains';
  layers.forEach((L, li) => {
    const geo = mountainRing(L.r, L.h, L.seg, L.seed, L.color, li);
    const m = new THREE.Mesh(geo, mtnMat);
    m.renderOrder = SKY_RENDER_ORDER + 1 + li;
    m.frustumCulled = false;
    mountains.add(m);
  });
  group.add(mountains);

  const sunDirN = sunDir.clone().normalize();

  // AI-art panorama (callback only when shipped + decoded)
  let disposed = false;
  let cheap = false;
  // anisotropic filtering is several texture reads per pixel on a software rasteriser
  // (the texture outlives the match: set it either way)
  const setAnisotropy = (tex: THREE.Texture): void => {
    const want = cheap ? 1 : 4;
    if (tex.anisotropy === want) return;
    tex.anisotropy = want;
    tex.needsUpdate = true;
  };
  setSkySunElevation(Math.asin(Math.min(1, Math.max(-1, sunDirN.y))));
  // the deploy ships a painting: world materials compile the LUT fog right away
  // (procedural gradient in the LUT until the painting has decoded)
  withWorldArtListing((files) => {
    if (!disposed && files.has(SKY_FILE)) activateSkyArtFog(sunDirN);
  });
  requestSkyArt((art) => {
    if (disposed) return;
    const u = skyMat.uniforms;
    u.uSkyTex.value = art.tex;
    u.uSunUV.value.set(art.sunU, art.sunV);
    u.uHorizonV.value = art.horizonV;
    u.uArtZenith.value.copy(art.zenith);
    activateSkyArtFog(sunDirN);
    const lut = buildPaintedFogLut(art.preview, { horizonV: art.horizonV, vPerRad: 1 / SKY_RAD_PER_IMAGE, seam: 0, zenith: art.zenith });
    setSkyArtFogLut(makeSkyFogLutTexture(lut), art.sunU + u.uSunAz.value / (Math.PI * 2));
    paintedFog = true;
    // the painting has its own ranges, and the terrain's peaks stand in front: rings behind them were
    // cut to floating slabs by the peaks the fog had already swallowed (three draw calls less, too)
    mountains.visible = false;
    skyMat.defines = { ...skyMat.defines, SKY_ART: '' };
    skyMat.needsUpdate = true;
    setAnisotropy(art.tex);
  });
  return {
    group,
    sunDir: sunDirN,
    sync(main: THREE.PerspectiveCamera): void {
      // the dome travels with the camera; the mountain rings stay around the map
      skyMesh.position.copy(main.position);
    },
    setCheap(on: boolean): void {
      if (on === cheap || disposed) return;
      cheap = on;
      const d = { ...skyMat.defines };
      if (on) d.SKY_CHEAP = '';
      else delete d.SKY_CHEAP;
      skyMat.defines = d;
      skyMat.needsUpdate = true;
      const tex = skyMat.uniforms.uSkyTex.value;
      if (tex) setAnisotropy(tex);
    },
    dispose(): void {
      disposed = true;
      disposeSkyArtFog();
      skyMesh.geometry.dispose();
      skyMat.dispose();
      mountains.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      mtnMat.dispose();
    },
  };
}

/**
 * One ring of ridge silhouettes: slender peaks in uneven groups (千里江山). Three rows of
 * vertices — foot, flank, crest — carry the ink colour and how deep the mist stands there.
 */
function mountainRing(radius: number, height: number, seg: number, seed: number, color: string, layer: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const cols: number[] = [];
  const mist: number[] = [];
  const idx: number[] = [];
  const top = col(color);
  const haze = col(SKY.haze);
  const base = mixCol(top, haze, 0.75);
  const peak = mixCol(mixCol(top, col('#2a2c2e'), 0.12 + layer * 0.08), col('#3c6a78'), 0.35 + layer * 0.1);
  const peaks = seg / 9;
  const heightAt = (a: number): number => {
    const u = (a / (Math.PI * 2)) * peaks;
    let best = 0;
    for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++) {
      const k = ((i % peaks) + peaks) % peaks;
      const c = i + 0.2 + 0.6 * valueNoise2(k * 7.7, seed);
      const w = 0.8 + 0.6 * valueNoise2(k * 3.1 + 9, seed + 5);
      const t = Math.max(0, 1 - Math.abs(u - c) / w);
      best = Math.max(best, (0.3 + 0.7 * valueNoise2(k * 5.3 + 2, seed + 11)) * (0.6 * t + 0.4 * t * t * t));
    }
    // groups of high ranges with low gaps between them
    const group = fbm2(Math.cos(a) * 2.2 + seed, Math.sin(a) * 2.2 + seed * 1.7, 2);
    const jag = fbm2(Math.cos(a) * 26 + seed, Math.sin(a) * 26, 2) - 0.5;
    return height * (0.10 + (0.25 + 1.0 * group) * best + 0.10 * jag);
  };
  const bottom = -height * 0.6;
  for (let i = 0; i <= seg; i++) {
    const a = ((i % seg) / seg) * Math.PI * 2;
    const h = heightAt(a);
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    const rows: [number, number, number][] = [
      [bottom, 1, 0],
      [h * 0.3, 0.97 - layer * 0.05, 0.35],
      [h, 0.66 - layer * 0.13, Math.min(1, h / height + 0.35)],
    ];
    for (const [y, m, k] of rows) {
      pos.push(x, y, z);
      const c = mixCol(base, peak, k);
      cols.push(c.r, c.g, c.b);
      mist.push(m);
    }
    if (i === seg) break;
    // facing the centre (inside of the ring)
    const q = i * 3;
    for (const r of [q, q + 1]) idx.push(r, r + 4, r + 3, r, r + 1, r + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setAttribute('aMist', new THREE.Float32BufferAttribute(mist, 1));
  g.setIndex(idx);
  return g;
}
