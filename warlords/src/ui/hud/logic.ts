// Pure HUD logic (no DOM): unit-tested in tests/unit/ui.
import type {
  EntityId,
  Kingdom,
  PrivateHeroView,
  PublicPlayerView,
  RoleId,
  ViewEntity,
  ZoneView,
} from '../../core/types';
import type { MapThing, ThingType } from '../../core/map';
import { THINGS } from '../../sim/react/materials';
import { VF_AIRBORNE, VF_BURNING, VF_DEAD, VF_DOWNED, VF_OPENED, VF_SOUL } from '../../core/types';
import type { AbilityDef, HeroDef, WeaponClass } from '../../data/types';
import { ABILITY_BY_ID, ARMOR_BY_ID, HERO_BY_ID, ITEM_BY_ID, MOUNT_BY_ID, TROOP_BY_ID, WEAPON_BY_ID, isPassiveAbility } from '../../data';
import { displayName } from '../../game/names';
import { publicRole } from '../secret';
import { pickupSlot } from '../../data/weaponFeel';

// ── HP ───────────────────────────────────────────────────────────────────────

/** Number of 勾玉 ticks (one per 100 HP) for a max HP. */
export function hpTicks(maxHp: number): number {
  return Math.max(1, Math.round(maxHp / 100));
}

/** How many ticks are (at least partly) filled. */
export function filledTicks(hp: number, maxHp: number): number {
  if (hp <= 0) return 0;
  return Math.min(hpTicks(maxHp), Math.ceil(hp / 100 - 1e-6));
}

// ── zone ─────────────────────────────────────────────────────────────────────

export type ZoneState = { kind: 'wait' | 'shrink' | 'final'; secs: number };

export function zoneStatus(z: ZoneView, elapsed: number): ZoneState {
  if (elapsed < z.shrinkStart) return { kind: 'wait', secs: z.shrinkStart - elapsed };
  if (elapsed < z.shrinkEnd) return { kind: 'shrink', secs: z.shrinkEnd - elapsed };
  return { kind: 'final', secs: 0 };
}

/** Positive distance (m) outside the current circle, 0 when inside. */
export function distanceOutsideZone(x: number, z: number, zone: ZoneView): number {
  const d = Math.hypot(x - zone.center.x, z - zone.center.z);
  return Math.max(0, d - zone.radius);
}

// ── abilities ────────────────────────────────────────────────────────────────

export interface AbilitySlotView {
  def: AbilityDef;
  /** key label ('' for passives, incl. passive lord skills such as 袁绍 血裔) */
  key: string;
  /** true when the ability can be triggered (click / key); false for passives */
  active: boolean;
}

/** Abilities shown in the HUD: passive, Q, E, and the lord skill only for the real Lord. */
export function hudAbilities(hero: HeroDef | undefined, role: RoleId | undefined): AbilitySlotView[] {
  if (!hero) return [];
  const order: Record<AbilityDef['slot'], number> = { passive: 0, q: 1, e: 2, lord: 3 };
  const keys: Record<AbilityDef['slot'], string> = { passive: '', q: 'Q', e: 'E', lord: 'G' };
  return hero.abilities
    .filter((a) => a.slot !== 'lord' || role === 'lord')
    .sort((a, b) => order[a.slot] - order[b.slot])
    .map((def) => {
      const active = !isPassiveAbility(def);
      return { def, key: active ? keys[def.slot] : '', active };
    });
}

/**
 * Whether an activatable ability can be used now. Charge-based abilities
 * (刘备 Q, 赵云 Q…) stay usable while a charge is left even though
 * `cooldowns[id]` is already counting down the next recharge.
 */
export function abilityReady(def: AbilityDef, cooldownRemaining: number, charges: number | undefined): boolean {
  if (def.charges) return (charges ?? def.charges) > 0;
  return !(cooldownRemaining > 0);
}

/** Base dodge (闪) charges every hero has (GAME_SPEC §5). */
export const BASE_DODGE_CHARGES = 2;

/** Max dodge charges for a hero: the base, raised by passives with `params.maxDodges` (赵云 龙胆). */
export function maxDodgeCharges(heroId: string | undefined): number {
  let max = BASE_DODGE_CHARGES;
  const def = heroId ? HERO_BY_ID[heroId] : undefined;
  for (const a of def?.abilities ?? []) {
    const m = a.params?.maxDodges;
    if (typeof m === 'number' && m > max) max = Math.floor(m);
  }
  return max;
}

