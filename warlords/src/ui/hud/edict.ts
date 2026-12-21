// 密诏: the reader's private moment. A small card turns over near the top of the screen (never on
// the crosshair): the hero's role seal, that nobody else knows, and that he may tell — or lie.
import type { RoleId } from '../../core/types';
import { h, setClass } from '../dom';
import { heroName, roleName, tx } from '../i18n';
import { roleColor } from '../theme';
import { roleSeal, type PortraitCache } from '../widgets';
import { touchLabel } from '../short';

/** seconds the card stays (its turn included) */
export const EDICT_SECS = 3.6;

/** The two lines under the reveal. */
export function edictHint(touch: boolean): { secret: string; tell: string } {
  return {
    secret: tx('只有你知道，这是你的秘密', 'Only you know this'),
    tell: touch
      ? tx('点「{k}」说出来，真话假话随你', 'Tap {k} to tell the truth, or to lie', { k: touchLabel('wheel', tx('zh', 'en') === 'en' ? 'en' : 'zh') })
      : tx('按 T 说出来，真话假话随你', 'Press T to tell the truth, or to lie'),
  };
}

export class EdictCard {
  readonly el: HTMLElement;
  private until = -1;

  constructor(private readonly portraits: PortraitCache | null) {
    this.el = h('div', { class: 'hud-edict', role: 'status', aria: { live: 'polite' } });
  }

  get isOpen(): boolean {
    return this.until > 0;
  }

  show(heroId: string | undefined, role: RoleId, now: number, touch: boolean): void {
    const hint = edictHint(touch);
    const name = heroName(heroId) || '?';
    const card = h('div', { class: 'ed-card' },
      h('div', { class: 'ed-back' }, h('span', null, '诏')),
      h('div', { class: 'ed-front' }, heroId && this.portraits ? this.portraits.layer(heroId, 256) : null, roleSeal(role, '2.4em')),
    );
    this.el.replaceChildren(
      card,
      h('div', { class: 'ed-text' },
        h('div', { class: 'ed-ttl' }, h('span', { class: 'mi' }, '密'), hint.secret),
        h('div', { class: 'ed-main' }, tx('{name} 是', '{name}: ', { name }), h('b', null, roleName(role))),
        h('div', { class: 'ed-tell' }, hint.tell),
      ),
    );
    this.el.style.setProperty('--rc', roleColor(role));
    // restart the turn when a second edict follows the first
    setClass(this.el, 'on', false);
    void this.el.offsetWidth;
    setClass(this.el, 'on', true);
    this.until = now + EDICT_SECS;
  }

  update(now: number): void {
    if (this.until > 0 && now >= this.until) this.hide();
  }

  hide(): void {
    this.until = -1;
    setClass(this.el, 'on', false);
  }
}
