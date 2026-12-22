// 演武场·水战: the proving ground (react/playground.ts) set up for a battle of two sides — landing stages to the
// chained boats, cover, weapons and crates on both banks, and where each side stands. 吴 holds the south
// bank, 魏 the north: the grass, the reeds and the lanterns between them are the weapons.
import type { MapData, MapProp } from '../../core/map';
import { terrainHeight } from '../../core/map';
import { playground, RIVER_Z } from '../react/playground';
import { propColliders } from './props';

const DECK = 1.12;

export function riverBattle(): MapData {
  const map = playground();
  map.nameZh = '演武场·水战';
  map.nameEn = 'Proving Ground: River Battle';
  const g = (x: number, z: number): number => terrainHeight(map, x, z);
  const at = (x: number, z: number): { x: number; y: number; z: number } => ({ x, y: g(x, z), z });
  const p = (type: MapProp['type'], x: number, z: number, sx: number, sy: number, sz: number, rot = 0, variant = 0, y = g(x, z)): MapProp => ({ type, x, y, z, rot, sx, sy, sz, variant });
  const boatN = RIVER_Z - 2.6;
  const boatS = RIVER_Z + 2.6;
  const added: MapProp[] = [
    // landing stages: the north one to the second boat, the south one to the fourth
    p('dock', -19, (boatN - 2) / 2, 3.4, 3, boatN + 2, 0, 0, DECK),
    p('dock', 7, (boatS + 30.5) / 2, 3.4, 3, 30.5 - boatS, 0, 1, DECK),
    // north bank (魏)
    p('barricade', -10, -4.5, 5, 1.2, 0.8, 0.1), p('barricade', -28, -5, 5, 1.2, 0.8, -0.12), p('barricade', 8, -5.5, 5, 1.2, 0.8, 0.05),
    p('rock', -4, -12, 2.8, 1.6, 2.4, 0.7), p('rock', 16, -24, 3.4, 2, 3, 0.4), p('barricade', 30, -6, 5, 1.2, 0.8, 0.1),
    p('barricade', 40, -10, 4, 1.2, 0.8, 0.2),
    // south bank (吴)
    p('barricade', -4, 31.5, 5, 1.2, 0.8, 0.06), p('barricade', 13, 32, 5, 1.2, 0.8, -0.1), p('barricade', -26, 32, 5, 1.2, 0.8, 0.12), p('barricade', 31, 32.5, 5, 1.2, 0.8, 0),
    p('rock', -14, 34, 2.6, 1.5, 2.2, 0.3), p('barricade', 46, 34, 4, 1.2, 0.8, -0.1), p('crateStack', -36, 34, 2.4, 1.8, 2.4, 0.3), p('crateStack', 40, 40, 2.4, 1.8, 2.4, 0.9),
  ];
  for (const q of added) {
    map.props.push(q);
    map.colliders.push(...propColliders(q));
  }
  map.sides = {
    lord: [at(0, 44), at(-9, 45), at(9, 45), at(-18, 44), at(18, 45), at(27, 44), at(-26, 44), at(36, 46)],
    rebel: [at(-6, -43), at(-15, -44), at(4, -44), at(14, -43), at(-24, -46), at(22, -46), at(-40, -26), at(32, -34)],
  };
  map.lordSpawn = map.sides.lord[0];
  map.spawns = [...map.sides.rebel.slice(0, 4), ...map.sides.lord.slice(1, 5)];
  map.lootSpots = [at(-22, 37), at(6, 37), at(26, 39), at(44, 38), at(-18, -36), at(2, -40), at(18, -36), at(38, -16)];
  map.crateSpots = [
    { pos: at(-6, 38), tier: 1 }, { pos: at(34, 38), tier: 2 }, { pos: at(-12, -30), tier: 1 }, { pos: at(27, -28), tier: 2 },
  ];
  return map;
}