/**
 * True when the hero can currently revive without a 桃: an ability with
 * `params.freeReviveCd` (华佗 急救) whose free-revive cooldown is ready.
 */
export function canReviveFree(me: Pick<PrivateHeroView, 'heroId' | 'cooldowns'>): boolean {
  const def = HERO_BY_ID[me.heroId];
  for (const a of def?.abilities ?? []) {
    if (typeof a.params?.freeReviveCd !== 'number') continue;
    if (!((me.cooldowns[a.id] ?? 0) > 0)) return true;
  }
  return false;
}

/** 0 = ready, 1 = just used. */
export function cooldownFraction(remaining: number, total: number | undefined): number {
  if (!remaining || remaining <= 0) return 0;
  const tot = total && total > 0 ? total : remaining;
  return Math.max(0, Math.min(1, remaining / tot));
}

// ── squad focus warning ──────────────────────────────────────────────────────

/** Distinct enemy soldiers hitting you within FOCUS_WINDOW s that raise the warning. */
export const FOCUS_MIN_SHOOTERS = 3;
export const FOCUS_WINDOW = 2.5;
/** the warning stays up this long after the last qualifying hit (s) */
export const FOCUS_HOLD = 2.5;

export interface SquadFocus {
  /** the soldiers' commander (undefined: wild units — camps, summons without an owner) */
  commander: EntityId | undefined;
  /** distinct units that hit you in the window */
  shooters: number;
}

/**
 * Tracks the troops / NPCs / turrets whose shots hit the local hero and says
 * when a squad focuses you (「主公卫队正在攻击你」): FOCUS_MIN_SHOOTERS distinct
 * units of one commander (or of none) within FOCUS_WINDOW s. Pure (unit-tested).
 */
export class SquadFocusTracker {
  private readonly hits: { t: number; shooter: EntityId; commander: EntityId | undefined }[] = [];
  private shown: SquadFocus | null = null;
  private shownUntil = -Infinity;

  /** A shot of `shooter` (commanded by `commander`) hit you at `now` (s). */
  note(shooter: EntityId, commander: EntityId | undefined, now: number): void {
    this.hits.push({ t: now, shooter, commander });
    if (this.hits.length > 64) this.hits.shift();
    this.evaluate(now);
  }

  /** The focusing squad to warn about at `now`, or null. */
  current(now: number): SquadFocus | null {
    while (this.hits.length && now - this.hits[0].t > FOCUS_WINDOW) this.hits.shift();
    return now <= this.shownUntil ? this.shown : null;
  }

  reset(): void {
    this.hits.length = 0;
    this.shown = null;
    this.shownUntil = -Infinity;
  }

  private evaluate(now: number): void {
    const by = new Map<EntityId | undefined, Set<EntityId>>();
    for (const h of this.hits) {
      if (now - h.t > FOCUS_WINDOW) continue;
      let set = by.get(h.commander);
      if (!set) by.set(h.commander, (set = new Set()));
      set.add(h.shooter);
    }
    let best: SquadFocus | null = null;
    for (const [commander, set] of by) if (set.size >= FOCUS_MIN_SHOOTERS && (!best || set.size > best.shooters)) best = { commander, shooters: set.size };
    if (best) {
      this.shown = best;
      this.shownUntil = now + FOCUS_HOLD;
    }
  }
}

// ── crosshair ────────────────────────────────────────────────────────────────

export type CrosshairStyle = 'cross' | 'circle' | 'dot' | 'launcher' | 'bow' | 'flame' | 'melee';

export function crosshairStyle(cls: WeaponClass | undefined): CrosshairStyle {
  switch (cls) {
    case 'shotgun':
      return 'circle';
    case 'sniper':
      return 'dot';
    case 'launcher':
      return 'launcher';
    case 'bow':
    case 'crossbow':
      return 'bow';
    case 'flamer':
      return 'flame';
    case 'melee':
      return 'melee';
    default:
      return 'cross';
  }
}

/** Angular spread (degrees, cone half-angle) → pixels on screen for a vertical FOV. */
export function spreadToPx(spreadDeg: number, vfovDeg: number, viewportH: number): number {
  const half = (Math.max(1, vfovDeg) * Math.PI) / 360;
  const a = (Math.max(0, spreadDeg) * Math.PI) / 180;
  return (Math.tan(a) / Math.tan(half)) * (viewportH / 2);
}

