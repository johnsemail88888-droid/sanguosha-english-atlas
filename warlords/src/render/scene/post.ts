// Post-processing chain. The scene is ALWAYS rendered into a linear HDR target
// and tone-mapped (ACES), sRGB-encoded and graded by FinishPass, so fog, sky and lit
// surfaces share one colour pipeline on every quality level.
//   WorldPass (sky layer + main scene) → [UnrealBloom] → FinishPass
// FinishPass is one full-screen draw: tone mapping, sRGB, the colour grade and (tiers with
// `post`) the vignette / damage rim that used to be a pass of their own.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { SkyLayer } from './sky';
import { sharedUniforms } from '../core/materials';

/** A full-screen triangle with exactly the attributes of three's FullScreenQuad (position + uv). */
export function fullscreenTriangle(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
  return g;
}

/** A scene drawn over the world with its own camera, depth cleared first (the first-person viewmodel). */
export interface WorldOverlay {
  readonly scene: THREE.Scene;
  readonly camera: THREE.Camera;
  readonly visible: boolean;
}

/** Renders the world (the sky layer is part of the scene, drawn after the opaque world: see scene/sky.ts), then the overlay. */
class WorldPass extends Pass {
  overlay: WorldOverlay | null = null;

  constructor(
    private readonly sky: SkyLayer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
  ) {
    super();
    this.needsSwap = false;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const oldAuto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.clear(true, true, true);
    this.sky.sync(this.camera);
    renderer.render(this.scene, this.camera);
    const o = this.overlay;
    if (o?.visible) {
      renderer.clearDepth();
      renderer.render(o.scene, o.camera);
    }
    renderer.autoClear = oldAuto;
  }
}

/**
 * The colour grade (display space, after ACES): 青绿 + 金 — ink-blue shade, gold light.
 * The painted sky and its fog LUT are pre-compensated for ACES only, so they take the
 * same grade as the world and stay seamless with it.
 */
export const GRADE_GLSL = /* glsl */ `
vec3 grade(vec3 c) {
  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  // painted greens lean to neon under a warm sun: fold their excess toward jade / olive
  float gx = max(0.0, c.g - max(c.r, c.b));
  c += gx * vec3(0.20, -0.13, 0.07);
  float l = dot(c, LUMA);
  // split tone: cool ink in the shade, gold in the light
  float sh = (1.0 - l) * (1.0 - l);
  c += sh * vec3(-0.010, 0.006, 0.030) + l * l * vec3(0.030, 0.012, -0.026);
  // soft S-curve around middle grey, blacks lifted off zero like ink on paper
  c = clamp(c, 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.28);
  c = c * 0.975 + vec3(0.010, 0.012, 0.018);
  // a touch of vibrance: muted colours gain, saturated ones do not
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float sat = mx - mn;
  c = mix(vec3(dot(c, LUMA)), c, 1.0 + 0.22 * (1.0 - sat));
  return clamp(c, 0.0, 1.0);
}`;

/** Heat haze spots the finishing pass takes (react/reactLayer.ts fills them). */
export const HEAT_SPOTS = 3;

const FinishShader = {
  name: 'FinishShader',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    toneMappingExposure: { value: 1 },
    uStrength: { value: 0.3 },
    uDamage: { value: 0 },
    /** heat haze over fires near by: screen x, y, radius (of the height), strength */
    uHeat: { value: Array.from({ length: HEAT_SPOTS }, () => new THREE.Vector4()) },
    uHeatTime: sharedUniforms.uTime,
    uAspect: { value: 1 },
  },
  vertexShader: /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uStrength;
