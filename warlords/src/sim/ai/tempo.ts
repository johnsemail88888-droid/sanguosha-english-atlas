// How fast a match is on this map. The bots' clocks and distances (loot phase, push time, how far to keep
// from the crown) are made for the 320 m battlefield; on a patch of ground with things to play with
// (赤壁, 演武场: ~120 m) everybody is on top of each other in seconds, so they shrink with the map.
import type { MapData } from '../../core/map';

export function mapTempo(map: MapData): number {
  return map.size < 200 && (map.things?.length ?? 0) > 0 ? Math.max(0.35, map.size / 320) : 1;
}
