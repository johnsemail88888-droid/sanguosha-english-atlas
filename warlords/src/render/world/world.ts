// Static world assembly: every MapProp is built procedurally and merged per
// 64 m chunk and per material (opaque / double-sided cloth), so the whole map
// is a few dozen draw calls; the small unlit glow bits (lanterns, embers) are
// one mesh for the whole map. Vegetation + rocks are instanced; banner cloths
// are one waving mesh; brazier flames one instanced mesh.
import * as THREE from 'three';
import type { MapData, MapProp, PropType } from '../../core/map';
import { GeoBuilder, trs, withBuildDetail } from '../core/geo';
import { glowMaterial, worldMaterial, worldMaterialDouble, worldMaterialLite, worldMaterialLiteDouble } from '../core/materials';
import { bindStructureSet, structureMaterial, structureMaterialDouble } from '../core/structureMaterial';
import { requestStructSet, withWorldArtListing, worldArtPossible } from '../core/worldArt';
import { assetListSync } from '../../game/assets';
import { PropCuller, buildPropModels, fullyReplacedTypes, glbPropKind, propModelPath, type GlbPropType, type PropModelSet } from './propModels';
import { FARM_TEX, buildFarmArt, loadFarmTexture, type FarmArt } from './farmFields';
import { buildGateTower, buildHouse, buildPalace, buildPavilion, buildWall, buildWatchtower } from './buildings';
import {
  buildBannerPole,
  buildBarricade,
  buildBrazierStand,
  buildBridge,
  buildCrateStack,
  buildDock,
  buildFarmField,
  buildRuin,
  buildShip,
  buildStairs,
  buildStatue,
  buildTent,
} from './structures';
import { buildNature, natureStyle } from './nature';
import { buildBanners } from './banners';
import { rimBoundary } from '../scene/rimShape';
import type { FireSource } from './fires';
import { makePropCtx, type PropCtx } from './propkit';
import { bakePropAo, solidBoxes, type SolidBox } from './aoScene';
import { CamOccluderSink, type BoxCollider } from '../camera/camOccluders';

const CHUNK = 64;

type Builder = (c: PropCtx) => void;
const BUILDERS: Partial<Record<PropType, Builder>> = {
  wall: buildWall,
  gateTower: buildGateTower,
  palace: buildPalace,
  house: buildHouse,
  pavilion: buildPavilion,
  watchtower: buildWatchtower,
  tent: buildTent,
  barricade: buildBarricade,
  crateStack: buildCrateStack,
  bridge: buildBridge,
  dock: buildDock,
  ship: buildShip,
  statue: buildStatue,
  ruin: buildRuin,
  farmField: buildFarmField,
  stairs: buildStairs,
  brazier: buildBrazierStand,
  banner: buildBannerPole,
};

interface Chunk {
  opaque: GeoBuilder;
  cloth: GeoBuilder;
  glow: GeoBuilder;
}

export interface WorldStats {
  props: number;
  chunks: number;
  instanced: number;
  triangles: number;
  failed: number;
}

export interface WorldBuild {
  group: THREE.Group;
  fires: FireSource[];
  stats: WorldStats;
  /** Resolves once the AI-art prop models (if any) have been swapped in or given up on. */
  artReady: Promise<void>;
  /** camera-only occluder boxes (roof shells, under dock decks) — see camera/camOccluders.ts */
  cameraOccluders: BoxCollider[];
  /**
   * Textured buildings on / off (the quality tier's worldArt): the merged
   * chunks switch between the structure-texture material (once the textures
   * are known) and the plain vertex-colour one. Prop models / farm art are
   * decided once, by buildWorld's `art` option.
   */
  setTextured(on: boolean): void;
  /** The tier's draw distance (m): instanced props / vegetation deeper in the view are not drawn. */
  setDrawDistance(d: number): void;
  /** The tier's LOD distance scale: instanced props / vegetation switch to their far models this much further out. */
  setLodScale(s: number): void;
  /**
   * Diffuse-only (Lambert) materials on the untextured chunks and the
   * vegetation (the 极速 tier's 'basic' shading), swapped in place.
   */
  setLite(on: boolean): void;
  dispose(): void;
}

