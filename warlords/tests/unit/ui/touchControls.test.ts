// Touch controls: the rules behind the thumbs — run lock, aim button modes, left fire, the stored
// layouts, the pickup list, and the sensitivities by sight.
import { describe, expect, it } from 'vitest';
import type { PrivateHeroView, ViewEntity } from '../../../src/core/types';
import { VF_OPENED } from '../../../src/core/types';
import { LOOK_RAD_PER_PX, touchScopeSens } from '../../../src/game/input';
import { DEFAULT_SETTINGS, cleanTouchLayouts } from '../../../src/game/settings';
import { TOUCH_CONTROLS } from '../../../src/ui/screens/help';
import { aimHintText } from '../../../src/ui/hud/skills';
import { nearbyLoot } from '../../../src/ui/hud/nearbyLoot';
import { TOUCH_CONTROLS_IDS, TOUCH_CONTROL_NAMES, keepIn, placeAt } from '../../../src/ui/touchLayout';
import { ADS_TAP_MS, RUN_LOCK_DIST, adsAfter, leftFireShown, lookGain, TOUCH_LOOK_SCALE, onRunLock, stickSpeed, stickVector } from '../../../src/ui/touch';
import { liveHeight } from '../../../src/ui/styles';
import { ABILITY_BY_ID } from '../../../src/data';

describe('a stored place on another screen', () => {
  it('keeps the whole control inside, and leaves an unmeasured one at its share', () => {
    expect(keepIn(0.95, 120)).toBe('clamp(60.0px, 95.00%, max(60.0px, calc(100% - 60.0px)))');
    expect(keepIn(0.5, 0)).toBe('50.00%');
  });
});

describe('turning with the thumb', () => {
  const deg = (px: number, v: number, aiming = false): number => (px * TOUCH_LOOK_SCALE * lookGain(v, aiming) * LOOK_RAD_PER_PX * 180) / Math.PI;
  it('a slow drag is 1:1, a flick turns further, aimed much less', () => {
    expect(lookGain(0.1, false)).toBe(1);
    expect(lookGain(3, false)).toBeCloseTo(2.6);
    expect(lookGain(3, true)).toBeCloseTo(1.35);
    for (let v = 0; v < 2; v += 0.05) expect(lookGain(v + 0.05, false)).toBeGreaterThanOrEqual(lookGain(v, false));
  });
  it('a half turn is one swipe of the thumb (≈ 48 mm on an iPhone 17 Pro Max), a slow correction stays fine', () => {
    expect(deg(290, 2)).toBeGreaterThan(180);
    expect(deg(10, 0.1)).toBeLessThan(3);
  });
});

describe('the stick', () => {
  it('walks at full speed from just over half way, stands still in the dead zone', () => {
    expect(stickSpeed(0)).toBe(0);
    expect(stickSpeed(0.08)).toBe(0);
    expect(stickSpeed(0.3)).toBeGreaterThan(0.4);
    expect(stickSpeed(0.55)).toBeCloseTo(1, 9);
    expect(stickSpeed(1)).toBe(1);
  });
});

describe('sizes on a phone whose browser bars are up', () => {
  it('follow the height really shown, where the browser knows it', () => {
    expect(liveHeight('a{width:13.2vmin;height:calc(100vh - 3vw)}', true)).toBe('a{width:13.2dvmin;height:calc(100dvh - 3vw)}');
    expect(liveHeight('a{height:100vh}', false)).toBe('a{height:100vh}');
  });
});

describe('run lock', () => {
  const R = 56;
  it('is above the stick, beyond its rim, and nowhere else', () => {
    expect(onRunLock(0, -R * RUN_LOCK_DIST - 1, R)).toBe(true);
    expect(onRunLock(20, -R * 2, R)).toBe(true);
    // a full push that sprints is not yet the lock
    expect(stickVector(0, -R * 1.2, R).mag).toBe(1);
    expect(onRunLock(0, -R * 1.2, R)).toBe(false);
    expect(onRunLock(R * 2, 0, R)).toBe(false);
    expect(onRunLock(0, R * 2, R)).toBe(false);
    expect(onRunLock(R * 1.5, -R * 1.5, R)).toBe(false);
  });
});

