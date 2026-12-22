// Touch overlay, laid out the way mobile battle-royale players' thumbs expect: the stick
// bottom left (push it all the way up and let go on the lock: keep running), a second fire
// button above it, drag anywhere else to look; right of the crosshair the fire button with
// aim / jump / dodge down the right edge and the hero skills round it, the weapons and cards
// bottom centre, the eye (free look) by the minimap. Talks only to InputSink.
//  - The stick's sprint edge only sprints (holding the breath is the HUD's 屏息 button).
//  - Aimed skills preview while held, turn with the thumb, cast on release; let go on 取消 to drop.
//  - "Hold to aim, release to fire": a sniper / bow / DMR raises its sights while fire is held.
//  - The gyro (settings) steers the aim. Where every control sits: touchLayout.ts / styles/touch.ts.
import type { AbilitySlot, EntityId, InputAction, PrivateHeroView, SquadOrderKind } from '../core/types';
import type { InputSink } from '../game/input-types';
import { HERO_BY_ID, ITEM_BY_ID, WEAPON_BY_ID, isPassiveAbility } from '../data';
import type { WeaponDef } from '../data/types';
import { settings, type UserSettings } from '../game/settings';
import type { AbilityDef } from '../data/types';
import { h, setClass, setText } from './dom';
import { gearName, getLang, t, tx, type I18nKey } from './i18n';
import { ORDER_GLYPH, ORDER_SEQUENCE, RARITY_COLOR, glyphInk, inkOn } from './theme';
import { abilityReady, cooldownFraction } from './hud/logic';
import { flashDenied } from './hud/panels';
import { abilityShort, interactLabel, itemLabel, touchLabel, type InteractKind, type TouchKey } from './short';
import { gearArt } from './cardArt';
import { abilityArt, setArt } from './artIcons';
import { touchIcon, type TouchIcon } from './touchIcons';
import { applyLayout, applyPlace, type TouchControlId } from './touchLayout';
import type { LootRow } from './hud/nearbyLoot';

/** Hold an item slot this long (ms) to read the card instead of using it. */
export const LONG_PRESS_MS = 450;

/** Pixels of finger drag → look delta multiplier (mouse-equivalent pixels). */
export const TOUCH_LOOK_SCALE = 2.1;

/**
 * Speed acceleration (settings: 转身加速): a slow drag aims 1:1, a flick turns further, so a half turn
 * is one swipe of the thumb. `v`: the finger's speed in CSS px / ms; aimed, the gain stays small.
 */
export function lookGain(v: number, aiming: boolean): number {
  const t = Math.min(1, Math.max(0, (v - 0.35) / 1.25));
  return 1 + t * t * (3 - 2 * t) * (aiming ? 0.35 : 1.6);
}
/** How long after the last shot, sight or hit the HUD stays in its fight look (s). */
export const FIGHT_HOLD = 3;
/** Joystick radius in CSS px. */
const STICK_R = 56;
/** the ring's drawn size (styles/touch.ts .stick-base), CSS px */
const STICK_SIZE = 120;

/** Classes that "hold to aim, release to fire" applies to (one careful shot at a time). */
export function fireOnRelease(def: Pick<WeaponDef, 'class'> | undefined, on: boolean): boolean {
  return on && !!def && (def.class === 'sniper' || def.class === 'bow' || def.class === 'dmr');
}

/**
 * The gyro's look (radians of yaw / pitch, game convention: yaw + = left,
 * pitch + = up) for a DeviceMotionEvent.rotationRate (degrees / s) over `dt`
 * seconds, with the screen turned `angle` degrees (screen.orientation.angle).
 */
export function gyroLook(rate: { alpha?: number | null; beta?: number | null; gamma?: number | null }, angle: number, dt: number): { yaw: number; pitch: number } {
  const b = ((rate.beta ?? 0) * Math.PI) / 180;
  const g = ((rate.gamma ?? 0) * Math.PI) / 180;
  const a = ((Math.round(angle / 90) % 4) + 4) % 4;
  // portrait: turning about the screen's up axis is gamma, tilting about its right axis beta
  const [yaw, pitch] = a === 0 ? [g, b] : a === 1 ? [b, -g] : a === 2 ? [-g, -b] : [-b, g];
  return { yaw: yaw * dt, pitch: pitch * dt };
}

type MotionPermission = { requestPermission?: () => Promise<'granted' | 'denied'> };

