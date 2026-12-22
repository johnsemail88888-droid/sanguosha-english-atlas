// 战报 on the end screen (src/ui/screens/recap.ts): every award has its words, which cards and
// moments make it, lies marked, "claimed X, was Y"; the screen with and without a recap.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EntityId, GameResult, MatchRecap, RecapAward, RecapMoment, RoleId } from '../../../src/core/types';
import { setAssetListForTests } from '../../../src/game/assets';
import { overrideLang } from '../../../src/ui/i18n';
import { AWARD_TITLE, KEY_MOMENTS, MAX_AWARDS, MOMENT_GLYPH, awardLine, hasStory, keyMoments, momentLine, momentMark, pickAwards, storyRow } from '../../../src/ui/screens/recap';
import { createGameOverScreen } from '../../../src/ui/screens/gameOver';
import { placeBet } from '../../../src/ui/hud/bet';
import { Scoreboard } from '../../../src/ui/hud/overlays';
import { leaveLabel } from '../../../src/ui/hud/fallen';
import { MockSession, MockView } from '../../../src/ui/dev/mock';
import type { UiCtx } from '../../../src/ui/ctx';
import { FakeEl, fake, installFakeDom } from './fakeDom';

afterEach(() => overrideLang(null));

const IDS: RecapAward['id'][] = ['bestLiar', 'detective', 'framed', 'lordSlayer', 'bodyguard', 'topDamage', 'medic', 'misfire', 'comeback', 'nemesis'];
const NAMES: Record<number, string> = { 1: '关羽', 2: '张飞', 3: '曹操' };
const name = (id: EntityId | undefined): string => (id === undefined ? '' : NAMES[id] ?? `#${id}`);
const recap = (o: Partial<MatchRecap> = {}): MatchRecap => ({ moments: [], heroes: [], awards: [], ...o });

describe('称号', () => {
  it('every award has a title and one line in both languages', () => {
    for (const lang of ['zh', 'en'] as const) {
      overrideLang(lang);
      for (const id of [...IDS, 'mvp' as const]) {
        for (const n of [undefined, 0, 1, 200]) {
          const line = awardLine({ id, who: 1, on: 2, n }, name, recap());
          expect(line, `${id} ${lang}`).not.toMatch(/[{}]|undefined|NaN|\p{Extended_Pictographic}/u);
          expect(line.length).toBeGreaterThan(5);
          expect(line.length, line).toBeLessThanOrEqual(lang === 'zh' ? 30 : 70);
        }
        expect(AWARD_TITLE[id].every((x) => x.length > 0)).toBe(true);
      }
    }
  });

  it('影帝 says what he posed as; 妙手 counts lives, or the healing when he saved none', () => {
    const r = recap({
      moments: [{ t: 60, k: 'claim', who: 1, role: 'loyalist', lie: true }],
      heroes: [{ id: 2, damage: 0, healing: 640, rescues: 0, kills: 0, downs: 0, friendly: 0 }],
    });
    expect(awardLine({ id: 'bestLiar', who: 1, n: 200 }, name, r)).toBe('自称忠臣，演了 3:20，脸都没红一下');
    expect(awardLine({ id: 'medic', who: 2, n: 0 }, name, r)).toContain('640');
    expect(awardLine({ id: 'medic', who: 2, n: 2 }, name, r)).toContain('2 条命');
  });

  it('at most six cards: the MVP first, yours always, a hero without a card before a second one', () => {
    const awards: RecapAward[] = IDS.map((id) => ({ id, who: id === 'medic' ? 7 : id === 'nemesis' ? 2 : 1, on: 3 }));
    const cards = pickAwards(recap({ awards }), 3, 7);
    expect(cards).toHaveLength(MAX_AWARDS);
    expect(cards[0]).toEqual({ id: 'mvp', who: 3 });
    expect(cards.some((c) => c.id === 'medic')).toBe(true);
    expect(cards.some((c) => c.id === 'nemesis')).toBe(true);
    // a newer host's unknown award is left out, not shown blank
    expect(pickAwards(recap({ awards: [{ id: 'futureAward' as never, who: 1 }] }), undefined, null)).toEqual([]);
  });
});