// ── interaction prompt ───────────────────────────────────────────────────────

export type InteractPrompt =
  | { kind: 'revive'; targetId: EntityId; heroId: string; name: string; needPeach: boolean }
  /** 招魂: a fallen hero's 魂幡 still stands — hold F at the body */
  | { kind: 'recall'; targetId: EntityId; heroId: string; name: string }
  | { kind: 'airdrop'; targetId: EntityId }
  | { kind: 'crate'; targetId: EntityId; tier: 1 | 2 | 3 }
  /** `ammo`: the same gun you already hold — F takes its rounds ('full': your reserve is full, F does nothing) */
  | { kind: 'pickup'; targetId: EntityId; itemId: string; swap: boolean; ammo?: 'take' | 'full' }
  /** a card while the item bar is full: F swaps it for slot `swapSlot`'s card (`swapSlot` -1: nothing to swap, F does nothing) */
  | { kind: 'full'; targetId: EntityId; itemId: string; swapSlot: number; swapId: string }
  | { kind: 'selfRevive'; slot: number }
  /** a thing of the map (战鼓, 铜锣, 草船 …); `rounds`: arrows stuck in it */
  | { kind: 'thing'; targetId: EntityId; type: ThingType; hold: boolean; rounds?: number };

export const REVIVE_RANGE = 3;
export const CRATE_RANGE = 3;
export const AIRDROP_RANGE = 3.5;
export const LOOT_RANGE = 2.5;

function hasFreeSlotFor(me: PrivateHeroView, itemId: string): boolean {
  const def = ITEM_BY_ID[itemId];
  for (const it of me.items) {
    if (!it) return true;
    if (it.id === itemId && (!def || it.count < def.maxStack)) return true;
  }
  return false;
}

/**
 * The slot a card on a full bar is swapped into by F: the last slot holding another
 * card (mirrors sim/inventory.ts itemSwapSlot — the prompt must name what F drops).
 */
export function itemSwapSlot(items: readonly ({ id: string } | null)[], itemId: string): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i] && items[i]!.id !== itemId) return i;
  return -1;
}

/** Facing weight of the sim's interact pick (sim/inventory.ts interact(): score = d + (1 − cos) × 1.5). */
export const INTERACT_FACING_WEIGHT = 1.5;
/** The sim skips a downed hero this far off your facing (cos < 0.3) unless it is under the crosshair. */
export const REVIVE_MIN_COS = 0.3;
/** The sim puts a 魂幡 you face ahead of the cards scattered round the body (sim/inventory.ts interact). */
export const RECALL_FACING_BONUS = 1.2;

/**
 * Context-sensitive F prompt from nearby loot / crates / downed heroes. It names
 * what F will really take: like the sim's interact() it prefers the thing closest
 * to where you look (distance + off-crosshair penalty), not the raw nearest one —
 * after a swap the old mount lands at your feet, and 大宛 in front of you is still
 * the one F picks up. `pos.yaw` is your facing (no yaw: plain distance).
 */