export interface WorldBuildOptions {
  /**
   * AI-art prop models and farm-field art for this match (default true; still
   * only when the page can show world art at all). false: the procedural props
   * (the 极速 tier's cheap world).
   */
  art?: boolean;
  /** 'low': the coarser procedural props (core/geo.ts withBuildDetail; the 极速 tier). Default 'full'. */
  detail?: 'low' | 'full';
}

/** What replaces a group of procedural props in AI-art mode: a prop model, or the textured farm fields. */
type SwapKey = GlbPropType | 'farm';

/**
 * Could this prop be replaced by a prop model (or the farm-field art)? Props
 * that may be are built into per-kind "swap" meshes (hidden once the art is in)
 * instead of the merged chunks — only when the listing has the file, or is not
 * known yet.
 */
function swappable(p: MapProp, files: ReadonlySet<string> | null, art = true): SwapKey | null {
  if (!art) return null;
  if (p.type === 'farmField') {
    if (!worldArtPossible()) return null;
    return files === null || files.has(FARM_TEX) ? 'farm' : null;
  }
  const k = glbPropKind(p);
  if (!k || p.type === 'tree' || p.type === 'pine' || p.type === 'bamboo' || p.type === 'rock') return null; // nature: separate instanced meshes already
  if (!worldArtPossible()) return null; // single-file build, tests, user switch: plain chunks
  if (files === null) return k; // listing not loaded yet: keep the option open
  return files.has(propModelPath(k)) ? k : null;
}

/** Build a single prop into fresh builders (used by the dev harness / tests). */
export function buildPropGeometry(
  p: MapProp,
  map: MapData,
  occ: CamOccluderSink | null = null,
): { opaque: THREE.BufferGeometry; cloth: THREE.BufferGeometry; glow: THREE.BufferGeometry } | null {
  const fn = BUILDERS[p.type];
  if (!fn) return null;
  const opaque = new GeoBuilder({ extraName: 'aSurf' });
  const cloth = new GeoBuilder({ extraName: 'aSurf' }); // roof shells (roofExtras) carry roof-tile surfaces
  const glow = new GeoBuilder();
  const m = trs(p.x, p.y, p.z, 0, p.rot, 0);
  opaque.push(m);
  cloth.push(m);
  glow.push(m);
  const ctx = makePropCtx(opaque, cloth, glow, p, map, occ);
  fn(ctx);
  bakePropAo(ctx, 0, 0, solidBoxes(map));
  return { opaque: opaque.build(), cloth: cloth.build(), glow: glow.build() };
}