describe('aim button modes', () => {
  it('tap: a press toggles, the release changes nothing', () => {
    expect(adsAfter('tap', 'down', false, 0)).toBe(true);
    expect(adsAfter('tap', 'up', false, 900)).toBe(true);
    expect(adsAfter('tap', 'down', true, 0)).toBe(false);
    expect(adsAfter('tap', 'up', true, 900)).toBe(false);
  });
  it('hold: only while pressed', () => {
    expect(adsAfter('hold', 'down', false, 0)).toBe(true);
    expect(adsAfter('hold', 'up', false, 30)).toBe(false);
  });
  it('mixed: a tap toggles, a long press aims only while held', () => {
    expect(adsAfter('mixed', 'down', false, 0)).toBe(true);
    expect(adsAfter('mixed', 'up', false, ADS_TAP_MS - 1)).toBe(true);
    expect(adsAfter('mixed', 'up', false, ADS_TAP_MS + 1)).toBe(false);
    expect(adsAfter('mixed', 'up', true, 50)).toBe(false);
  });
  it('left fire button: always / while aiming / never', () => {
    expect([leftFireShown('always', false), leftFireShown('ads', false), leftFireShown('ads', true), leftFireShown('off', true)]).toEqual([true, false, true, false]);
  });
});

describe('button layout', () => {
  it('every control has a name in both languages', () => {
    for (const id of TOUCH_CONTROLS_IDS) for (const n of TOUCH_CONTROL_NAMES[id]) expect(n.length).toBeGreaterThan(0);
  });
  it('a dragged control stays whole on the screen, whatever its size', () => {
    const safe = { width: 700, height: 360 };
    const p = placeAt(-50, 900, { width: 80, height: 40 }, safe, 1.5, 0.01);
    expect(p.x * safe.width).toBeCloseTo(60, 1);
    expect(p.y * safe.height).toBeCloseTo(330, 1);
    expect(p).toMatchObject({ s: 1.5, o: 0.15 });
    expect(placeAt(350, 180, { width: 80, height: 80 }, safe, 9, 1)).toEqual({ x: 0.5, y: 0.5, s: 1.8, o: 1 });
  });
  it('stored layouts: always three, broken entries dropped, values clamped', () => {
    expect(cleanTouchLayouts(undefined)).toEqual([{}, {}, {}]);
    expect(cleanTouchLayouts('x')).toEqual([{}, {}, {}]);
    const l = cleanTouchLayouts([{ fire: { x: 2, y: 0.5, s: 9, o: 0 }, ads: { x: 'a', y: 1 }, jump: null }, 5, { eye: { x: 0.1, y: 0.2 } }, { extra: {} }]);
    expect(l).toEqual([{ fire: { x: 1, y: 0.5, s: 1.8, o: 0.15 } }, {}, { eye: { x: 0.1, y: 0.2, s: 1, o: 1 } }]);
  });
});

describe('sensitivity by sight', () => {
  it('iron / red dot, 2–3×, 4× and up', () => {
    const s = { touchAds: 1, touchAds2: 2, touchAds4: 3 };
    expect([1, 1.25, 1.8, 2, 2.5, 4, 8].map((z) => touchScopeSens(z, s))).toEqual([1, 1, 1, 2, 2, 3, 3]);
  });
  it('defaults are neutral', () => {
    const d = DEFAULT_SETTINGS;
    expect([d.touchLook, d.touchAds, d.touchAds2, d.touchAds4, d.touchFire, d.touchFree]).toEqual([1, 1, 1, 1, 1, 1]);
    expect([d.touchScheme, d.touchAdsMode, d.touchLeftFire]).toEqual([1, 'tap', 'always']);
  });
});

