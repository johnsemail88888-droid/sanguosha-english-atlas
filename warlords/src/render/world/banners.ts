// War banners (军旗): every banner cloth on the map is merged into ONE mesh with
// a shared glyph atlas (魏 蜀 吴 群 黄 蛮 汉 令 董) and a vertex-shader wind wave.
import * as THREE from 'three';
import { applySkyArtFog, skyArtFogKey } from '../core/skyArtFog';
import type { MapProp } from '../../core/map';
import { BANNER_GLYPHS } from '../../sim/map/regions';
import { KINGDOM_COLORS } from '../palette';
import { makeCanvas, CALLIGRAPHY_FONT, whiteTexture } from '../core/textures';
import { sharedUniforms } from '../core/materials';
import { WIND_GLSL, bindWind } from '../react/wind';

interface AtlasEntry {
  glyph: string;
  color: string;
  /** only by an explicit banner variant, never by nearest colour */
  explicit?: boolean;
}

export const BANNER_ATLAS: AtlasEntry[] = [
  { glyph: '魏', color: KINGDOM_COLORS.wei },
  { glyph: '蜀', color: KINGDOM_COLORS.shu },
  { glyph: '吴', color: KINGDOM_COLORS.wu },
  { glyph: '群', color: KINGDOM_COLORS.qun },
  { glyph: '黄', color: '#d9b22a' },
  { glyph: '蛮', color: '#7a4a22' },
  { glyph: '汉', color: '#b3261e' },
  { glyph: '令', color: '#8a6d3a' },
  { glyph: '董', color: '#2b2724', explicit: true },
];

