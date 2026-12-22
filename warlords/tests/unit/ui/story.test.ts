// The hidden-role talk: 指认 / 担保 / 喊冤 wording, 密诏 secrets that never read as public, what a
// death tells the table, the objective line, 遗言 / 押宝 and the T wheel (src/ui/speech.ts,
// secret.ts, hud/roleTable.ts, hud/objective.ts, hud/will.ts, hud/story.ts, hud/overlays.ts).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AccuseWhy, EntityId, GameEvent, PublicPlayerView, RoleId, ViewEntity } from '../../../src/core/types';
import { VF_DEAD, VF_LORD, VF_REVEALED } from '../../../src/core/types';
import { HEROES, HERO_BY_ID, ROLE_DISTRIBUTION } from '../../../src/data';
import { WILL_TIME } from '../../../src/sim/world';
import { sanitizeAction } from '../../../src/net/validate';
import { overrideLang } from '../../../src/ui/i18n';
import { isSecretPlayer, isSecretRole, publicRole } from '../../../src/ui/secret';
import { speechBubble, speechOf, speechText, stablePick, whyTag, type Speech } from '../../../src/ui/speech';
import { dealt, deathNews, leftOf } from '../../../src/ui/hud/roleTable';
import { objectiveFor, objectiveInput, type ObjectiveInput } from '../../../src/ui/hud/objective';
import { WILL_SECS, WillPanel, WillState, willTargets } from '../../../src/ui/hud/will';
import { BET_SIDES, betOf, betResult, placeBet } from '../../../src/ui/hud/bet';
import { guideRole } from '../../../src/ui/hud/guide';
import { StoryHud, speechWeight } from '../../../src/ui/hud/story';
import { Wheel, wheelAction, wheelChoices, wheelLabel, type WheelChoice } from '../../../src/ui/hud/overlays';
import { ChatBox, KillFeed, Announcer } from '../../../src/ui/hud/feed';
import { entityLabel } from '../../../src/ui/hud/logic';
import { MockView } from '../../../src/ui/dev/mock';
import { fake, installFakeDom } from './fakeDom';

afterEach(() => overrideLang(null));

const ALL_ROLES: RoleId[] = ['lord', 'loyalist', 'rebel', 'traitor', 'double', 'opportunist', 'bounty'];
const WHYS: AccuseWhy[] = ['hitLord', 'hitLoyal', 'helpedRebel', 'killedLoyal', 'edict', 'hunch', 'will', 'foughtRebel', 'savedLord'];

const player = (seat: number, o: Partial<PublicPlayerView> = {}): PublicPlayerView => ({
  playerId: `p${seat}`, name: `P${seat}`, isBot: true, seat, entityId: 100 + seat, heroId: HEROES[seat].id, kingdom: 'shu', alive: true, downed: false, kills: 0, ...o,
});
/** n players, seat 0 the lord */
const table = (n: number, over: Record<number, Partial<PublicPlayerView>> = {}): PublicPlayerView[] => Array.from({ length: n }, (_, i) => player(i, { ...(i === 0 ? { role: 'lord' as const } : null), ...over[i] }));