export function buildWorld(map: MapData, opts: WorldBuildOptions = {}): WorldBuild {
  const art = opts.art !== false;
  const group = new THREE.Group();
  group.name = 'world';
  // props by the mesh they end up in (chunk key / swap key, in order of first appearance)
  const chunks = new Map<string, MapProp[]>();
  const swaps = new Map<SwapKey, MapProp[]>();
  const half = map.size / 2;
  const fires: FireSource[] = [];
  const occ = new CamOccluderSink();
  let failed = 0;
  let built = 0;
  const listing = assetListSync();
  // the cloth builder takes the double-sided roof shells too (propkit roofExtras),
  // so it carries the surface channel like the opaque one
  // lanterns / embers of every chunk: a few hundred triangles, one draw for the map
  const glowAll = new GeoBuilder();
  for (const p of map.props) {
    if (p.type === 'brazier') fires.push({ pos: new THREE.Vector3(p.x, p.y + p.sy + 0.05, p.z), size: Math.max(0.6, p.sx * 0.9) });
    if (natureStyle(p) || !BUILDERS[p.type]) continue;
    const sk = swappable(p, listing, art);
    if (sk) {
      const l = swaps.get(sk);
      if (l) l.push(p);
      else swaps.set(sk, [p]);
    } else {
      const key = `${Math.floor((p.x + half) / CHUNK)},${Math.floor((p.z + half) / CHUNK)}`;
      const l = chunks.get(key);
      if (l) l.push(p);
      else chunks.set(key, [p]);
    }
  }
  // one pair of builders serves chunk after chunk (each mesh copies its slice out),
  // with the solid boxes the baked occlusion sees of the neighbours; dropped below
  let scratch: { opaque: GeoBuilder; cloth: GeoBuilder; solids: SolidBox[] } | null = {
    opaque: new GeoBuilder({ extraName: 'aSurf', capacity: 32768 }),
    cloth: new GeoBuilder({ extraName: 'aSurf', capacity: 16384 }),
    solids: solidBoxes(map),
  };
  const buildProps = (list: readonly MapProp[], glow: GeoBuilder, shade = true): Chunk => {
    const { opaque, cloth, solids } = scratch as NonNullable<typeof scratch>;
    const ch: Chunk = { opaque: opaque.reset(), cloth: cloth.reset(), glow };
    // (极速: the coarser props — core/geo.ts withBuildDetail)
    withBuildDetail(opts.detail === 'low', () => {
      for (const p of list) {
        const m = trs(p.x, p.y, p.z, 0, p.rot, 0);
        ch.opaque.push(m);
        ch.cloth.push(m);
        ch.glow.push(m);
        ch.opaque.extra = 0; // every prop starts plain; builders pick their surfaces
        ch.cloth.extra = 0;
        const o0 = ch.opaque.vertexCount;
        const c0 = ch.cloth.vertexCount;
        try {
          const ctx = makePropCtx(ch.opaque, ch.cloth, ch.glow, p, map, occ);
          (BUILDERS[p.type] as Builder)(ctx);
          if (shade) bakePropAo(ctx, o0, c0, solids);
          built++;
        } catch (err) {
          failed++;
          if (failed <= 3) console.warn('[render] prop build failed', p.type, err);
        } finally {
          ch.opaque.pop();
          ch.cloth.pop();
          ch.glow.pop();
        }
      }
    });
    return ch;
  };
  let triangles = 0;
  const geos: THREE.BufferGeometry[] = [];
  const opaqueMeshes: THREE.Mesh[] = [];
  const clothMeshes: THREE.Mesh[] = [];
  const swapMeshes = new Map<SwapKey, THREE.Mesh[]>();
  const buildChunk = (key: string, ch: Chunk, into: THREE.Mesh[] | null): void => {
    const add = (gb: GeoBuilder, mat: THREE.Material, kind: string, shadows: boolean): void => {
      if (gb.isEmpty()) return;
      const g = gb.build();
      geos.push(g);
      triangles += g.getAttribute('position').count / 3;
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = `chunk_${key}_${kind}`;
      mesh.castShadow = shadows;
      mesh.receiveShadow = kind !== 'glow';
      mesh.matrixAutoUpdate = false;
      if (kind === 'opaque') opaqueMeshes.push(mesh);
      else if (kind === 'cloth') clothMeshes.push(mesh);
      into?.push(mesh);
      group.add(mesh);
    };
    add(ch.opaque, worldMaterial(), 'opaque', true);
    add(ch.cloth, worldMaterialDouble(), 'cloth', true);
    if (ch.glow !== glowAll) add(ch.glow, glowMaterial(), 'glow', false);
  };
  for (const [key, props] of chunks) buildChunk(key, buildProps(props, glowAll), null);
  if (!glowAll.isEmpty()) {
    const g = glowAll.build();
    geos.push(g);
    triangles += g.getAttribute('position').count / 3;
    const mesh = new THREE.Mesh(g, glowMaterial());
    mesh.name = 'chunk_all_glow';
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
  }
  for (const [k, props] of swaps) {
    const list: THREE.Mesh[] = [];
    // (a swap keeps its own glow: it is retired with the stand-ins — which is
    // also why they are not worth baking)
    buildChunk(`swap_${k}`, buildProps(props, new GeoBuilder(), false), list);
    swapMeshes.set(k, list);
  }
  // (dispose() below shares this scope — anything left here lives as long as it)
  scratch = null;
  const chunkCount = chunks.size;
  chunks.clear();
  swaps.clear();
  const nature = buildNature(map.props, { painted: art, waterLevel: map.waterLevel, rim: rimBoundary(map) });
  group.add(nature.group);
  const banners = buildBanners(map.props);
  if (banners.mesh) group.add(banners.mesh);
  // AI-art structure textures: swap the merged chunks to the textured variant
  // as soon as the listing is known (before the shader warm-up)
  let disposed = false;
  let structSet = false;
  let textured = art;
  let lite = false;
  const applyStructMaterials = (): void => {
    const on = structSet && textured;
    const m = on ? structureMaterial() : lite ? worldMaterialLite() : worldMaterial();
    for (const mesh of opaqueMeshes) mesh.material = m;
    // double-sided cloth chunks hold the roof shells: textured tiles, still no culled faces
    const md = on ? structureMaterialDouble() : lite ? worldMaterialLiteDouble() : worldMaterialDouble();
    for (const mesh of clothMeshes) mesh.material = md;
  };
  requestStructSet((set) => {
    if (disposed) return;
    bindStructureSet(set);
    structSet = true;
    if (textured) applyStructMaterials();
  });
  // AI-art prop models / farm fields: build them, then retire the procedural stand-ins
  const stats: WorldStats = { props: built, chunks: chunkCount, instanced: nature.count, triangles: Math.round(triangles), failed };
  const retire = (k: SwapKey): void => {
    for (const mesh of swapMeshes.get(k) ?? []) {
      group.remove(mesh);
      mesh.geometry.dispose();
      const gi = geos.indexOf(mesh.geometry);
      if (gi >= 0) geos.splice(gi, 1);
      const oi = opaqueMeshes.indexOf(mesh);
      if (oi >= 0) opaqueMeshes.splice(oi, 1);
      const ci = clothMeshes.indexOf(mesh);
      if (ci >= 0) clothMeshes.splice(ci, 1);
    }
    swapMeshes.delete(k);
  };
  let models: PropModelSet | null = null;
  let drawDistance = Infinity;
  let lodScale = 1;
  let farm: FarmArt | null = null;
  let settle: () => void = () => undefined;
  const artReady = new Promise<void>((res) => (settle = res));
  const artOn = art && withWorldArtListing((files) => {
    const propsDone = buildPropModels(map.props, map.size, files, () => disposed)
      .then((set) => {
        if (!set || disposed) {
          set?.dispose();
          return;
        }
        models = set;
        (set.group as PropCuller).maxDistance = drawDistance;
        (set.group as PropCuller).lodScale = lodScale;
        group.add(set.group);
        nature.removeTypes(fullyReplacedTypes(set.kinds));
        for (const k of set.kinds) retire(k);
        stats.instanced = nature.count + set.instances;
      })
      .catch((err) => console.warn('[render] prop models failed', err));
    const farmDone = (files.has(FARM_TEX) && swapMeshes.has('farm') ? loadFarmTexture() : Promise.resolve(null))
      .then((tex) => {
        if (!tex) return;
        const art = disposed ? null : buildFarmArt(map, tex);
        if (!art) {
          tex.dispose();
          return;
        }
        farm = art;
        group.add(art.mesh);
        retire('farm');
      })
      .catch((err) => console.warn('[render] farm fields failed', err));
    void Promise.all([propsDone, farmDone]).finally(() => settle());
  });
  if (!artOn) settle();
  return {
    group,
    fires,
    stats,
    artReady,
    cameraOccluders: occ.boxes,
    setTextured(on: boolean): void {
      if (on === textured || disposed) return;
      textured = on;
      if (structSet) applyStructMaterials();
    },
    setLite(on: boolean): void {
      if (on === lite || disposed) return;
      lite = on;
      applyStructMaterials();
      nature.setLite(on);
    },
    setDrawDistance(d: number): void {
      drawDistance = d;
      nature.group.maxDistance = d;
      if (models) (models.group as PropCuller).maxDistance = d;
    },
    setLodScale(v: number): void {
      lodScale = v;
      nature.group.lodScale = v;
      if (models) (models.group as PropCuller).lodScale = v;
    },
    dispose(): void {
      disposed = true;
      for (const g of geos) g.dispose();
      // nothing of the match may stay reachable through this closure (a leaked
      // reference to the WorldBuild must not pin megabytes of vertex arrays)
      geos.length = 0;
      nature.dispose();
      banners.dispose();
      (models as PropModelSet | null)?.dispose();
      models = null;
      (farm as FarmArt | null)?.dispose();
      farm = null;
      opaqueMeshes.length = 0;
      clothMeshes.length = 0;
      swapMeshes.clear();
      group.clear();
      settle();
    },
  };
}
