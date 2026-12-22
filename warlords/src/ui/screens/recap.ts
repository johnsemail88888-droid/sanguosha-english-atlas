// 战报: the story of the match on the end screen, worded from GameResult.recap (sim/recap.ts):
// 称号 cards, a timeline of key moments with the lies marked, and the table with damage and
// "claimed X, was Y". The pure half (which awards, which moments, the words) is unit-tested;
// renderStory() at the end builds the DOM for gameOver.ts.
import type { EntityId, GameResult, MatchRecap, PublicPlayerView, RecapAward, RecapMoment, RoleId } from '../../core/types';
import { HERO_BY_ID } from '../../data';
import { h } from '../dom';
import { fmtTime, getLang, heroName, roleName, t, tx } from '../i18n';
import { roleInk } from '../theme';
import { whyTag } from '../speech';
import { heroIcon, roleSeal, type PortraitCache } from '../widgets';
import { roleCardBadge } from '../artIcons';

type AwardId = RecapAward['id'] | 'mvp';

export interface AwardCard {
  id: AwardId;
  who: EntityId;
  on?: EntityId;
  n?: number;
}

/** cards at most: two rows of three */
export const MAX_AWARDS = 6;
/** timeline rows before 「展开全部」 */
export const KEY_MOMENTS = 14;

/** the drama first: who lied, who saw through it, who was wronged … the plain numbers last */
const AWARD_ORDER: readonly RecapAward['id'][] = ['bestLiar', 'detective', 'framed', 'lordSlayer', 'bodyguard', 'comeback', 'topDamage', 'misfire', 'nemesis', 'medic'];

export const AWARD_TITLE: Record<AwardId, readonly [zh: string, en: string]> = {
  mvp: ['最佳武将', 'MVP'],
  bestLiar: ['影帝', 'Best Liar'],
  detective: ['神探', 'Detective'],
  framed: ['最冤', 'Most Wronged'],
  lordSlayer: ['弑主', 'Lordslayer'],
  bodyguard: ['护驾有功', 'Royal Guard'],
  topDamage: ['火力王', 'Top Gun'],
  medic: ['妙手', 'Miracle Hands'],
  misfire: ['误伤王', 'Friendly Fire'],
  comeback: ['绝处逢生', 'Never Say Die'],
  nemesis: ['冤家路窄', 'Sworn Enemies'],
};

/**
 * The cards to show: the MVP, then the awards in AWARD_ORDER — your own ones always make it, and
 * a hero who already has a card gives way to one without (as long as there are others).
 */
export function pickAwards(recap: MatchRecap, mvp: EntityId | undefined, me: EntityId | null, max = MAX_AWARDS): AwardCard[] {
  const out: AwardCard[] = mvp !== undefined ? [{ id: 'mvp', who: mvp }] : [];
  const rank = (a: RecapAward): number => {
    const i = AWARD_ORDER.indexOf(a.id);
    return i < 0 ? AWARD_ORDER.length : i;
  };
  // (an award this build has no words for — a newer host — is left out)
  const pool = recap.awards.filter((a) => AWARD_TITLE[a.id]).sort((a, b) => rank(a) - rank(b));
  const mine = (a: RecapAward): boolean => me !== null && (a.who === me || (a.id === 'nemesis' && a.on === me));
  const chosen = new Set<RecapAward>();
  const room = (): boolean => out.length + chosen.size < max;
  for (const a of pool) if (room() && mine(a)) chosen.add(a);
  const has = (id: EntityId): boolean => out.some((c) => c.who === id) || [...chosen].some((c) => c.who === id);
  for (const a of pool) if (room() && !chosen.has(a) && !has(a.who)) chosen.add(a);
  for (const a of pool) if (room()) chosen.add(a);
  return [...out, ...pool.filter((a) => chosen.has(a))];
}