const hexToRgb = (h: string): [number, number, number] => {
  const n = parseInt(h.replace('#', '').slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/**
 * Atlas cell of a banner: the glyph its `variant` names explicitly (1 + index in BANNER_GLYPHS),
 * else the one whose colour is nearest to the prop's colour hint.
 */
export function bannerCell(color: string | undefined, variant = 0): number {
  if (variant > 0) {
    const i = BANNER_ATLAS.findIndex((e) => e.glyph === BANNER_GLYPHS[variant - 1]);
    if (i >= 0) return i;
  }
  if (!color) return 7;
  const [r, g, b] = hexToRgb(color);
  let best = 7;
  let bd = Infinity;
  BANNER_ATLAS.forEach((e, i) => {
    if (e.explicit) return;
    const [er, eg, eb] = hexToRgb(e.color);
    const d = (r - er) ** 2 + (g - eg) ** 2 + (b - eb) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

let atlasTex: THREE.Texture | null = null;
function bannerAtlas(): THREE.Texture {
  if (atlasTex) return atlasTex;
  const W = 128;
  const H = 256;
  const c = makeCanvas(W * BANNER_ATLAS.length, H);
  if (!c) return (atlasTex = whiteTexture());
  const g = c.ctx;
  BANNER_ATLAS.forEach((e, i) => {
    const x = i * W;
    g.fillStyle = e.color;
    g.fillRect(x, 0, W, H);
    const sh = g.createLinearGradient(x, 0, x + W, 0);
    sh.addColorStop(0, 'rgba(0,0,0,0.18)');
    sh.addColorStop(0.4, 'rgba(255,255,255,0.06)');
    sh.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = sh;
    g.fillRect(x, 0, W, H);
    // weave, sun-bleached top, rain and dust gathered at the hem
    for (let y = 0; y < H; y += 3) {
      g.fillStyle = `rgba(${y % 2 ? '255,240,210' : '20,14,30'},${0.03 + 0.05 * (((y * 37) % 11) / 11)})`;
      g.fillRect(x, y, W, 1);
    }
    const hem = g.createLinearGradient(0, 0, 0, H);
    hem.addColorStop(0, 'rgba(255,236,190,0.16)');
    hem.addColorStop(0.45, 'rgba(0,0,0,0)');
    hem.addColorStop(1, 'rgba(36,24,40,0.34)');
    g.fillStyle = hem;
    g.fillRect(x, 0, W, H);
    // flame-tooth border on the free edge and bottom
    g.fillStyle = '#1d1712';
    for (let y = 0; y < H; y += 16) {
      g.beginPath();
      g.moveTo(x + W, y);
      g.lineTo(x + W - 14, y + 8);
      g.lineTo(x + W, y + 16);
      g.fill();
    }
    for (let xx = 0; xx < W; xx += 16) {
      g.beginPath();
      g.moveTo(x + xx, H);
      g.lineTo(x + xx + 8, H - 14);
      g.lineTo(x + xx + 16, H);
      g.fill();
    }
    g.fillRect(x, 0, 10, H);
    g.fillStyle = '#d8ac4c';
    g.fillRect(x + 10, 0, 3, H);
    // gilt rule inside the teeth
    g.strokeStyle = 'rgba(216,172,76,0.85)';
    g.lineWidth = 2;
    g.strokeRect(x + 20, 10, W - 40, H - 32);
    g.fillStyle = '#f1e8d2';
    g.beginPath();
    g.arc(x + W / 2, H * 0.4, 40, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#d8ac4c';
    g.lineWidth = 3;
    g.stroke();
    g.fillStyle = '#16120e';
    g.font = `bold 58px ${CALLIGRAPHY_FONT}`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(e.glyph, x + W / 2, H * 0.4 + 3);
  });
  const t = new THREE.CanvasTexture(c.canvas as HTMLCanvasElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  atlasTex = t;
  return t;
}

export interface BannerMesh {
  mesh: THREE.Mesh | null;
  /** Banner i (in the order given): how much of its cloth has burnt away, and how it glows (0..1). */
  setBurn(i: number, away: number, burn: number): void;
  dispose(): void;
}

/** Merge all banner cloths (prop.type === 'banner') into one waving mesh. */
export function buildBanners(props: readonly MapProp[]): BannerMesh {
  const banners = props.filter((p) => p.type === 'banner');
  if (!banners.length) return { mesh: null, setBurn: () => undefined, dispose: () => undefined };
  const NU = 6;
  const NV = 8;
  const pos: number[] = [];
  const uv: number[] = [];
  const nrm: number[] = [];
  const wave: number[] = []; // u (0 at pole → 1 free edge), phase, width (m)
  const idx: number[] = [];
  const cells = BANNER_ATLAS.length;
  for (const p of banners) {
    const cell = bannerCell(p.color, p.variant);
    const w = Math.max(0.6, p.sx);
    const h = Math.min(p.sy * 0.5, w * 1.5);
    const c = Math.cos(p.rot);
    const s = Math.sin(p.rot);
    const phase = (p.x * 0.37 + p.z * 0.21) % 6.28;
    const top = p.y + p.sy - 0.12;
    const base = pos.length / 3;
    for (let j = 0; j <= NV; j++) {
      for (let i = 0; i <= NU; i++) {
        const u = i / NU;
        const v = j / NV;
        const lx = 0.08 + u * w;
        const ly = -v * h;
        pos.push(p.x + lx * c, top + ly, p.z - lx * s);
        nrm.push(s, 0, c);
        uv.push((cell + u) / cells, 1 - v);
        wave.push(u, phase, w);
      }
    }
    for (let j = 0; j < NV; j++) {
      for (let i = 0; i < NU; i++) {
        const a = base + j * (NU + 1) + i;
        const b = a + 1;
        const d = a + NU + 1;
        const e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aWave', new THREE.Float32BufferAttribute(wave, 3));
  const burnAttr = new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2);
  g.setAttribute('aBurn', burnAttr);
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ map: bannerAtlas(), side: THREE.DoubleSide, roughness: 0.9 });
  mat.onBeforeCompile = (shader) => {
    applySkyArtFog(shader, mat);
    shader.uniforms.uTime = sharedUniforms.uTime;
    bindWind(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;\nattribute vec3 aWave;\nattribute vec2 aBurn;\nvarying vec2 vBurn;\n${WIND_GLSL}`)
      // the folds of the wave turn the light (slope of the displacement along the cloth); in a real wind the
      // whole flag swings round its pole to leeward, hangs when the wind drops and snaps when it blows
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
vec3 flagAlong = vec3(normal.z, 0.0, -normal.x);
vec3 flagN = normal;
vec4 flagWind = windAt((position - flagAlong * (0.08 + aWave.x * aWave.z)).xz);
float flagK = 1.0;
float flagRate = 1.0;
if (uWindB.w > 0.5) {
  vec2 to = mix(flagAlong.xz, flagWind.xy, smoothstep(0.05, 0.45, flagWind.z) * 0.92);
  to /= max(length(to), 1e-3);
  flagAlong = vec3(to.x, 0.0, to.y);
  flagN = vec3(-to.y, 0.0, to.x);
  flagK = 0.35 + 0.75 * min(flagWind.z, 1.5);
}
float flagW;
{
  float u = aWave.x;
  float a = uTime * 3.1 - u * 5.0 + aWave.y;
  float b = uTime * 5.3 - u * 9.0 + aWave.y * 1.7;
  flagW = (sin(a) * 0.28 + sin(b) * 0.08) * flagK;
  float dw = flagW - u * (cos(a) * 1.4 + cos(b) * 0.72) * flagK;
  objectNormal = normalize(flagN - flagAlong * dw * 0.8);
}
vBurn = aBurn;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  float u = aWave.x;
  if (uWindB.w > 0.5) {
    vec3 rest = vec3(normal.z, 0.0, -normal.x);
    float reach = 0.08 + u * aWave.z;
    float hang = (1.0 - smoothstep(0.0, 0.75, flagWind.z + 0.25 * flagWind.w)) * 0.8;
    transformed += (flagAlong * (1.0 - 0.55 * hang * u) - rest) * reach;
    transformed.y -= hang * u * aWave.z * 0.85;
  }
  transformed += flagN * flagW * u;
  transformed.y -= u * u * 0.12;
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vBurn;\nvec3 flagGlow = vec3(0.0);')
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
if (vBurn.x > 0.0) {
  // it burns from the hem up, in holes with a glowing rim
  vec2 q = vMapUv * vec2(${(cells * 9).toFixed(1)}, 13.0);
  q += 1.1 * sin(q.yx * 1.9 + 0.7);
  float n = 0.5 + 0.25 * (sin(q.x * 1.7 + q.y) + sin(q.y * 2.3 - q.x * 0.6));
  float hole = vBurn.x * 1.7 - vMapUv.y * 0.62 - n * 0.62;
  if (hole > 0.0) discard;
  float rim = smoothstep(-0.20, -0.01, hole);
  diffuseColor.rgb *= 1.0 - 0.95 * smoothstep(-0.42, -0.06, hole);
  flagGlow = vec3(3.0, 0.95, 0.12) * rim * rim * (0.3 + 0.7 * vBurn.y);
}`,
      )
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += flagGlow;');
  };
  mat.customProgramCacheKey = () => `banner_wave_v3${skyArtFogKey()}`;
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'banners';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const per = (NU + 1) * (NV + 1);
  return {
    mesh,
    setBurn(i: number, away: number, burn: number): void {
      const a = burnAttr.array as Float32Array;
      const o = i * per * 2;
      if (Math.abs(a[o] - away) < 0.002 && Math.abs(a[o + 1] - burn) < 0.02) return;
      for (let v = 0; v < per; v++) {
        a[o + v * 2] = away;
        a[o + v * 2 + 1] = burn;
      }
      burnAttr.needsUpdate = true;
    },
    dispose(): void {
      g.dispose();
      mat.dispose();
    },
  };
}
