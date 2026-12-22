// 指认 / 担保 / 喊冤 (quickchat ids accuse / vouch / deny): the words. One event gives
//  - speechText():   the full spoken line, as the speaker says it (chat log);
//  - speechBubble(): a short version for the bubble over his head;
//  - whyTag():       the reason in two or three words (feed rows, 战报).
// A line has a few natural variants; which one is drawn from the ids in the event, so the same
// event reads the same everywhere and on every screen. Pure (no DOM): the renderer's head
// bubbles use it too. Whether a line is TRUE is never hinted at here — nobody knows during a match.
import type { AccuseWhy, EntityId, GameEvent } from '../core/types';
import { ACCUSE_CHAT, DENY_CHAT, VOUCH_CHAT } from '../core/types';
import { HERO_BY_ID } from '../data';
import type { Lang } from '../game/settings';

export type SpeechKind = 'accuse' | 'vouch' | 'deny';

/** An accuse / vouch / deny line, resolved to heroes. */
export interface Speech {
  kind: SpeechKind;
  who: EntityId;
  /** whom it is about (deny: the hero who accused the speaker) */
  target?: EntityId;
  /** hero id of the target (undefined: unknown) */
  targetHero?: string;
  why?: AccuseWhy;
}

type Pair = readonly [zh: string, en: string];
/** 'said': no reason given (a player's own line) */
type Reason = AccuseWhy | 'said';

/** {t}: the hero's name, {p}: 他 / 她 (the English lines need no pronoun) */
const ACCUSE: Partial<Record<Reason, readonly Pair[]>> = {
  hitLord: [
    ['{t}刚才在打主公，{p}是反贼！', '{t} was just shooting the Lord. That is a Rebel!'],
    ['我亲眼看见{t}朝主公开枪，反贼！', 'I saw {t} open fire on the Lord. Rebel!'],
    ['都看清楚了，{t}在打主公！', 'Look, everyone: {t} is attacking the Lord!'],
  ],
  hitLoyal: [
    ['{t}在打忠臣，{p}是反贼！', '{t} is shooting a Loyalist. Rebel!'],
    ['{t}专挑忠臣打，肯定是反贼！', '{t} keeps going for the Loyalists. Must be a Rebel!'],
    ['{t}朝忠臣下手，别信{p}！', '{t} turned on a Loyalist. No trust there!'],
  ],
  helpedRebel: [
    ['{t}在帮反贼，他们是一伙的！', '{t} is helping the Rebels. Same gang!'],
    ['{t}帮了反贼一把，{p}也是反贼！', '{t} just helped a Rebel. Another one!'],
    ['跟反贼站一边的，就是{t}！', 'Guess who sides with the Rebels: {t}!'],
  ],
  killedLoyal: [
    ['{t}杀了忠臣，{p}是反贼！', '{t} killed a Loyalist. Rebel!'],
    ['忠臣死在{t}手里，拿下{p}！', 'A Loyalist died by the hand of {t}. Take the killer down!'],
    ['{t}手上有忠臣的血！', '{t} has loyal blood on both hands!'],
  ],
  // (true of a rebel and of the 内奸 alike: the reader may have seen either)
  edict: [
    ['我看过密诏，{t}不是忠臣！', 'I read the edict: {t} is no Loyalist!'],
    ['密诏写得清清楚楚，{t}是主公的敌人！', 'The edict is clear: {t} is an enemy of the Lord!'],
    ['我用密诏查过{t}，千万别信{p}！', 'I had the edict on {t}. Do not trust that one!'],
  ],
  hunch: [
    ['我觉得{t}不对劲，像反贼。', 'Something is off about {t}. Smells like a Rebel.'],
    ['盯紧{t}，{p}多半是反贼。', 'Keep an eye on {t}. Probably a Rebel.'],
    ['{t}一直鬼鬼祟祟的，小心{p}！', '{t} has been sneaking around. Careful!'],
  ],
  will: [
    ['临死说一句：{t}是反贼！', 'My last words: {t} is a Rebel!'],
    ['记住我的遗言，小心{t}，{p}是反贼！', 'Remember this when I am gone: {t} is a Rebel!'],
    ['别管我了，去抓{t}！{p}是反贼！', 'Forget me, get {t}! That is a Rebel!'],
  ],
  said: [
    ['{t}是反贼！', '{t} is a Rebel!'],
    ['我指认{t}，{p}是反贼！', 'I accuse {t}: a Rebel!'],
    ['大家小心，{t}是反贼！', 'Careful, everyone: {t} is a Rebel!'],
  ],
};