describe('关键时刻', () => {
  const m = (t: number, k: RecapMoment['k'], o: Partial<RecapMoment> = {}): RecapMoment => ({ t, k, who: 1, on: 2, ...o });

  it('drops knocks and repeated lines, keeps the order, and prefers kills and lies', () => {
    const all: RecapMoment[] = [m(1, 'down'), m(2, 'accuse'), m(3, 'accuse'), m(4, 'kill')];
    expect(keyMoments(all).map((x) => x.t)).toEqual([2, 4]);
    const many: RecapMoment[] = [];
    for (let i = 0; i < 30; i++) many.push(m(i, 'vouch', { who: i + 10 }));
    many.push(m(40, 'kill'), m(41, 'accuse', { who: 99, lie: true }), m(42, 'edict', { role: 'rebel' }));
    const key = keyMoments(many);
    expect(key).toHaveLength(KEY_MOMENTS);
    expect(key.slice(-3).map((x) => x.k)).toEqual(['kill', 'accuse', 'edict']);
    expect([...key].sort((a, b) => a.t - b.t)).toEqual(key);
  });

  it('marks words only: 谎 or ✓', () => {
    expect(momentMark(m(1, 'claim', { lie: true }))).toBe('lie');
    expect(momentMark(m(1, 'accuse'))).toBe('true');
    expect(momentMark(m(1, 'kill'))).toBeNull();
  });

  it('words every kind of moment, with the real role of the fallen', () => {
    const roleOf = (id: EntityId | undefined): RoleId | undefined => (id === 2 ? 'rebel' : 'lord');
    for (const lang of ['zh', 'en'] as const) {
      overrideLang(lang);
      for (const k of Object.keys(MOMENT_GLYPH) as RecapMoment['k'][]) expect(momentLine(m(1, k, { role: 'rebel' }), name, roleOf)).not.toMatch(/[{}]|undefined/);
    }
    overrideLang('zh');
    expect(momentLine(m(1, 'kill'), name, roleOf)).toBe('关羽 击杀 张飞（反贼）');
    expect(momentLine(m(1, 'kill', { who: 2 }), name, roleOf)).toBe('张飞（反贼）倒在乱军或烽火圈里');
    expect(momentLine(m(1, 'edict', { role: 'rebel' }), name, roleOf)).toBe('关羽 用密诏看穿 张飞：反贼');
  });

  it('claimed X, was Y: the last claim counts', () => {
    const r = recap({ moments: [m(5, 'claim', { role: 'loyalist', lie: true }), m(50, 'claim', { role: 'rebel' })], heroes: [{ id: 1, damage: 77, healing: 0, rescues: 0, kills: 0, downs: 0, friendly: 0, diedAt: 90, killedBy: 3 }] });
    expect(storyRow(1, r, undefined, 'rebel')).toEqual({ entityId: 1, damage: 77, claim: { role: 'rebel', lie: false }, diedAt: 90, killedBy: 3 });
    // trimmed away by the host: the player row still knows what he claimed
    expect(storyRow(4, r, { claim: 'loyalist' }, 'traitor').claim).toEqual({ role: 'loyalist', lie: true });
  });
});

describe('the end screen (fake DOM)', () => {
  let restore: () => void;
  beforeAll(() => {
    restore = installFakeDom();
    setAssetListForTests([]);
  });
  afterAll(() => {
    setAssetListForTests(null);
    restore();
  });

  const portraits = { known: () => true, hasArt: () => false, layer: () => new FakeEl('SPAN'), avatar: () => new FakeEl('SPAN') };
  const ctx = { sfx: () => undefined, portraits, sessionKind: 'single', leaveSession: () => undefined, playAgain: () => undefined } as unknown as UiCtx;
  const open = (edit?: (r: GameResult) => void, before?: (s: MockSession) => void) => {
    const s = new MockSession({ name: '我' });
    s.jumpTo('playing');
    before?.(s);
    s.finish('lord');
    if (s.result) edit?.(s.result);
    return fake(createGameOverScreen(ctx, s, s.view).el);
  };

  it('tells the story: cards, a timeline with lies marked, damage and claims; banner and buttons outside the scroller', () => {
    const el = open();
    expect(el.all('aw-card').length).toBeGreaterThanOrEqual(3);
    expect(el.all('aw-card').length).toBeLessThanOrEqual(MAX_AWARDS);
    expect(el.all('tl-row').length).toBeLessThanOrEqual(KEY_MOMENTS);
    expect(el.all('tl-m').some((x) => x.classList.contains('lie'))).toBe(true);
    expect(el.all('tl-m').some((x) => x.classList.contains('true'))).toBe(true);
    expect(el.find('claimed')?.textContent).toContain('自称');
    const scroller = el.find('over-story')!;
    expect(scroller.find('over-banner')).toBeNull();
    expect(scroller.find('over-actions')).toBeNull();
    expect(el.find('over-actions')!.children).toHaveLength(2);
    expect(el.all('stat')).toHaveLength(4);
    // 展开全部
    const more = el.find('tl-more');
    if (more) {
      more.click();
      expect(el.all('tl-row').length).toBeGreaterThan(KEY_MOMENTS);
      expect(el.find('tl-more')).toBeNull();
    }
  });

  it('settles the 押宝', () => {
    const el = open(undefined, (s) => placeBet(s.view!, 'lord'));
    expect(el.find('ob-bet')?.textContent).toContain('押中了');
  });

  it('an older host without a recap keeps the plain table', () => {
    const el = open((r) => delete r.recap);
    expect(el.find('over-story')).toBeNull();
    expect(el.find('over-table')).not.toBeNull();
    expect(el.find('over-mvp')).not.toBeNull();
    expect(hasStory({ recap: recap() } as GameResult)).toBe(false);
  });

  it('the scoreboard marks a role you read as 密, not one everybody knows', () => {
    const v = new MockView({ lively: false });
    v.readEdict(106, 'rebel');
    const sb = new Scoreboard();
    sb.update(v.players(), v.local(), v.localId(), (id) => v.get(id));
    const marks = fake(sb.el).all('sg-secret');
    expect(marks).toHaveLength(1);
    expect(marks[0].textContent).toBe('密');
    expect(marks[0].parentNode?.textContent).toContain('反贼');
  });

  it('leaving is named for where it goes', () => {
    expect(leaveLabel(false)).toBe('返回标题');
    expect(leaveLabel(true)).toBe('离开对局');
  });
});