/** iOS asks before the page may read motion: call on a user gesture (the settings' gyro switch). */
export async function requestGyroPermission(): Promise<boolean> {
  const D = (globalThis as { DeviceMotionEvent?: MotionPermission }).DeviceMotionEvent;
  if (!D) return false;
  if (typeof D.requestPermission !== 'function') return true;
  try {
    return (await D.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

export function shouldUseTouch(pref: 'auto' | 'on' | 'off', coarse?: boolean): boolean {
  if (pref === 'on') return true;
  if (pref === 'off') return false;
  if (coarse !== undefined) return coarse;
  try {
    return globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;
  } catch {
    return false;
  }
}

/** Joystick vector from a drag delta: clamped to the unit circle, z = forward (up). */
export function stickVector(dx: number, dy: number, radius = STICK_R): { x: number; z: number; mag: number } {
  const len = Math.hypot(dx, dy);
  const k = len > radius ? radius / len : 1;
  const x = (dx * k) / radius;
  const z = (-dy * k) / radius;
  const mag = Math.min(1, len / radius);
  // small dead zone
  if (mag < 0.08) return { x: 0, z: 0, mag: 0 };
  return { x, z, mag };
}

/**
 * How fast he walks for a push of `mag` (share of the stick's radius): full speed from just over half
 * way (≈ 5 mm), so a short strafe does not crawl. Sprinting still takes the rim.
 */
export function stickSpeed(mag: number): number {
  return Math.min(1, Math.max(0, (mag - 0.08) / 0.47));
}

/** A press on a skill button that travels this far (px, ≈ 2.3 mm) within SKILL_WAIT ms is a look swipe that began there. */
export const SKILL_SLOP = 14;
export const SKILL_WAIT = 130;

/** How far past the stick's rim (× its radius) and how straight up the thumb must be to lock the run. */
export const RUN_LOCK_DIST = 1.75;
export const RUN_LOCK_CONE = 0.55;

/** The thumb is on the run lock: well above the stick, within a cone round straight ahead. */
export function onRunLock(dx: number, dy: number, radius = STICK_R): boolean {
  const len = Math.hypot(dx, dy);
  return len >= radius * RUN_LOCK_DIST && Math.abs(Math.atan2(dx, -dy)) <= RUN_LOCK_CONE;
}

/** A press shorter than this (ms) is a tap: in 混合 (mixed) aiming it leaves the sights up. */
export const ADS_TAP_MS = 220;

/**
 * The aim button's state after a press / a release: tap toggles, hold follows the finger, mixed does
 * both (a tap toggles, a long press aims only while held). `wasOn`: the sights before this press.
 */
export function adsAfter(mode: 'tap' | 'hold' | 'mixed', ev: 'down' | 'up', wasOn: boolean, heldMs: number): boolean {
  if (ev === 'down') return mode === 'hold' ? true : mode === 'tap' ? !wasOn : true;
  if (mode === 'hold') return false;
  if (mode === 'tap') return !wasOn;
  return heldMs < ADS_TAP_MS ? !wasOn : false;
}

/** Is the left fire button on the screen now? */
export function leftFireShown(mode: 'always' | 'ads' | 'off', aiming: boolean): boolean {
  return mode === 'always' || (mode === 'ads' && aiming);
}

export interface TouchControls {
  readonly el: HTMLElement;
  /** refresh cooldowns, items, weapons, lord button, order */
  /** `blade`: the fire button would strike (empty magazine, somebody at arm's length) */
  update(me: PrivateHeroView | null, blade?: boolean): void;
  setVisible(on: boolean): void;
  /** re-label the buttons after a language change */
  relabel(): void;
  /** the sim refused this ability: a short red pulse on its button */
  denied?(abilityId: string): void;
  /** what the interact button does now (the HUD's F prompt): it shows only while there is something to do */
  setInteract?(kind: InteractKind | null): void;
  /** the pickup list (hud/nearbyLoot.ts): one row per thing in reach */
  setLoot?(rows: readonly LootRow[]): void;
  dispose(): void;
}

/** Label classes of a touch button: `word` (a Latin word, body font), `two` (two glyphs, smaller). */
export function labelClass(text: string): { word: boolean; two: boolean } {
  const latin = /^[\x20-\x7e]+$/.test(text);
  return { word: text.length > 1 && latin, two: !latin && [...text].length === 2 };
}

export interface TouchOptions {
  /** called when the interact button is tapped (HUD may use it for prompts) */
  onInteract?(): void;
  /** long-press on an item slot: show that card's description (slot index, item id) */
  onItemInfo?(slot: number, itemId: string): void;
  /** the layout editor: every control shows and follows `layout` instead of the saved one */
  edit?: boolean;
}

interface AbilityBtn {
  el: HTMLElement;
  cd: HTMLElement;
  label: HTMLElement;
  secs: HTMLElement;
  lastP: number;
  lastSecs: number;
  state: string;
  labelKey: string;
}

/** What a button does with its finger. `up` gets true when the browser took the finger away (no tap). */
interface BtnSpec {
  ctl?: TouchControlId;
  key?: TouchKey;
  icon?: TouchIcon;
  title?: string;
  text?: string;
  down(ev: PointerEvent): void;
  /** the finger moved by this much (CSS px) since the last event */
  move?(dx: number, dy: number, ev: PointerEvent): void;
  up?(cancelled: boolean, ev: PointerEvent | null): void;
}

export function mountTouchControls(container: HTMLElement, sink: InputSink, opts: TouchOptions = {}): TouchControls {
  const cleanup: (() => void)[] = [];
  /** let go of everything a finger holds (an overlay opened, the page lost focus) */
  const releases: (() => void)[] = [];
  const el = h('div', { class: `sg-touch${opts.edit ? ' edit' : ''}`, aria: { hidden: 'true' } });
  const stickBase = h('div', { class: 'stick-base', data: { ctl: 'stick' } });
  const stickKnob = h('div', { class: 'stick-knob' });
  const runLock = h('div', { class: 'run-lock' }, touchIcon('run'));
  stickBase.append(runLock, stickKnob);
  // the look zone is the whole screen; the stick's zone lies over its lower left
  const lookZone = h('div', { class: 'zone look' });
  const moveZone = h('div', { class: 'zone move' });
  /** the safe area (between the notches): every control sits in it */
  const pad = h('div', { class: 'tc' });
  el.append(lookZone, moveZone, pad);

  let adsOn = false;
  let sprintOn = false;
  let orderIdx = 0;
  let activeSlot = 0;
  /** the weapon in hand (hold-to-aim firing applies to snipers / bows / DMRs) */
  let weaponDef: WeaponDef | undefined;
  /** hold to aim, release to fire: the fire button raised the sights (the ADS toggle did not) */
  let holdAiming = false;
  let holdAimTimer: ReturnType<typeof setTimeout> | null = null;

  const push = (a: InputAction): void => {
    try {
      sink.pushAction(a);
    } catch (err) {
      console.warn('[touch] pushAction failed', err);
    }
  };
  let lookAt = 0;
  let lookSpeed = 0;
  const look = (dx: number, dy: number, ev?: Event): void => {
    // (the time the finger moved, not the time a busy frame got to it)
    const now = ev?.timeStamp || performance.now();
    const dt = now - lookAt;
    lookAt = now;
    // (after a rest the finger starts slow again; two events of one frame count as one frame)
    const v = Math.hypot(dx, dy) / Math.min(40, Math.max(8, dt));
    lookSpeed = dt > 90 ? v * 0.5 : lookSpeed + (v - lookSpeed) * 0.5;
    const k = TOUCH_LOOK_SCALE * (settings.get().touchAccel ? lookGain(lookSpeed, adsOn || holdAiming) : 1);
    sink.addLook(dx * k, dy * k);
  };

  // ── buttons ────────────────────────────────────────────────────────────────
  /** static buttons re-labelled on a language change */
  const labelled: { el: HTMLElement; key: TouchKey }[] = [];
  let interactKind: InteractKind | null = null;
  const labelEl = (b: HTMLElement): HTMLElement => b.querySelector<HTMLElement>(':scope > .l')!;
  const setLabel = (b: HTMLElement, text: string): void => {
    setText(labelEl(b), text);
    const c = labelClass(text);
    setClass(b, 'word', c.word);
    setClass(b, 'two', c.two);
  };
  const labelFor = (b: HTMLElement, key: TouchKey): void => {
    // the interact button reads what a tap does now (setInteract)
    setLabel(b, key === 'interact' ? interactLabel(interactKind, getLang()) : touchLabel(key, getLang()));
  };
  const btn = (cls: string, s: BtnSpec): HTMLElement => {
    const b = h('div', { class: `tbtn ${cls}${s.icon ? ' ic' : ''}`, role: 'button', title: s.title, data: s.ctl ? { ctl: s.ctl } : undefined }, s.icon ? touchIcon(s.icon) : null, h('span', { class: 'l' }, s.text ?? ''));
    if (s.key) {
      labelled.push({ el: b, key: s.key });
      labelFor(b, s.key);
    }
    let pid: number | null = null;
    let last = { x: 0, y: 0 };
    b.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      // a second finger on a held button changes nothing
      if (pid !== null) return;
      pid = ev.pointerId;
      last = { x: ev.clientX, y: ev.clientY };
      try {
        b.setPointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
      b.classList.add('down');
      s.down(ev);
    });
    if (s.move) {
      b.addEventListener('pointermove', (ev) => {
        if (ev.pointerId !== pid) return;
        const dx = ev.clientX - last.x;
        const dy = ev.clientY - last.y;
        last = { x: ev.clientX, y: ev.clientY };
        s.move!(dx, dy, ev);
      });
    }
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== pid) return;
      pid = null;
      b.classList.remove('down');
      s.up?.(ev.type === 'pointercancel', ev);
    };
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    releases.push(() => {
      if (pid === null) return;
      pid = null;
      b.classList.remove('down');
      s.up?.(true, null);
    });
    return b;
  };

  // ── fire (right: hold + drag to aim; left: hold, the right thumb aims) ─────
  // "Hold to aim, release to fire" (settings, snipers / bows / DMRs): pressing raises the sights,
  // letting go fires one shot, the sights drop a moment later
  let firing = 0;
  /** this press is a hold-to-aim one (the setting / weapon at the press counts) */
  let fireRelease = false;
  const firePress = (): void => {
    if (++firing > 1) return;
    fireRelease = fireOnRelease(weaponDef, settings.get().touchFireRelease);
    if (!fireRelease) {
      sink.setHeld('fire', true);
      return;
    }
    if (holdAimTimer !== null) clearTimeout(holdAimTimer);
    holdAimTimer = null;
    holdAiming = !adsOn;
    if (holdAiming) sink.setHeld('ads', true);
  };
  const fireLift = (cancelled: boolean): void => {
    if (firing === 0 || --firing > 0) return;
    // (「开镜时」: the left button stayed for the finger on it; the sights may be down by now)
    syncLeftFire();
    if (!fireRelease) {
      sink.setHeld('fire', false);
      return;
    }
    // one frame of fire (the input latches a press shorter than a frame), the sights held a moment longer
    if (!cancelled) {
      sink.setHeld('fire', true);
      sink.setHeld('fire', false);
    }
    if (!holdAiming) return;
    holdAimTimer = setTimeout(() => {
      holdAimTimer = null;
      holdAiming = false;
      if (!adsOn) sink.setHeld('ads', false);
    }, 150);
  };
  cleanup.push(() => {
    if (holdAimTimer !== null) clearTimeout(holdAimTimer);
  });
  /** scheme 2: the fire button rides along with the thumb and comes home on release */
  let ride = { x: 0, y: 0 };
  const fire = btn('fire', {
    ctl: 'fire',
    key: 'fire',
    icon: 'fire',
    title: tx('开火', 'Fire'),
    down: () => {
      ride = { x: 0, y: 0 };
      firePress();
    },
    move: (dx, dy, ev) => {
      look(dx, dy, ev);
      if (settings.get().touchScheme !== 2) return;
      ride = { x: ride.x + dx, y: ride.y + dy };
      const k = Number.parseFloat(fire.style.getPropertyValue('scale')) || 1;
      fire.style.transform = `translate(${(ride.x / k).toFixed(1)}px, ${(ride.y / k).toFixed(1)}px)`;
    },
    up: (c) => {
      fire.style.transform = '';
      fireLift(c);
    },
  });
  let bladeShown = false;
  const fireL = btn('fire-l', { ctl: 'fireL', key: 'fire', icon: 'fire', title: tx('左手开火', 'Left fire'), down: firePress, up: fireLift });
  // the small stroke in the corner: this press will be the blade
  for (const b of [fire, fireL]) b.appendChild(h('div', { class: 'blade-tag' }, touchIcon('blade')));

  const syncLeftFire = (): void => setClass(fireL, 'sg-hidden', !opts.edit && !leftFireShown(settings.get().touchLeftFire, adsOn) && firing === 0);
  const setAds = (on: boolean): void => {
    adsOn = on;
    setClass(ads, 'on', on);
    sink.setHeld('ads', on);
    syncLeftFire();
  };
  let adsWas = false;
  let adsAt = 0;
  const ads = btn('ads', {
    ctl: 'ads',
    key: 'ads',
    icon: 'ads',
    title: tx('开镜', 'Aim'),
    down: () => {
      adsWas = adsOn;
      adsAt = performance.now();
      setAds(adsAfter(settings.get().touchAdsMode, 'down', adsWas, 0));
    },
    move: look,
    up: (c) => setAds(c && settings.get().touchAdsMode !== 'tap' ? false : adsAfter(settings.get().touchAdsMode, 'up', adsWas, performance.now() - adsAt)),
  });
  const tap = (cls: string, ctl: TouchControlId, key: TouchKey, icon: TouchIcon, title: string, a: InputAction): HTMLElement => btn(cls, { ctl, key, icon, title, down: () => push(a), move: look });
  const jump = tap('jump', 'jump', 'jump', 'jump', tx('跳跃', 'Jump'), { a: 'jump' });
  const dodge = tap('dodge', 'dodge', 'dodge', 'dodge', tx('闪避', 'Dodge'), { a: 'dodge' });
  const reload = tap('reload', 'reload', 'reload', 'reload', tx('装弹', 'Reload'), { a: 'reload' });
  const interact = btn('interact', {
    ctl: 'interact',
    key: 'interact',
    icon: 'use',
    title: tx('互动', 'Interact'),
    down: () => {
      push({ a: 'interact' });
      sink.setHeld('interact', true);
      opts.onInteract?.();
    },
    move: look,
    up: () => sink.setHeld('interact', false),
  });
  setClass(interact, 'idle', !opts.edit);

  // free look: the camera turns with the thumb, the aim and the run do not
  const eye = btn('eye', {
    ctl: 'eye',
    icon: 'eye',
    title: tx('自由视角', 'Free look'),
    down: () => {
      sink.setFreeLook?.(true);
      container.classList.add('free-look');
    },
    move: (dx, dy) => sink.addFreeLook?.(dx * TOUCH_LOOK_SCALE, dy * TOUCH_LOOK_SCALE),
    up: () => {
      sink.setFreeLook?.(false);
      container.classList.remove('free-look');
    },
  });
  const view = btn('viewb', { ctl: 'view', icon: 'view', title: tx('第一 / 第三人称', 'First / third person'), down: () => sink.toggleView?.() });
  if (!opts.edit) {
    setClass(eye, 'sg-hidden', !sink.setFreeLook);
    setClass(view, 'sg-hidden', !sink.toggleView);
  }

  // ── hero skills: hold an aimed one to see where it lands, turn with the thumb, let go to cast ──
  const cancelBtn = h('div', { class: 'skill-cancel sg-hidden' }, touchIcon('cancel'), h('span', { class: 'l' }, tx('取消', 'Cancel')));
  const overCancel = (ev: PointerEvent): boolean => {
    const r = cancelBtn.getBoundingClientRect();
    return r.width > 0 && Math.hypot(ev.clientX - (r.x + r.width / 2), ev.clientY - (r.y + r.height / 2)) <= r.width * 0.6;
  };
  /** the aimed skills held now (the cancel button stays for the last of them) */
  const heldSkills = new Set<AbilitySlot>();
  /** Q / E / G: short skill name, the key letter in a corner, cooldown sweep + seconds */
  const abilityBtn = (slot: AbilitySlot, key: string, ctl: TouchControlId): AbilityBtn => {
    const cd = h('i', { class: 'cd' });
    let aiming = false;
    // a skill button placed under the cancel button: only a finger that came from outside cancels
    let armed = false;
    /** the press waits a moment: a skill, or the start of a look swipe? */
    let waiting: ReturnType<typeof setTimeout> | null = null;
    let far = { x: 0, y: 0 };
    let at: PointerEvent | null = null;
    const forget = (): void => {
      if (waiting !== null) clearTimeout(waiting);
      waiting = null;
    };
    cleanup.push(forget);
    const begin = (): void => {
      aiming = sink.skillDown ? sink.skillDown(slot) : (push({ a: 'ability', slot }), false);
      if (!aiming) return;
      b.classList.add('aiming');
      heldSkills.add(slot);
      cancelBtn.classList.remove('over');
      setClass(cancelBtn, 'sg-hidden', false);
      armed = !at || !overCancel(at);
    };
    const b = btn(`ab ab-${slot}`, {
      ctl,
      text: key,
      // the thumb looks round right beside these buttons: a swipe that starts on one only turns the view
      down: (ev) => {
        forget();
        far = { x: 0, y: 0 };
        at = ev;
        waiting = setTimeout(() => {
          waiting = null;
          begin();
        }, SKILL_WAIT);
      },
      move: (dx, dy, ev) => {
        look(dx, dy, ev);
        if (waiting !== null) {
          at = ev;
          far = { x: far.x + dx, y: far.y + dy };
          if (Math.hypot(far.x, far.y) < SKILL_SLOP) return;
          forget();
          b.classList.remove('down');
        }
        if (!aiming) return;
        const over = overCancel(ev);
        if (!over) armed = true;
        setClass(cancelBtn, 'over', over && armed);
      },
      up: (cancelled, ev) => {
        // a quick tap: pressed and let go in one
        if (waiting !== null) {
          forget();
          if (!cancelled) begin();
        }
        b.classList.remove('aiming');
        if (!aiming) return;
        aiming = false;
        const drop = cancelled || !ev || (armed && overCancel(ev));
        heldSkills.delete(slot);
        cancelBtn.classList.remove('over');
        setClass(cancelBtn, 'sg-hidden', heldSkills.size === 0);
        sink.skillUp?.(slot, drop);
      },
    });
    const label = labelEl(b);
    const secs = h('b', { class: 'cs' });
    b.append(cd, h('span', { class: 'k' }, key), secs);
    return { el: b, cd, label, secs, lastP: -1, lastSecs: -1, state: '', labelKey: '' };
  };
  const abQ = abilityBtn('q', 'Q', 'skillQ');
  const abE = abilityBtn('e', 'E', 'skillE');
  const abG = abilityBtn('lord', 'G', 'skillG');
  // hidden until update() knows you are the Lord (nothing flashes in, the HUD lays out around the real buttons)
  setClass(abG.el, 'sg-hidden', !opts.edit);

  const order = btn('order', {
    ctl: 'order',
    text: ORDER_GLYPH.follow,
    title: t('hud.squad'),
    down: () => {
      orderIdx = (orderIdx + 1) % ORDER_SEQUENCE.length;
      const o: SquadOrderKind = ORDER_SEQUENCE[orderIdx];
      push({ a: 'command', order: o });
      setOrderLabel(o);
      order.title = t(`hud.order.${o}` as I18nKey);
    },
  });
  function setOrderLabel(o: SquadOrderKind): void {
    const en = getLang() === 'en';
    setText(labelEl(order), en ? t(`hud.order.${o}` as I18nKey) : ORDER_GLYPH[o]);
    setClass(order, 'word', en);
  }
  setOrderLabel('follow');
  const mark = btn('mark', { ctl: 'mark', key: 'mark', title: tx('标记', 'Mark'), down: () => push({ a: 'mark' }) });

  // item slots: tap uses the card (on release), a long press shows what it does instead
  const items = [0, 1, 2, 3].map((i) => {
    const g = h('span', { class: 'g' });
    const c = h('b', { class: 'c' });
    const n = h('span', { class: 'n' });
    let timer: ReturnType<typeof setTimeout> | null = null;
    let itemId = '';
    const stop = (): void => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const b = btn('item empty', {
      down: () => {
        stop();
        if (!itemId) return;
        const id = itemId;
        timer = setTimeout(() => {
          timer = null;
          b.classList.remove('down');
          opts.onItemInfo?.(i, id);
        }, LONG_PRESS_MS);
      },
      up: (cancelled) => {
        const pending = timer !== null;
        stop();
        if (pending && !cancelled) push({ a: 'item', slot: i });
      },
    });
    cleanup.push(stop);
    b.replaceChildren(g, n, c, h('span', { class: 'k' }, String(4 + i)));
    return { el: b, g, c, n, key: '', setId: (id: string) => (itemId = id) };
  });

  // the two weapons, bottom centre: name, render, rounds; a tap draws that one
  const guns = [0, 1].map((i) => {
    const n = h('span', { class: 'n' });
    const mag = h('b');
    const res = h('span', { class: 'r' });
    const bar = h('i', { class: 'rl' });
    const b = btn('tw empty', { down: () => i !== activeSlot && push({ a: 'weapon', slot: i }) });
    b.replaceChildren(h('span', { class: 'k' }, String(i + 1)), n, h('span', { class: 'a' }, mag, res), bar);
    b.dataset.slot = String(i);
    return { el: b, n, mag, res, bar, key: '', ammo: '', p: -1 };
  });

  // ── pickup list: a row per thing in reach; a tap takes it, a drag still turns the view ──
  const lootEl = h('div', { class: 'loot-list', data: { ctl: 'loot' } });
  let lootKey = '';
  const LOOT_SLOP = 12;
  /** a finger rests on a row: the list holds still under it */
  let lootHeld = 0;
  const lootReleases = new Set<() => void>();
  releases.push(() => {
    for (const r of [...lootReleases]) r();
  });
  /** what lies in reach now (the list itself may be held still) */
  let lootNow: ReadonlySet<number> = new Set();
  // The sim takes the next best thing when the named one is gone (a double tap, a slow line), so a
  // tap counts once: that thing waits until it has left the list, everything else for a moment.
  const LOOT_TAP_GAP = 400;
  const LOOT_RETRY = 2500;
  let lootTapAt = -Infinity;
  const lootTaken = new Map<number, number>();
  /** After a swap the old piece lands beside you, not yours to take for a moment: it gets no row yet. */
  const SWAP_QUIET = 1700;
  let swapped: { until: number; known: ReadonlySet<number>; gear: ReadonlySet<string | null | undefined> } | null = null;
  let lastMe: PrivateHeroView | null = null;
  const myGear = (): Set<string | null | undefined> => new Set([...(lastMe?.weapons ?? []).map((w) => w?.id), ...(lastMe?.items ?? []).map((i) => i?.id), lastMe?.armor, lastMe?.mount]);
  const takeRow = (row: LootRow): void => {
    const now = performance.now();
    if (!lootNow.has(row.id) || now - lootTapAt < LOOT_TAP_GAP || now < (lootTaken.get(row.id) ?? 0)) return;
    lootTapAt = now;
    lootTaken.set(row.id, now + LOOT_RETRY);
    if (row.verb === 'swap') swapped = { until: now + SWAP_QUIET, known: lootNow, gear: myGear() };
    if (sink.interactWith) sink.interactWith(row.id);
    else push({ a: 'interact' });
  };
  const lootRow = (row: LootRow): HTMLElement => {
    const art = h('span', { class: 'lr-art' });
    const name = row.itemId ? gearName(row.itemId) : '';
    const verb = row.verb === 'swap' ? tx('替换', 'Swap') : row.verb === 'ammo' ? tx('取弹药', 'Ammo') : tx('拾取', 'Take');
    const r = h('div', { class: `lr ${row.verb}`, role: 'button', data: { id: row.id } }, art, h('span', { class: 'lr-n' }, name), h('span', { class: 'lr-v' }, verb));
    const w = WEAPON_BY_ID[row.itemId];
    r.style.setProperty('--rc', w ? RARITY_COLOR[w.rarity] : ITEM_BY_ID[row.itemId]?.color ?? '#d6ad52');
    if (row.drops) r.title = tx(`换下 ${gearName(row.drops)}`, `Drops ${gearName(row.drops)}`);
    const ref = gearArt(row.itemId);
    setArt(art, ref);
    setClass(art, 'weapon', ref?.shape === 'weapon');
    let pid: number | null = null;
    let last = { x: 0, y: 0 };
    let moved = 0;
    const letGo = (): void => {
      if (pid === null) return;
      pid = null;
      lootHeld--;
      lootReleases.delete(letGo);
      r.classList.remove('down');
    };
    r.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (pid !== null) return;
      pid = ev.pointerId;
      lootHeld++;
      lootReleases.add(letGo);
      last = { x: ev.clientX, y: ev.clientY };
      moved = 0;
      r.classList.add('down');
      try {
        r.setPointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
    });
    r.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== pid) return;
      const dx = ev.clientX - last.x;
      const dy = ev.clientY - last.y;
      last = { x: ev.clientX, y: ev.clientY };
      moved += Math.hypot(dx, dy);
      if (moved <= LOOT_SLOP) return;
      // a drag, not a tap: the look zone takes the finger over, the list is free to change
      letGo();
      look(dx, dy, ev);
      lookers.set(ev.pointerId, last);
      try {
        lookZone.setPointerCapture(ev.pointerId);
      } catch {
        /* ignore */
      }
    });
    const end = (ev: PointerEvent): void => {
      if (ev.pointerId !== pid) return;
      letGo();
      if (ev.type === 'pointerup') takeRow(row);
    };
    r.addEventListener('pointerup', end);
    r.addEventListener('pointercancel', end);
    return r;
  };

  pad.append(
    stickBase,
    h('div', { class: 'item-bar', data: { ctl: 'items' } }, ...items.map((x) => x.el)),
    h('div', { class: 'gun-bar', data: { ctl: 'weapons' } }, ...guns.map((x) => x.el)),
    order,
    mark,
    fireL,
    lootEl,
    interact,
    abQ.el,
    abE.el,
    abG.el,
    eye,
    view,
    reload,
    dodge,
    jump,
    ads,
    fire,
    cancelBtn,
  );

  // ── joystick ───────────────────────────────────────────────────────────────
  let stickPid: number | null = null;
  let origin = { x: 0, y: 0 };
  let stickR = STICK_R;
  /** the run is locked: he keeps sprinting ahead (the look steers) until the stick is touched again */
  let running = false;
  let lockReady = false;
  const setSprint = (on: boolean): void => {
    if (on !== sprintOn) sink.setHeld('sprint', on);
    sprintOn = on;
    setClass(stickBase, 'sprint', on);
  };
  const restStick = (): void => {
    stickKnob.style.transform = 'translate(-50%, -50%)';
    stickBase.classList.remove('active', 'lock-ready');
    lockReady = false;
    applyStickPlace();
  };
  const applyStickPlace = (): void => {
    stickBase.style.removeProperty('left');
    stickBase.style.removeProperty('top');
    const s = settings.get();
    applyPlace(stickBase, s.touchLayouts[s.touchLayoutSlot]?.stick);
  };
  const stopRun = (): void => {
    if (!running) return;
    running = false;
    stickBase.classList.remove('running');
    sink.setMove(0, 0);
    setSprint(false);
  };
  const resetStick = (): void => {
    stopRun();
    stickPid = null;
    sink.setMove(0, 0);
    setSprint(false);
    restStick();
  };
  const stickMoveTo = (x: number, y: number): void => {
    const dx = x - origin.x;
    const dy = y - origin.y;
    const v = stickVector(dx, dy, stickR);
    stickKnob.style.transform = `translate(calc(-50% + ${(v.x * STICK_R).toFixed(1)}px), calc(-50% + ${(-v.z * STICK_R).toFixed(1)}px))`;
    const k = v.mag > 0 ? stickSpeed(v.mag) / v.mag : 0;
    sink.setMove(v.x * k, v.z * k);
    setSprint(v.mag > 0.95 && v.z > 0.7);
    const ready = onRunLock(dx, dy, stickR);
    if (ready !== lockReady) {
      lockReady = ready;
      setClass(stickBase, 'lock-ready', ready);
    }
  };
  /** Is a touch at (x, y) on open ground for the stick? Fixed stick: near it; floating: the lower left (the move zone). */
  const nearStick = (ev: PointerEvent): boolean => {
    const r = stickBase.getBoundingClientRect();
    return Math.hypot(ev.clientX - (r.x + r.width / 2), ev.clientY - (r.y + r.height / 2)) <= r.width * 0.85;
  };
  const stickDown = (ev: PointerEvent, zone: HTMLElement): void => {
    stopRun();
    stickPid = ev.pointerId;
    const r = stickBase.getBoundingClientRect();
    const fixed = settings.get().touchScheme !== 1;
    // (the ring's drawn radius: a stick made larger in the editor also reaches further)
    stickR = Math.max(24, STICK_R * (r.width / STICK_SIZE || 1));
    origin = fixed ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : { x: ev.clientX, y: ev.clientY };
    try {
      zone.setPointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
    if (!fixed) {
      const p = pad.getBoundingClientRect();
      stickBase.style.right = stickBase.style.bottom = 'auto';
      stickBase.style.left = `${ev.clientX - p.left}px`;
      stickBase.style.top = `${ev.clientY - p.top}px`;
    }
    stickBase.classList.add('active');
    if (fixed) stickMoveTo(ev.clientX, ev.clientY);
  };
  const stickEnd = (ev: PointerEvent): void => {
    if (ev.pointerId !== stickPid) return;
    stickPid = null;
    if (lockReady && ev.type === 'pointerup') {
      restStick();
      running = true;
      stickBase.classList.add('running');
      sink.setMove(0, 1);
      setSprint(true);
      return;
    }
    sink.setMove(0, 0);
    setSprint(false);
    restStick();
  };

  // ── the two zones: the stick's (lower left) and the look's (everywhere) ─────
  const lookers = new Map<number, { x: number; y: number }>();
  const zoneDown = (zone: HTMLElement) => (ev: PointerEvent): void => {
    ev.preventDefault();
    if (stickPid === null && (zone === moveZone || nearStick(ev))) {
      stickDown(ev, zone);
      return;
    }
    // the stick is held already: another finger on its zone turns the view (claw grips)
    lookers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    try {
      zone.setPointerCapture(ev.pointerId);
    } catch {
      /* ignore */
    }
  };
  const zoneMove = (ev: PointerEvent): void => {
    if (ev.pointerId === stickPid) {
      stickMoveTo(ev.clientX, ev.clientY);
      return;
    }
    const last = lookers.get(ev.pointerId);
    if (!last) return;
    look(ev.clientX - last.x, ev.clientY - last.y, ev);
    last.x = ev.clientX;
    last.y = ev.clientY;
  };
  const zoneEnd = (ev: PointerEvent): void => {
    lookers.delete(ev.pointerId);
    stickEnd(ev);
  };
  for (const z of [moveZone, lookZone]) {
    z.addEventListener('pointerdown', zoneDown(z));
    z.addEventListener('pointermove', zoneMove);
    z.addEventListener('pointerup', zoneEnd);
    z.addEventListener('pointercancel', zoneEnd);
  }

  // ── gyro (settings: off / while aimed / always; the input applies the zoom scaling) ──
  let lastMotion = -1;
  const onMotion = (ev: DeviceMotionEvent): void => {
    const s = settings.get().gyro;
    const rate = ev.rotationRate;
    const t = ev.timeStamp / 1000;
    const dt = lastMotion < 0 ? 0 : Math.min(0.1, Math.max(0, t - lastMotion));
    lastMotion = t;
    if (s === 'off' || !rate || dt <= 0 || el.classList.contains('sg-hidden')) return;
    const angle = (globalThis.screen?.orientation?.angle ?? (globalThis as { orientation?: number }).orientation ?? 0) as number;
    const g = gyroLook(rate, angle, dt);
    sink.addGyro?.(g.yaw, g.pitch);
  };
  if (!opts.edit && typeof window !== 'undefined' && 'DeviceMotionEvent' in window) {
    window.addEventListener('devicemotion', onMotion);
    cleanup.push(() => window.removeEventListener('devicemotion', onMotion));
  }

  // iOS: no magnifier on a long press, no page swipe from the screen's edge, no pinch between two thumbs
  if (!opts.edit) el.addEventListener('touchstart', (ev) => ev.cancelable && ev.preventDefault(), { passive: false });
  const noMenu = (ev: Event): void => ev.preventDefault();
  el.addEventListener('contextmenu', noMenu);
  cleanup.push(() => el.removeEventListener('contextmenu', noMenu));

  /** Every held input off, every finger forgotten (InputController.releaseAll does the same on its side). */
  const releaseAll = (): void => {
    for (const r of releases) r();
    firing = 0;
    resetStick();
    sink.setHeld('fire', false);
    sink.setHeld('interact', false);
    sink.setHeld('breath', false);
    if (holdAiming) {
      holdAiming = false;
      sink.setHeld('ads', false);
    }
    if (adsOn) setAds(false);
    syncLeftFire();
    lookers.clear();
  };
  if (!opts.edit && typeof window !== 'undefined') {
    // a call, the notification shade, another app: no finger lift ever comes
    const away = (): void => {
      if (document.hidden) releaseAll();
    };
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', away);
    cleanup.push(() => {
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', away);
    });
  }

  // ── settings: scheme, left fire, the player's own layout ───────────────────
  let settingsKey = '';
  const applySettings = (s: UserSettings): void => {
    const key = JSON.stringify([s.touchScheme, s.touchLeftFire, s.touchLayoutSlot, s.touchLayouts]);
    if (key === settingsKey) return;
    settingsKey = key;
    setClass(el, 'fixed-stick', s.touchScheme !== 1);
    syncLeftFire();
    if (!opts.edit) applyLayout(pad, s.touchLayouts[s.touchLayoutSlot]);
  };
  if (!opts.edit) cleanup.push(settings.subscribe(applySettings));

  container.appendChild(el);
  applySettings(settings.get());
  /** measured again: another screen size, or a control that was hidden when it was placed */
  const refit = (): void => {
    const s = settings.get();
    if (!opts.edit) applyLayout(pad, s.touchLayouts[s.touchLayoutSlot]);
  };
  if (!opts.edit && typeof window !== 'undefined') {
    window.addEventListener('resize', refit);
    cleanup.push(() => window.removeEventListener('resize', refit));
  }
  sink.setTouchMode(true);

  let lordKey = '';
  const updateAbility = (b: AbilityBtn, def: AbilityDef, me: PrivateHeroView): void => {
    const lang = getLang();
    const lk = `${def.id}|${lang}`;
    if (lk !== b.labelKey) {
      b.labelKey = lk;
      setText(b.label, abilityShort(def, lang));
      setClass(b.el, 'word', lang === 'en');
      b.el.title = tx(def.nameZh, def.nameEn);
      // the painted icon fills the button (under the sweep / key / seconds) when the art ships
      setArt(b.el, abilityArt(def.id), { first: true, cls: 'tb-art' });
    }
    const rem = me.cooldowns[def.id] ?? 0;
    const p = Math.round(cooldownFraction(rem, def.cooldown) * 100) / 100;
    if (p !== b.lastP) {
      b.lastP = p;
      b.cd.style.setProperty('--p', String(p));
    }
    // charge-based abilities stay usable (no dimming) while a charge is left
    const ready = abilityReady(def, rem, me.charges[def.id]);
    const state = !ready ? 'cooling' : rem > 0 ? 'recharging' : '';
    if (state !== b.state) {
      b.state = state;
      setClass(b.el, 'cooling', state === 'cooling');
      setClass(b.el, 'recharging', state === 'recharging');
    }
    // seconds left while the button is unusable
    const secs = state === 'cooling' && rem > 0 ? Math.ceil(rem) : 0;
    if (secs !== b.lastSecs) {
      b.lastSecs = secs;
      setText(b.secs, secs > 0 ? String(secs) : '');
    }
  };
  const updateGuns = (me: PrivateHeroView, lang: string): void => {
    guns.forEach((g, i) => {
      const w = me.weapons[i] ?? null;
      const def = w ? WEAPON_BY_ID[w.id] : undefined;
      const active = i === me.activeSlot;
      const key = `${w?.id ?? ''}|${active}|${lang}`;
      if (key !== g.key) {
        g.key = key;
        setClass(g.el, 'empty', !w);
        setClass(g.el, 'on', active && !!w);
        setText(g.n, w ? gearName(w.id) : '');
        g.el.style.setProperty('--rc', def ? RARITY_COLOR[def.rarity] : '#8c7a56');
        setArt(g.el, gearArt(w?.id), { first: true, cls: 'tw-art' });
      }
      const ammo = !w ? '|' : def?.melee ? '|' : `${w.mag}|${w.reserve}`;
      if (ammo !== g.ammo) {
        g.ammo = ammo;
        const [m, r] = ammo.split('|');
        setText(g.mag, m);
        setText(g.res, r ? `/${r}` : '');
        setClass(g.el, 'low', !!w && !!def && !def.melee && w.mag <= Math.max(1, def.magSize * 0.25));
      }
      const p = active && me.reloading > 0 ? Math.round(Math.max(0, Math.min(1, 1 - me.reloading / (def?.reloadTime || 2))) * 50) / 50 : 0;
      if (p !== g.p) {
        g.p = p;
        g.bar.style.transform = `scaleX(${p})`;
      }
    });
  };
  let itemLang = getLang();
  let fightAt = -Infinity;
  let lastHp = 0;
  /** Firing, sights up or just hit: the HUD shows only what a fight needs (styles: .fighting). */
  const updateFight = (me: PrivateHeroView): void => {
    const now = performance.now();
    if (firing > 0 || adsOn || me.hp + me.shield < lastHp - 3) fightAt = now;
    lastHp = me.hp + me.shield;
    // (firing or aiming this moment: a thumb near the crosshair is not there to swap guns)
    setClass(container, 'engaged', firing > 0 || adsOn);
    setClass(container, 'fighting', !me.dead && !me.downed && now - fightAt < FIGHT_HOLD * 1000);
  };

  return {
    el,
    update(me, blade = false) {
      if (!me) return;
      if (blade !== bladeShown) {
        bladeShown = blade;
        for (const b of [fire, fireL]) setClass(b, 'blade', blade);
      }
      if (!opts.edit) updateFight(me);
      // another gun in hand comes up lowered (the sights would slow the walk and bar the sprint)
      if (me.activeSlot !== activeSlot && adsOn && settings.get().touchAdsMode !== 'hold') setAds(false);
      activeSlot = me.activeSlot;
      lastMe = me;
      const wid = me.weapons[me.activeSlot]?.id;
      weaponDef = wid ? WEAPON_BY_ID[wid] : undefined;
      const def = HERO_BY_ID[me.heroId];
      const ab = (slot: AbilitySlot) => def?.abilities.find((a) => a.slot === slot);
      const q = ab('q');
      const e = ab('e');
      const g = ab('lord');
      if (q) updateAbility(abQ, q, me);
      if (e) updateAbility(abE, e, me);
      // passive lord skills (袁绍 血裔) have nothing to press
      const showLord = !!opts.edit || (!!g && me.role === 'lord' && !isPassiveAbility(g));
      const lk = `${showLord}`;
      if (lk !== lordKey) {
        lordKey = lk;
        setClass(abG.el, 'sg-hidden', !showLord);
        refit();
      }
      if (g && showLord) updateAbility(abG, g, me);
      const lang = getLang();
      updateGuns(me, lang);
      if (lang !== itemLang) {
        itemLang = lang;
        for (const it of items) it.key = '';
      }
      items.forEach((it, i) => {
        const st = me.items[i];
        const key = st ? `${st.id}:${st.count}` : '';
        if (key === it.key) return;
        it.key = key;
        it.setId(st?.id ?? '');
        setClass(it.el, 'empty', !st);
        setArt(it.el, gearArt(st?.id), { first: true, cls: 'tb-art' });
        const idef = st ? ITEM_BY_ID[st.id] : undefined;
        setText(it.g, st ? idef?.icon ?? st.id.slice(0, 1) : '');
        // the short name under the glyph / emblem (with the glyph on the card, not repeated when it IS the glyph: 桃, 酒 …)
        const label = st ? itemLabel(st.id, lang) : { text: '', dup: false };
        setText(it.n, label.text);
        setClass(it.n, 'dup', label.dup);
        it.el.style.setProperty('--in', inkOn(idef?.color ?? '#6d5639'));
        it.el.style.setProperty('--ig', glyphInk(idef?.color ?? '#6d5639'));
        setText(it.c, st && st.count > 1 ? String(st.count) : '');
        it.el.title = idef ? `${tx(idef.nameZh, idef.nameEn)} · ${t('hud.cardHint')}` : '';
        it.el.style.setProperty('--ic', idef?.color ?? '#e8d8b0');
      });
      const oi = ORDER_SEQUENCE.indexOf(me.order.kind);
      if (oi >= 0 && oi !== orderIdx) {
        orderIdx = oi;
        setOrderLabel(me.order.kind);
      }
      if (me.downed || me.dead) stopRun();
      setClass(el, 'downed', me.downed);
      setClass(el, 'dead', me.dead);
    },
    setVisible(on) {
      setClass(el, 'sg-hidden', !on);
      // overlays release every held input (InputController.releaseAll): mirror that here
      if (on) refit();
      else releaseAll();
    },
    denied(abilityId) {
      for (const b of [abQ, abE, abG]) if (b.labelKey.startsWith(`${abilityId}|`)) flashDenied(b.el);
    },
    setInteract(kind) {
      if (kind === interactKind) return;
      interactKind = kind;
      // nothing to do: no button (things on the ground are rows of the pickup list)
      const shown = kind !== null && kind !== 'pickup' && kind !== 'full';
      setClass(interact, 'idle', !shown);
      setClass(container, 'can-use', shown);
      if (!shown) return;
      labelFor(interact, 'interact');
      setClass(interact, 'ready', kind !== 'selfRevive');
    },
    setLoot(all) {
      let rows = all;
      lootNow = new Set(all.map((r) => r.id));
      for (const id of lootTaken.keys()) if (!lootNow.has(id)) lootTaken.delete(id);
      if (swapped) {
        const s = swapped;
        if (performance.now() > s.until) swapped = null;
        else rows = all.filter((r) => s.known.has(r.id) || !s.gear.has(r.itemId));
      }
      if (lootHeld > 0) return;
      const key = rows.map((r) => `${r.id}:${r.itemId}:${r.verb}:${r.drops ?? ''}`).join('|') + getLang();
      if (key === lootKey) return;
      lootKey = key;
      // rows that stay keep their element
      const old = new Map([...lootEl.children].map((c) => [(c as HTMLElement).dataset.key ?? '', c as HTMLElement]));
      lootEl.replaceChildren(
        ...rows.map((r) => {
          const k = `${r.id}:${r.itemId}:${r.verb}:${getLang()}`;
          const row = old.get(k) ?? lootRow(r);
          row.dataset.key = k;
          return row;
        }),
      );
      container.classList.toggle('loot-open', rows.length > 0);
    },
    relabel() {
      for (const l of labelled) labelFor(l.el, l.key);
      abQ.labelKey = abE.labelKey = abG.labelKey = '';
      for (const it of items) it.key = '';
      order.title = t(`hud.order.${ORDER_SEQUENCE[orderIdx]}` as I18nKey);
      setOrderLabel(ORDER_SEQUENCE[orderIdx]);
      mark.title = tx('标记', 'Mark');
      eye.title = tx('自由视角', 'Free look');
      view.title = tx('第一 / 第三人称', 'First / third person');
      setText(cancelBtn.querySelector('.l') as HTMLElement, tx('取消', 'Cancel'));
      lootKey = '';
    },
    dispose() {
      releaseAll();
      if (holdAimTimer !== null) clearTimeout(holdAimTimer);
      sink.setHeld('ads', false);
      for (const c of cleanup) c();
      container.classList.remove('free-look', 'loot-open', 'can-use', 'engaged', 'fighting');
      sink.setTouchMode(false);
      el.remove();
    },
  };
}