const VOUCH: Partial<Record<Reason, readonly Pair[]>> = {
  edict: [
    ['我看过密诏，{t}是忠臣，我担保！', 'I read the edict: {t} is loyal. You have my word!'],
    ['密诏写着呢，{t}是自己人！', 'It is in the edict: {t} is one of us!'],
    ['我用密诏查过{t}，是忠臣，别打{p}！', 'I had the edict on {t}: loyal. Hold your fire!'],
  ],
  foughtRebel: [
    ['{t}在打反贼，是自己人！', '{t} is fighting the Rebels. One of us!'],
    ['{t}跟反贼拼过命，我担保{p}！', '{t} fought the Rebels hard. I vouch for that!'],
    ['杀反贼的是{t}，别误伤{p}！', '{t} is the one killing Rebels. Mind your fire!'],
  ],
  savedLord: [
    ['{t}一直护着主公，是忠臣！', '{t} keeps guarding the Lord. Loyal!'],
    ['{t}替主公挡过枪，我担保{p}！', '{t} took fire for the Lord. I vouch for that!'],
  ],
  hunch: [
    ['我看{t}像忠臣，先别打{p}。', '{t} looks loyal to me. Hold your fire.'],
    ['我信{t}，是自己人。', 'I trust {t}. One of us.'],
  ],
  will: [
    ['临死说一句：{t}是忠臣，别打{p}！', 'My last words: {t} is loyal. Do not shoot!'],
    ['记住我的遗言，信{t}，{p}是忠臣！', 'Remember this when I am gone: trust {t}!'],
  ],
  said: [
    ['{t}是忠臣，我担保！', '{t} is loyal. You have my word!'],
    ['别打{t}，{p}是自己人！', 'Do not shoot {t}, one of us!'],
    ['我替{t}担保，{p}是忠臣！', 'I vouch for {t}: a Loyalist!'],
  ],
};

const DENY: readonly Pair[] = [
  ['冤枉！{t}才可疑！', 'Not true! {t} is the shady one!'],
  ['我不是反贼！{t}在乱咬人！', 'I am no Rebel! {t} is making things up!'],
  ['{t}血口喷人，我是清白的！', '{t} is slandering me. I am innocent!'],
];
const DENY_PLAIN: Pair = ['冤枉！我不是反贼！', 'Not true! I am no Rebel!'];

const BUBBLE: Record<'accuse' | 'vouch', Partial<Record<Reason, Pair>> & { said: Pair }> = {
  accuse: {
    hitLord: ['{t}打主公，反贼！', '{t} shot the Lord!'],
    hitLoyal: ['{t}打忠臣，反贼！', '{t} shot a Loyalist!'],
    helpedRebel: ['{t}在帮反贼！', '{t} helps the Rebels!'],
    killedLoyal: ['{t}杀了忠臣！', '{t} killed a Loyalist!'],
    edict: ['密诏：{t}不忠！', 'Edict: {t} is no ally!'],
    hunch: ['{t}很可疑…', '{t} looks shady…'],
    said: ['{t}是反贼！', '{t} is a Rebel!'],
  },
  vouch: {
    edict: ['密诏：{t}是忠臣！', 'Edict: {t} is loyal!'],
    foughtRebel: ['{t}在打反贼！', '{t} fights the Rebels!'],
    savedLord: ['{t}在护主！', '{t} guards the Lord!'],
    said: ['{t}是忠臣！', '{t} is loyal!'],
  },
};