describe('speech', () => {
  const heroes = (id: EntityId): string | undefined => ({ 1: 'guanyu', 2: 'zhangfei', 3: 'diaochan' })[id];
  const say = (kind: Speech['kind'], why?: AccuseWhy, target = 2): Speech => speechOf({ t: 'quickchat', who: 1, id: kind, target, why }, heroes)!;

  it('every line names its hero in both languages, with no placeholder left and no emoji', () => {
    for (const kind of ['accuse', 'vouch', 'deny'] as const) {
      for (const why of [undefined, ...WHYS]) {
        // several speakers: every variant comes up
        for (let who = 1; who < 24; who++) {
          for (const lang of ['zh', 'en'] as const) {
            const s = { ...say(kind, why), who };
            const text = speechText(s, lang);
            expect(text).toContain(lang === 'zh' ? '张飞' : HERO_BY_ID.zhangfei.nameEn);
            expect(text).not.toMatch(/[{}]|undefined|\p{Extended_Pictographic}/u);
            const b = speechBubble(s, lang);
            expect(b).not.toMatch(/[{}]|undefined/);
            expect(b.length, b).toBeLessThanOrEqual(lang === 'zh' ? 12 : 34);
          }
        }
      }
    }
  });

  it('says why: the reason given is in the words', () => {
    expect(speechText(say('accuse', 'hitLord'), 'zh')).toMatch(/主公/);
    expect(speechText(say('accuse', 'killedLoyal'), 'zh')).toMatch(/忠臣/);
    expect(speechText(say('vouch', 'edict'), 'zh')).toMatch(/密诏/);
    expect(speechText(say('accuse', 'will'), 'zh')).toMatch(/遗言|临死|别管我/);
    // the 密诏 may have shown the 内奸: the line never says 反贼 for certain
    for (let who = 0; who < 12; who++) expect(speechText({ ...say('accuse', 'edict'), who }, 'zh')).not.toContain('反贼');
    expect(whyTag('hitLord', 'zh')).toBe('打主公');
    expect(whyTag(undefined, 'zh')).toBe('');
  });

  it('the same event reads the same every time; different speakers vary', () => {
    const s = say('accuse', 'hitLord');
    expect(speechText(s, 'zh')).toBe(speechText({ ...s }, 'zh'));
    expect(new Set(Array.from({ length: 12 }, (_, who) => speechText({ ...s, who }, 'zh'))).size).toBeGreaterThan(1);
    for (let i = 0; i < 50; i++) expect(stablePick(3, i, 7)).toBeLessThan(3);
  });

  it('她 for a woman, a plain denial when nobody is named, other quick chat is no speech', () => {
    const texts = Array.from({ length: 12 }, (_, who) => speechText({ ...say('accuse', undefined, 3), who }, 'zh')).join('');
    expect(texts).toContain('她');
    expect(texts).not.toContain('他');
    expect(speechText(speechOf({ t: 'quickchat', who: 1, id: 'deny' }, heroes)!, 'zh')).toBe('冤枉！我不是反贼！');
    expect(speechOf({ t: 'quickchat', who: 1, id: 'followMe' }, heroes)).toBeNull();
    // an older host's bare accuse names nobody
    expect(speechOf({ t: 'quickchat', who: 1, id: 'accuse' }, heroes)).toBeNull();
  });

  it('a feed row only when it matters: about you, the Lord, a 密诏 or last words', () => {
    const crown = (id: EntityId): boolean => id === 9;
    expect(speechWeight(say('accuse'), 2, crown)).toBe('me');
    expect(speechWeight(say('vouch'), 2, crown)).toBe('me');
    expect(speechWeight({ ...say('accuse'), who: 9 }, 5, crown)).toBe('lord');
    expect(speechWeight(say('accuse', 'edict'), 5, crown)).toBe('big');
    expect(speechWeight(say('accuse', 'hunch'), 5, crown)).toBeNull();
    expect(speechWeight(say('deny'), 2, crown)).toBeNull();
  });
});

