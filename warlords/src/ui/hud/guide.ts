// First-match guidance: a dismissible hint card shown in the player's first two
// matches (counted in localStorage). Three lines for the role you were dealt — how you
// win, who is probably with you, what to do first — then the controls in a few words
// each (shoot, skills, squad, T …). Touch players get the on-screen buttons instead of keys.
import type { RoleId } from '../../core/types';
import { h } from '../dom';
import { roleName, t, tx } from '../i18n';
import { touchLabel, type TouchKey } from '../short';
import { keyCap, roleSeal } from '../widgets';
import { dealt, type TableFacts } from './roleTable';
import { isMac } from '../perfcheck';
import { getLang } from '../i18n';
import { onTap } from '../dom';

export const GUIDE_KEY = 'sgwl.guide.v1';
/** matches the card is shown in */
export const GUIDE_MATCHES = 2;

function store(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** How many matches already showed the guide (never = a large number). */
export function guideCount(s: Pick<Storage, 'getItem'> | null = store()): number {
  try {
    const n = Number(s?.getItem(GUIDE_KEY) ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

/** Show the guide this match? (true for the first GUIDE_MATCHES matches) */
export function shouldShowGuide(count: number): boolean {
  return count < GUIDE_MATCHES;
}

/**
 * Put the card up now? Not behind the rotate-to-landscape cover (NP-3): a phone held
 * upright sees nothing of the match, so the card (and the showing it counts) waits for
 * the first landscape frame.
 */
export function guideMayMount(rotating: boolean): boolean {
  return !rotating;
}

/**
 * Does the card's fade-out clock run? Only while the card can be read: in play (not
 * behind 「点击进入战场」, a menu or the rotate cover). Turning the phone upright again
 * stops it — the card gets its full time back in landscape.
 */
export function guideClockRuns(o: { overlay: string; rotating: boolean }): boolean {
  return o.overlay === 'none' && !o.rotating;
}

function save(n: number): void {
  try {
    store()?.setItem(GUIDE_KEY, String(n));
  } catch {
    /* storage blocked: the guide simply shows again next time */
  }
}

interface GuideLine {
  keys: string[];
  /** the on-screen button that does the same on touch (none: explained in the text) */
  touch?: TouchKey;
  zh: string;
  en: string;
  /** left off the touch card (it shares a phone screen with the controls: only what counts) */
  noTouch?: true;
  /** goes first when a small phone runs out of room (GUIDE_FIT_STEPS 'fit-min') */
  extra?: true;
  /** a shorter line for the touch card */
  touchZh?: string;
  touchEn?: string;
}

const LINES: readonly GuideLine[] = [
  { keys: ['左键', '右键'], zh: '射击 / 瞄准', en: 'Shoot / aim', touchZh: '右边按钮：射击、瞄准、技能', touchEn: 'Right side: shoot, aim, skills' },
  { keys: ['Q', 'E'], noTouch: true, zh: '武将技能', en: 'Hero skills' },
  { keys: ['Z', 'X', 'C', 'V'], zh: '带兵：跟随、驻守、进攻、冲锋', en: 'Squad: follow, hold, attack, charge', touchZh: '「随」给部曲下令', touchEn: '“Follow” orders your squad' },
  { keys: ['T'], touch: 'wheel', zh: '跳身份、指认反贼（可以撒谎）', en: 'Claim a role, accuse a Rebel (lies allowed)', touchZh: '跳身份、指认（可撒谎）', touchEn: 'Claim, accuse (lies allowed)' },
  { keys: ['F'], touch: 'interact', zh: '拾取 / 开锦囊 / 按住救人', en: 'Pick up / open / hold to revive', touchEn: 'Take / open / hold: revive' },
  { keys: ['Ctrl'], touch: 'dodge', extra: true, zh: '翻滚，瞬间无敌', en: 'Roll, briefly invulnerable', touchEn: 'Roll: invulnerable' },
  { keys: ['Shift'], extra: true, zh: '冲刺', en: 'Sprint', touchZh: '冲刺：摇杆推到底', touchEn: 'Sprint: stick all the way' },
  { keys: ['Tab'], noTouch: true, zh: '战况：谁活着，谁跳了什么', en: 'Scoreboard: who lives, who claimed what' },
];

export interface GuideRole {
  /** how you win */
  win: string;
  /** who is probably with you or against you */
  who: string;
  /** the one thing to do first */
  first: string;
}

/**
 * The three lines for the role you hold. Numbers come from the public role table only (left out
 * when 乱世 leaves them open).
 */
export function guideRole(role: RoleId, table: TableFacts, lang: 'zh' | 'en'): GuideRole {
  const zh = lang !== 'en';
  const loyal = dealt('loyalist', table);
  const rebels = dealt('rebel', table);
  const p = (z: string, e: string): string => (zh ? z : e);
  const reb = rebels === null ? p('几名反贼', 'the Rebels') : p(`${rebels} 名反贼`, `${rebels} Rebels`);
  switch (role) {
    case 'lord':
      return {
        win: p('反贼和内奸全倒下，你就赢', 'You win when every Rebel and the Traitor is down'),
        who: loyal ? p(`有 ${loyal} 名忠臣帮你，${reb}要杀你`, `${loyal} Loyalist${loyal > 1 ? 's' : ''} on your side, ${reb} after your head`) : p(`${reb}要杀你，人人都会自称忠臣`, `${reb} want your head, and everyone claims to be loyal`),
        first: p('先搜装备。谁朝你开枪，谁就可疑，别误杀忠臣', 'Gear up first. Suspect whoever shoots you, and never kill a Loyalist'),
      };
    case 'loyalist':
      return {
        win: p('保住主公，反贼和内奸全倒下就赢', 'Keep the Lord alive until every Rebel and the Traitor is down'),
        who: p(`戴王冠的是主公；${reb}和内奸混在其他人里`, `The crown is the Lord; ${reb} and the Traitor hide among the rest`),
        first: p('先搜装备，再到主公身边，打朝他开枪的人', 'Gear up, join the Lord, shoot whoever shoots the crown'),
      };
    case 'double':
      return {
        win: p('你在主公一边：真主公不死，反贼和内奸全倒下就赢', 'You side with the Lord: keep the real one alive, down the rest'),
        who: p(`大家以为你也是主公，${reb}会来打你`, `Everyone takes you for the Lord, so ${reb} will come for you`),
        first: p('先搜装备，把火力从真主公身上引开', 'Gear up, then draw the fire away from the real Lord'),
      };
    case 'rebel':
      return {
        win: p('杀掉戴王冠的主公就赢', 'You win when the Lord with the crown falls'),
        who: rebels !== null && rebels > 1 ? p(`你还有 ${rebels - 1} 名同伙，但你们互不相识`, `${rebels - 1} more Rebel${rebels > 2 ? 's' : ''} on your side, but nobody knows whom`) : p('同伙和你互不相识，看谁也在打主公', 'Your allies are unknown to you: see who else hits the Lord'),
        first: p('先搜装备，再找同伙一起上，别单挑主公', 'Gear up, then strike together. Never take the Lord alone'),
      };
    case 'traitor':
      return {
        win: p('活到最后，和主公单挑并赢下来', 'Outlive everyone, then beat the Lord one on one'),
        who: p('没有同伙。反贼没死光，主公就不能死', 'No allies. The Lord must not die while the others live'),
        first: p('先搜装备，装成忠臣，哪边弱帮哪边', 'Gear up, pass for a Loyalist, help the weaker side'),
      };
    case 'opportunist':
      return {
        win: p('活到最后，哪边赢你都跟着赢', 'Be alive at the end and you win with either side'),
        who: p('没有敌人也没有同伙，两边都别得罪', 'No allies, no sworn enemies: offend neither side'),
        first: p('先搜装备，离正面交火远一点', 'Gear up and stay clear of the big fights'),
      };
    default:
      return {
        win: p('亲手拿下赏金目标，并活到最后', 'Take down your target yourself and survive to the end'),
        who: p('目标只有你知道，其他人各打各的', 'Only you know the target; the rest fight their own war'),
        first: p('先搜装备，再悄悄靠近目标', 'Gear up, then get close to your target quietly'),
      };
  }
}

/** 演武场·水战: nothing is hidden there, so the card says what the river is good for instead. */
export function riverGuide(lang: 'zh' | 'en'): GuideRole {
  return lang === 'en'
    ? { win: 'Knock out more of them than they of you, in four minutes', who: 'Shoot a lantern: grass and boats burn. Cut a chain and the next boat is saved', first: 'The rope bridge can be shot down. Hold use at the altar drum to turn the wind' }
    : { win: '四分钟内，比对面多击倒几个人', who: '打灯笼点着草和船；打断铁索，后面的船就烧不到', first: '索桥打得断；到祭坛按住互动擂鼓，火会跟着风掉头' };
}

/** The card's lines as shown (touch: the shorter wording where there is one). */
export function guideLines(touch: boolean, lang: 'zh' | 'en'): { touch?: TouchKey; keys: string[]; text: string; extra?: true }[] {
  return LINES.filter((l) => !(touch && l.noTouch)).map((l) => ({
    keys: l.keys,
    touch: l.touch,
    extra: l.extra,
    text: lang === 'en' ? (touch && l.touchEn) || l.en : (touch && l.touchZh) || l.zh,
  }));
}

/**
 * The hint card, for `role` when it is known (`table`: the public role counts). `onClose` runs once when it is dismissed (button, ✕ or timeout).
 * Showing it counts one match; "don't show again" ends the series.
 */
export function createGuideCard(touch: boolean, onClose: () => void, role?: RoleId, table?: TableFacts, river = false): HTMLElement {
  save(guideCount() + 1);
  let closed = false;
  const close = (never: boolean): void => {
    if (closed) return;
    closed = true;
    if (never) save(99);
    card.remove();
    onClose();
  };
  const en = getLang() === 'en';
  const mac = isMac();
  const keysOf = (l: { keys: string[]; touch?: TouchKey }): HTMLElement[] => {
    // a Mac dodges on ⌥ Option (⌃ Control + click is a right-click there)
    if (!touch) return l.keys.map((k) => keyCap(mac && k === 'Ctrl' ? '⌥ Option' : k === '左键' ? tx('左键', 'LMB') : k === '右键' ? tx('右键', 'RMB') : k));
    return l.touch ? [h('span', { class: 'tb-cap' }, touchLabel(l.touch, en ? 'en' : 'zh'))] : [];
  };
  const dismiss = h('button', { class: 'sg-btn small gold', type: 'button' }, t('guide.dismiss'));
  onTap(dismiss, (ev) => {
    ev.stopPropagation();
    close(false);
  });
  const never = h('button', { class: 'sg-btn small ghost', type: 'button' }, t('guide.never'));
  onTap(never, (ev) => {
    ev.stopPropagation();
    close(true);
  });
  const x = h('button', { class: 'gd-x', type: 'button', aria: { label: t('common.close') } }, '✕');
  onTap(x, (ev) => {
    ev.stopPropagation();
    close(false);
  });
  const g = river ? riverGuide(en ? 'en' : 'zh') : role && table ? guideRole(role, table, en ? 'en' : 'zh') : null;
  const card = h('div', { class: 'hud-guide sg-panel sg-corners', role: 'note' },
    x,
    h('h3', { class: 'sg-h3' }, river ? tx('演武场·水战', 'River Battle') : g && role ? [roleSeal(role, '1.35em'), ' ', tx('你是{r}', 'Your role: {r}', { r: roleName(role) })] : t('guide.title')),
    g
      ? h('ul', { class: 'gd-role' },
          h('li', null, h('b', null, tx('怎么赢', 'To win')), h('span', null, g.win)),
          h('li', null, h('b', null, river ? tx('试试看', 'Try') : tx('谁是谁', 'Who')), h('span', null, g.who)),
          h('li', null, h('b', null, river ? tx('还有', 'And') : tx('先做啥', 'First')), h('span', null, g.first)),
        )
      : null,
    h('ul', { class: 'gd-list' },
      guideLines(touch, en ? 'en' : 'zh').filter((l) => !(river && l.keys[0] === 'T')).map((l) =>
        h('li', l.extra ? { class: 'extra' } : null, h('span', { class: 'keys' }, keysOf(l)), h('span', null, l.text)),
      ),
    ),
    h('div', { class: 'gd-actions' }, never, dismiss),
  );
  // clicks on the card never reach the game underneath (no pointer lock, no "click to play")
  card.addEventListener('click', (ev) => ev.stopPropagation());
  card.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  (card as HTMLElement & { closeGuide?: (never: boolean) => void }).closeGuide = close;
  return card;
}

/**
 * Touch layouts tried in turn until the whole card shows (PLATFORM-10): a tighter type, then wider
 * (over the crosshair), then a little into the stick zone (never over the stick's resting place),
 * then without the lines marked `extra`, and at last with the three lines of your role alone.
 */
export const GUIDE_FIT_STEPS = ['fit-tight', 'fit-wide', 'fit-lean', 'fit-min', 'fit-bare'] as const;

/**
 * Touch: the card cannot be scrolled (touches pass through it to the look zone), so it
 * steps through GUIDE_FIT_STEPS until nothing is clipped — the long English lines or a
 * narrow phone get the tighter / wider layouts, 844×390 in Chinese keeps the default one
 * right of the crosshair. `below`: what it must stay above (the health bar). Returns the steps applied.
 */
export function fitGuideCard(card: HTMLElement, below?: HTMLElement | null): string[] {
  for (const c of GUIDE_FIT_STEPS) card.classList.remove(c);
  const cap = (): void => {
    if (!below) return;
    card.style.maxHeight = '';
    const a = card.getBoundingClientRect();
    const b = below.getBoundingClientRect();
    if (b.height > 0 && a.bottom > b.top - 2) card.style.maxHeight = `${Math.max(40, Math.floor(b.top - 2 - a.top))}px`;
  };
  cap();
  const applied: string[] = [];
  for (const c of GUIDE_FIT_STEPS) {
    // reading scrollHeight lays the card out: one short burst when it appears (or the screen turns)
    if (card.scrollHeight <= card.clientHeight + 1) break;
    card.classList.add(c);
    applied.push(c);
    cap();
  }
  return applied;
}