export function deriveInteract(
  me: PrivateHeroView | null,
  pos: { x: number; y: number; z: number; yaw?: number } | undefined,
  ents: readonly ViewEntity[],
  things?: ReadonlyMap<string, MapThing>,
): InteractPrompt | null {
  if (!me || me.dead) return null;
  if (me.downed) {
    const slot = me.items.findIndex((it) => it?.id === 'jiu');
    return slot >= 0 ? { kind: 'selfRevive', slot } : null;
  }
  if (me.channel || !pos) return null;
  const facing = typeof pos.yaw === 'number' && Number.isFinite(pos.yaw);
  const fx = facing ? -Math.sin(pos.yaw as number) : 0;
  const fz = facing ? -Math.cos(pos.yaw as number) : 0;
  let best: { p: InteractPrompt; score: number } | null = null;
  // a card a full bar cannot even swap for (every slot holds a full stack of it): only warn when nothing else is in reach
  let full: { p: InteractPrompt; score: number } | null = null;
  const consider = (p: InteractPrompt, score: number): void => {
    if (p.kind === 'full' && p.swapSlot < 0) {
      if (!full || score < full.score) full = { p, score };
    } else if (!best || score < best.score) best = { p, score };
  };
  for (const e of ents) {
    if (e.id === me.entityId) continue;
    if (e.kind === 'thing') {
      const t = e.name !== undefined ? things?.get(e.name) : undefined;
      if (t) considerThing(e, t, pos, fx, fz, facing, consider);
      continue;
    }
    const dy = Math.abs(e.y - pos.y);
    if (dy > 2.5) continue;
    const dx = e.x - pos.x;
    const dz = e.z - pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 4) continue;
    const cos = facing && d > 1e-3 ? (dx * fx + dz * fz) / d : 1;
    const score = d + (1 - cos) * INTERACT_FACING_WEIGHT;
    switch (e.kind) {
      case 'hero':
        if (d <= REVIVE_RANGE && e.flags & VF_DEAD && e.flags & VF_SOUL) {
          consider({ kind: 'recall', targetId: e.id, heroId: e.sub, name: e.name ?? e.sub }, score - (cos > REVIVE_MIN_COS ? RECALL_FACING_BONUS : 0));
        } else if (d <= REVIVE_RANGE && e.flags & VF_DOWNED && !(e.flags & VF_DEAD) && cos >= REVIVE_MIN_COS) {
          const needPeach = !me.items.some((it) => it?.id === 'tao') && !canReviveFree(me);
          consider({ kind: 'revive', targetId: e.id, heroId: e.sub, name: e.name ?? e.sub, needPeach }, score);
        }
        break;
      case 'airdrop':
        if (d <= AIRDROP_RANGE && !(e.flags & VF_OPENED) && !(e.flags & VF_AIRBORNE)) consider({ kind: 'airdrop', targetId: e.id }, score);
        break;
      case 'crate':
        if (d <= CRATE_RANGE && !(e.flags & VF_OPENED)) {
          const tier = Number(e.sub);
          consider({ kind: 'crate', targetId: e.id, tier: tier === 2 ? 2 : tier === 3 ? 3 : 1 }, score);
        }
        break;
      case 'loot': {
        if (d > LOOT_RANGE) break;
        const id = e.sub;
        const wdef = WEAPON_BY_ID[id];
        if (wdef) {
          // the slot the sim puts it in (a pistol beside a primary goes to slot 2): the same gun there = its ammo
          const cur = me.weapons[pickupSlot(wdef, me.weapons[0]?.id)];
          const same = !!cur && cur.id === id;
          const ammo = same ? (cur.reserve >= wdef.magSize * wdef.reserveMags ? 'full' : 'take') : undefined;
          consider({ kind: 'pickup', targetId: e.id, itemId: id, swap: !!cur && !same, ...(ammo ? { ammo } : null) }, score);
        } else if (ARMOR_BY_ID[id]) {
          consider({ kind: 'pickup', targetId: e.id, itemId: id, swap: !!me.armor }, score);
        } else if (MOUNT_BY_ID[id]) {
          consider({ kind: 'pickup', targetId: e.id, itemId: id, swap: !!me.mount }, score);
        } else if (!hasFreeSlotFor(me, id)) {
          // F swaps it for the last other card (sim pickUp): a real choice, ranked like any other pickup
          const swapSlot = itemSwapSlot(me.items, id);
          consider({ kind: 'full', targetId: e.id, itemId: id, swapSlot, swapId: swapSlot >= 0 ? me.items[swapSlot]!.id : '' }, score);
        }
        break;
      }
      default:
        break;
    }
  }
  const pick = (best ?? full) as { p: InteractPrompt } | null;
  return pick?.p ?? null;
}

/** Mirrors sim/react/thingRules.ts usable(): distance to its edge, people and loot first at the same distance. */
export const THING_RANGE = 1.8;
const THING_LAST = 0.8;
function considerThing(e: ViewEntity, t: MapThing, pos: { x: number; y: number; z: number }, fx: number, fz: number, facing: boolean, consider: (p: InteractPrompt, score: number) => void): void {
  const def = THINGS[t.type];
  if (def.use === undefined || e.flags & (VF_DEAD | VF_BURNING)) return;
  const dx = t.x - pos.x;
  const dz = t.z - pos.z;
  if (Math.abs(dx) + Math.abs(dz) > 40 || pos.y < t.y - 1.6 || pos.y > t.y + t.sy + 1) return;
  if ((t.type === 'altar' || t.type === 'qin') && e.flags & VF_OPENED) return;
  const rounds = def.keeps ? (e.shield ?? 0) : undefined;
  if (rounds === 0) return;
  const c = Math.cos(t.rot);
  const s = Math.sin(t.rot);
  const d = Math.hypot(Math.max(0, Math.abs(dx * c - dz * s) - t.sx / 2), Math.max(0, Math.abs(dx * s + dz * c) - t.sz / 2));
  if (d > THING_RANGE) return;
  const l = Math.hypot(dx, dz);
  const cos = facing && d >= 0.05 ? (dx * fx + dz * fz) / (l || 1) : 1;
  if (cos < 0) return;
  consider({ kind: 'thing', targetId: e.id, type: t.type, hold: def.use > 0, ...(rounds ? { rounds } : null) }, d + (1 - cos) * INTERACT_FACING_WEIGHT + THING_LAST);
}

