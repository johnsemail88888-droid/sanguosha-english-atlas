// 箭羽: each hero's own feather colour. Arrows stuck in straw, borrowed rounds and their tracers carry it, so
// everybody can read whose they are (还你的箭).
import { HEROES } from './heroes';

/** Sixteen hues a phone screen keeps apart, dealt out in roster order. */
const HUES: readonly string[] = [
  '#e4483a', '#3f8fe0', '#f2b632', '#4fb861', '#b765d6', '#f07d2e', '#38c2c0', '#f27fb0',
  '#9ed13a', '#5a63e8', '#e8e2d0', '#a8432c', '#2f7d62', '#d6b0f0', '#7fc4f4', '#c79a55',
];
const BY_HERO = new Map(HEROES.map((h, i) => [h.id, HUES[i % HUES.length]]));

export function featherColor(heroId: string | undefined): string {
  return (heroId !== undefined && BY_HERO.get(heroId)) || '#e8e2d0';
}