describe('密诏 secrets', () => {
  const e = (flags: number, role?: RoleId, id = 7): ViewEntity => ({ id, flags, role }) as ViewEntity;

  it('a role without VF_REVEALED is a secret — not your own, not the crown, not a dead hero’s', () => {
    expect(isSecretRole(e(0, 'rebel'), 1)).toBe(true);
    expect(isSecretRole(e(0, undefined), 1)).toBe(false);
    expect(isSecretRole(e(0, 'rebel', 1), 1)).toBe(false);
    expect(isSecretRole(e(VF_LORD | VF_REVEALED, 'lord'), 1)).toBe(false);
    expect(isSecretRole(e(VF_REVEALED, 'rebel'), 1)).toBe(false);
    expect(isSecretRole(e(VF_DEAD, 'rebel'), 1)).toBe(false);
    // two crowns: that this one is the 影武者 is known to you alone
    expect(isSecretRole(e(VF_LORD | VF_REVEALED, 'double'), 1)).toBe(true);
    expect(publicRole(e(VF_LORD | VF_REVEALED, 'double'))).toBe('lord');
    expect(publicRole(e(0, 'rebel'))).toBeUndefined();
    expect(publicRole(e(VF_REVEALED, 'rebel'))).toBe('rebel');
  });

  it('player rows: the same by the entity’s flags, and careful without one', () => {
    expect(isSecretPlayer(player(3, { role: 'rebel' }), e(0, 'rebel', 103), 1)).toBe(true);
    expect(isSecretPlayer(player(3, { role: 'rebel' }), e(VF_REVEALED, 'rebel', 103), 1)).toBe(false);
    expect(isSecretPlayer(player(3, { role: 'rebel' }), undefined, 1)).toBe(true);
    expect(isSecretPlayer(player(3, { role: 'rebel', alive: false }), undefined, 1)).toBe(false);
    expect(isSecretPlayer(player(0, { role: 'lord' }), undefined, 1)).toBe(false);
  });

  it('the feed never shows it: entityLabel gives public roles only', () => {
    const v = new MockView({ lively: false });
    v.readEdict(106, 'rebel');
    expect(v.get(106)?.role).toBe('rebel');
    expect(entityLabel(v, 106, 'zh')?.role).toBeUndefined();
    expect(entityLabel(v, 100, 'zh')?.role).toBe('lord');
    expect(entityLabel(v, 105, 'zh')?.role).toBeDefined(); // dead: his card is open
  });
});

describe('what a death tells', () => {
  const name = { zh: '张飞', en: 'Zhang Fei' };
  const rebel = { zh: '反贼', en: 'Rebel' };

  it('standard: exact counts from the table', () => {
    for (const n of [5, 6, 7, 8] as const) {
      expect(dealt('rebel', { players: table(n), mode: 'standard' })).toBe(ROLE_DISTRIBUTION.standard[n][0].filter((r) => r === 'rebel').length);
    }
    const d = deathNews('rebel', name, rebel, { players: table(8), mode: 'standard' }, 103)!;
    expect(d.zh).toBe('张飞 是反贼！');
    expect(d.subZh).toBe('还剩 3 名反贼');
    expect(d.subEn).toBe('3 Rebels left');
    expect(d.big).toBe(false);
  });

  it('counts the same whether the snapshot already has him dead or not', () => {
    const before = { players: table(8), mode: 'standard' as const };
    const after = { players: table(8, { 3: { alive: false, role: 'rebel' } }), mode: 'standard' as const };
    expect(leftOf('rebel', before, { id: 103, role: 'rebel' })).toBe(3);
    expect(leftOf('rebel', after, { id: 103, role: 'rebel' })).toBe(3);
  });

  it('the last rebel is a banner, and says the Traitor still lives', () => {
    const d = deathNews('rebel', name, rebel, { players: table(5, { 2: { alive: false, role: 'rebel' } }), mode: 'standard' }, 103)!;
    expect(d.big).toBe(true);
    expect(d.subZh).toBe('反贼全灭，内奸还藏在活人里');
  });

  it('chaos: a count only when every possible table agrees', () => {
    const two = { 1: { role: 'lord' as const } }; // the 影武者 looks like a second lord
    // 6 seats, two crowns: 2 or 3 rebels
    expect(dealt('rebel', { players: table(6, two), mode: 'chaos' })).toBeNull();
    expect(deathNews('rebel', name, rebel, { players: table(6, two), mode: 'chaos' }, 103)!.subZh).toBe('');
    // … until the 墙头草 turns up: that table has 2
    expect(dealt('rebel', { players: table(6, { ...two, 4: { role: 'opportunist', alive: false } }), mode: 'chaos' })).toBe(2);
    expect(dealt('rebel', { players: table(8, two), mode: 'chaos' })).toBe(3);
    // an unknown mode counts both
    expect(dealt('rebel', { players: table(8) })).toBe(4); // one crown at 8 seats: only the standard table has it
  });

  it('your own 密诏 secret is no evidence for a public count', () => {
    const players = table(6, { 1: { role: 'lord' }, 4: { role: 'opportunist' } });
    expect(dealt('rebel', { players, mode: 'chaos' })).toBe(2);
    expect(dealt('rebel', { players, mode: 'chaos', secret: new Set([104]) })).toBeNull();
  });

  it('the lord has his own banner', () => {
    expect(deathNews('lord', name, rebel, { players: table(8), mode: 'standard' }, 100)).toBeNull();
  });
});

