// 演武场: a 120 m patch of river bank where every reaction can be tried (tests, the dev view, clips). Not a
// map players get: the real 赤壁 comes from the map generator. North = -Z. A river runs west–east at z ≈ 14.
//
//   north bank   dry grass field with hay, tents, straw men, a lantern over the grass in the west; an altar on a
//                mound in the east, a sprint away from the last boat
//   river        1.1 m deep; five war boats chained in a row, a lantern over every deck, a straw boat; reeds
//                along both banks, and out to the first boat
//   south bank   packed earth, crates, jars, a gong, a lantern over hay; a rope bridge joins the banks in the east
//
// The wind blows across the field to the river and down the row of boats (toward +x, +z), so one shot at the
// lantern in the field (lantern-1) or over the first boat (lamp-1) burns all five; at the last boat, only that.
import type { MapData, MapProp, MapThing } from '../../core/map';
import { terrainHeight } from '../../core/map';
import { propColliders } from '../map/props';
import { dsin } from '../map/noise';
import { addThings, makeGround } from './things';

export { PLAYGROUND_SEED } from '../../core/map';
export const PLAY_SIZE = 120;
export const PLAY_WATER = 0;
export const RIVER_Z = 14;
export const RIVER_HALF = 13;

/** 祭坛 on its mound; and the boats, upwind to downwind */
export const ALTAR = { x: 33, z: -12 };
export const BOATS = [-24, -11, 2, 15, 28];
/** where a deck's lantern hangs, from the boat's middle */
const LAMP = { x: -4.4, z: 1.5 };
/** one of them lies the other way round */
const TURNED = (i: number): boolean => i === 3;
/** toward (0.77, 0.64) */
const WIND_YAW = Math.PI + 0.88;

const bank = (x: number): number => RIVER_Z + 2.2 * dsin(x * 0.07);
/** metres from the river's middle line, 1 = the water's edge */
const across = (x: number, z: number): number => Math.abs(z - bank(x)) / RIVER_HALF;

function height(x: number, z: number): number {
  const d = across(x, z);
  const bed = -1.1;
  const land = 1.1 + 0.35 * dsin(x * 0.11 + 1) * dsin(z * 0.09);
  const t = Math.max(0, Math.min(1, (d - 0.86) / 0.34));
  let h = bed + (land - bed) * t * t * (3 - 2 * t);
  // the altar's mound
  const m = Math.sqrt((x - ALTAR.x) * (x - ALTAR.x) + (z - ALTAR.z) * (z - ALTAR.z));
  if (m < 14) h += 2.4 * Math.max(0, 1 - (m / 14) * (m / 14));
  return h;
}