/** One witty line per card. `name`: a hero's name in the current language. */
export function awardLine(a: AwardCard, name: (id: EntityId | undefined) => string, recap?: MatchRecap): string {
  const n = Math.round(a.n ?? 0);
  const on = name(a.on);
  switch (a.id) {
    case 'mvp':
      return tx('这一局，谁都绕不开的人', 'The one nobody could get around');
    case 'bestLiar': {
      const claim = recap?.moments.filter((m) => m.k === 'claim' && m.lie && m.who === a.who).at(-1)?.role;
      const time = fmtTime(n);
      return claim
        ? tx('自称{r}，演了 {time}，脸都没红一下', 'Posed as {r} for {time} without a blush', { r: roleName(claim), time })
        : tx('演了 {time}，脸都没红一下', 'Kept the act up for {time} without a blush', { time });
    }
    case 'detective':
      return n > 1 ? tx('指认说中了 {n} 个人', 'Saw through {n} heroes', { n }) : tx('一眼看穿了一个', 'Saw right through one of them');
    case 'framed':
      return n > 1 ? tx('明明是自己人，却被 {n} 个人喊打', 'Loyal all along, and accused by {n} heroes', { n }) : tx('忠心耿耿，却被当成反贼', 'Loyal to the bone, called a Rebel anyway');
    case 'lordSlayer':
      return tx('主公{on}，就倒在这双手里', 'The Lord {on} fell to these very hands', { on });
    case 'bodyguard':
      return tx('谁动主公就打谁，还回去 {n} 点伤害', 'Paid the Lord’s attackers back with {n} damage', { n });
    case 'topDamage':
      return tx('全场最吵的枪：{n} 点伤害', 'The loudest gun on the field: {n} damage', { n });
    case 'medic': {
      const heal = recap?.heroes.find((x) => x.id === a.who)?.healing ?? 0;
      if (n > 0) return tx('从鬼门关拉回 {n} 条命', n > 1 ? 'Pulled {n} heroes back from the brink' : 'Pulled a hero back from the brink', { n });
      return tx('一共奶回 {heal} 点体力', 'Mended {heal} HP in all', { heal });
    }
    case 'misfire':
      return tx('打自己人最认真：{n} 点误伤', 'Shot their own side the hardest: {n} damage', { n });
    case 'comeback':
      return tx('倒下 {n} 次，爬起来 {n} 次，还赢了', 'Knocked down {n} times, up {n} times, and won', { n });
    case 'nemesis':
      return tx('和{on}见面就开打，每人至少挨了 {n} 点', 'Never met {on} without a fight: {n}+ damage each way', { on, n });
  }
}

const WEIGHT: Record<RecapMoment['k'], number> = { kill: 5, edict: 4, misfire: 4, recall: 4, claim: 3, accuse: 2, vouch: 2, down: 0 };

function weightOf(m: RecapMoment): number {
  // the lies are what everybody wants to see; so is what a 密诏 or a dying man said
  return WEIGHT[m.k] + (m.lie ? 2 : 0) + (m.why === 'edict' || m.why === 'will' ? 1 : 0);
}