describe('objective line', () => {
  const base: ObjectiveInput = { role: 'loyalist', elapsed: 120, alive: 8, hp: 1, lord: { hp: 1, downed: false, dist: 20 }, rebelsLeft: 4, drop: false, edict: false, accused: false, rally: false, touch: false };
  const key = (o: Partial<ObjectiveInput>): string => objectiveFor({ ...base, ...o }).key;

  it('is short in both languages for every role and situation', () => {
    const seen = new Set<string>();
    for (const role of ALL_ROLES)
      for (const elapsed of [10, 120, 400])
        for (const alive of [8, 3, 2])
          for (const rebelsLeft of [null, 0, 1, 3])
            for (const o of [{}, { drop: true }, { edict: true }, { accused: true }, { accused: true, touch: true }, { rally: true }, { hp: 0.2 }, { lord: { hp: 0.2, downed: false, dist: 30 } }, { lord: { hp: 1, downed: false, dist: 200 } }, { bounty: { zh: '夏侯渊', en: 'Xiahou Yuan' } }]) {
              const r = objectiveFor({ ...base, role, elapsed, alive, rebelsLeft, ...o });
              seen.add(r.key);
              expect(r.zh.length, r.zh).toBeLessThanOrEqual(16);
              expect(r.en.length, r.en).toBeLessThanOrEqual(44);
            }
    expect(seen.size).toBeGreaterThan(25);
  });

  it('opening, airdrop, 密诏 in hand', () => {
    expect(objectiveFor({ ...base, role: 'lord', lord: null, elapsed: 5 }).zh).toBe('先搜装备，看清谁朝谁开枪');
    expect(key({ drop: true })).toBe('airdrop');
    expect(key({ drop: true, edict: true })).toBe('useEdict');
  });

  it('the Lord is low: each role reads its own order', () => {
    const lord = { hp: 0.2, downed: false, dist: 30 };
    expect(key({ lord })).toBe('saveLord');
    expect(key({ lord, role: 'rebel' })).toBe('finishLord');
    expect(objectiveFor({ ...base, lord, role: 'traitor' }).zh).toBe('反贼还在，别让主公死');
    // the rebels are gone but others live: his fall is still the Traitor's defeat
    expect(key({ lord, role: 'traitor', rebelsLeft: 0, alive: 3 })).toBe('keepLordClear');
    expect(key({ lord, role: 'traitor', rebelsLeft: 0, alive: 2 })).toBe('duel');
    expect(key({ lord: { hp: 1, downed: true, dist: 9 } })).toBe('saveLord');
  });

  it('rebels all dead: the Traitor’s turn; the 跟我来 call; accused', () => {
    expect(objectiveFor({ ...base, role: 'traitor', rebelsLeft: 0, alive: 4 }).zh).toBe('反贼已灭，先除旁人，主公留最后');
    expect(key({ rebelsLeft: 0 })).toBe('findTraitor');
    expect(key({ rally: true, role: 'rebel' })).toBe('joinPush');
    expect(key({ rally: true })).toBe('guardPush');
    expect(key({ accused: true, rally: true })).toBe('accused');
    expect(objectiveFor({ ...base, accused: true, touch: true }).zh).toContain('令');
    expect(key({ role: 'rebel', rebelsLeft: 1 })).toBe('lastRebel');
    expect(key({ role: 'rebel', elapsed: 320 })).toBe('push');
  });

  it('is built from the player’s own snapshot: hidden roles change nothing', () => {
    const v = new MockView({ lively: false, role: 'rebel' });
    const f = { me: v.local(), myEnt: v.get(v.myId), ents: v.entities(), players: v.players(), elapsed: 120, touch: false, zone: v.zone() };
    const s = { mode: 'standard' as const, drop: false, accused: false, rally: false, bountyName: () => undefined };
    const i = objectiveInput(f, s)!;
    expect(i.role).toBe('rebel');
    expect(i.lord).not.toBeNull();
    // 8 seats: 4 rebels, one of them dead in the mock
    expect(i.rebelsLeft).toBe(3);
    expect(i.alive).toBe(7);
    // a decoy crown you saw through is not the Lord
    const ents = v.entities().map((e) => (e.flags & VF_LORD ? { ...e, role: 'double' as const, hp: 1 } : e));
    expect(objectiveInput({ ...f, ents }, s)!.lord).toBeNull();
    // dead / downed: no line
    expect(objectiveInput({ ...f, me: { ...f.me!, dead: true } }, s)).toBeNull();
    expect(objectiveInput({ ...f, me: { ...f.me!, downed: true } }, s)).toBeNull();
  });
});

