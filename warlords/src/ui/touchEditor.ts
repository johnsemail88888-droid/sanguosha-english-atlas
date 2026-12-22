// 自定义按键: drag every touch control where the thumbs want it, size it, fade it. Works on a copy;
// 保存 writes it to the chosen slot (settings.touchLayouts), 取消 forgets it. Opened from the settings.
import { TOUCH_LAYOUT_SLOTS, cleanTouchLayouts, settings, type TouchLayout } from '../game/settings';
import type { InputSink } from '../game/input-types';
import { Bag, h, setClass, setText } from './dom';
import { getLang, tx } from './i18n';
import { ORDER_SEQUENCE } from './theme';
import { mountTouchControls } from './touch';
import { PLACE_MAX_SCALE, PLACE_MIN_OPACITY, PLACE_MIN_SCALE, TOUCH_CONTROL_NAMES, applyLayout, applyPlace, placeAt, type TouchControlId } from './touchLayout';
import { button, segmented } from './widgets';
import type { PrivateHeroView } from '../core/types';

/** The editor's controls do nothing: presses are taken by the editor before they reach a button. */
const NO_SINK: InputSink = { setMove() {}, addLook() {}, setHeld() {}, pushAction() {}, setTouchMode() {}, setFreeLook() {}, toggleView() {} };

/** A Lord with full slots, so every control shows its usual face. */
const SAMPLE = {
  heroId: 'liubei',
  role: 'lord',
  activeSlot: 0,
  weapons: [{ id: 'carbine', mag: 30, reserve: 90 }, { id: 'pistol', mag: 12, reserve: 48 }],
  items: ['tao', 'jiu', 'sha', 'shan'].map((id) => ({ id, count: 1 })),
  cooldowns: {},
  charges: {},
  reloading: 0,
  downed: false,
  dead: false,
  order: { kind: ORDER_SEQUENCE[0] },
} as unknown as PrivateHeroView;

export interface TouchEditor {
  readonly el: HTMLElement;
  dispose(): void;
}