// ── names ────────────────────────────────────────────────────────────────────

export interface EntityLabel {
  /** display name (player name for heroes) */
  name: string;
  heroId?: string;
  kingdom?: Kingdom;
  role?: RoleId;
  kind: ViewEntity['kind'] | 'unknown';
}

export interface NameLookup {
  get(id: EntityId): ViewEntity | undefined;
  players(): readonly PublicPlayerView[];
}

/** Resolve who an entity is (heroes, troops → commander, turrets/projectiles → owner). */
export function entityLabel(view: NameLookup, id: EntityId | undefined, lang: 'zh' | 'en', depth = 0): EntityLabel | null {
  if (id === undefined || id === null) return null;
  const p = view.players().find((x) => x.entityId === id);
  const e = view.get(id);
  // (the role everybody knows: one this player only read in a 密诏 never shows in the feed)
  if (p) {
    const role = e ? publicRole(e) : undefined;
    return { name: displayName(p.name, lang), heroId: p.heroId, kingdom: p.kingdom, role: role ?? (!p.alive || p.role === 'lord' ? p.role : undefined), kind: 'hero' };
  }
  if (!e) return null;
  const pick = (zh: string, en: string): string => (lang === 'en' ? en : zh);
  switch (e.kind) {
    case 'hero':
      return { name: e.name ? displayName(e.name, lang) : e.sub, heroId: e.sub, kingdom: e.kingdom, role: publicRole(e), kind: 'hero' };
    case 'troop':
    case 'npc': {
      const def = TROOP_BY_ID[e.sub];
      const troopName = def ? pick(def.nameZh, def.nameEn) : e.sub;
      if (e.kind === 'troop' && e.owner !== undefined && depth < 2) {
        const owner = entityLabel(view, e.owner, lang, depth + 1);
        if (owner) return { ...owner, name: `${owner.name}·${troopName}`, kind: 'troop' };
      }
      return { name: troopName, kingdom: e.kingdom, kind: e.kind };
    }
    default: {
      if (e.owner !== undefined && depth < 2) {
        const owner = entityLabel(view, e.owner, lang, depth + 1);
        if (owner) return owner;
      }
      return { name: e.sub, kind: e.kind };
    }
  }
}

/** Hero display name by hero id with language. */
export function heroDisplayName(heroId: string | undefined, lang: 'zh' | 'en'): string {
  if (!heroId) return '';
  const d = HERO_BY_ID[heroId];
  return d ? (lang === 'en' ? d.nameEn : d.nameZh) : heroId;
}

// ── spectate ─────────────────────────────────────────────────────────────────

/** Next alive hero to spectate (dir = +1 / −1), skipping `self`. */
export function cycleSpectate(players: readonly PublicPlayerView[], current: EntityId | null, dir: 1 | -1, self: EntityId | null): EntityId | null {
  const alive = players.filter((p) => p.alive && p.entityId !== self).sort((a, b) => a.seat - b.seat);
  if (!alive.length) return null;
  const idx = alive.findIndex((p) => p.entityId === current);
  if (idx < 0) return alive[dir > 0 ? 0 : alive.length - 1].entityId;
  return alive[(idx + dir + alive.length) % alive.length].entityId;
}

// ── misc ─────────────────────────────────────────────────────────────────────