describe('遗言 and 押宝', () => {
  it('the window is the host’s', () => {
    expect(WILL_SECS).toBe(WILL_TIME);
  });

  it('one line, within the time; a refusal gives it back', () => {
    const w = new WillState();
    expect(w.phase(10)).toBe('none');
    w.died(100);
    expect(w.phase(100)).toBe('open');
    expect(w.left(110.2)).toBe(30);
    expect(w.say('accuse', 5, 110)).toBe(true);
    expect(w.phase(111)).toBe('said');
    expect(w.say('vouch', 6, 112)).toBe(false);
    w.refused(111);
    expect(w.phase(112)).toBe('open');
    expect(w.phase(100 + WILL_SECS)).toBe('late');
    expect(w.say('accuse', 5, 150)).toBe(false);
    w.reset();
    expect(w.phase(150)).toBe('none');
  });

  it('names the living, not yourself, not the one crown — but either of two', () => {
    const ps = table(5, { 2: { alive: false, role: 'rebel' } });
    expect(willTargets(ps, 101).map((p) => p.entityId)).toEqual([103, 104]);
    expect(willTargets(table(5, { 1: { role: 'lord' } }), 104).map((p) => p.entityId)).toEqual([100, 101, 102, 103]);
  });

  it('the first bet of a match stands and is settled at the end', () => {
    const match = {};
    expect(betOf(match)).toBeNull();
    expect(placeBet(match, 'rebel')).toBe('rebel');
    expect(placeBet(match, 'lord')).toBe('rebel');
    expect(betOf(match)).toBe('rebel');
    expect(betOf({})).toBeNull();
    expect(betResult('rebel', 'rebel')).toMatchObject({ won: true, zh: '押宝：你押反贼赢，押中了！' });
    for (const s of BET_SIDES) expect(betResult(s, 'draw').won).toBe(false);
  });
});

describe('first-match guide', () => {
  it('three short lines per role, counts from the public table only', () => {
    for (const role of ALL_ROLES)
      for (const lang of ['zh', 'en'] as const) {
        const g = guideRole(role, { players: table(8), mode: 'standard' }, lang);
        for (const line of [g.win, g.who, g.first]) expect(line.length, line).toBeLessThanOrEqual(lang === 'zh' ? 28 : 84);
      }
    expect(guideRole('rebel', { players: table(8), mode: 'standard' }, 'zh').who).toContain('3 名同伙');
    expect(guideRole('lord', { players: table(6, { 1: { role: 'double' } }), mode: 'chaos' }, 'zh').who).toContain('几名反贼');
  });
});

describe('the T wheel', () => {
  const hero = (seat: number) => ({ seat, entityId: 100 + seat, heroId: HEROES[seat].id });

  it('nine entries on the keys 1–9, 冤枉 as the tenth while accused', () => {
    const c = wheelChoices();
    expect(c.map((x) => x.kind)).toEqual(['claim', 'claim', 'claim', 'name', 'name', 'quick', 'quick', 'quick', 'quick']);
    const d = wheelChoices({ aim: null, accuser: hero(3), heroes: [] });
    expect(d).toHaveLength(10);
    expect(wheelAction(d[9])).toEqual({ kind: 'quick', id: 'deny:3' });
  });

  it('names the hero under the crosshair and sends his seat; the host accepts the ids', () => {
    const c = wheelChoices({ aim: hero(2), accuser: null, heroes: [hero(2)] });
    expect(wheelLabel(c[3])).toBe(`指认${HERO_BY_ID[HEROES[2].id].nameZh}`);
    expect(wheelAction(c[3])).toEqual({ kind: 'quick', id: 'accuse:2' });
    expect(wheelAction(c[4])).toEqual({ kind: 'quick', id: 'vouch:2' });
    // nobody there: it opens the ring of heroes
    expect(wheelAction(wheelChoices()[3])).toBeNull();
    for (const id of ['accuse:2', 'vouch:7', 'deny:0']) expect(sanitizeAction({ a: 'quickchat', id })).toEqual({ a: 'quickchat', id });
  });
});

