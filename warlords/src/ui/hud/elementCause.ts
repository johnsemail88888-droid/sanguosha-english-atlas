// Deaths nobody's hand did (火、雷、摔, core/types ElementCause) and rounds that were somebody else's
// (还你的箭): how the feed and the death card say it. An element has no name on it: only the one who
// lit the fire is told, in his own copy of the event.
import type { ElementCause } from '../../core/types';
import { tx } from '../i18n';

/** 「关羽 葬身火海」: what stands after the victim's name. */
export function elementText(cause: ElementCause, downed: boolean): string {
  switch (cause) {
    case 'fire':
      return downed ? tx('被火困住', 'is down in the fire') : tx('葬身火海', 'was lost to the fire');
    case 'shock':
      return downed ? tx('被雷击倒', 'was struck down by lightning') : tx('遭雷击身亡', 'was killed by lightning');
    case 'fall':
      return downed ? tx('坠落重伤', 'fell badly') : tx('坠落身亡', 'fell to his death').replace('his', 'their');
    case 'smoke':
      return downed ? tx('被浓烟熏倒', 'is down in the smoke') : tx('呛死在浓烟里', 'was lost in the smoke');
  }
}

/** …said to the one it happened to. */
export function elementLine(cause: ElementCause): string {
  switch (cause) {
    case 'fire':
      return tx('葬身火海', 'Lost to the fire');
    case 'shock':
      return tx('遭雷击身亡', 'Killed by lightning');
    case 'fall':
      return tx('坠落身亡', 'Killed by the fall');
    case 'smoke':
      return tx('呛死在浓烟里', 'Lost in the smoke');
  }
}

/** The way out, on the death card: what to do next time. */
export function elementTip(cause: ElementCause): string {
  switch (cause) {
    case 'fire':
      return tx('着火时翻滚一次或下水就灭；烧黑的地不会再着', 'Roll once or get into water to put yourself out; black ground never burns again');
    case 'shock':
      return tx('水面发蓝光就离开水；铁索也会导雷', 'Leave the water when it glows blue; chains carry lightning too');
    case 'fall':
      return tx('听见第一声绳响就往岸上跑', 'Run for the bank at the first rope');
    case 'smoke':
      return tx('手雷能把烟炸开', 'A grenade blows the smoke away');
  }
}

/** 「死于自己的箭」 / 「死于夏侯惇的箭」. */
export function arrowText(owner: string, own: boolean, downed = false): string {
  if (own) return downed ? tx('被自己的箭射倒', 'went down to their own arrows') : tx('死于自己的箭', 'was killed by their own arrows');
  return downed ? tx('被{n}的箭射倒', 'went down to {n}’s arrows', { n: owner }) : tx('死于{n}的箭', 'was killed by {n}’s arrows', { n: owner });
}
