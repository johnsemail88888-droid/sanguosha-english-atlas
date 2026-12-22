// What a bullet hit, for the look of the impact: earth, stone, wood, straw or
// plaster. Read from the map's props (render only — the sim's colliders carry no
// material), no allocations.
import type { MapData, PropType } from '../../core/map';

export type Surface = 'earth' | 'stone' | 'wood' | 'leaf';

const OF: Partial<Record<PropType, Surface>> = {
  wall: 'stone',
  gateTower: 'stone',
  palace: 'wood',
  house: 'wood',
  pavilion: 'wood',
  watchtower: 'wood',
  tent: 'wood',
  barricade: 'wood',
  crateStack: 'wood',
  rock: 'stone',
  tree: 'leaf',
  pine: 'leaf',
  bamboo: 'leaf',
  bridge: 'wood',
  dock: 'wood',
  ship: 'wood',
  statue: 'stone',
  banner: 'wood',
  brazier: 'stone',
  ruin: 'stone',
  stairs: 'stone',
};

/** Surface at a world point; `ground` = terrain height there. */
export function surfaceAt(map: MapData, x: number, y: number, z: number, ground: number): Surface {
  if (y - ground < 0.18) return 'earth';
  for (const t of map.things ?? []) {
    const c = Math.cos(t.rot);
    const s = Math.sin(t.rot);
    const dx = x - t.x;
    const dz = z - t.z;
    if (Math.abs(dx * c - dz * s) > t.sx / 2 + 0.4 || Math.abs(dx * s + dz * c) > t.sz / 2 + 0.4) continue;
    return t.type === 'hay' || t.type === 'strawMan' ? 'leaf' : /Jar|gong|altar|brazier/.test(t.type) ? 'stone' : 'wood';
  }
  let best: Surface = 'stone';
  let bd = 1.2; // how far outside its footprint a prop still claims the hit (m)
  for (const p of map.props) {
    const s = OF[p.type];
    if (!s) continue;
    const dx = x - p.x;
    const dz = z - p.z;
    const reach = (Math.abs(p.sx) + Math.abs(p.sz)) * 0.5 + bd;
    if (dx > reach || dx < -reach || dz > reach || dz < -reach) continue;
    const c = Math.cos(p.rot);
    const n = Math.sin(p.rot);
    const d = Math.max(Math.abs(dx * c - dz * n) - Math.abs(p.sx) / 2, Math.abs(dx * n + dz * c) - Math.abs(p.sz) / 2);
    if (d < bd) {
      bd = d;
      best = s;
    }
  }
  return best;
}
