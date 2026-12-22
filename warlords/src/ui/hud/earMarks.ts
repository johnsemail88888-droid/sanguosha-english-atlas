// Three sounds that must not be missed, for ears and for phones on mute: a small sign on a ring round the
// crosshair points to where the war drum, a snapping rope, thunder in the water or a gong came from.
import type { GameEvent, ReactKind } from '../../core/types';
import type { Vec3 } from '../../core/math';
import { h, s } from '../dom';
import { tx } from '../i18n';
import { relativeBearing } from './logic';
import type { HudFrame } from './types';

export type Ear = 'drum' | 'rope' | 'thunder' | 'gong';
/** how far each carries (m) */
export const EAR_RANGE: Record<Ear, number> = { drum: 200, rope: 60, thunder: 45, gong: 40 };
export const EAR_TIME = 2.6;

export function earOf(k: ReactKind): Ear | null {
  switch (k) {
    case 'windWarn':
      return 'drum';
    case 'creak':
    case 'snap':
      return 'rope';
    case 'shock':
      return 'thunder';
    case 'ring':
      return 'gong';
    default:
      return null;
  }
}

const PATH: Record<Ear, string> = {
  drum: 'M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3v10c0 1.7-3.6 3-8 3s-8-1.3-8-3zM4 7c0 1.7 3.6 3 8 3s8-1.3 8-3M7 9.6v9.6M12 10v10M17 9.6v9.6',
  rope: 'M3 9c3-3 5 3 8 0M13 15c3-3 5 3 8 0M11 9l2 6M10 6l1.5 2M14 18l-1.500-2',
  thunder: 'M13 2 5 13h6l-1 9 9-12h-6z',
  gong: 'M4 3h16M6 3v3M18 3v3M12 6a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 10.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
};
const NAME: Record<Ear, [string, string]> = { drum: ['战鼓', 'War drum'], rope: ['绳响', 'Rope'], thunder: ['雷', 'Thunder'], gong: ['铜锣', 'Gong'] };

interface Mark {
  el: HTMLElement;
  icon: HTMLElement;
  label: HTMLElement;
  kind: Ear | null;
  pos: Vec3;
  until: number;
}

export class EarMarks {
  readonly el = h('div', { class: 'hud-ears', aria: { hidden: 'true' } });
  private readonly marks: Mark[] = [];

  constructor() {
    for (let i = 0; i < 3; i++) {
      const icon = h('span', { class: 'ear-ic' });
      const label = h('span', { class: 'ear-tx' });
      const el = h('div', { class: 'ear' }, h('i'), h('div', { class: 'ear-in' }, icon, label));
      this.el.appendChild(el);
      this.marks.push({ el, icon, label, kind: null, pos: { x: 0, y: 0, z: 0 }, until: 0 });
    }
  }

  onEvent(ev: GameEvent, me: { x: number; z: number } | undefined, now: number): void {
    if (ev.t !== 'react' || !me) return;
    const kind = earOf(ev.k);
    if (!kind || Math.hypot(ev.pos.x - me.x, ev.pos.z - me.z) > EAR_RANGE[kind]) return;
    const m = this.marks.find((x) => x.kind === kind && x.until > now) ?? this.marks.reduce((a, b) => (b.until < a.until ? b : a));
    m.pos = { ...ev.pos };
    m.until = now + EAR_TIME;
    if (m.kind !== kind) {
      m.kind = kind;
      m.icon.replaceChildren(s('svg', { viewBox: '0 0 24 24' }, s('path', { d: PATH[kind] })));
      m.el.dataset.kind = kind;
    }
    m.label.textContent = tx(NAME[kind][0], NAME[kind][1]);
    m.el.classList.remove('on');
    void m.el.offsetWidth;
    m.el.classList.add('on');
  }

  update(f: HudFrame): void {
    const e = f.focus;
    for (const m of this.marks) {
      if (!m.kind) continue;
      if (f.now > m.until || !e) {
        m.kind = null;
        m.el.classList.remove('on');
        continue;
      }
      const a = relativeBearing(e.x, e.z, e.yaw, m.pos.x, m.pos.z);
      m.el.style.setProperty('--a', `${((a * 180) / Math.PI).toFixed(0)}deg`);
    }
  }
}