export function playground(): MapData {
  const res = 60;
  const n = res + 1;
  const heights = new Float32Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) heights[r * n + c] = height(-PLAY_SIZE / 2 + c * 2, -PLAY_SIZE / 2 + r * 2);
  const map: MapData = {
    seed: 1, nameZh: '演武场', nameEn: 'Proving Ground', size: PLAY_SIZE, res, heights, waterLevel: PLAY_WATER, props: [], colliders: [],
    lordSpawn: { x: 0, y: 0, z: 46 }, spawns: [], lootSpots: [], crateSpots: [], camps: [], regions: [], wind: { yaw: WIND_YAW, speed: 6 }, renews: 45,
  };
  const g = (x: number, z: number): number => terrainHeight(map, x, z);
  map.lordSpawn.y = g(0, 46);
  map.spawns = Array.from({ length: 8 }, (_, i) => ({ x: -42 + i * 12, y: g(-42 + i * 12, 40), z: 40 }));
  map.ground = makeGround(PLAY_SIZE, (x, z) => {
    const d = across(x, z);
    if (d > 0.88 && d < 1.22) return Math.abs(x) < 6 && z > bank(x) ? 'none' : 'reed';
    // the reeds grow out to the first boat
    if (z < 11.4 && z > bank(x) - RIVER_HALF && Math.abs(x - BOATS[0]) < 7) return 'reed';
    if (z > bank(x)) return 'none';
    // a path of bare earth splits the field: a fire break
    if (Math.abs(x - 22) < 3.5) return 'none';
    if (Math.sqrt((x - ALTAR.x) * (x - ALTAR.x) + (z - ALTAR.z) * (z - ALTAR.z)) < 9) return 'none';
    return x > 22 ? 'grass' : 'dryGrass';
  });
  const t = (id: string, type: MapThing['type'], x: number, z: number, s: [number, number, number], o: Partial<MapThing> = {}): MapThing => ({ id, type, x, y: g(x, z), z, rot: 0, sx: s[0], sy: s[1], sz: s[2], ...o });
  const boats = BOATS.map((x, i) => t(`boat-${i + 1}`, 'boat', x, RIVER_Z, [12, 2.2, 5.2], { y: 1.15, rot: TURNED(i) ? Math.PI : 0, links: i < 4 ? [`boat-${i + 2}`] : [] }));
  addThings(map, [
    ...boats,
    ...BOATS.map((x, i) => t(`lamp-${i + 1}`, 'lantern', x + LAMP.x * (TURNED(i) ? -1 : 1), RIVER_Z + LAMP.z * (TURNED(i) ? -1 : 1), [0.6, 0.8, 0.6], { y: 1.15 + 2.4 })),
    t('straw-boat', 'strawBoat', -38.5, RIVER_Z + 1, [10, 2.2, 4.4], { y: 1.05 }),
    t('hay-1', 'hay', -14, -18, [2.6, 1.7, 2.2]),
    t('hay-2', 'hay', 4, -26, [2.6, 1.7, 2.2], { rot: 0.5 }),
    t('hay-3', 'hay', -26, -8, [2.6, 1.7, 2.2], { rot: 1.1 }),
    t('tent-1', 'tent', 9, -14, [5, 3.4, 4]),
    t('straw-1', 'strawMan', -8, -34, [0.8, 1.9, 0.6]),
    t('straw-2', 'strawMan', -2, -38, [0.8, 1.9, 0.6]),
    t('straw-3', 'strawMan', 6, -36, [0.8, 1.9, 0.6]),
    t('lantern-1', 'lantern', -39, -15, [0.6, 0.8, 0.6], { y: g(-39, -15) + 3 }),
    t('hay-4', 'hay', 3, 34, [2.6, 1.7, 2.2], { rot: 0.3 }),
    t('lantern-2', 'lantern', 3, 34, [0.6, 0.8, 0.6], { y: g(3, 34) + 3 }),
    t('brazier-1', 'brazier', -6, 33, [1.1, 1.2, 1.1]),
    t('banner-1', 'banner', -30, -30, [1.8, 6, 0.2], { color: '#b03a2e' }),
    t('banner-2', 'banner', 14, 36, [1.8, 6, 0.2], { color: '#2e6fb0' }),
    t('altar', 'altar', ALTAR.x, ALTAR.z, [4, 0.9, 4], { toward: Math.PI }),
    t('water-1', 'waterJar', -11, 34, [1.1, 1.2, 1.1]),
    t('water-2', 'waterJar', -20, -14, [1.1, 1.2, 1.1]),
    t('oil-1', 'oilJar', 7, -20, [0.8, 0.9, 0.8]),
    t('oil-2', 'oilJar', -12, 38, [0.8, 0.9, 0.8]),
    t('crate-1', 'crate', 18, 38, [2.4, 1.8, 2.4]),
    t('gong', 'gong', 24, 36, [1.6, 2, 0.5]),
    t('bridge', 'ropeBridge', 45, RIVER_Z, [34, 2.6, 2.6], { y: 1.5, rot: Math.PI / 2 }),
  ]);
  const p = (type: MapProp['type'], x: number, z: number, sx: number, sy: number, sz: number, rot = 0, variant = 0): MapProp => ({ type, x, y: g(x, z), z, rot, sx, sy, sz, variant });
  const props: MapProp[] = [
    p('bamboo', 40, -24, 4, 9, 4), p('bamboo', 45, -29, 4, 9, 4), p('bamboo', 37, -31, 4, 9, 4), p('bamboo', 48, -22, 4, 9, 4),
    p('tree', 30, -44, 7, 9, 7), p('tree', -50, -20, 7, 9, 7), p('pine', -46, -48, 5, 11, 5), p('pine', 12, -50, 5, 11, 5), p('pine', -52, 44, 5, 11, 5),
    p('rock', -48, 36, 4, 2.4, 3.4, 0.6), p('rock', 34, 44, 4.4, 2.6, 3.6, 1.2), p('rock', 10, -44, 3.2, 1.8, 3, 0.2), p('house', -30, 46, 8, 6, 6, Math.PI),
  ];
  map.props = props;
  for (const q of props) map.colliders.push(...propColliders(q));
  const half = PLAY_SIZE / 2 - 2;
  for (const [cx, cz, hx, hz] of [[0, -half, half, 1], [0, half, half, 1], [-half, 0, 1, half], [half, 0, 1, half]] as const) map.colliders.push({ kind: 'box', cx, cy: 4, cz, hx, hy: 10, hz, rot: 0 });
  return map;
}
