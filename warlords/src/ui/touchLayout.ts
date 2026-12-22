// Where the touch controls sit. The defaults are CSS (styles/touch.ts); a control the player moved in
// the editor (touchEditor.ts) gets its centre as a share of the safe area, a size and an opacity.
// Pure helpers + one DOM function; the same layout drives the match and the editor.
import type { TouchLayout, TouchPlace } from '../game/settings';

/** Every control that can be moved, with the name the editor shows. */
export const TOUCH_CONTROLS_IDS = ['stick', 'fire', 'fireL', 'ads', 'jump', 'dodge', 'reload', 'skillQ', 'skillE', 'skillG', 'interact', 'loot', 'eye', 'view', 'order', 'mark', 'items', 'weapons'] as const;
export type TouchControlId = (typeof TOUCH_CONTROLS_IDS)[number];

export const TOUCH_CONTROL_NAMES: Readonly<Record<TouchControlId, readonly [string, string]>> = {
  stick: ['移动摇杆', 'Move stick'],
  fire: ['右手开火', 'Right fire'],
  fireL: ['左手开火', 'Left fire'],
  ads: ['开镜', 'Aim'],
  jump: ['跳跃', 'Jump'],
  dodge: ['闪避', 'Dodge'],
  reload: ['装弹', 'Reload'],
  skillQ: ['一技能', 'Skill Q'],
  skillE: ['二技能', 'Skill E'],
  skillG: ['主公技', 'Lord skill'],
  interact: ['互动', 'Use'],
  loot: ['拾取列表', 'Pickup list'],
  eye: ['自由视角', 'Free look'],
  view: ['人称切换', 'View'],
  order: ['部曲命令', 'Squad order'],
  mark: ['标记', 'Mark'],
  items: ['锦囊栏', 'Cards'],
  weapons: ['武器栏', 'Weapons'],
};

export const PLACE_MIN_SCALE = 0.6;
export const PLACE_MAX_SCALE = 1.8;
export const PLACE_MIN_OPACITY = 0.15;

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/**
 * A control's centre (px inside the safe area) → a stored place, kept whole on the screen:
 * `size` is what it measures at scale 1.
 */
export function placeAt(cx: number, cy: number, size: { width: number; height: number }, safe: { width: number; height: number }, scale: number, opacity: number): TouchPlace {
  const s = clamp(scale, PLACE_MIN_SCALE, PLACE_MAX_SCALE);
  const hw = Math.min(safe.width / 2, (size.width * s) / 2);
  const hh = Math.min(safe.height / 2, (size.height * s) / 2);
  const x = safe.width > 0 ? clamp(cx, hw, safe.width - hw) / safe.width : 0.5;
  const y = safe.height > 0 ? clamp(cy, hh, safe.height - hh) / safe.height : 0.5;
  const r = (v: number): number => Math.round(v * 10000) / 10000;
  return { x: r(x), y: r(y), s: r(s), o: r(clamp(opacity, PLACE_MIN_OPACITY, 1)) };
}

/** A centre at `share` of the safe area, kept half of `size` px away from both edges. */
export function keepIn(share: number, size: number): string {
  const at = `${(share * 100).toFixed(2)}%`;
  const half = `${(size / 2).toFixed(1)}px`;
  return size > 0 ? `clamp(${half}, ${at}, max(${half}, calc(100% - ${half})))` : at;
}

/** Put one control where the layout says (whole on this screen, whatever screen it was saved on); `undefined` = its default place (the stylesheet). */
export function applyPlace(el: HTMLElement, p: TouchPlace | undefined): void {
  const st = el.style;
  if (!p) {
    for (const k of ['left', 'top', 'right', 'bottom', 'translate', 'scale', 'opacity']) st.removeProperty(k);
    el.classList.remove('moved');
    return;
  }
  st.left = keepIn(p.x, (el.offsetWidth || 0) * p.s);
  st.top = keepIn(p.y, (el.offsetHeight || 0) * p.s);
  st.right = 'auto';
  st.bottom = 'auto';
  st.setProperty('translate', '-50% -50%');
  st.setProperty('scale', String(p.s));
  st.opacity = String(p.o);
  el.classList.add('moved');
}

/** Apply a whole layout to the controls under `root` (elements with data-ctl). */
export function applyLayout(root: HTMLElement, layout: TouchLayout | undefined): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-ctl]')) applyPlace(el, layout?.[el.dataset.ctl ?? '']);
}
