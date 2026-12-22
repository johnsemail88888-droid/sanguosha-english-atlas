// What burns, how fast and how far — the numbers behind docs/REACTIONS.md. No code reads a material's
// name to decide what happens: everything follows from these few properties.
import type { GroundMaterial, MapProp, Material, PropType, ThingType } from '../../core/map';

export interface MaterialDef {
  /** heat needed to catch fire (a neighbour's blaze gives ~1 per second, a direct flame ~4); Infinity: never */
  ignite: number;
  /** seconds it burns */
  fuel: number;
  /** heat it gives its neighbours per second while it burns */
  heat: number;
  /** how much of the fire's reach one step through it costs (1 = the 25 m rule) */
  cost: number;
  /** damage per second to anybody standing in it */
  dps: number;
  /** puffs of smoke it makes when it burns (0..1), and when it is wet and touched by fire */
  smoke: number;
  /** lightning runs along it */
  conducts?: boolean;
}

export const MATERIALS: Record<Material, MaterialDef> = {
  grass: { ignite: 1.6, fuel: 4, heat: 0.75, cost: 1.8, dps: 16, smoke: 0.2 },
  dryGrass: { ignite: 0.55, fuel: 5, heat: 0.5, cost: 1, dps: 20, smoke: 0.2 },
  reed: { ignite: 0.6, fuel: 8, heat: 0.9, cost: 0.45, dps: 22, smoke: 0.6 },
  crop: { ignite: 0.6, fuel: 6, heat: 0.55, cost: 1, dps: 20, smoke: 0.3 },
  straw: { ignite: 0.35, fuel: 10, heat: 1.7, cost: 0.8, dps: 26, smoke: 0.5 },
  wood: { ignite: 2.4, fuel: 25, heat: 1.2, cost: 0.9, dps: 24, smoke: 0.35 },
  bamboo: { ignite: 1.3, fuel: 12, heat: 1.2, cost: 0.9, dps: 22, smoke: 0.3 },
  cloth: { ignite: 0.5, fuel: 6, heat: 1, cost: 0.9, dps: 18, smoke: 0.15 },
  rope: { ignite: 0.5, fuel: 3, heat: 0.5, cost: 1.2, dps: 0, smoke: 0.05 },
  iron: { ignite: Infinity, fuel: 0, heat: 0, cost: 1, dps: 0, smoke: 0, conducts: true },
  stone: { ignite: Infinity, fuel: 0, heat: 0, cost: 1, dps: 0, smoke: 0 },
};

/** A fire dies out this far (m) from where it started, straight down a 6 m/s wind through dry grass. */
export const FIRE_REACH = 25;
/** seconds between "it is about to burn" (smoke, curling grass) and the first damage */
export const KINDLE_TIME = 0.6;
/** patches of ground burning at once, everywhere (a phone draws them all) */
export const MAX_BLAZES = 48;
/** smoke and steam clouds at once */
export const MAX_CLOUDS = 12;

/** after water: seconds a person / a patch of ground stays wet */
export const WET_TIME = 12;
export const WET_GROUND_TIME = 15;
/** share of fire damage a wet body takes; a wet body does not catch fire */
export const WET_FIRE_MUL = 0.5;
/** 还你的箭: rounds one pull lends you, and what they do to the hero they belonged to */
export const LENT_ROUNDS = 30;
export const LENT_MUL = 1.15;
/** wind the numbers here are made for (m/s) */
export const WIND_REF = 6;

/** How fast (× heat) and how far (× metres of reach) fire goes against `along` = cos(angle to the wind). */
export function windFactors(along: number, speed: number): { heat: number; cost: number } {
  const k = Math.min(1.5, Math.max(0, speed) / WIND_REF);
  const down = 2.5 - 1.5 * Math.min(1, k);
  const side = 2.5 + 0.3 * k;
  const up = 2.5 + 2.5 * k;
  return {
    heat: Math.max(0.15, 1 + k * along * (along > 0 ? 0.5 : 0.65)),
    cost: along > 0 ? side + (down - side) * along : side + (up - side) * -along,
  };
}