describe('pickup list', () => {
  const me = (over: Partial<PrivateHeroView> = {}): PrivateHeroView =>
    ({ entityId: 1, heroId: 'liubei', weapons: [{ id: 'carbine', mag: 30, reserve: 0 }, null], items: [null, null, null, null], activeSlot: 0, dead: false, downed: false, cooldowns: {}, charges: {}, statuses: [], ...over }) as unknown as PrivateHeroView;
  const thing = (id: number, sub: string, x: number, z: number, kind = 'loot', flags = 0): ViewEntity => ({ id, kind, sub, x, y: 0, z, yaw: 0, pitch: 0, flags }) as unknown as ViewEntity;
  const at = { x: 0, y: 0, z: 0, yaw: 0 };

  it('nearest in front first; swaps, ammo and room for a card are told apart', () => {
    const rows = nearbyLoot(me(), at, [thing(5, 'tao', 0, -1.4), thing(4, 'qinglong', 0, -1), thing(6, 'carbine', 0.2, -0.6)]);
    expect(rows.map((r) => [r.id, r.verb])).toEqual([[6, 'ammo'], [4, 'swap'], [5, 'take']]);
  });
  it('a full bar names the card that is dropped; a full stack everywhere is no row', () => {
    const full = me({ items: ['tao', 'jiu', 'sha', 'shan'].map((id) => ({ id, count: 1 })) as never });
    expect(nearbyLoot(full, at, [thing(5, 'wuzhong', 0, -1)])).toEqual([{ id: 5, itemId: 'wuzhong', verb: 'swap', drops: 'shan' }]);
  });
  it('offers only what a tap would really take: not what lies behind you with something at your feet', () => {
    const front = thing(4, 'qinglong', 0, -0.3);
    const behind = thing(5, 'zhangba', 0, 1.6);
    expect(nearbyLoot(me(), at, [front, behind]).map((r) => r.id)).toEqual([4]);
    // turned round, it is
    expect(nearbyLoot(me(), { ...at, yaw: Math.PI }, [front, behind]).map((r) => r.id)).toContain(5);
    // a chest at your feet counts too; an opened one does not
    expect(nearbyLoot(me(), at, [behind, thing(9, '1', 0, -0.2, 'crate')])).toEqual([]);
    expect(nearbyLoot(me(), at, [behind, thing(9, '1', 0, -0.2, 'crate', VF_OPENED)]).map((r) => r.id)).toEqual([5]);
  });
  it('empty while downed, dead or busy, out of reach, or on another floor', () => {
    const it0 = thing(4, 'qinglong', 0, -1);
    expect(nearbyLoot(me({ downed: true }), at, [it0])).toEqual([]);
    expect(nearbyLoot(me({ dead: true }), at, [it0])).toEqual([]);
    expect(nearbyLoot(me({ channel: { kind: 'open' } as never }), at, [it0])).toEqual([]);
    expect(nearbyLoot(me(), at, [thing(4, 'qinglong', 0, -3)])).toEqual([]);
    expect(nearbyLoot(me(), { ...at, y: 4 }, [it0])).toEqual([]);
  });
  it('at most `max` rows', () => {
    expect(nearbyLoot(me(), at, [1, 2, 3, 4, 5, 6].map((i) => thing(10 + i, 'qinglong', i * 0.1, -1)), 3)).toHaveLength(3);
  });
});

describe('words on touch', () => {
  it('a held skill talks to the thumb, not the keyboard', () => {
    const a = aimHintText(ABILITY_BY_ID.guanyu_qinglong, 'Q', true, 'zh', {}, true);
    expect(a.how).toBe('松手施放 · 拖到「取消」放弃');
    expect(aimHintText(ABILITY_BY_ID.guanyu_qinglong, 'Q', true, 'zh').how).toBe('松开 Q 施放 · 右键取消');
  });
  it('the help sheet covers the run lock, free look, both fire buttons, the layout editor', () => {
    const all = TOUCH_CONTROLS.map((r) => r.zh).join('\n');
    for (const w of ['锁定奔跑', '小眼睛', '左手开火', '武器栏', '「取消」', '按键位置']) expect(all).toContain(w);
  });
});
