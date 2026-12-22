// GameRenderer — the three.js presentation layer (GAME_SPEC §10, §12).
// Reads only ViewSource + static data + user settings; never mutates the sim.
//
// Frame order expected from the owner (game loop):
//   input.sample(renderer) → view.pushInput(frame) → view.update(dt) → renderer.frame(dt)
// frame() does NOT call view.update() unless constructed with { updateView: true }.
// GameRenderer is the ONLY consumer of view.drainEvents(); subscribe with onEvents().
import * as THREE from 'three';
import type { Vec3 } from '../core/math';
import { dirFromYawPitch } from '../core/math';
import type { AbilitySlot, EntityId, GameEvent, ViewEntity } from '../core/types';
import { VF_AIRBORNE, VF_DANCING, VF_DEAD, VF_DODGING, VF_DOWNED, VF_MOUNTED, VF_SPRINTING, VF_STUNNED } from '../core/types';
import { ABILITY_BY_ID, ABILITY_HERO, HERO_BY_ID, WEAPON_BY_ID, heroAbility } from '../data';
import { settings, type Quality, type UserSettings } from '../game/settings';
import { SCOPE_AT, SCOPE_FADE, type AimSnapshot } from '../game/aimFeel';
import { ScopeGlints } from './vfx/scopeGlint';
import { arrowSpeedMul, blockedAt, lockCandidates, predictImpact, type AimAidsView } from './aimAids';
import type { ViewSource } from './view';
import { HERO_VIEW_RANGE, groundVariant, presetPixelRatio, qualityPreset, type CharacterArt, type QualityPreset } from './quality';
import { AdaptiveResolution, adaptiveFloor } from './adaptiveRes';
import { BLADE_ID } from '../sim/blade';
import { bladeTarget, LocalBlade } from './localBlade';
import { LocalFirePredictor, type LocalFireGate } from './localFire';
import { sharedUniforms, disposeSharedMaterials } from './core/materials';
import { SKY } from './palette';
import { createSkyLayer, type SkyLayer } from './scene/sky';
import { SceneLights, SUN_DIR } from './scene/lights';
import { buildTerrain, type TerrainMeshes } from './scene/terrain';
import { displayMap } from './scene/rimShape';
import { buildWater, type WaterMesh } from './scene/water';
import { PostChain } from './scene/post';
import { installSkyFog } from './scene/skyfog';
import { DepthCuller } from './scene/depthCull';
import { cropHeights } from './world/farmFields';
import { buildWorld, type WorldBuild } from './world/world';
import { surfaceAt } from './vfx/surfaces';
import { FireSystem } from './world/fires';
import { GrassField } from './scene/grass';
import { ReactLayer, mapReacts, reactHazard, type ReactStats } from './react/reactLayer';
import { idleWind } from './react/wind';
import { PickWorld } from './camera/pick';
import { CameraOccluders } from './camera/camOccluders';
import { TpsCameraRig, tpsCameraPose, PITCH_LIMIT, adsPull } from './camera/tpsCamera';
import type { LeadInput } from './camera/leads';
import { FirstPersonView, firstPersonPose, fpEyeOf } from './camera/firstPerson';
import { EntityManager } from './entities/manager';
import { preloadCharacterArt } from './models/preload';
import { evictUnusedTemplates } from './models/glb';
import { setWorldArtQuality, worldTexturesSettled } from './core/worldArt';
import { setVertexFog } from './core/skyArtFog';
import { releaseObjectGeometryCache } from './entities/objects';
import { releaseModelCaches } from './models';
import type { EntityCtx } from './entities/context';
import { auraWarmSamples, updateAuraShared } from './entities/auras';
import { hazardWarmSamples } from './entities/hazards';
import { Nameplate } from './entities/nameplate';
import { chibiWarmSample } from './vfx/abilities-wu';
import { MountRig } from './models/mounts';
import { Effects } from './vfx/effects';
import { handleEvents, shotClass } from './vfx/eventVfx';
import { ZoneVisual } from './vfx/zone';
import { SkillPreview, previewReach, type PreviewStatus, type PreviewUnit } from './vfx/skillPreview';
import { autoScaleCap } from './adaptiveRes';
import { GpuTimer } from './gpuTimer';

export { registerAbilityVfx } from './vfx/abilities';
export type { AbilityVfxFn, AbilityVfxContext, AbilityEvent } from './vfx/abilities';

export interface GameRendererOptions {
  /** call view.update(dt) at the start of frame() (default false: the game loop owns it) */
  updateView?: boolean;
  /** initial quality (default: settings.quality) */
  quality?: Quality;
  /** lower the pixel ratio while frames are slow, raise it again when fast (default true) */
  adaptiveResolution?: boolean;
  /**
   * A quality switch during a match is applied in stages (default true): see
   * setQuality(). false: all at once, in the next frame (dev A/B only).
   */
  stagedQualitySwitch?: boolean;
}

/** Order of the character-art tiers (a switch to a higher one preloads its models first). */
const ART_RANK: Record<CharacterArt, number> = { none: 0, heroes: 1, all: 2 };

export interface RenderStats {
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  entities: number;
  particles: number;
  fps: number;
  worldProps: number;
  worldChunks: number;
  /** pixel ratio the canvas renders at now (adaptive resolution) */
  pixelRatio: number;
  /** the quality preset's pixel ratio on this device (the adaptive ceiling) */
  pixelRatioMax: number;
  /** smoothed real frame time (ms) the adaptive resolution reacts to */
  frameMs: number;
}

/**
 * Live performance numbers (the F3 panel, the automatic quality controller): one
 * object, refreshed by perf() — cheap enough to read every frame.
 */
export interface PerfSnapshot {
  /** smoothed real frame rate */
  fps: number;
  /** smoothed real time between two frames (ms) */
  frameMs: number;
  /** smoothed main-thread time of a frame (ms): from the frame's start (its rAF time) to the end of the render call — input, sim, scene update and draw submission */
  jsMs: number;
  /** smoothed GPU time of a frame (ms; timer queries — desktop Chrome / Edge); -1 unknown */
  gpuMs: number;
  /** draw calls / triangles of the last frame */
  drawCalls: number;
  triangles: number;
  /** pixel ratio the canvas renders at now, and the adaptive resolution's range on this tier */
  pixelRatio: number;
  pixelRatioMin: number;
  pixelRatioMax: number;
  /** the tier in use (a staged switch reaches the wanted one when it has applied) */
  quality: Quality;
  /** a staged quality switch is being applied */
  applying: boolean;
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
/** Seconds the camera pulls back over your own body after death (the HUD spectates the killer after 1.8 s). */
const DEATH_PULLBACK_TIME = 6;
const _dir = new THREE.Vector3();

export class GameRenderer {
  readonly camera: THREE.PerspectiveCamera;
  readonly view: ViewSource;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  private readonly canvas: HTMLCanvasElement;
  private readonly opts: GameRendererOptions;
  private readonly sky: SkyLayer;
  private readonly lights: SceneLights;
  private readonly terrain: TerrainMeshes;
  private readonly water: WaterMesh;
  private readonly world: WorldBuild;
  private readonly fires: FireSystem;
  private readonly grass: GrassField;
  /** fire, wind, water and the things of the map that react (null: a map without any) */
  private readonly react: ReactLayer | null;
  private readonly post: PostChain;
  private readonly pickWorld: PickWorld;
  private readonly rig: TpsCameraRig;
  /** first-person camera + weapon viewmodel (camera/firstPerson.ts) */
  private readonly fp: FirstPersonView;
  private readonly entities = new EntityManager();
  private readonly fx: Effects;
  private readonly zone: ZoneVisual;
  private readonly fog: THREE.Fog;
  /** terrain / prop chunks beyond the draw distance (the far plane stretches to far heroes) */
  private readonly depthCull = new DepthCuller();
  private quality: Quality;
  private preset: QualityPreset;
  private size = { w: 1, h: 1 };
  private time = 0;
  private frameNo = 0;
  /** the crosshair pick of the current frame (aimAids reuses it) */
  private aimHit: { point: Vec3 | null; dist: number; frame: number } = { point: null, dist: 0, frame: -1 };
  private readonly aids: AimAidsView = { range: null, impact: null, blocked: null, locks: [] };
  private aidsFrame = -1;
  private fps = 60;
  /** smoothed main-thread ms per frame (PerfSnapshot.jsMs) */
  private jsMs = 0;
  private readonly perfOut: PerfSnapshot = { fps: 0, frameMs: 0, jsMs: 0, gpuMs: -1, drawCalls: 0, triangles: 0, pixelRatio: 1, pixelRatioMin: 1, pixelRatioMax: 1, quality: 'medium', applying: false };
  private disposed = false;
  private contextLost = false;
  private readonly onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    console.warn('[render] WebGL context lost');
  };
  private readonly onContextRestored = (): void => {
    this.contextLost = false;
    // (the old context's queries are gone)
    this.gpuTimer = GpuTimer.create(this.renderer.getContext());
    this.applyQuality();
    this.resize(this.size.w, this.size.h);
  };
  private unsubSettings: () => void;
  // local control (from InputController)
  private look = { yaw: 0, pitch: 0, ads: false, fire: false, fresh: false, fp: false };
  /** free look (touch): the camera is turned this far away from the aim (radians) */
  private readonly freeLook = { yaw: 0, pitch: 0 };
  private spectateId: EntityId | null = null;
  /** spectate from the watched hero's eye (V) instead of over his shoulder */
  private spectateFp = false;
  /** render time the local hero died (the death pull-back over the body), -1 alive */
  private localDeadAt = -1;
  /** 0..1: the first-person camera leans toward the downed ally you revive */
  private reviveLook = 0;
  /** spectating in first person: eased eye height / look of the watched hero */
  private specEye = -1;
  private freeCam: { pos: Vec3; yaw: number; pitch: number } | null = null;
  private readonly eventSubs = new Set<(evs: readonly GameEvent[]) => void>();
  private readonly fireSubs = new Set<(weaponId: string) => void>();
  // local fire prediction (muzzle / tracer / audio before the host confirms)
  private readonly firePredictor = new LocalFirePredictor();
  private readonly fireGate: LocalFireGate = { canShoot: false, reloading: false, noReload: false };
  private readonly fireWeapon = { id: '', slot: 0, mag: 0 };
  /** your own blade: drawn at once, and the hit stop (localBlade.ts) */
  private readonly blade = new LocalBlade();
  private bladeKey = false;
  /** the trigger would strike now: empty magazine, somebody at arm's length (the touch button shows it) */
  bladeReady = false;
  private readonly bladeSquad = new Set<EntityId>();
  /** far plane actually in use (drawDistance, extended to keep far heroes on screen) */
  private farNow = 0;
  private ctx: EntityCtx | null = null;
  private damagePulse = 0;
  private lastLocalHp = -1;
  private squad = new Set<EntityId>();
  private zoomNow = 1;
  /** other heroes' scopes glinting toward the camera (vfx/scopeGlint.ts) */
  private readonly glints = new ScopeGlints();
  /** the local aim (InputController → setAim each frame; null: none yet — the look's ADS button and the data zoom) */
  private aim: Readonly<AimSnapshot> | null = null;
  /** pixel ratio controller (frame time → canvas resolution) */
  private readonly adaptive = new AdaptiveResolution();
  /** 自动's render-scale cap in use (settings.autoRenderScale; Infinity: none) */
  private scaleCap = Infinity;
  /** GPU time per frame (null: the browser has no timer queries) */
  private gpuTimer: GpuTimer | null = null;
  private lastFrameAt = -1;
  /**
   * Point lights allocated to braziers / VFX flashes. Their number is part of
   * every lit shader program's key: changing it mid-match recompiles every
   * material (5–15 s on software GL, seconds on phones) — see applyQuality().
   */
  private lightSlots: { fires: number; vfx: number } | null = null;
  /** the tier asked for last (the one in use until a staged switch reaches it) */
  private wantedQuality: Quality;
  /** a staged quality switch is running (qualityApplying) */
  private applyingQuality = false;
  /** bumped by every switch: a superseded staged switch stops at its next step */
  private qualitySeq = 0;
  /** keep the last picture on screen while a switch compiles the scene's programs */
  private holdRender = false;
  private readonly applyingSubs = new Set<(applying: boolean) => void>();
  /** skill targeting preview on the ground while an aimed skill's key is held (vfx/skillPreview.ts) */
  private readonly skillPreview = new SkillPreview();
  private skillAimSlot: AbilitySlot | null = null;
  /** the last crosshair query (InputController samples it right before frame()) */
  private lastPick: { aimPoint: Vec3; aimTargetId?: EntityId } | null = null;