/** The moments worth a row, in order: the same line said twice once, no knocks (a kill tells it), at most `max`. */
export function keyMoments(all: readonly RecapMoment[], max = KEY_MOMENTS): RecapMoment[] {
  const seen = new Set<string>();
  const list = all.filter((m) => {
    if (m.k === 'down' || !WEIGHT[m.k]) return false;
    if (m.k !== 'claim' && m.k !== 'accuse' && m.k !== 'vouch') return true;
    const key = `${m.k}|${m.who}|${m.on ?? ''}|${m.role ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (list.length <= max) return list;
  const keep = new Set(
    list
      .map((m, i) => ({ i, w: weightOf(m) }))
      .sort((a, b) => b.w - a.w || a.i - b.i)
      .slice(0, max)
      .map((x) => x.i),
  );
  return list.filter((_, i) => keep.has(i));
}

export type MomentMark = 'lie' | 'true' | null;

/** 谎 / ✓: only words can be true or false — and 「是反贼」 about the 内奸 or a bystander is neither. */
export function momentMark(m: RecapMoment, onRole?: RoleId): MomentMark {
  if (m.k === 'accuse' && !m.lie && onRole !== undefined && onRole !== 'rebel') return null;
  return m.k === 'claim' || m.k === 'accuse' || m.k === 'vouch' ? (m.lie ? 'lie' : 'true') : null;
}

export const MOMENT_GLYPH: Record<RecapMoment['k'], string> = { claim: '跳', accuse: '指', vouch: '保', edict: '诏', kill: '斩', down: '倒', recall: '魂', misfire: '误' };

/** A timeline row in words. `roleOf`: the real role (everything is open now). */
export function momentLine(m: RecapMoment, name: (id: EntityId | undefined) => string, roleOf: (id: EntityId | undefined) => RoleId | undefined): string {
  const who = name(m.who);
  const on = name(m.on);
  const r = roleName(m.role);
  const theirs = roleName(roleOf(m.on));
  switch (m.k) {
    case 'claim':
      return tx('{who} 自称{r}', '{who} claimed to be {r}', { who, r });
    case 'accuse':
      return tx('{who} 指认 {on} 是反贼', '{who} accused {on}', { who, on });
    case 'vouch':
      return tx('{who} 担保 {on} 是忠臣', '{who} vouched for {on}', { who, on });
    case 'edict':
      return r ? tx('{who} 用密诏看穿 {on}：{r}', '{who} read {on} with an edict: {r}', { who, on, r }) : tx('{who} 用密诏查了 {on}', '{who} read {on} with an edict', { who, on });
    case 'kill':
      return m.who === m.on || m.on === undefined
        ? tx('{on}（{theirs}）倒在乱军或烽火圈里', '{on} ({theirs}) fell to the wilds or the zone', { on: on || who, theirs })
        : tx('{who} 击杀 {on}（{theirs}）', '{who} killed {on} ({theirs})', { who, on, theirs });
    case 'down':
      return tx('{who} 击倒 {on}', '{who} knocked {on} down', { who, on });
    case 'recall':
      return tx('{who} 为 {on} 招魂，把人叫了回来', '{who} called {on} back from the dead', { who, on });
    case 'misfire':
      return tx('主公 {who} 误杀忠良，丢光了家当', 'The Lord {who} killed a loyal hero and dropped everything', { who });
  }
}

export interface StoryRow {
  entityId: EntityId;
  damage: number;
  /** the last role he claimed, and whether that was a lie */
  claim?: { role: RoleId; lie: boolean };
  diedAt?: number;
  killedBy?: EntityId;
}

/** What the recap adds to a seat's row. */
export function storyRow(id: EntityId, recap: MatchRecap, player?: Pick<PublicPlayerView, 'claim'>, role?: RoleId): StoryRow {
  const line = recap.heroes.find((x) => x.id === id);
  const said = recap.moments.filter((m) => m.k === 'claim' && m.who === id && m.role).at(-1);
  const claim = said?.role ? { role: said.role, lie: !!said.lie } : player?.claim ? { role: player.claim, lie: role !== undefined && role !== player.claim } : undefined;
  return { entityId: id, damage: line?.damage ?? 0, claim, diedAt: line?.diedAt, killedBy: line?.killedBy };
}

/** A recap with something to show (an empty one keeps the plain screen). */
export function hasStory(result: GameResult): result is GameResult & { recap: MatchRecap } {
  const r = result.recap;
  return !!r && Array.isArray(r.heroes) && Array.isArray(r.moments) && Array.isArray(r.awards) && r.heroes.length > 0;
}

// ── DOM ──────────────────────────────────────────────────────────────────────

export interface StoryTableRow {
  entityId: EntityId;
  seat: number;
  name: string;
  heroId: string;
  role: RoleId | undefined;
  kills: number;
  won: boolean;
  res: 'won' | 'lost' | 'draw';
  mvp: boolean;
  isMe: boolean;
  isBot: boolean;
}

/** The scrolling part of the end screen: 称号, 关键时刻, 众将. */
export function renderStory(result: GameResult & { recap: MatchRecap }, rows: readonly StoryTableRow[], players: readonly PublicPlayerView[], me: EntityId | null, portraits: PortraitCache): HTMLElement {
  const recap = result.recap;
  const heroOf = (id: EntityId | undefined): string => rows.find((r) => r.entityId === id)?.heroId ?? '';
  const name = (id: EntityId | undefined): string => (id === undefined ? '' : heroName(heroOf(id)) || `#${id}`);
  const roleOf = (id: EntityId | undefined): RoleId | undefined => rows.find((r) => r.entityId === id)?.role;
  const en = getLang() === 'en';

  const cards = pickAwards(recap, result.mvp, me).map((a, i) =>
    h('li', { class: `aw-card aw-${a.id}${a.who === me ? ' me' : ''}`, style: `--i:${i}`, data: { award: a.id } },
      h('div', { class: 'aw-face' }, heroOf(a.who) ? portraits.layer(heroOf(a.who), 256) : null),
      h('div', { class: 'aw-text' },
        h('b', { class: 'aw-title' }, tx(...AWARD_TITLE[a.id])),
        h('span', { class: 'aw-name' }, name(a.who), a.who === me ? h('small', null, tx('（你）', ' (you)')) : null),
        h('span', { class: 'aw-line' }, awardLine(a, name, recap)),
      ),
    ),
  );

  const key = keyMoments(recap.moments);
  const all = keyMoments(recap.moments, Infinity);
  const list = h('ol', { class: 'tl-list' });
  const row = (m: RecapMoment): HTMLElement => {
    const mark = momentMark(m, roleOf(m.on));
    const why = whyTag(m.why, en ? 'en' : 'zh');
    const mine = m.who === me || m.on === me;
    return h('li', { class: `tl-row k-${m.k}${mark ? ` ${mark}` : ''}${mine ? ' me' : ''}` },
      h('span', { class: 'tl-t' }, fmtTime(m.t)),
      h('span', { class: 'tl-g', aria: { hidden: 'true' } }, MOMENT_GLYPH[m.k]),
      h('span', { class: 'tl-x' }, momentLine(m, name, roleOf), why ? h('small', null, why) : null),
      mark === 'lie' ? h('span', { class: 'tl-m lie' }, tx('谎', 'lie')) : mark === 'true' ? h('span', { class: 'tl-m true', title: tx('真话', 'true') }, '✓') : null,
    );
  };
  const fill = (ms: readonly RecapMoment[]): void => list.replaceChildren(...ms.map(row));
  fill(key);
  let more: HTMLButtonElement | null = null;
  if (all.length > key.length) {
    more = h('button', { class: 'tl-more', type: 'button' }, tx('展开全部 {n} 条', 'Show all {n}', { n: all.length }));
    more.addEventListener('click', () => {
      fill(all);
      more?.remove();
    });
  }

  const table = h('table', { class: 'sg-table over-table story-table' },
    h('thead', null, h('tr', null,
      h('th', null, t('score.hero')),
      h('th', { class: 'c-player' }, t('score.player')),
      h('th', null, t('score.role')),
      h('th', { class: 'num' }, tx('伤害', 'Damage')),
      h('th', { class: 'num' }, t('score.kills')),
      h('th', null, tx('结局', 'Fate')),
    )),
    h('tbody', null, rows.map((r) => {
      const s = storyRow(r.entityId, recap, players.find((p) => p.entityId === r.entityId), r.role);
      const fate = s.diedAt === undefined ? tx('存活', 'Survived') : tx('{t} 阵亡', 'Died {t}', { t: fmtTime(s.diedAt) });
      return h('tr', { class: `${r.isMe ? 'me' : ''}${r.won ? ' won' : ''}` },
        h('td', null, h('span', { class: 'hero-cell' }, heroIcon(portraits, r.heroId || undefined, HERO_BY_ID[r.heroId]?.kingdom, '1.5em'), h('span', null, heroName(r.heroId) || '—', r.mvp ? h('span', { class: 'mvp' }, 'MVP') : null))),
        h('td', { class: 'c-player' }, r.name, r.isBot ? h('span', { class: 'sg-chip bot' }, t('common.bot')) : null, r.isMe ? h('span', { class: 'you' }, tx(`（${t('common.you')}）`, ` (${t('common.you')})`)) : null),
        h('td', null, r.role ? h('span', { class: 'role-cell', style: `color:${roleInk(r.role)}` }, roleCardBadge(r.role, () => roleSeal(r.role!, '1.6em'), 'go-card'), h('span', { class: 'rl' }, roleName(r.role), claimNote(s))) : '—'),
        h('td', { class: 'num' }, String(s.damage)),
        h('td', { class: 'num' }, String(r.kills)),
        h('td', { class: 'c-fate' }, h('span', { class: `res ${r.res === 'won' ? 'w' : r.res === 'draw' ? 'd' : 'l'}` }, t(r.res === 'won' ? 'over.won' : r.res === 'draw' ? 'over.drawn' : 'over.lost')), h('small', null, fate)),
      );
    })),
  );

  return h('div', { class: 'over-story', tabindex: 0 },
    cards.length ? h('ul', { class: 'aw-list' }, cards) : null,
    h('div', { class: 'st-cols' },
      all.length
        ? h('section', { class: 'st-time' }, h('h3', { class: 'sg-h3' }, tx('战报', 'How it went'), h('small', { class: 'tl-key' }, tx('谎：假话　✓：真话', 'lie: untrue   ✓: true'))), list, more)
        : null,
      h('section', { class: 'st-table' }, h('h3', { class: 'sg-h3' }, tx('众将', 'The heroes')), h('div', { class: 'sg-table-wrap' }, table)),
    ),
  );
}

/** 「自称忠臣」 under the real role; a lie is struck out. */
function claimNote(s: StoryRow): HTMLElement | null {
  if (!s.claim) return null;
  return h('small', { class: `claimed${s.claim.lie ? ' lie' : ''}` }, tx('自称{r}', 'claimed {r}', { r: roleName(s.claim.role) }));
}