export const GROUND_MATERIAL: Record<GroundMaterial, Material | null> = {
  none: null,
  grass: 'grass',
  dryGrass: 'dryGrass',
  reed: 'reed',
  crop: 'crop',
  straw: 'straw',
  wood: 'wood',
};

export const PROP_MATERIAL: Record<PropType, Material> = {
  wall: 'stone', gateTower: 'stone', palace: 'stone', house: 'stone', pavilion: 'wood', watchtower: 'wood', tent: 'cloth', barricade: 'wood',
  crateStack: 'wood', rock: 'stone', tree: 'wood', pine: 'wood', bamboo: 'bamboo', bridge: 'wood', dock: 'wood', ship: 'wood', statue: 'stone',
  banner: 'cloth', brazier: 'iron', ruin: 'stone', farmField: 'crop', stairs: 'stone',
};
export const propMaterial = (p: MapProp): Material => p.mat ?? PROP_MATERIAL[p.type];

export interface ThingDef {
  mat: Material;
  /** burns this many seconds / hurts whoever stands on it this much, instead of its material's */
  fuel?: number;
  dps?: number;
  nameZh: string;
  nameEn: string;
  /** damage it takes before it breaks (Infinity: only fire / the rules break it) */
  hp: number;
  /** F does something: seconds to hold (0 = at once) */
  use?: number;
  useZh?: string;
  useEn?: string;
  /** keeps the arrows and bullets shot into it, up to this many rounds */
  keeps?: number;
}

export const THINGS: Record<ThingType, ThingDef> = {
  boat: { mat: 'wood', fuel: 12, dps: 12, nameZh: '战船', nameEn: 'War boat', hp: Infinity },
  strawBoat: { mat: 'straw', fuel: 10, dps: 12, nameZh: '草船', nameEn: 'Straw boat', hp: Infinity, keeps: 160, use: 0.8, useZh: '拔箭', useEn: 'Pull the arrows' },
  strawMan: { mat: 'straw', nameZh: '稻草人', nameEn: 'Straw man', hp: 400, keeps: 60, use: 0.8, useZh: '拔箭', useEn: 'Pull the arrows' },
  hay: { mat: 'straw', nameZh: '草垛', nameEn: 'Hay', hp: Infinity, keeps: 60, use: 0.8, useZh: '拔箭', useEn: 'Pull the arrows' },
  lantern: { mat: 'cloth', nameZh: '灯笼', nameEn: 'Lantern', hp: 1 },
  brazier: { mat: 'iron', nameZh: '火盆', nameEn: 'Fire basin', hp: 40 },
  waterJar: { mat: 'stone', nameZh: '水缸', nameEn: 'Water jar', hp: 30 },
  oilJar: { mat: 'stone', nameZh: '油坛', nameEn: 'Oil jar', hp: 30 },
  crate: { mat: 'wood', nameZh: '木箱', nameEn: 'Crates', hp: 250 },
  tent: { mat: 'cloth', nameZh: '营帐', nameEn: 'Tent', hp: Infinity },
  banner: { mat: 'cloth', nameZh: '军旗', nameEn: 'Banner', hp: Infinity },
  ropeBridge: { mat: 'wood', fuel: 8, dps: 12, nameZh: '索桥', nameEn: 'Rope bridge', hp: 750 },
  gong: { mat: 'iron', nameZh: '铜锣', nameEn: 'Gong', hp: Infinity, use: 0, useZh: '敲锣', useEn: 'Strike' },
  altar: { mat: 'stone', nameZh: '祭坛', nameEn: 'Altar', hp: Infinity, use: 2, useZh: '擂鼓借东风', useEn: 'Drum for the east wind' },
  qin: { mat: 'wood', nameZh: '琴', nameEn: 'Qin', hp: 60, use: 0.5, useZh: '抚琴', useEn: 'Play' },
  gate: { mat: 'wood', nameZh: '城门', nameEn: 'Gate', hp: Infinity, use: 0.4, useZh: '开关城门', useEn: 'Open / close' },
  chain: { mat: 'iron', nameZh: '铁索', nameEn: 'Chain', hp: 150 },
  dam: { mat: 'wood', nameZh: '堤坝', nameEn: 'Dam', hp: 800 },
};