  constructor(canvas: HTMLCanvasElement, view: ViewSource, opts: GameRendererOptions = {}) {
    this.canvas = canvas;
    this.view = view;
    this.opts = opts;
    const s = settings.get();
    this.quality = opts.quality ?? s.quality;
    this.wantedQuality = this.quality;
    this.preset = qualityPreset(this.quality);
    this.adaptive.enabled = opts.adaptiveResolution !== false;
    // world-art texture sizes / low-tier shaders follow the tier in use (incl. opts.quality)
    setWorldArtQuality(this.quality);
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // MSAA lives on the post-processing target
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.gpuTimer = GpuTimer.create(this.renderer.getContext());
    this.scaleCap = autoScaleCap(s);
    this.renderer.autoClear = false;
    canvas.addEventListener('webglcontextlost', this.onContextLost, false);
    canvas.addEventListener('webglcontextrestored', this.onContextRestored, false);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility);

    this.camera = new THREE.PerspectiveCamera(s.fov, 1, 0.1, this.preset.drawDistance);
    this.rig = new TpsCameraRig(this.camera);
    this.rig.baseFov = s.fov;
    this.rig.motion = s.cameraMotion;
    this.fp = new FirstPersonView(this.camera);

    const map = view.map;
    installSkyFog(SUN_DIR);
    this.fog = new THREE.Fog(SKY.fog, this.preset.drawDistance * 0.35, this.preset.drawDistance * 0.95);
    this.scene.fog = this.fog;
    this.scene.background = null;
    this.sky = createSkyLayer(map.size, SUN_DIR);
    this.scene.add(this.sky.group);
    this.lights = new SceneLights(this.scene);
    // (before the ground and the water: they compile the fire's part of their shaders in)
    this.fx = new Effects(this.scene, this.preset.vfxLights);
    this.react = mapReacts(map) ? new ReactLayer(map, this.fx, this.preset.worldDetail === 'low') : null;
    // (short draw distances: finer terrain chunks, culled closer to the view)
    this.terrain = buildTerrain(map, { chunks: this.preset.drawDistance <= 240 ? 8 : 4 });
    this.scene.add(this.terrain.group);
    this.water = buildWater(map, SUN_DIR);
    if (this.water.mesh) this.scene.add(this.water.mesh);
    // (the AI-art prop models and the procedural props' detail follow the tier the match starts on)
    this.world = buildWorld(map, { art: this.preset.worldArt, detail: this.preset.worldDetail });
    this.scene.add(this.world.group);
    for (const g of [this.terrain.group, this.world.group]) for (const o of g.children) if ((o as THREE.Mesh).isMesh && !(o as THREE.InstancedMesh).isInstancedMesh) this.depthCull.add(o as THREE.Mesh);
    this.fires = new FireSystem(this.scene, this.world.fires, this.react !== null);
    this.pickWorld = new PickWorld(map);
    // roof shells / under dock decks: the camera boom stops short of them (no black inside faces)
    this.pickWorld.setCameraOccluders(new CameraOccluders(this.world.cameraOccluders, map.size));
    // ground visuals follow the displayed rim shape (scene/rimShape.ts); pick / camera keep the sim heights
    this.grass = new GrassField(displayMap(map), this.pickWorld);
    this.scene.add(this.grass.mesh);
    this.fx.groundY = (x, z) => this.pickWorld.groundHeight(x, z);
    this.fx.cropY = cropHeights(map);
    this.fx.surfaceAt = (x, y, z) => surfaceAt(map, x, y, z, this.pickWorld.groundHeight(x, z));
    this.fx.entityPos = (id, out) => {
      const c = this.entities.character(id);
      if (!c) return false;
      c.chestWorld(out);
      return true;
    };
    this.fx.shakeAt = (pos, intensity, radius) => this.shakeAt(pos, intensity, radius);
    this.scene.add(this.fx.group);
    this.scene.add(this.entities.group);
    if (this.react) {
      this.scene.add(this.react.group);
      this.entities.skip = (e) => e.kind === 'hazard' && reactHazard(e.sub);
    }
    this.scene.add(this.glints.group);
    this.zone = new ZoneVisual(displayMap(map));
    this.scene.add(this.zone.group);
    this.skillPreview.groundY = (x, z) => this.pickWorld.groundHeight(x, z);
    this.scene.add(this.skillPreview.group);
    this.post = new PostChain(this.renderer, this.sky, this.scene, this.camera, {
      bloom: this.preset.bloom,
      vignette: this.preset.post,
      msaa: this.preset.msaa,
      heat: this.preset.bloom && this.react !== null,
    });
    this.post.setOverlay(this.fp.viewmodel);
    this.applyQuality();
    const rect = canvas.getBoundingClientRect();
    this.resize(Math.max(1, rect.width || canvas.width), Math.max(1, rect.height || canvas.height));
    this.unsubSettings = settings.subscribe((u) => this.onSettings(u));
    // initial camera: orbit around the lord spawn
    const ls = map.lordSpawn;
    this.rig.orbit({ x: ls.x, y: ls.y, z: ls.z }, 60, 30, 0);
    this.rig.apply(0);
  }

  // ── public API ─────────────────────────────────────────────────────────────

  /** Render one frame. dt = real seconds since the previous frame. */
  frame(dt: number): void {
    if (this.disposed) return;
    const frameStart = frameStartTime();
    if (this.contextLost) {
      // keep draining so HUD / audio still get events while the GPU is gone
      const evs = this.view.drainEvents();
      if (evs.length) for (const cb of this.eventSubs) cb(evs);
      return;
    }
    const d = Math.min(0.1, Math.max(0, dt));
    if (this.opts.updateView) this.view.update(d);
    this.time += d;
    this.frameNo++;
    // (frames that hold the picture during a quality switch are no frame-rate sample)
    if (this.holdRender) this.lastFrameAt = -1;
    else this.adaptResolution();
    sharedUniforms.uTime.value = this.time;
    if (!this.react) idleWind(this.time);
    updateAuraShared(this.time);

    const view = this.view;
    const localId = view.localId();
    const local = view.local();
    const localEnt = localId !== null ? view.get(localId) : undefined;
    this.squad.clear();
    if (local) for (const s of local.squad) this.squad.add(s.id);

    // 1. camera first (entities + nameplates read it); a deck that has gone under blocks nothing
    this.pickWorld.syncThings(view.entities());
    this.updateCamera(d, localEnt, local?.dead ?? false, local);

    // 2. entities
    // the blade landed: bodies and hands hold for a moment, the look and everybody's place go on
    const pose = this.blade.stopped(this.time) ? 0 : d;
    const ctx = this.entityCtx(pose, localId, local);
    ctx.focusPos = this.cameraFocus(localEnt);
    ctx.eye = this.rig.mode === 'first' || this.rig.mode === 'spectateFirst';
    this.entities.sync(view.entities(), ctx);
    this.glints.update(view.entities(), localId, this.camera.position, this.time, this.zoomNow, ctx.blocked);

    // fade the local hero when the camera is pushed into them (walls behind,
    // tight corners) and while aiming a magnifying weapon (the camera slides in)
    if (localEnt) {
      const lv = this.entities.character(localEnt.id);
      if (lv) {
        let fade = 1;
        if (this.rig.mode === 'follow') {
          const d = this.camera.position.distanceTo(_v.set(localEnt.x, localEnt.y + 1.5, localEnt.z));
          const near = Math.min(1, Math.max(0, (d - 0.55) / 0.9));
          const ads = 1 - 0.7 * Math.min(1, Math.max(0, (adsPull(this.zoomNow) - 0.5) / 0.5)) * this.rig.adsBlend;
          fade = Math.min(near, ads);
        }
        lv.rig.setFade(fade);
        lv.rig.setLocalView(this.rig.mode === 'follow');
      }
    }
    // first person: own body hidden from this camera (shadow kept), the weapon viewmodel posed —
    // or, spectating from a hero's eye (V), his body and his weapon
    const scoped = this.aim ? this.aim.scoped : this.look.ads && this.adsZoom >= 3 && this.zoomNow >= 1.8;
    const specEnt = this.rig.mode === 'spectateFirst' && this.spectateId !== null ? view.get(this.spectateId) : undefined;
    this.fp.sync(
      pose,
      localEnt,
      local,
      localEnt ? this.entities.character(localEnt.id) : undefined,
      { ...this.look, adsBlend: this.aim?.blend },
      scoped,
      specEnt ? { ent: specEnt, view: this.entities.character(specEnt.id) } : null,
    );
    // looking through a scope: the haze starts much further out (a target at 70 m on 极速 is not a pale blob)
    const lens = this.aim && this.aim.scoped ? Math.min(1, Math.max(0, (this.aim.progress - SCOPE_AT) / SCOPE_FADE)) : 0;
    const fogNear = this.preset.drawDistance * (0.35 + 0.4 * lens);
    if (Math.abs(this.fog.near - fogNear) > 0.01) this.fog.near = fogNear;

    // 3. events → VFX, then re-emit to subscribers
    let evs = view.drainEvents();
    if (this.injected.length) {
      evs = evs.length ? [...evs, ...this.injected] : this.injected;
      this.injected = [];
    }
    if (evs.length) {
      handleEvents(evs, {
        fx: this.fx,
        entities: this.entities,
        localId,
        heroOf: (id) => {
          const e = this.view.get(id);
          return e?.kind === 'hero' ? e.sub : undefined;
        },
        consumePredictedShot: (weaponId) => this.firePredictor.confirmHostShot(this.time, weaponId),
        consumePredictedSwing: () => this.blade.confirm(),
        lang: settings.get().lang,
        time: this.time,
        camPos: this.camera.position,
      });
      this.react?.handle(evs);
      this.trackLocalDamage(evs, localId);
      this.skillCastFlash(evs, localId, localEnt, local);
    }
    this.updateSkillPreview(d, localEnt, local);

    // 4. local fire feedback (instant muzzle / tracer, audio hook)
    this.localFire(d, localEnt, local);

    // 5. world systems
    const focus = localEnt ? _v.set(localEnt.x, localEnt.y, localEnt.z) : _v.copy(this.camera.position);
    this.lights.follow(focus);
    this.fires.update(d, this.camera.position, this.time);
    this.react?.update(d, this.time, view.entities(), this.camera.position, this.camera);
    if (this.react) this.post.setHeat(this.react.heat);
    this.grass.update(this.camera.position, this.camera);
    this.zone.update(view.zone(), this.camera.position, d);
    this.fx.update(d);
    this.damagePulse = Math.max(0, this.damagePulse - d * 1.6);
    this.post.setDamage(this.damagePulse * 0.9 + (local?.downed ? 0.55 + 0.15 * Math.sin(this.time * 4) : 0));

    // 6. render (far plane stretched so no hero within weapon range is clipped;
    // the world still ends at the draw distance, where the fog has hidden it)
    this.updateFarPlane(localId);
    this.camera.updateMatrixWorld();
    this.depthCull.update(this.camera, this.farNow > this.preset.drawDistance ? this.preset.drawDistance : Infinity);
    // (a staged quality switch holds the last picture while it compiles the scene)
    if (!this.holdRender) {
      this.renderer.info.reset();
      this.gpuTimer?.begin();
      this.post.render(d);
      this.gpuTimer?.end();
    }

    if (evs.length) {
      for (const cb of this.eventSubs) {
        try {
          cb(evs);
        } catch (err) {
          console.error('[render] onEvents subscriber failed', err);
        }
      }
    }
    const js = performance.now() - frameStart;
    this.jsMs += (js - this.jsMs) * (this.jsMs === 0 ? 1 : 0.1);
  }

  /** Dev harness: live through `seconds` without drawing (30 steps a second), to look at a moment later on. */
  advance(seconds: number, step: (dt: number) => void): void {
    const hold = this.holdRender;
    this.holdRender = true;
    for (let left = seconds; left > 1e-6; left -= 1 / 30) {
      const dt = Math.min(left, 1 / 30);
      step(dt);
      this.frame(dt);
    }
    this.holdRender = hold;
  }

  /** What the reactions draw right now (null: a map without any). */
  reactStats(): ReactStats | null {
    return this.react?.stats ?? null;
  }

  /**
   * Loading-screen warm-up: create the visuals for the entities that exist now
   * and compile every shader program the scene can use (hidden VFX pools and the
   * translucent character variant included), so the first rendered frames do
   * not stall on shader compilation. With KHR_parallel_shader_compile the GPU
   * compiles in the background; without it (SwiftShader, some drivers) the scene
   * is compiled in batches and each batch's programs are linked right away, with
   * a yield to the event loop in between — no single multi-second freeze (network
   * keep-alives and the loading bar keep running). `onProgress` gets 0..1 and
   * the stage: AI-art models (characters, prop models, world textures), then shaders.
   */
  async warmup(onProgress?: (fraction: number, stage: 'models' | 'shaders') => void): Promise<void> {
    if (this.disposed || this.contextLost) return;
    const view = this.view;
    // AI-art world (prop models + decoded texture arrays) in parallel with the
    // character bodies, capped at 8 s: prop programs are compiled below and the
    // first frames show the textured world instead of placeholders popping in
    let artTimer: ReturnType<typeof setTimeout> | undefined;
    const worldArt = Promise.race([
      this.world.artReady.then(() => worldTexturesSettled()),
      new Promise<void>((r) => (artTimer = setTimeout(r, 8000))),
    ]);
    // AI-art character bodies first (0 → 0.45 of the bar): the views created below
    // then start with their GLB body and its shaders get compiled with the rest
    const heroIds = new Set<string>();
    for (const p of view.players()) heroIds.add(p.heroId);
    for (const e of view.entities()) if (e.kind === 'hero') heroIds.add(e.sub);
    await preloadCharacterArt(heroIds, (f) => onProgress?.(0.45 * f, 'models'), this.preset.glbCharacters);
    await worldArt;
    clearTimeout(artTimer);
    if (this.disposed || this.contextLost) return;
    const shaderProgress = onProgress ? (f: number): void => onProgress(0.45 + 0.55 * f, 'shaders') : undefined;
    const localId = view.localId();
    const local = view.local();
    const localEnt = localId !== null ? view.get(localId) : undefined;
    this.updateCamera(0, localEnt, local?.dead ?? false, local);
    const ctx = this.entityCtx(0, localId, local);
    ctx.focusPos = this.cameraFocus(localEnt);
    ctx.eye = this.rig.mode === 'first' || this.rig.mode === 'spectateFirst';
    this.entities.sync(view.entities(), ctx);
    this.addWarmSamples();
    // every object visible for the compile (pools / hidden meshes still need their programs)
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    // translucent (near-camera fade / stealth) and x-ray (revealed through walls) variants
    // of both body kinds — AI-art and procedural — so neither compiles in a match frame
    const probes: { setFade(a: number): void; setXray(on: boolean): void }[] = [];
    const probed = new Set<boolean>();
    this.entities.forEachCharacter((v) => {
      if (v.id === localId || probed.has(v.rig.usesGlb)) return;
      probed.add(v.rig.usesGlb);
      probes.push(v.rig);
    });
    for (const r of probes) {
      r.setFade(0.5);
      r.setXray(true);
    }
    const restore = (): void => {
      for (const o of hidden) o.visible = false;
      for (const r of probes) {
        r.setFade(1);
        r.setXray(false);
      }
    };
    try {
      // the first-person viewmodel's programs (its own scene, drawn over the world)
      this.forWorldTarget(() => this.fp.viewmodel.compile(this.renderer));
      if (this.renderer.extensions.has('KHR_parallel_shader_compile')) {
        await this.forWorldTarget(() => this.renderer.compileAsync(this.scene, this.camera));
        shaderProgress?.(1);
        return;
      }
      // batches: the scene's top-level objects, big groups split into their children
      const batches: THREE.Object3D[] = [];
      for (const c of this.scene.children) {
        if ((c as THREE.Light).isLight) continue;
        if (c.children.length > 6) batches.push(...c.children);
        else batches.push(c);
      }
      const gl = this.renderer.getContext();
      const linked = new Set<unknown>(this.renderer.info.programs ?? []);
      let lastYield = performance.now();
      for (let i = 0; i < batches.length; i++) {
        this.forWorldTarget(() => this.renderer.compile(batches[i], this.camera, this.scene));
        // link the new programs now (blocks until each is ready) instead of at the first draw
        for (const p of this.renderer.info.programs ?? []) {
          if (linked.has(p)) continue;
          linked.add(p);
          const prog = (p as { program?: WebGLProgram }).program;
          if (prog) gl.getProgramParameter(prog, gl.LINK_STATUS);
        }
        shaderProgress?.((i + 1) / batches.length);
        if (performance.now() - lastYield > 120) {
          await new Promise<void>((r) => setTimeout(r, 0));
          lastYield = performance.now();
          if (this.disposed || this.contextLost) return;
        }
      }
    } catch (err) {
      console.warn('[render] shader warm-up failed', err);
    } finally {
      // one hidden draw — with the hidden pools / LODs / warm samples still shown — the shadow
      // pass's depth programs and every vertex buffer / texture upload, instead of in the first
      // visible frames. ANGLE (Vulkan, SwiftShader) builds a program's pipelines at its first
      // DRAW, not at link time: seconds of stall in a match frame on software GL.
      if (!this.disposed && !this.contextLost) this.prerender();
      restore();
    }
  }

  /**
   * Materials that are otherwise created on first use in a match — status
   * bubbles (the spawn protection of every match start), the pooled fx rings /
   * shockwaves / pillars, nameplates, hazards, the 火烧赤壁 decal — get a
   * hidden sample in the scene for the match: the warm-up (and a quality
   * switch's recompile) compiles their programs, and a sample keeps each
   * program alive when the last live user is disposed. A first use used to
   * link a program inside a frame: seconds on software GL, a visible hitch on
   * a real GPU.
   */
  private addWarmSamples(): void {
    if (this.warmSamples) return;
    const g = new THREE.Group();
    g.name = 'warmSamples';
    g.visible = false;
    this.fx.fx.prewarm();
    this.glints.prewarm();
    const plate = new Nameplate();
    const hazards = hazardWarmSamples();
    const chibi = chibiWarmSample();
    this.warmDispose = [
      plate,
      ...hazards,
      {
        dispose: () => {
          chibi.geometry.dispose();
          (chibi.material as THREE.Material).dispose();
        },
      },
    ];
    const samples: THREE.Object3D[] = [...auraWarmSamples(), ...hazards.map((h) => h.root), chibi, plate.sprite];
    // the AI-art horse / elephant (preloaded with the character art): a hero who picks up
    // a mount mid-match no longer compiles its program in that frame
    if (this.preset.glbCharacters !== 'none') {
      for (const kind of ['horse', 'elephant'] as const) {
        const m = new MountRig(kind, '#6b4a2e', '#8a2a22', '#d8ac4c');
        samples.push(m.object);
        this.warmDispose.push(m);
      }
    }
    for (const o of samples) {
      o.frustumCulled = false;
      g.add(o);
    }
    this.warmSamples = g;
    this.scene.add(g);
  }

  resize(w: number, h: number): void {
    if (this.disposed) return;
    this.size = { w: Math.max(1, Math.floor(w)), h: Math.max(1, Math.floor(h)) };
    // same ceiling (plain window resize): the adapted ratio is kept
    this.adaptive.setRange(this.pixelRatio(), adaptiveFloor(this.quality));
    this.applySize();
    this.camera.aspect = this.size.w / this.size.h;
    this.camera.updateProjectionMatrix();
    this.fp.viewmodel.setAspect(this.camera.aspect);
  }

  /**
   * Switch the graphics tier. Before the first frame (menus, loading screen) it
   * applies at once — the loading warm-up compiles everything anyway. During a
   * match it is staged so no single frame carries the whole switch (it used to
   * freeze for seconds, much longer with the AI art):
   *   1. the new tier's character art (troop / NPC models when leaving 流畅) is
   *      fetched, decoded and prepared while the old tier keeps drawing;
   *   2. the tier switches; when that recompiles materials (shadows toggled, the
   *      character art or the ground shader changed) the last picture stays on
   *      screen while the scene's programs compile in batches, yielding to the
   *      event loop in between (network, HUD and input keep running);
   *   3. textures the new tier shows first (new bodies…) upload a few at a time;
   *   4. bloom's programs compile one per frame and it turns on when they are ready.
   * qualityApplying is true from the call until the end of 4 (onQualityApplying
   * reports both edges): the UI shows 「应用中…」 meanwhile.
   */
  setQuality(q: Quality): void {
    if (this.disposed || q === this.wantedQuality) return;
    this.wantedQuality = q;
    if (this.frameNo === 0 || this.opts.stagedQualitySwitch === false) {
      this.qualitySeq++;
      this.holdRender = false;
      this.switchQuality(q);
      this.setApplying(false);
      return;
    }
    void this.applyQualityStaged(q);
  }

  /** Frame-rate cap of the tier in use (fps, 0 = none): the match loop skips display frames above it (mountGame.ts). */
  get maxFps(): number {
    return this.disposed ? 0 : this.preset.maxFps;
  }

  /** True while a quality switch is being applied (UI: 「应用中…」). */
  get qualityApplying(): boolean {
    return this.applyingQuality;
  }

  /** Called with true when a staged quality switch starts and false when it has fully applied. */
  onQualityApplying(cb: (applying: boolean) => void): () => void {
    if (this.disposed) return () => false;
    this.applyingSubs.add(cb);
    return () => this.applyingSubs.delete(cb);
  }

  /**
   * Crosshair query: ray from the (latest) camera through the screen centre
   * against colliders + terrain + water + entities (render meshes are ignored).
   */
  /**
   * The local hero's crosshair ray as the host rebuilds it (third person: from
   * behind the shoulder, sim/aim.ts cameraRig; first person: the eye), from the
   * freshest look angles; null without a live local hero (spectating, free cam).
   */
  aimRay(): { origin: Vec3; dir: Vec3; nearClip: number } | null {
    if (this.disposed || this.freeCam !== null) return null;
    const localId = this.view.localId();
    const ent = localId !== null ? this.view.get(localId) : undefined;
    if (!ent || ent.flags & VF_DEAD) return null;
    const yaw = this.look.fresh ? this.look.yaw : ent.yaw;
    const pitch = this.look.fresh ? this.look.pitch : ent.pitch;
    // first person: the eye the camera sits at (the host starts the ray and the shots there)
    return this.fp.active ? firstPersonPose(ent, yaw, pitch, this.camera.position.y - ent.y) : tpsCameraPose(ent, yaw, pitch, (ent.flags & VF_DOWNED) !== 0);
  }

  /** Static geometry (colliders + terrain) between two points (the aim assist skips targets behind walls). */
  lineBlocked(a: Vec3, b: Vec3): boolean {
    return this.pickWorld.segmentBlocked(a, b);
  }

  pick(): { aimPoint: Vec3; aimTargetId?: EntityId } {
    if (this.disposed) return { aimPoint: { x: 0, y: 0, z: 0 } };
    const localId = this.view.localId();
    let origin: Vec3;
    let dir: Vec3;
    let minDist = 0;
    const pose = this.aimRay();
    if (pose) {
      origin = pose.origin;
      dir = pose.dir;
      minDist = Math.max(0, pose.nearClip - 0.3);
    } else {
      const p = this.camera.position;
      this.camera.getWorldDirection(_dir);
      origin = { x: p.x, y: p.y, z: p.z };
      dir = { x: _dir.x, y: _dir.y, z: _dir.z };
    }
    const maxDist = 600;
    const hit = this.pickWorld.raycast(origin, dir, maxDist, {
      entities: this.view.entities(),
      ignore: localId,
      minDist,
      maxUnitDist: this.preset.characterDistance,
    });
    this.aimHit = hit ? { point: hit.point, dist: hit.dist, frame: this.frameNo } : { point: null, dist: 0, frame: this.frameNo };
    const out = !hit
      ? { aimPoint: { x: origin.x + dir.x * maxDist, y: origin.y + dir.y * maxDist, z: origin.z + dir.z * maxDist } }
      : hit.entityId !== undefined
        ? { aimPoint: hit.point, aimTargetId: hit.entityId }
        : { aimPoint: hit.point };
    this.lastPick = out;
    return out;
  }

  /**
   * The skill whose key is held (InputController, every frame): its targeting preview is
   * drawn on the ground. Returns what releasing now would do (last frame's plan: valid or
   * why not, the picked unit, how many the area catches …).
   */
  setSkillAim(slot: AbilitySlot | null): PreviewStatus {
    this.skillAimSlot = slot;
    return this.skillPreview.status;
  }

  /** The unit under the crosshair at the last pick (指认 on the T wheel names him). */
  aimTarget(): EntityId | null {
    return this.lastPick?.aimTargetId ?? null;
  }

  /**
   * What the HUD draws from the world this frame (weapons spec C4 / C6 / C7 / C8,
   * computed once per frame on demand): the range to the crosshair point, where
   * a lobbed round / drawn arrow lands, the third-person blocked-shot point, and
   * who a fully aimed 方天画戟 would lock. Screen points are CSS px in the container.
   */
  aimAids(): Readonly<AimAidsView> {
    const out = this.aids;
    if (this.aidsFrame === this.frameNo) return out;
    this.aidsFrame = this.frameNo;
    out.range = null;
    out.impact = null;
    out.blocked = null;
    out.locks = [];
    const view = this.view;
    const localId = view.localId();
    const ent = localId !== null ? view.get(localId) : undefined;
    const local = view.local();
    const ray = this.aimRay();
    if (!ent || !local || local.dead || !ray) return out;
    if (this.aimHit.frame !== this.frameNo) this.pick();
    const lp = this.aimHit;
    const aimPoint = lp.point ?? { x: ray.origin.x + ray.dir.x * 600, y: ray.origin.y + ray.dir.y * 600, z: ray.origin.z + ray.dir.z * 600 };
    if (lp.point) out.range = lp.dist;
    const w = local.weapons[local.activeSlot];
    const def = w ? WEAPON_BY_ID[w.id] : undefined;
    if (!def || def.melee) return out;
    // the shot leaves the eye (first person: the camera; third: the hero's eye, not the camera behind the shoulder)
    const downed = (ent.flags & VF_DOWNED) !== 0;
    const eye = this.fp.active ? ray.origin : { x: ent.x, y: ent.y + (downed ? 0.5 : ent.flags & VF_MOUNTED || ent.mount ? 2.07 : 1.62), z: ent.z };
    if (!this.fp.active && lp.point) {
      const b = blockedAt(eye, lp.point, (o, d, m) => this.pickWorld.staticDistance(o, d, m));
      if (b) out.blocked = this.worldToScreen(b);
    }
    const aim = this.aim;
    const progress = aim && aim.weaponId === def.id ? aim.progress : 0;
    const pr = def.projectile;
    if (pr && pr.gravity > 0 && (def.class === 'launcher' || (def.class === 'bow' && progress >= 0.5))) {
      const dx = aimPoint.x - eye.x;
      const dy = aimPoint.y - eye.y;
      const dz = aimPoint.z - eye.z;
      const dl = Math.hypot(dx, dy, dz) || 1;
      const dir = { x: dx / dl, y: dy / dl, z: dz / dl };
      const ents = view.entities();
      const imp = predictImpact(
        { origin: { x: eye.x + dir.x * 0.6, y: eye.y + dir.y * 0.6, z: eye.z + dir.z * 0.6 }, dir, speed: pr.speed * arrowSpeedMul(def, progress), gravity: pr.gravity, lifetime: pr.lifetime },
        (o, d, m) => this.pickWorld.raycast(o, d, m, { entities: ents, ignore: localId }),
      );
      const sp = imp ? this.worldToScreen(imp.point) : null;
      if (imp && sp) out.impact = { x: sp.x, y: sp.y, dist: Math.hypot(imp.point.x - eye.x, imp.point.y - eye.y, imp.point.z - eye.z), hit: imp.hit };
    }
    if (def.special === 'multiTarget' && progress >= 0.95) {
      const cands = lockCandidates(
        { origin: ray.origin, dir: ray.dir, coneDeg: def.specialParams.lockDeg ?? 10, range: def.specialParams.lockRange ?? 40, max: Math.max(1, def.specialParams.maxTargets ?? 3), selfId: localId },
        view.entities(),
        (a, b) => this.pickWorld.segmentBlocked(a, b),
      );
      const locks: { id: EntityId; x: number; y: number }[] = [];
      for (const c of cands) {
        const sp = this.worldToScreen(c.point);
        if (sp) locks.push({ id: c.id, x: sp.x, y: sp.y });
      }
      out.locks = locks;
    }
    return out;
  }

  getCameraPose(): { pos: Vec3; yaw: number; pitch: number } {
    return this.rig.pose();
  }

  setSpectateTarget(id: EntityId | null): void {
    if (id !== this.spectateId) this.specEye = -1;
    this.spectateId = id;
  }

  /** Spectate from the watched hero's eye (true) or over his shoulder (false). */
  setSpectateView(firstPerson: boolean): void {
    this.spectateFp = firstPerson;
    this.specEye = -1;
  }

  get spectateFirstPerson(): boolean {
    return this.spectateFp;
  }

  onLocalFire(cb: (weaponId: string) => void): () => void {
    if (this.disposed) return () => false;
    this.fireSubs.add(cb);
    return () => this.fireSubs.delete(cb);
  }

  /** Every drained GameEvent batch is re-emitted here once per frame (HUD, audio, kill feed). */
  onEvents(cb: (evs: readonly GameEvent[]) => void): () => void {
    if (this.disposed) return () => false;
    this.eventSubs.add(cb);
    return () => this.eventSubs.delete(cb);
  }

  /** Add camera shake (0..1 trauma). */
  shake(intensity: number): void {
    this.rig.shake.add(intensity);
  }

  /**
   * Latest local look state (called by InputController.sample every frame so
   * the camera and pick() use this frame's yaw/pitch, not the last snapshot's).
   */
  setLookAngles(yaw: number, pitch: number, ads = false, fireHeld = false, firstPerson = false): void {
    this.look.yaw = yaw;
    this.look.pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch));
    this.look.ads = ads;
    this.look.fire = fireHeld;
    this.look.fresh = true;
    this.look.fp = firstPerson;
  }

  /** Free look (touch eye button): turn the camera away from the aim; the crosshair ray, pick() and the hero stay. */
  setFreeLook(yaw: number, pitch: number): void {
    this.freeLook.yaw = yaw;
    this.freeLook.pitch = pitch;
  }

  /** The camera is the local hero's eye this frame (first-person view). */
  get firstPerson(): boolean {
    return this.fp.active;
  }

  /**
   * ADS zoom of the local hero's active weapon when aiming (1 otherwise): the
   * aim's selected zoom step (a sniper scope's 4× / 8×), else the data zoom.
   */
  get adsZoom(): number {
    if (this.disposed) return 1;
    const local = this.view.local();
    if (!local || !this.look.ads) return 1;
    if (this.aim) return this.aim.stepZoom;
    const w = local.weapons[local.activeSlot];
    return (w && WEAPON_BY_ID[w.id]?.adsZoom) || 1;
  }

  /** The local aim this frame (InputController): zoom on the camera, scope overlay, viewmodel ADS. */
  setAim(aim: Readonly<AimSnapshot>): void {
    this.aim = aim;
  }

  /** The camera's unzoomed vertical FOV (the settings' FOV). */
  get baseFov(): number {
    return this.rig.baseFov;
  }

  /** Current (smoothed) zoom applied to the camera FOV. */
  get currentZoom(): number {
    return this.zoomNow;
  }

  /** Project a world point to CSS pixels relative to the canvas (null when behind the camera / off-screen far). */
  worldToScreen(p: Vec3): { x: number; y: number } | null {
    _v.set(p.x, p.y, p.z).project(this.camera);
    if (_v.z < -1 || _v.z > 1) return null;
    return { x: ((_v.x + 1) / 2) * this.size.w, y: ((1 - _v.y) / 2) * this.size.h };
  }

  /** Dev / photo mode: fly camera (null returns to normal behaviour). */
  setFreeCamera(pose: { pos: Vec3; yaw: number; pitch: number } | null): void {
    this.freeCam = pose ? { pos: { ...pose.pos }, yaw: pose.yaw, pitch: pose.pitch } : null;
  }

  stats(): RenderStats {
    if (this.disposed) {
      return { drawCalls: 0, triangles: 0, geometries: 0, textures: 0, entities: 0, particles: 0, fps: 0, worldProps: 0, worldChunks: 0, pixelRatio: 0, pixelRatioMax: 0, frameMs: 0 };
    }
    const info = this.renderer.info;
    return {
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      entities: this.entities.size,
      particles: this.fx.add.liveCount + this.fx.alpha.liveCount,
      fps: Math.round(this.fps),
      worldProps: this.world.stats.props,
      worldChunks: this.world.stats.chunks,
      pixelRatio: this.adaptive.ratio,
      pixelRatioMax: this.adaptive.ceil,
      frameMs: Math.round(this.adaptive.frameMs * 10) / 10,
    };
  }

  /** Live performance numbers (see PerfSnapshot): the same object every call. */
  perf(): PerfSnapshot {
    const o = this.perfOut;
    o.fps = Math.round(this.fps);
    o.frameMs = this.adaptive.frameMs;
    o.jsMs = this.jsMs;
    o.gpuMs = this.gpuTimer?.ms ?? -1;
    if (!this.disposed) {
      o.drawCalls = this.renderer.info.render.calls;
      o.triangles = this.renderer.info.render.triangles;
    }
    o.pixelRatio = this.adaptive.ratio;
    o.pixelRatioMin = this.adaptive.floor;
    o.pixelRatioMax = this.adaptive.ceil;
    o.quality = this.quality;
    o.applying = this.applyingQuality;
    return o;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    this.unsubSettings();
    this.eventSubs.clear();
    this.fireSubs.clear();
    this.qualitySeq++;
    this.applyingSubs.clear();
    this.entities.dispose();
    this.depthCull.clear();
    for (const d of this.warmDispose) d.dispose();
    this.warmDispose = [];
    this.warmSamples = null;
    // the match's character models (textures ~5 MB each) go with it; the next match reloads from the HTTP cache
    evictUnusedTemplates();
    this.fx.dispose();
    this.glints.dispose();
    this.fp.dispose();
    this.zone.dispose();
    this.skillPreview.dispose();
    this.fires.dispose();
    this.grass.dispose();
    this.react?.dispose();
    this.world.dispose();
    this.water.dispose();
    this.terrain.dispose();
    this.sky.dispose();
    this.post.dispose();
    disposeSharedMaterials();
    this.gpuTimer?.dispose();
    this.gpuTimer = null;
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.releaseMatchData();
    // shared geometry caches filled by this match (bodies, body+weapon merges, weapons, loot)
    releaseModelCaches();
    releaseObjectGeometryCache();
  }

  /**
   * After dispose(): drop every reference to the match — scene graph, world /
   * terrain / grass buffers, the pick world (map arrays), entity views, the
   * view source (sim / session) and the per-frame context — so that even a
   * leaked reference to this renderer (a HUD closure that outlived the match)
   * cannot keep the last match's geometry alive.
   */
  private releaseMatchData(): void {
    this.scene.clear();
    this.injected = [];
    this.squad.clear();
    this.ctx = null;
    const self = this as unknown as Record<string, unknown>;
    for (const k of ['view', 'world', 'terrain', 'water', 'grass', 'fires', 'sky', 'post', 'pickWorld', 'fx', 'zone', 'lights', 'fog']) self[k] = null;
  }

  // ── internals ──────────────────────────────────────────────────────────────

  /** The quality preset's pixel ratio on this device, within 自动's render-scale cap: the adaptive resolution's ceiling. */
  private pixelRatio(): number {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return Math.min(presetPixelRatio(this.preset, dpr, this.size.w, this.size.h), this.scaleCap);
  }

  /** Size the canvas / post targets at the adaptive pixel ratio. */
  private applySize(): void {
    const pr = this.adaptive.ratio;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(this.size.w, this.size.h, false);
    this.post.setSize(this.size.w, this.size.h, pr);
  }

  /**
   * Feed the real interval since the previous frame to the adaptive resolution
   * (smoothed frame time > 33 ms for 3 s → one step down, fast again for a while
   * → one step up) and re-size the canvas when it moved.
   */
  private adaptResolution(): void {
    const now = performance.now();
    const prev = this.lastFrameAt;
    this.lastFrameAt = now;
    if (prev < 0) return;
    const s = (now - prev) / 1000;
    // real frame rate (the game loop clamps dt to 0.1 s: that would never read below 10 fps)
    if (s > 0 && s < this.adaptive.opts.pauseS) this.fps += (1 / s - this.fps) * (1 - Math.exp(-s / 0.5));
    if (this.adaptive.update(s)) this.applySize();
  }

  /** A hidden tab stops the frame loop: the gap until it is visible again is not a slow frame. */
  private readonly onVisibility = (): void => {
    this.lastFrameAt = -1;
    this.adaptive.restart();
  };

  /** Make `q` the tier in use (everything at once). */
  private switchQuality(q: Quality): void {
    this.quality = q;
    this.preset = qualityPreset(q);
    setWorldArtQuality(q);
    this.applyQuality();
    this.resize(this.size.w, this.size.h);
  }

  private setApplying(on: boolean): void {
    if (on === this.applyingQuality) return;
    this.applyingQuality = on;
    for (const cb of this.applyingSubs) {
      try {
        cb(on);
      } catch (err) {
        console.error('[render] onQualityApplying subscriber failed', err);
      }
    }
  }

  /** The staged mid-match switch (see setQuality). A newer switch or dispose() stops it at its next step. */
  private async applyQualityStaged(q: Quality): Promise<void> {
    const seq = ++this.qualitySeq;
    const live = (): boolean => seq === this.qualitySeq && !this.disposed && !this.contextLost;
    this.setApplying(true);
    try {
      const next = qualityPreset(q);
      // 1. the new tier's character art, loaded while the old tier keeps drawing
      if (ART_RANK[next.glbCharacters] > ART_RANK[this.preset.glbCharacters]) {
        const heroIds = new Set<string>();
        for (const p of this.view.players()) heroIds.add(p.heroId);
        for (const e of this.view.entities()) if (e.kind === 'hero') heroIds.add(e.sub);
        await preloadCharacterArt(heroIds, undefined, next.glbCharacters);
        if (!live()) return;
      }
      // 2. switch; recompiles happen behind the held picture, in batches
      const recompiles =
        next.shadows !== this.renderer.shadowMap.enabled ||
        next.glbCharacters !== this.preset.glbCharacters ||
        // the ground's variant (terrain.ts: procedural / GROUND_LQ / full) and the buildings' material
        groundVariant(q) !== groundVariant(this.quality) ||
        next.worldArt !== this.preset.worldArt ||
        next.shading !== this.preset.shading;
      this.switchQuality(q);
      if (recompiles) {
        this.holdRender = true;
        await this.compileSceneBatched(live);
        if (!live()) return;
      }
      // 3. uploads the first new frames would otherwise do all at once
      await this.uploadPendingTextures(live);
      if (!live()) return;
      if (recompiles) {
        // one hidden draw into a tiny target: the shadow pass's depth programs, new
        // vertex buffers (the swapped-in bodies) — still behind the held picture
        await new Promise<void>((res) => setTimeout(res, 0));
        if (!live()) return;
        this.prerender();
      }
      this.holdRender = false;
      // 4. bloom switches on once its programs are compiled (PostChain: one per frame)
      for (let i = 0; i < 400 && this.post.bloomWarming; i++) {
        await new Promise<void>((r) => setTimeout(r, 50));
        if (!live()) return;
      }
    } catch (err) {
      console.warn('[render] quality switch failed', err);
    } finally {
      if (seq === this.qualitySeq) {
        this.holdRender = false;
        this.setApplying(false);
      }
    }
  }

  /**
   * Compile (and link) every program the scene uses now, a batch of objects at a
   * time with a yield in between (the loading warm-up's scheme, for a running
   * match). With KHR_parallel_shader_compile the driver compiles in the background.
   */
  private async compileSceneBatched(live: () => boolean): Promise<void> {
    const r = this.renderer;
    if (r.extensions.has('KHR_parallel_shader_compile')) {
      await this.forWorldTarget(() => r.compileAsync(this.scene, this.camera));
      return;
    }
    const batches: THREE.Object3D[] = [];
    for (const c of this.scene.children) {
      if ((c as THREE.Light).isLight) continue;
      if (c.children.length > 6) batches.push(...c.children);
      else batches.push(c);
    }
    const gl = r.getContext();
    const linked = new Set<unknown>(r.info.programs ?? []);
    let lastYield = performance.now();
    for (const b of batches) {
      // (compile() visits hidden objects too: VFX pools, far LODs)
      this.forWorldTarget(() => r.compile(b, this.camera, this.scene));
      for (const p of r.info.programs ?? []) {
        if (linked.has(p)) continue;
        linked.add(p);
        const prog = (p as { program?: WebGLProgram }).program;
        if (prog) gl.getProgramParameter(prog, gl.LINK_STATUS);
      }
      if (performance.now() - lastYield > 100) {
        await new Promise<void>((res) => setTimeout(res, 0));
        lastYield = performance.now();
        if (!live()) return;
      }
    }
  }

  /** Draw the scene once into a 4×4 target (same program variants and target format as the world pass): see applyQualityStaged. */
  private prerender(): void {
    const r = this.renderer;
    // the world pass's format and MSAA samples: a pipeline is built per render-target format
    const t = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: this.post.worldTarget.samples });
    const prev = r.getRenderTarget();
    r.setRenderTarget(t);
    try {
      r.clear(true, true, false);
      r.render(this.scene, this.camera);
    } catch (err) {
      console.warn('[render] quality pre-render failed', err);
    } finally {
      r.setRenderTarget(prev);
      t.dispose();
    }
  }

  /** Run a compile with the world pass's target bound (the program variants the frames use: PostChain.worldTarget). */
  private forWorldTarget<T>(fn: () => T): T {
    const r = this.renderer;
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.post.worldTarget);
    try {
      return fn();
    } finally {
      r.setRenderTarget(prev);
    }
  }

  /** Upload the scene's textures that are not on the GPU yet (or changed), a few per event-loop turn. */
  private async uploadPendingTextures(live: () => boolean): Promise<void> {
    const r = this.renderer;
    const props = r.properties as unknown as { get(o: object): { __version?: number } };
    const todo = new Set<THREE.Texture>();
    const take = (v: unknown): void => {
      const t = v as THREE.Texture | null;
      if (t && t.isTexture && !(t as { isRenderTargetTexture?: boolean }).isRenderTargetTexture && t.image) todo.add(t);
    };
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mt of Array.isArray(m) ? m : [m]) {
        for (const v of Object.values(mt)) take(v);
        const u = (mt as THREE.ShaderMaterial).uniforms;
        if (u) for (const k in u) take(u[k]?.value);
      }
    });
    let lastYield = performance.now();
    for (const t of todo) {
      if (props.get(t).__version === t.version) continue;
      r.initTexture(t);
      if (performance.now() - lastYield > 60) {
        await new Promise<void>((res) => setTimeout(res, 0));
        lastYield = performance.now();
        if (!live()) return;
      }
    }
  }

  private applyQuality(): void {
    const p = this.preset;
    const shadowsChanged = this.renderer.shadowMap.enabled !== p.shadows;
    this.renderer.shadowMap.enabled = p.shadows;
    this.lights.setShadows(p.shadows, p.shadowMapSize, p.shadowExtent);
    if (shadowsChanged) this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (Array.isArray(m)) m.forEach((mm) => (mm.needsUpdate = true));
      else if (m) m.needsUpdate = true;
    });
    this.farNow = p.drawDistance;
    this.camera.far = p.drawDistance;
    this.camera.updateProjectionMatrix();
    this.fog.near = p.drawDistance * 0.35;
    this.fog.far = p.drawDistance * 0.95;
    // Point-light counts are baked into every lit shader program: a switch that
    // changes them recompiles every material in the scene (the multi-second
    // freeze of 均衡 → 精美 mid-match). Keep the match's counts unless this switch
    // recompiles everything anyway (shadows toggled); the preset's own counts
    // then apply from that switch or the next match on.
    if (!this.lightSlots || shadowsChanged) this.lightSlots = { fires: p.brazierLights, vfx: p.vfxLights };
    this.fires.setLightCount(this.lightSlots.fires);
    this.fires.setAmbient(p.particles);
    this.react?.setQuality(p);
    this.react?.things.setShading(p.worldArt, p.shading === 'basic');
    this.grass.setDensity(p.grass);
    this.fx.setBudget(p.particles, this.lightSlots.vfx);
    // mid-match: bloom's programs compile over the next frames, not in one
    this.post.configure({ bloom: p.bloom, vignette: p.post, msaa: p.msaa, heat: p.bloom && this.react !== null }, this.frameNo > 0);
    // character art tier (AI-art vs procedural bodies) follows the active preset, incl. opts.quality
    this.entities.setCharacterArt(p.glbCharacters);
    // textured buildings (the ground follows setWorldArtQuality)
    this.world.setTextured(p.worldArt);
    this.world.setDrawDistance(p.drawDistance);
    this.world.setLodScale(p.lodScale);
    // per-pixel shading cost (quality.ts `shading`): sky / fog per vertex, Lambert world
    this.sky.setCheap(p.shading !== 'full');
    setVertexFog(p.shading !== 'full');
    this.terrain.setLite(p.shading === 'basic');
    this.world.setLite(p.shading === 'basic');
  }

  private onSettings(u: UserSettings): void {
    // (against the tier asked for last: switching back mid-switch cancels it)
    if (u.quality !== this.wantedQuality) this.setQuality(u.quality);
    this.rig.baseFov = u.fov;
    this.rig.motion = u.cameraMotion;
    // 自动's render-scale cap moved (a new benchmark, 自动 turned on / off): a new adaptive ceiling
    const cap = autoScaleCap(u);
    if (cap !== this.scaleCap) {
      this.scaleCap = cap;
      this.resize(this.size.w, this.size.h);
    }
  }

  private entityCtx(dt: number, localId: EntityId | null, local: ReturnType<ViewSource['local']>): EntityCtx {
    // one context object for the renderer's lifetime (mutated per frame, no per-frame closures)
    let c = this.ctx;
    if (!c) {
      c = this.ctx = {
        time: 0,
        dt: 0,
        camPos: this.camera.position,
        fovDeg: this.camera.fov,
        localId: null,
        local: null,
        squad: this.squad,
        lang: settings.get().lang,
        fx: this.fx,
        blocked: (a, b) => this.pickWorld.segmentBlocked(a, b),
        groundY: (x, z) => this.pickWorld.groundHeight(x, z),
        deckShift: this.react ? (e) => this.react?.things.deckShift(e.x, e.y, e.z) ?? 0 : undefined,
        characterDistance: this.preset.characterDistance,
        lodScale: this.preset.lodScale,
        badges: this.entities.badges,
        shadows: this.preset.shadows,
        frame: 0,
      };
    }
    c.time = this.time;
    c.dt = dt;
    c.fovDeg = this.camera.fov;
    c.camDir = this.camera.getWorldDirection(this.camDirVec);
    c.localId = localId;
    c.local = local;
    // the downed ally you revive stays solid however close the camera kneels
    const rv = local?.channel?.revive;
    c.keepVisibleId = rv !== undefined && rv !== localId ? rv : null;
    c.lang = settings.get().lang;
    c.characterDistance = this.preset.characterDistance;
    c.drawDistance = this.preset.drawDistance;
    c.lodScale = this.preset.lodScale;
    c.shadows = this.preset.shadows;
    c.frame = this.frameNo;
    // (the camera was placed by updateCamera: its frustum drives the characters' off-screen LOD)
    this.camera.updateMatrixWorld();
    this.viewProj.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    c.frustum = this.viewFrustum.setFromProjectionMatrix(this.viewProj);
    return c;
  }

  /**
   * Heroes are never distance-culled (at most 8): when a non-local hero within
   * HERO_VIEW_RANGE stands beyond the preset draw distance, the far plane is
   * stretched to include it, so the world in between still occludes it (no
   * see-through-hills on low quality) and every preset sees the same heroes.
   * Character materials clamp their fog (see scene/skyfog.ts FOG_MAX).
   */
  private updateFarPlane(localId: EntityId | null): void {
    const base = this.preset.drawDistance;
    let need = base;
    const cam = this.camera.position;
    for (const e of this.view.entities()) {
      if (e.kind !== 'hero' || e.id === localId || e.flags & VF_DEAD) continue;
      const d = Math.hypot(e.x - cam.x, e.y - cam.y, e.z - cam.z);
      if (d > need - 12 && d <= HERO_VIEW_RANGE) need = d + 12;
    }
    // quantise so the projection is not rebuilt every frame while someone walks
    const far = need > base ? Math.ceil(need / 20) * 20 : base;
    if (far !== this.farNow) {
      this.farNow = far;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  /** what the camera leads follow (one object, refilled every frame) */
  private readonly leadIn: LeadInput = { id: -1, x: 0, y: 0, z: 0, yaw: 0, airborne: false, sprinting: false, dodging: false };

  private updateCamera(dt: number, localEnt: ViewEntity | undefined, localDead: boolean, local: ReturnType<ViewSource['local']> = null): void {
    const rig = this.rig;
    const dead = localDead || (localEnt ? (localEnt.flags & VF_DEAD) !== 0 : false);
    if (dead && this.localDeadAt < 0) {
      // the moment of death: the camera pulls straight back from where you looked, over your body
      this.localDeadAt = this.time;
      rig.orbitFromBehind();
    } else if (!dead) this.localDeadAt = -1;
    if (this.freeCam) {
      rig.leads.reset();
      rig.setPose(this.freeCam.pos, this.freeCam.yaw, this.freeCam.pitch);
      rig.setZoom(1, dt);
    } else if (localEnt && !dead) {
      const yaw = (this.look.fresh ? this.look.yaw : localEnt.yaw) + this.freeLook.yaw;
      let pitch = (this.look.fresh ? this.look.pitch : localEnt.pitch) + this.freeLook.pitch;
      // the aim's eased zoom (each class's ADS time, the scope's steps); without one: the data zoom, smoothed
      const aim = this.aim;
      const zoom = aim ? aim.zoom : this.adsZoom;
      if (this.look.fp) {
        rig.mode = 'first';
        // reviving in first person: kneel beside him and look down at him (render only — the
        // channel holds your gun; the mouse pitch comes back when it ends)
        const rv = local?.channel?.revive;
        const target = rv !== undefined && rv !== localEnt.id && !local?.downed ? this.view.get(rv) : undefined;
        this.reviveLook += ((target ? 1 : 0) - this.reviveLook) * (1 - Math.exp(-dt * 7));
        const eye = this.fp.eyeHeight(localEnt, dt, !!target) + (this.react?.things.deckShift(localEnt.x, localEnt.y, localEnt.z) ?? 0);
        if (target) this.reviveTarget = { x: target.x, y: target.y, z: target.z };
        if (this.reviveLook > 0.002 && this.reviveTarget) {
          const t = this.reviveTarget;
          const want = Math.atan2(t.y + 0.35 - (localEnt.y + eye), Math.max(0.3, Math.hypot(t.x - localEnt.x, t.z - localEnt.z)));
          pitch += (Math.max(-1.2, want) - pitch) * this.reviveLook * 0.85;
        } else this.reviveTarget = null;
        rig.firstPerson(localEnt, eye, yaw, pitch);
      } else {
        this.reviveLook = 0;
        rig.mode = 'follow';
        rig.follow(this.pickWorld, localEnt, yaw, pitch, dt, false, (localEnt.flags & VF_DOWNED) !== 0, zoom);
      }
      if (aim) rig.setZoomNow(zoom);
      else rig.setZoom(zoom, dt);
      const l = this.leadIn;
      l.id = localEnt.id;
      l.x = localEnt.x;
      l.y = localEnt.y;
      l.z = localEnt.z;
      l.yaw = localEnt.yaw;
      l.airborne = (localEnt.flags & VF_AIRBORNE) !== 0;
      l.sprinting = (localEnt.flags & (VF_SPRINTING | VF_DOWNED)) === VF_SPRINTING;
      l.dodging = (localEnt.flags & VF_DODGING) !== 0;
      rig.leads.update(dt, l);
    } else {
      rig.leads.reset();
      // dead / not spawned: the death moment, then spectate a target (over the shoulder or from
      // his eye, V), else orbit
      const target = this.spectateId !== null ? this.view.get(this.spectateId) : undefined;
      if (target && !(target.flags & VF_DEAD) && this.spectateFp) {
        rig.mode = 'spectateFirst';
        const want = fpEyeOf(target);
        this.specEye = this.specEye < 0 ? want : this.specEye + (want - this.specEye) * (1 - Math.exp(-dt * 9));
        rig.firstPerson(target, this.specEye, target.yaw, target.pitch);
      } else if (target && !(target.flags & VF_DEAD)) {
        rig.mode = 'spectate';
        rig.spectate(this.pickWorld, target, target.yaw, target.pitch, dt, (target.flags & VF_DOWNED) !== 0);
      } else {
        rig.mode = 'orbit';
        if (localEnt && this.localDeadAt >= 0 && this.time - this.localDeadAt < DEATH_PULLBACK_TIME) {
          // a slow pull-back over your own body, looking down at it
          rig.orbit({ x: localEnt.x, y: localEnt.y, z: localEnt.z }, 4, 2.6, dt, 0.3, 2.4, this.pickWorld);
        } else {
          const c = localEnt ?? this.view.map.lordSpawn;
          rig.orbit({ x: c.x, y: c.y, z: c.z }, localEnt ? 9 : 60, localEnt ? 5 : 32, dt);
        }
      }
      rig.setZoom(1, dt);
    }
    this.zoomNow = rig.currentZoom;
    this.fp.active = rig.mode === 'first';
    rig.apply(dt);
  }

  /** The held skill's preview (hidden while dead, downed, spectating or in the free camera). */
  private updateSkillPreview(dt: number, localEnt: ViewEntity | undefined, local: ReturnType<ViewSource['local']>): void {
    const alive = !!localEnt && !!local && !local.dead && !local.downed && this.freeCam === null;
    const def = alive && this.skillAimSlot ? heroAbility(local!.heroId, this.skillAimSlot) ?? null : null;
    const pick = this.lastPick;
    this.skillPreview.update(dt, {
      def,
      caster: localEnt ? { x: localEnt.x, y: localEnt.y, z: localEnt.z } : null,
      yaw: this.look.fresh ? this.look.yaw : localEnt?.yaw ?? 0,
      aimPoint: pick?.aimPoint ?? null,
      target: def ? this.previewUnit(pick?.aimTargetId, localEnt) : null,
      units: def && localEnt ? this.previewUnitsNear(localEnt, previewReach(def)) : undefined,
    });
  }

  /** Units within `radius` m of the local hero (a held charge stops at the first enemy in its way). */
  private previewUnitsNear(localEnt: ViewEntity, radius: number): PreviewUnit[] {
    const out: PreviewUnit[] = [];
    for (const e of this.view.entities()) {
      if (e.id === localEnt.id || e.flags & VF_DEAD) continue;
      if (e.kind !== 'hero' && e.kind !== 'troop' && e.kind !== 'npc' && e.kind !== 'turret') continue;
      if (Math.abs(e.x - localEnt.x) > radius || Math.abs(e.z - localEnt.z) > radius) continue;
      const u = this.previewUnit(e.id, localEnt);
      if (u) out.push(u);
    }
    return out;
  }

  private previewUnit(id: EntityId | undefined, localEnt: ViewEntity | undefined): PreviewUnit | null {
    const t = id !== undefined ? this.view.get(id) : undefined;
    if (!t || !localEnt || t.flags & VF_DEAD) return null;
    const own = t.id === localEnt.id || t.owner === localEnt.id || this.squad.has(t.id);
    const gender = t.kind === 'hero' ? HERO_BY_ID[t.sub]?.gender : undefined;
    return { id: t.id, x: t.x, y: t.y, z: t.z, kind: t.kind, own, ...(gender ? { male: gender === 'male' } : {}), ...(t.owner !== undefined ? { owner: t.owner } : {}), ...(t.flags & VF_DOWNED ? { downed: true } : {}) };
  }

  /** Our own cast: its area stays on the ground for a moment (a key tap or a touch button shows it too). */
  private skillCastFlash(evs: readonly GameEvent[], localId: EntityId | null, localEnt: ViewEntity | undefined, local: ReturnType<ViewSource['local']>): void {
    if (localId === null || !localEnt || !local) return;
    for (const ev of evs) {
      if (ev.t !== 'ability' || ev.src !== localId || ev.proc) continue;
      const def = ABILITY_BY_ID[ev.ability];
      if (!def || ABILITY_HERO[ev.ability] !== local.heroId) continue;
      const pick = this.lastPick;
      this.skillPreview.castOf(def, () => ({
        def,
        caster: { x: localEnt.x, y: localEnt.y, z: localEnt.z },
        yaw: ev.dir ? Math.atan2(-ev.dir.x, -ev.dir.z) : this.look.yaw,
        aimPoint: ev.pos ?? pick?.aimPoint ?? { x: localEnt.x, y: localEnt.y, z: localEnt.z },
        target: this.previewUnit(ev.target, localEnt),
      }));
    }
  }

  /** where the downed ally you revive lies (the first-person look eases back from it after) */
  private reviveTarget: { x: number; y: number; z: number } | null = null;

  private readonly focusVec = new THREE.Vector3();
  private readonly camDirVec = new THREE.Vector3();
  private readonly viewProj = new THREE.Matrix4();
  /** hidden samples of the lazily created materials (addWarmSamples) */
  private warmSamples: THREE.Group | null = null;
  private warmDispose: { dispose(): void }[] = [];
  private readonly viewFrustum = new THREE.Frustum();
  private injected: GameEvent[] = [];

  /**
   * Debug / tests: handle these events next frame exactly like drained ones
   * (VFX + re-emitted to HUD / audio subscribers). Never used by gameplay.
   */
  injectEvents(evs: readonly GameEvent[]): void {
    if (this.disposed) return;
    for (const e of evs) this.injected.push(e);
  }

  /** Chest of the hero the camera is following (for the near-camera fade), null otherwise. */
  private cameraFocus(localEnt: ViewEntity | undefined): THREE.Vector3 | null {
    if (this.freeCam) return null;
    let e: ViewEntity | undefined;
    if (this.rig.mode === 'follow') e = localEnt;
    else if (this.rig.mode === 'spectate' && this.spectateId !== null) e = this.view.get(this.spectateId);
    // (spectating from his eye: nothing stands between the camera and him)
    if (!e) return null;
    const downed = (e.flags & VF_DOWNED) !== 0;
    return this.focusVec.set(e.x, e.y + (downed ? 0.5 : 1.3), e.z);
  }

  private shakeAt(pos: THREE.Vector3, intensity: number, radius: number): void {
    const dist = pos.distanceTo(this.camera.position);
    const falloff = Math.max(0, 1 - dist / (radius * 6 + 12));
    if (falloff > 0) this.rig.shake.add(intensity * falloff);
  }

  /** The blade key went down (mountGame hands over the input frame's actions). */
  strike(): void {
    this.bladeKey = true;
  }

  private trackLocalDamage(evs: readonly GameEvent[], localId: EntityId | null): void {
    if (localId === null) return;
    for (const ev of evs) {
      if (ev.t === 'hit' && ev.src === localId && ev.dtype === 'melee' && !ev.squad && !ev.blocked && ev.amount > 0) {
        const knock = ev.full !== undefined || evs.some((k) => (k.t === 'downed' || k.t === 'death') && k.target === ev.target);
        this.blade.landed(this.time, knock);
        this.rig.shake.add(knock ? 0.3 : 0.18);
      }
      if (ev.t === 'hit' && ev.target === localId && !ev.blocked && ev.amount > 0) {
        this.damagePulse = Math.min(1, this.damagePulse + Math.min(0.6, ev.amount / 120));
        this.rig.shake.add(Math.min(0.25, ev.amount / 300));
      }
    }
  }

  /** Your stroke, on the frame you pressed. */
  private drawStroke(ent: ViewEntity): void {
    const def = WEAPON_BY_ID[BLADE_ID];
    const view = this.entities.character(ent.id);
    view?.onMelee();
    if (this.fp.active) this.fp.onShot(BLADE_ID);
    const p = _v.set(ent.x, ent.y + 1.1, ent.z);
    this.fx.slash(p, this.look.fresh ? this.look.yaw : ent.yaw, def?.melee?.range ?? 2.2, def?.melee?.arcDeg ?? 100, this.fx.kingdomColor(ent.kingdom, 1.8));
    for (const cb of this.fireSubs) {
      try {
        cb(BLADE_ID);
      } catch (err) {
        console.error('[render] onLocalFire subscriber failed', err);
      }
    }
  }

  /**
   * Instant local muzzle flash + tracer (+ onLocalFire for audio) for the
   * shots the host is about to fire — see LocalFirePredictor for the gating.
   */
  private localFire(dt: number, ent: ViewEntity | undefined, local: ReturnType<ViewSource['local']>): void {
    const held = this.look.fire;
    const w = local ? local.weapons[local.activeSlot] : null;
    const gate = this.fireGate;
    gate.canShoot = false;
    gate.reloading = false;
    gate.noReload = false;
    // sprint-to-fire (sim/handling.ts raiseFromSprint, the host's own rule): fire or ADS out of a sprint raises the gun first
    gate.sprinting = !!ent && (ent.flags & VF_SPRINTING) !== 0;
    gate.ads = this.look.ads;
    gate.sprintAds = !!local?.moveMods?.sprintAds;
    if (ent && local && !local.dead && !local.downed && !(ent.flags & (VF_DEAD | VF_DOWNED | VF_STUNNED | VF_DANCING))) {
      gate.canShoot = true;
      for (const st of local.statuses) {
        if (st.remaining <= 0) continue;
        if (st.id === 'disarm' || st.id === 'stun' || st.id === 'dance') gate.canShoot = false;
        else if (st.id === 'noReload') gate.noReload = true;
      }
      gate.reloading = local.reloading > 0;
    }
    let weapon: { id: string; slot: number; mag: number } | null = null;
    if (w && local) {
      weapon = this.fireWeapon;
      weapon.id = w.id;
      weapon.slot = local.activeSlot;
      weapon.mag = w.mag;
    }
    const def = w ? WEAPON_BY_ID[w.id] : undefined;
    const key = this.bladeKey;
    this.bladeKey = false;
    this.bladeReady = false;
    if (ent && local) {
      const empty = !!w && !!def && !def.melee && def.magSize > 0 && w.mag - this.firePredictor.outstanding(w.id) <= 0;
      let auto = false;
      if (empty && gate.canShoot) {
        this.bladeSquad.clear();
        for (const m of local.squad) this.bladeSquad.add(m.id);
        auto = bladeTarget(ent, this.look.fresh ? this.look.yaw : ent.yaw, this.view.entities(), this.bladeSquad);
        this.bladeReady = auto;
        auto &&= held;
      }
      if (this.blade.update(this.time, auto, key, gate.canShoot)) this.drawStroke(ent);
    }
    const shots = this.firePredictor.update(this.time, dt, held, weapon, def, gate);
    if (shots <= 0 || !ent || !w) return;
    const view = this.entities.character(ent.id);
    const cls = shotClass(w.id);
    const aim = this.pick().aimPoint;
    const muzzle = _v2;
    // first person: from the viewmodel's barrel as it appears on screen
    if (!this.fp.muzzleWorld(muzzle) && (!view || !view.muzzleWorld(muzzle))) muzzle.set(ent.x, ent.y + 1.4, ent.z);
    const d = dirFromYawPitch(this.look.fresh ? this.look.yaw : ent.yaw, this.look.fresh ? this.look.pitch : ent.pitch);
    _dir.set(d.x, d.y, d.z);
    for (let s = 0; s < shots; s++) {
      this.fx.muzzleFlash(muzzle, _dir, cls, s === 0);
      if (!def?.projectile && !def?.melee) {
        const pellets = Math.min(4, def?.pellets ?? 1);
        for (let i = 0; i < pellets; i++) {
          const spread = pellets > 1 ? 0.6 : 0;
          _v.set(aim.x + (Math.random() - 0.5) * spread, aim.y + (Math.random() - 0.5) * spread, aim.z + (Math.random() - 0.5) * spread);
          this.fx.tracer(muzzle, _v, cls);
        }
      }
      view?.onShot();
      if (this.fp.active) this.fp.onShot(w.id);
      // the view's climb is the aim's recoil (game/aimFeel.ts onShot — the shots follow it); this is
      // only a cosmetic punch on top, never more than COSMETIC_KICK_MAX_DEG: the camera must not leave
      // the aim (the viewmodel and the scope's jolt carry the feel). First person: less still — unless
      // a scope hides the weapon
      const scopedNow = !!this.aim?.scoped;
      const kick = Math.min(COSMETIC_KICK_MAX_DEG, def?.recoil ?? 1) * (Math.PI / 180) * (this.fp.active && !scopedNow ? 0.4 : 1);
      this.rig.shake.kick(kick * 0.6, (Math.random() - 0.5) * kick * 0.3);
      for (const cb of this.fireSubs) {
        try {
          cb(w.id);
        } catch (err) {
          console.error('[render] onLocalFire subscriber failed', err);
        }
      }
    }
  }
}

/** Cap of the camera's cosmetic punch per shot (degrees): the aim itself is the recoil (game/aimFeel.ts). */
export const COSMETIC_KICK_MAX_DEG = 0.1;

/**
 * When the current frame started: its requestAnimationFrame time (document.timeline
 * during a rAF callback) — so the input sampling and the sim update the game loop runs
 * before frame() are counted too — or now, outside an animation frame.
 */
function frameStartTime(): number {
  const now = performance.now();
  const tl = typeof document !== 'undefined' ? (document.timeline?.currentTime as number | null | undefined) : null;
  return typeof tl === 'number' && tl <= now && now - tl < 250 ? tl : now;
}