uniform float uDamage;
varying vec2 vUv;
#ifdef HEAT
uniform vec4 uHeat[${HEAT_SPOTS}];
uniform float uHeatTime;
uniform float uAspect;
vec2 haze(vec2 uv) {
  vec2 off = vec2(0.0);
  for (int i = 0; i < ${HEAT_SPOTS}; i++) {
    vec4 h = uHeat[i];
    if (h.w <= 0.0) continue;
    // a column of trembling air over each fire, rising
    vec2 d = (uv - h.xy) * vec2(uAspect, 1.0) / h.z;
    d.y = d.y > 0.0 ? d.y * 0.45 : d.y * 1.6;
    float a = h.w * smoothstep(1.0, 0.15, length(d));
    if (a <= 0.0) continue;
    vec2 q = uv / h.z;
    off += a * h.z * vec2(sin(q.y * 17.0 - uHeatTime * 9.0 + sin(q.x * 11.0) * 1.5), 0.6 * sin(q.x * 14.0 + q.y * 9.0 - uHeatTime * 7.0));
  }
  return off * 0.0075;
}
#endif
#include <tonemapping_pars_fragment>
${GRADE_GLSL}
void main() {
  vec2 suv = vUv;
#ifdef HEAT
  suv += haze(vUv);
#endif
  vec3 c = ACESFilmicToneMapping(texture2D(tDiffuse, suv).rgb);
  c = grade(sRGBTransferOETF(vec4(c, 1.0)).rgb);
#ifdef VIGNETTE
  vec2 d = vUv - 0.5;
  float v = smoothstep(0.28, 0.85, length(d * vec2(1.15, 1.0)));
  c *= 1.0 - v * uStrength;
  // warm ink-paper tint in the corners
  c = mix(c, c * vec3(1.02, 0.97, 0.9), v * 0.5);
  // damage flash (red rim)
  c = mix(c, vec3(0.6, 0.05, 0.04), v * uDamage * 0.8);
#endif
  gl_FragColor = vec4(c, 1.0);
}`,
};

export interface PostOptions {
  bloom: boolean;
  vignette: boolean;
  msaa: number;
  /** heat haze over fires (the best tiers, on maps where things burn) */
  heat?: boolean;
}

export class PostChain {
  readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly worldPass: WorldPass;
  private readonly finishPass: ShaderPass;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly renderer: THREE.WebGLRenderer;
  /**
   * Bloom programs still to compile before the pass is switched on (after a
   * mid-match quality change) instead of all eight blocking the first bloom
   * frame (seconds on software GL / phones): see warmBloom().
   */
  private bloomWarm: { todo: THREE.ShaderMaterial[]; issued: WebGLProgram[] } | null = null;
  private warmMesh: THREE.Mesh | null = null;
  private readonly warmCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(
    renderer: THREE.WebGLRenderer,
    sky: SkyLayer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    opts: PostOptions,
  ) {
    this.renderer = renderer;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.target = new THREE.WebGLRenderTarget(Math.max(1, size.x), Math.max(1, size.y), {
      type: THREE.HalfFloatType,
      samples: opts.msaa,
    });
    this.composer = new EffectComposer(renderer, this.target);
    this.worldPass = new WorldPass(sky, scene, camera);
    this.composer.addPass(this.worldPass);
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.32, 0.42, 1.0);
    this.composer.addPass(this.bloomPass);
    this.finishPass = new ShaderPass(FinishShader);
    // (the pass tone-maps itself: three must not add its own to the program)
    this.finishPass.material.toneMapped = false;
    this.composer.addPass(this.finishPass);
    this.configure(opts);
  }

  /**
   * Apply the options. `live` (a running match): turning bloom on compiles its
   * programs a few per frame first and enables the pass once they are ready.
   */
  configure(opts: PostOptions, live = false): void {
    if (opts.bloom && !this.bloomPass.enabled && live) {
      if (!this.bloomWarm) {
        const b = this.bloomPass;
        this.bloomWarm = { todo: [b.materialHighPassFilter, ...b.separableBlurMaterials, b.compositeMaterial, b.blendMaterial], issued: [] };
      }
    } else {
      this.bloomWarm = null;
      this.bloomPass.enabled = opts.bloom;
    }
    const m = this.finishPass.material;
    if ((m.defines?.VIGNETTE !== undefined) !== opts.vignette || (m.defines?.HEAT !== undefined) !== !!opts.heat) {
      m.defines = { ...(opts.vignette ? { VIGNETTE: '' } : {}), ...(opts.heat ? { HEAT: '' } : {}) };
      m.needsUpdate = true;
    }
    if (this.target.samples !== opts.msaa) {
      this.target.samples = opts.msaa;
      this.composer.renderTarget1.samples = opts.msaa;
      this.composer.renderTarget2.samples = opts.msaa;
      this.composer.renderTarget1.dispose();
      this.composer.renderTarget2.dispose();
    }
  }

  setSize(w: number, h: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
    this.finishPass.uniforms.uAspect.value = w / Math.max(1, h);
  }

  /** Draw `overlay` over the world every frame while it is visible (null: none). */
  setOverlay(overlay: WorldOverlay | null): void {
    this.worldPass.overlay = overlay;
  }

  /** 0..1 red damage vignette pulse. */
  setDamage(v: number): void {
    this.finishPass.uniforms.uDamage.value = v;
  }

  /** Where the air trembles over a fire (react/reactLayer.ts): screen x, y (0..1), radius, strength (0: nothing). */
  setHeat(spots: readonly THREE.Vector4[]): void {
    const u = this.finishPass.uniforms.uHeat.value as THREE.Vector4[];
    spots.forEach((s, i) => u[i]?.copy(s));
  }

  /**
   * The target the world pass (sky + scene) draws into. Programs compiled ahead of
   * time must be compiled with it bound: tone mapping and output colour space are
   * part of every program's key, and the world is drawn linear into this HDR
   * target (FinishPass tone-maps afterwards) — compiled for the canvas, the
   * warm-up would build variants the first frame never uses.
   */
  get worldTarget(): THREE.WebGLRenderTarget {
    return this.composer.readBuffer;
  }

  /** true while bloom programs are still being compiled (bloom off meanwhile) */
  get bloomWarming(): boolean {
    return this.bloomWarm !== null;
  }

  render(dt: number): void {
    if (this.bloomWarm) this.warmBloom(this.bloomWarm);
    this.finishPass.uniforms.toneMappingExposure.value = this.renderer.toneMappingExposure;
    this.composer.render(dt);
  }

  /**
   * One step of the bloom warm-up, once per frame. Shader compiles run in the
   * GPU process; only querying a program blocks the main thread until it is
   * linked. With KHR_parallel_shader_compile every program is issued at once
   * and polled without blocking; without it one program is issued per frame and
   * queried the frame after (it had that frame to compile). Bloom is switched
   * on once every program is ready, so its first frame compiles nothing.
   */
  private warmBloom(w: { todo: THREE.ShaderMaterial[]; issued: WebGLProgram[] }): void {
    const r = this.renderer;
    const gl = r.getContext();
    const ext = r.extensions.has('KHR_parallel_shader_compile')
      ? (r.extensions.get('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number })
      : null;
    try {
      if (w.issued.length) {
        w.issued = w.issued.filter((p) => (ext ? gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR) !== true : (gl.getProgramParameter(p, gl.LINK_STATUS), false)));
        if (w.issued.length) return;
      }
      if (w.todo.length) {
        const known = new Set<unknown>(r.info.programs ?? []);
        // the same attributes as the passes' FullScreenQuad (position + uv): a normal
        // attribute would compile a different program variant (vertexNormals is in the
        // program key) and every bloom program would compile again on bloom's first frame
        const mesh = (this.warmMesh ??= new THREE.Mesh(fullscreenTriangle()));
        const prev = r.getRenderTarget();
        // the bloom pass draws into its own linear targets: compile that variant
        r.setRenderTarget(this.bloomPass.renderTargetBright);
        try {
          // without the extension: one new program per frame (programs already cached cost nothing)
          while (w.todo.length && (ext || !w.issued.length)) {
            mesh.material = w.todo.shift() as THREE.ShaderMaterial;
            r.compile(mesh, this.warmCam);
            for (const p of r.info.programs ?? []) {
              if (known.has(p)) continue;
              known.add(p);
              const prog = (p as { program?: WebGLProgram }).program;
              if (prog) w.issued.push(prog);
            }
          }
        } finally {
          r.setRenderTarget(prev);
        }
        if (w.issued.length || w.todo.length) return;
      }
    } catch (err) {
      console.warn('[render] bloom warm-up failed', err);
    }
    this.bloomWarm = null;
    this.bloomPass.enabled = true;
  }

  dispose(): void {
    this.bloomWarm = null;
    this.warmMesh?.geometry.dispose();
    this.warmMesh = null;
    this.bloomPass.dispose();
    this.finishPass.dispose();
    this.composer.dispose();
    this.target.dispose();
  }
}
