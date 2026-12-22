// Hit markers: told apart by shape, not only by colour (ui/hud/aim.ts).
import { describe, expect, it } from 'vitest';
import { MARK_MS, markShape } from '../../../src/ui/hud/aim';

describe('hit marker shapes', () => {
  it('shield, flesh, head, knock and kill each have their own', () => {
    const shapes = (['shield', 'hit', 'head', 'down', 'kill', 'unit'] as const).map(markShape);
    expect(new Set(shapes).size).toBe(shapes.length);
    expect(markShape('break')).toBe('par');
  });

  it('a normal hit is gone within 100–260 ms; a knock and a kill stay longer', () => {
    for (const k of ['hit', 'shield', 'head'] as const) {
      expect(MARK_MS[k]).toBeGreaterThanOrEqual(100);
      expect(MARK_MS[k]).toBeLessThanOrEqual(260);
    }
    expect(MARK_MS.kill).toBeGreaterThan(MARK_MS.down);
    expect(MARK_MS.down).toBeGreaterThan(MARK_MS.head);
  });
});