describe('widgets (fake DOM)', () => {
  let restore: () => void;
  beforeAll(() => {
    restore = installFakeDom();
  });
  afterAll(() => restore());

  it('Wheel: 指认 without a target asks for whom, then sends the seat; ↩ goes back', () => {
    const sent: WheelChoice[] = [];
    let closed = 0;
    const w = new Wheel((c) => sent.push(c), () => closed++);
    w.open({ aim: null, accuser: null, heroes: [4, 5, 6].map((s) => ({ seat: s, entityId: 100 + s, heroId: HEROES[s].id })) });
    expect(w.pickIndex(3)).toBe(true);
    expect(sent).toEqual([]);
    expect(fake(w.el).all('hero')).toHaveLength(3);
    fake(w.el).find('wh-center')!.click();
    expect(closed).toBe(0);
    expect(fake(w.el).all('claim')).toHaveLength(3);
    w.pickIndex(4);
    fake(w.el).all('hero')[1].click();
    expect(sent).toEqual([{ kind: 'quick', id: 'vouch:5' }]);
    expect(w.pickIndex(8)).toBe(false);
  });

  it('WillPanel: pick a hero, say it once, then bet', () => {
    const match = {};
    const sent: string[] = [];
    const p = new WillPanel({ match: () => match, send: (id) => sent.push(id), sfx: () => undefined }, null);
    const ps = table(5, { 1: { alive: false, role: 'rebel' } });
    const el = fake(p.el);
    p.update(false, ps, 101, 90, 'zh');
    expect(el.classList.contains('sg-hidden')).toBe(true);
    p.state.died(100);
    p.update(true, ps, 101, 101, 'zh');
    expect(el.textContent).toContain('39 秒');
    expect(el.all('wl-hero')).toHaveLength(3);
    // nobody picked yet: the buttons wait
    el.all('wl-act')[0].click();
    expect(sent).toEqual([]);
    el.all('wl-hero')[1].click();
    p.update(true, ps, 101, 102, 'zh');
    el.all('wl-act')[0].click();
    expect(sent).toEqual(['accuse:3']);
    p.update(true, ps, 101, 103, 'zh');
    expect(el.textContent).toContain('遗言已出');
    el.all('wl-side')[1].click();
    p.update(true, ps, 101, 104, 'zh');
    expect(betOf(match)).toBe('rebel');
    expect(el.textContent).toContain('你押反贼赢');
  });

  const setup = (o: ConstructorParameters<typeof MockView>[0] = {}) => {
    const view = new MockView({ lively: false, ...o });
    const feed = new KillFeed();
    const chat = new ChatBox(() => undefined, () => undefined);
    const announcer = new Announcer();
    const sent: string[] = [];
    let aim: EntityId | null = null;
    const story = new StoryHud({ view: () => view, mode: () => 'standard', isTouch: () => false, aimTarget: () => aim, send: (id) => sent.push(id), sfx: () => undefined, portraits: null, feed, chat, announcer });
    const frame = (now: number) => {
      const f = { now, dt: 0.016, elapsed: view.elapsed(), me: view.local(), myEnt: view.get(view.myId), focus: undefined, spectateId: null, ents: view.entities(), zone: view.zone(), players: view.players(), lang: 'zh' as const, touch: false };
      story.update(f);
    };
    return { view, feed, chat, announcer, story, sent, frame, setAim: (id: EntityId | null) => (aim = id) };
  };

  it('StoryHud: accused → a framed row, the chat line, the objective, 冤枉 on the wheel', () => {
    const s = setup();
    s.frame(1);
    const ev: GameEvent = { t: 'quickchat', who: 104, id: 'accuse', target: s.view.myId, why: 'hitLord' };
    expect(s.story.onEvent(ev, 1.1)).toBe(true);
    const row = fake(s.feed.el).find('w-me')!;
    expect(row.textContent).toContain('你');
    expect(row.textContent).toContain('打主公');
    expect(fake(s.chat.el).textContent).toMatch(/主公/);
    s.frame(1.2);
    expect(s.story.objective?.key).toBe('accused');
    expect(s.story.wheelContext(2).accuser?.entityId).toBe(104);
    expect(s.story.wheelContext(60).accuser).toBeNull();
    // ordinary quick chat stays with the HUD
    expect(s.story.onEvent({ t: 'quickchat', who: 104, id: 'thanks' }, 3)).toBe(false);
  });

  it('StoryHud: the crosshair hero is remembered for a moment, never the Lord or the dead', () => {
    const s = setup();
    s.setAim(104);
    s.frame(1);
    s.setAim(null);
    s.frame(1.5);
    expect(s.story.wheelContext(1.6).aim?.seat).toBe(4);
    expect(s.story.wheelContext(4).aim).toBeNull();
    s.setAim(100);
    s.frame(5);
    expect(s.story.wheelContext(5).aim).toBeNull();
    expect(s.story.wheelContext(5).heroes.map((x) => x.entityId)).not.toContain(105);
  });

  it('StoryHud: a 密诏 — the table sees who read whom, only the reader sees the role', () => {
    const s = setup();
    s.story.onEvent({ t: 'edict', who: 104, target: 106 }, 1);
    expect(fake(s.feed.el).textContent).toMatch(/用密诏查了.*的身份/);
    expect(s.story.edict.isOpen).toBe(false);
    // your own: the public copy adds nothing, the private one opens the card
    const rows = fake(s.feed.el).children.length;
    s.story.onEvent({ t: 'edict', who: s.view.myId, target: 106 }, 2);
    expect(s.story.edict.isOpen).toBe(false);
    s.story.onEvent({ t: 'edict', who: s.view.myId, target: 106, role: 'rebel', privateTo: s.view.myId }, 2);
    expect(s.story.edict.isOpen).toBe(true);
    expect(fake(s.feed.el).children).toHaveLength(rows);
    expect(fake(s.story.edict.el).textContent).toContain('反贼');
    expect(fake(s.story.edict.el).textContent).toContain('只有你知道');
    s.frame(6);
    expect(s.story.edict.isOpen).toBe(false);
    // you were read
    s.story.onEvent({ t: 'edict', who: 104, target: s.view.myId }, 7);
    expect(fake(s.feed.el).find('w-me')?.textContent).toContain('你的身份');
  });

  it('StoryHud: a death is announced with what is left; yours opens the last words', () => {
    const s = setup();
    const e = s.view.get(106)!;
    s.story.onEvent({ t: 'death', target: 106, kind: 'hero', role: 'rebel', heroId: e.sub, name: 'x' }, 1);
    expect(s.announcer.lastInfo?.sub).toBe('还剩 2 名反贼');
    expect(s.story.will.state.phase(s.view.elapsed())).toBe('none');
    s.story.onEvent({ t: 'death', target: s.view.myId, kind: 'hero', role: 'loyalist' }, 2);
    expect(s.story.will.state.phase(s.view.elapsed())).toBe('open');
    s.story.onEvent({ t: 'revived', target: s.view.myId, by: 104, recall: true } as GameEvent, 3);
    expect(s.story.will.state.phase(s.view.elapsed())).toBe('none');
  });

  it('StoryHud: an airdrop is the objective until somebody opens it', () => {
    const s = setup({ role: 'rebel' });
    s.frame(1);
    s.story.onEvent({ t: 'airdrop', pos: { x: 0, y: 0, z: 0 }, id: 302 }, 1.1);
    s.frame(2);
    expect(s.story.objective?.key).toBe('airdrop');
    s.view.get(302)!.flags |= 1 << 20; // VF_OPENED
    s.frame(3);
    expect(s.story.objective?.key).not.toBe('airdrop');
  });
});