const WHY_TAG: Record<AccuseWhy, Pair> = {
  hitLord: ['打主公', 'shot the Lord'],
  hitLoyal: ['打忠臣', 'shot a Loyalist'],
  helpedRebel: ['帮反贼', 'helped a Rebel'],
  killedLoyal: ['杀忠臣', 'killed a Loyalist'],
  edict: ['看过密诏', 'read the edict'],
  hunch: ['凭直觉', 'a hunch'],
  will: ['遗言', 'last words'],
  foughtRebel: ['打反贼', 'fought Rebels'],
  savedLord: ['护主公', 'guarded the Lord'],
};

/** Stable 0..n-1 pick for an event's ids (same event → same words on every client, no randomness kept). */
export function stablePick(n: number, ...ids: readonly (number | string | undefined)[]): number {
  let x = 2166136261;
  for (const id of ids) {
    const s = `${id ?? ''}|`;
    for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  }
  // (FNV's low bits alone cycle with the last id: fold the high ones in)
  x ^= x >>> 15;
  return n > 0 ? (x >>> 0) % n : 0;
}

/** The hero's name as a speaker says it. */
function nameOf(heroId: string | undefined, lang: Lang): string {
  const d = heroId ? HERO_BY_ID[heroId] : undefined;
  return d ? (lang === 'en' ? d.nameEn : d.nameZh) : lang === 'en' ? 'that one' : '那个人';
}

function fill(p: Pair, s: Speech, lang: Lang): string {
  const she = s.targetHero ? HERO_BY_ID[s.targetHero]?.gender === 'female' : false;
  return (lang === 'en' ? p[1] : p[0]).replaceAll('{t}', nameOf(s.targetHero, lang)).replaceAll('{p}', she ? '她' : '他');
}

/** accuse / vouch / deny, or null for every other quick chat. */
export function speechKind(id: string): SpeechKind | null {
  return id === ACCUSE_CHAT || id === VOUCH_CHAT || id === DENY_CHAT ? id : null;
}

/** The event as a Speech (null: another quick chat; or an accusation naming nobody). */
export function speechOf(ev: Extract<GameEvent, { t: 'quickchat' }>, heroOf: (id: EntityId) => string | undefined): Speech | null {
  const kind = speechKind(ev.id);
  if (!kind || (ev.target === undefined && kind !== 'deny')) return null;
  return { kind, who: ev.who, target: ev.target, targetHero: ev.target !== undefined ? heroOf(ev.target) : undefined, why: ev.why };
}

/** What the speaker says, in full. */
export function speechText(s: Speech, lang: Lang): string {
  if (s.kind === 'deny') return fill(s.targetHero ? DENY[stablePick(DENY.length, s.who, s.target)] : DENY_PLAIN, s, lang);
  const table = s.kind === 'accuse' ? ACCUSE : VOUCH;
  const list = table[s.why ?? 'said'] ?? table.said!;
  return fill(list[stablePick(list.length, s.who, s.target, s.kind, s.why)], s, lang);
}

/** The bubble over the speaker's head: short enough for a nameplate. */
export function speechBubble(s: Speech, lang: Lang): string {
  if (s.kind === 'deny') return lang === 'en' ? 'Not true!' : '冤枉！';
  const b = BUBBLE[s.kind];
  return fill(b[s.why ?? 'said'] ?? b.said, s, lang);
}

/** The reason the speaker gives, in a few words ('' when none was given). */
export function whyTag(why: AccuseWhy | undefined, lang: Lang): string {
  const w = why ? WHY_TAG[why] : undefined;
  return w ? (lang === 'en' ? w[1] : w[0]) : '';
}