/** Angle (radians, 0 = straight ahead, + = to the right) from a viewer to a point. */
export function relativeBearing(viewerX: number, viewerZ: number, viewerYaw: number, x: number, z: number): number {
  const dx = x - viewerX;
  const dz = z - viewerZ;
  // forward = (-sin yaw, -cos yaw); right = (cos yaw, -sin yaw)
  const fwd = -Math.sin(viewerYaw) * dx - Math.cos(viewerYaw) * dz;
  const right = Math.cos(viewerYaw) * dx - Math.sin(viewerYaw) * dz;
  return Math.atan2(right, fwd);
}

export function aliveCount(players: readonly PublicPlayerView[]): number {
  let n = 0;
  for (const p of players) if (p.alive) n++;
  return n;
}

// ── UI key de-duplication ────────────────────────────────────────────────────

/**
 * UI keys can arrive twice for one physical press: from the input controller
 * (GameHandle.input.onUiKey) and from the HUD's own document listener (which
 * keeps overlays usable while gameplay input is disabled). A press reported by
 * one source is paired with the matching report from the *other* source within
 * `windowMs`; repeated presses from the same source are never swallowed.
 */
export class UiKeyDeduper {
  private readonly pending = new Map<string, { src: 'doc' | 'ctl'; t: number }[]>();

  constructor(private readonly windowMs = 150) {}

  /** true → handle this report, false → it duplicates one already handled */
  accept(key: string, src: 'doc' | 'ctl', t: number): boolean {
    const list = (this.pending.get(key) ?? []).filter((e) => t - e.t < this.windowMs);
    const twin = list.findIndex((e) => e.src !== src);
    if (twin >= 0) {
      list.splice(twin, 1);
      this.pending.set(key, list);
      return false;
    }
    list.push({ src, t });
    this.pending.set(key, list);
    return true;
  }
}

// ── refused cards / abilities ────────────────────────────────────────────────

/** Reasons the sim gives for a refused card / ability ('sfx' abilityDenied / itemDenied). */
export type DeniedReason = 'noTarget' | 'fullHp' | 'cap' | 'blocked' | 'needOther' | 'invalidTarget' | 'silenced' | 'outOfRange' | 'fallen' | 'tooSoon';

/**
 * Warning text for a refused card / ability of ours (sfx 'itemDenied' /
 * 'abilityDenied'). Most refusals are NOT about aiming (桃 at full HP, 闪 at its
 * cap…), so without a `reason` from the sim the text stays neutral. With
 * `ability` set the text is prefixed with the ability's name ("突袭：目标无效").
 */
export function deniedText(ev: { reason?: unknown; item?: unknown; ability?: unknown }): { zh: string; en: string } {
  const reason = typeof ev.reason === 'string' ? ev.reason : '';
  const it = typeof ev.item === 'string' ? ITEM_BY_ID[ev.item] : undefined;
  const ab = typeof ev.ability === 'string' ? ABILITY_BY_ID[ev.ability] : undefined;
  let msg: { zh: string; en: string };
  switch (reason) {
    case 'noTarget':
      msg = { zh: '准星需对准目标', en: 'Aim at a target first' };
      break;
    case 'fallen':
      msg = { zh: '他已经阵亡', en: 'Already fallen' };
      break;
    case 'tooSoon':
      msg = { zh: '刚说过，稍等几秒', en: 'You just spoke: wait a moment' };
      break;
    case 'outOfRange':
      msg = { zh: '目标太远', en: 'Target out of range' };
      break;
    case 'fullHp':
      msg = { zh: '体力已满', en: 'Already at full health' };
      break;
    case 'cap':
      msg = { zh: it ? `「${it.nameZh}」已达上限` : '已达上限', en: it ? `${it.nameEn}: already at the limit` : 'Already at the limit' };
      break;
    case 'blocked':
      msg = { zh: '此处无法使用', en: "Can't use that here" };
      break;
    case 'needOther':
      msg = { zh: '附近需要另一名武将', en: 'Needs another hero nearby' };
      break;
    case 'invalidTarget':
      msg = { zh: '目标无效', en: 'Invalid target' };
      break;
    case 'silenced':
      msg = { zh: '无法施放：被沉默', en: 'Silenced' };
      break;
    default:
      msg = it ? { zh: `「${it.nameZh}」现在无法使用`, en: `Can't use ${it.nameEn} now` } : ab ? { zh: '现在无法施放', en: "Can't cast that now" } : { zh: '现在无法使用', en: "Can't use that now" };
  }
  return ab ? { zh: `${ab.nameZh}：${msg.zh}`, en: `${ab.nameEn}: ${msg.en}` } : msg;
}