export function openTouchEditor(host: HTMLElement, onClose: () => void): TouchEditor {
  const bag = new Bag();
  const layouts: TouchLayout[] = cleanTouchLayouts(settings.get().touchLayouts);
  let slot = settings.get().touchLayoutSlot;
  let sel: HTMLElement | null = null;
  let selId: TouchControlId | null = null;

  const hud = h('div', { class: 'sg-hud touch' });
  const el = h('div', { class: 'sg-tedit', role: 'dialog', aria: { modal: 'true', label: tx('自定义按键', 'Button layout') } }, hud);
  const pad = mountTouchControls(hud, NO_SINK, { edit: true });
  pad.update(SAMPLE);
  pad.setLoot?.([{ id: 1, itemId: 'qinglong', verb: 'swap' }, { id: 2, itemId: 'tao', verb: 'take' }]);
  hud.appendChild(h('div', { class: 'te-map' }, tx('小地图', 'Map')));
  const safe = pad.el.querySelector<HTMLElement>('.tc')!;

  const nameEl = h('span', { class: 'te-name' });
  const range = (min: number, label: string, max: number): HTMLInputElement => h('input', { type: 'range', min, max, step: 0.05, value: '1', aria: { label } });
  const size = range(PLACE_MIN_SCALE, tx('大小', 'Size'), PLACE_MAX_SCALE);
  const fade = range(PLACE_MIN_OPACITY, tx('不透明度', 'Opacity'), 1);
  const one = button(tx('还原此键', 'Reset this'), () => {
    if (!sel || !selId) return;
    delete layouts[slot][selId];
    applyPlace(sel, undefined);
    pick(sel);
  }, { cls: 'small dark te-one' });
  const tools = h('div', { class: 'te-tools', style: 'display:contents' }, h('label', null, tx('大小', 'Size'), size), h('label', null, tx('不透明', 'Opacity'), fade), one);

  /** the control's box on the screen at scale 1 (its CSS size) and its centre inside the safe area */
  const measure = (c: HTMLElement): { cx: number; cy: number; width: number; height: number; s: number } => {
    const r = c.getBoundingClientRect();
    const p = safe.getBoundingClientRect();
    const s = selId && layouts[slot][selId] ? layouts[slot][selId].s : 1;
    return { cx: r.x + r.width / 2 - p.x, cy: r.y + r.height / 2 - p.y, width: r.width / s, height: r.height / s, s };
  };
  const put = (cx: number, cy: number, scale: number, opacity: number): void => {
    if (!sel || !selId) return;
    const m = measure(sel);
    const p = safe.getBoundingClientRect();
    const place = placeAt(cx, cy, m, { width: p.width, height: p.height }, scale, opacity);
    layouts[slot][selId] = place;
    applyPlace(sel, place);
  };
  const pick = (c: HTMLElement | null): void => {
    sel?.classList.remove('sel');
    sel = c;
    selId = (c?.dataset.ctl as TouchControlId | undefined) ?? null;
    c?.classList.add('sel');
    const cur = selId ? layouts[slot][selId] : undefined;
    size.value = String(cur?.s ?? 1);
    fade.value = String(cur?.o ?? 1);
    setText(nameEl, selId ? TOUCH_CONTROL_NAMES[selId][getLang() === 'en' ? 1 : 0] : tx('按住按键拖动', 'Drag a control'));
    for (const x of tools.children) setClass(x as HTMLElement, 'off', !selId);
  };
  bag.listen(size, 'input', () => {
    if (!sel) return;
    const m = measure(sel);
    put(m.cx, m.cy, Number(size.value), Number(fade.value));
  });
  bag.listen(fade, 'input', () => {
    if (!sel) return;
    const m = measure(sel);
    put(m.cx, m.cy, Number(size.value), Number(fade.value));
  });

  // drags: caught on the way down, so no button ever fires
  let drag: { pid: number; dx: number; dy: number; moved: boolean } | null = null;
  const down = (ev: PointerEvent): void => {
    const c = (ev.target as HTMLElement).closest<HTMLElement>('.sg-touch [data-ctl]');
    if (!c) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (drag) return;
    pick(c);
    const m = measure(c);
    const p = safe.getBoundingClientRect();
    drag = { pid: ev.pointerId, dx: ev.clientX - p.x - m.cx, dy: ev.clientY - p.y - m.cy, moved: false };
    try {
      el.setPointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  };
  el.addEventListener('pointerdown', down, true);
  bag.add(() => el.removeEventListener('pointerdown', down, true));
  bag.listen(el, 'pointermove', (ev) => {
    if (!drag || ev.pointerId !== drag.pid || !sel) return;
    const p = safe.getBoundingClientRect();
    const cx = ev.clientX - p.x - drag.dx;
    const cy = ev.clientY - p.y - drag.dy;
    const m = measure(sel);
    // a tap only selects
    if (!drag.moved && Math.hypot(cx - m.cx, cy - m.cy) < 4) return;
    drag.moved = true;
    put(cx, cy, m.s, Number(fade.value));
  });
  const end = (ev: PointerEvent): void => {
    if (drag?.pid === ev.pointerId) drag = null;
  };
  bag.listen(el, 'pointerup', end);
  bag.listen(el, 'pointercancel', end);

  const show = (): void => {
    applyLayout(safe, layouts[slot]);
    pick(null);
  };
  const close = (save: boolean): void => {
    if (save) settings.update({ touchLayouts: layouts, touchLayoutSlot: slot });
    dispose();
    onClose();
  };
  el.appendChild(
    h('div', { class: 'te-bar' },
      segmented(Array.from({ length: TOUCH_LAYOUT_SLOTS }, (_, i) => ({ value: i, label: tx(`方案${'一二三'[i]}`, `Set ${i + 1}`) })), slot, (v) => {
        slot = v;
        show();
      }, { name: tx('布局方案', 'Layout') }),
      nameEl,
      tools,
      button(tx('全部还原', 'Reset all'), () => {
        layouts[slot] = {};
        show();
      }, { cls: 'small dark te-reset' }),
      button(tx('取消', 'Cancel'), () => close(false), { cls: 'small dark te-cancel', sfx: 'back' }),
      button(tx('保存', 'Save'), () => close(true), { cls: 'small gold te-save' }),
    ),
  );

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    pad.dispose();
    bag.dispose();
    el.remove();
  };
  host.appendChild(el);
  show();
  return { el, dispose };
}
