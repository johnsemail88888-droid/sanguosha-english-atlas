// 「眼下该做什么」: one short line under the role chip, by role, time, who is left and what just
// happened. objectiveFor() is pure and sees only what this player can know: objectiveInput()
// builds its input from his own snapshot (public roles, the crown's HP bar, announced airdrops,
// calls he heard, his own 密诏 secrets) — never a hidden role.
import type { EntityId, GameMode, RoleId } from '../../core/types';
import { VF_DOWNED, VF_LORD } from '../../core/types';
import { leftOf } from './roleTable';
import { distanceOutsideZone } from './logic';
import type { HudFrame } from './types';

/** 'calm': the plan; 'go': a chance; 'alert': act now */
export type ObjectiveTone = 'calm' | 'go' | 'alert';

export interface Objective {
  key: string;
  zh: string;
  en: string;
  tone: ObjectiveTone;
}

export interface ObjectiveInput {
  role: RoleId;
  /** seconds since match start */
  elapsed: number;
  /** living heroes (you included) */
  alive: number;
  /** your own HP, 0..1 */
  hp: number;
  /** the weaker crown: HP 0..1, metres from you (null: not in sight of the snapshot / you are the lord) */
  lord: { hp: number; downed: boolean; dist: number } | null;
  /** rebels left by the role table (null: not certain) */
  rebelsLeft: number | null;
  /** an unopened airdrop is on its way down or on the ground */
  drop: boolean;
  /** you hold a 密诏 */
  edict: boolean;
  /** somebody just called you a rebel */
  accused: boolean;
  /** somebody called 「跟我来」 a moment ago */
  rally: boolean;
  /** 赏金猎人: the target's name */
  bounty?: { zh: string; en: string };
  touch: boolean;
}

export const LORD_LOW = 0.35;
export const SELF_LOW = 0.35;
/** the opening: everybody loots */
export const OPENING_SECS = 60;
/** from here on the rebels have what they need for a push */
export const PUSH_SECS = 300;
/** the lord's own guard walks back to him from farther than this (m) */
export const GUARD_DIST = 70;

const o = (key: string, zh: string, en: string, tone: ObjectiveTone = 'calm'): Objective => ({ key, zh, en, tone });

/** The one line that matters most right now. */
export function objectiveFor(i: ObjectiveInput): Objective {
  const { role } = i;
  const guard = role === 'loyalist' || role === 'double';
  const noRebels = i.rebelsLeft === 0;
  const lordLow = i.lord !== null && (i.lord.downed || i.lord.hp <= LORD_LOW);

  // ── act now ──
  if (role === 'lord' && i.hp <= SELF_LOW) return o('selfLow', '体力危急：先脱身，回血再战', 'Low HP: break off and heal first', 'alert');
  if (lordLow) {
    if (guard) return o('saveLord', '主公残血，快去救主公！', 'The Lord is nearly dead: go help!', 'alert');
    if (role === 'rebel') return o('finishLord', '主公残血，快上！', 'The Lord is nearly dead: strike!', 'alert');
    if (role === 'traitor') {
      if (i.alive <= 2) return o('duel', '只剩主公，动手！', 'Only the Lord is left: finish it!', 'alert');
      return i.rebelsLeft !== null && i.rebelsLeft > 0
        ? o('keepLord', '反贼还在，别让主公死', 'Rebels still live: keep the Lord alive', 'alert')
        : o('keepLordClear', '人没清完，别让主公死', 'Not the last two yet: save the Lord', 'alert');
    }
  }
  if (i.accused && role !== 'lord') {
    return o('accused', i.touch ? '有人指认你！点「令」喊冤' : '有人指认你！按 T 喊冤', i.touch ? 'You are accused! Tap Call to deny it' : 'You are accused! Press T to deny it', 'alert');
  }
  if (i.edict) return o('useEdict', '准星对准一人，用密诏查他', 'Aim at a hero and use the edict', 'go');

  // ── the table changed ──
  if (role === 'traitor' && i.alive <= 2) return o('duel', '只剩主公，动手！', 'Only the Lord is left: finish it!', 'alert');
  if (noRebels) {
    if (role === 'traitor') return o('yourTurn', '反贼已灭，先除旁人，主公留最后', 'No Rebels: others first, the Lord last', 'go');
    if (role === 'lord' || guard) return o('findTraitor', '反贼已灭，揪出内奸', 'No Rebels left: hunt the Traitor', 'go');
  }
  if (i.rally) {
    if (role === 'rebel') return o('joinPush', '有人喊「跟我来」，一起上！', 'Someone called “Follow me”: join in!', 'go');
    if (role === 'lord') return o('bracePush', '有人在集结，找掩体守住', 'A push is gathering: hold cover', 'go');
    if (guard) return o('guardPush', '有人在集结，护住主公', 'A push is gathering: guard the Lord', 'go');
  }
  if (i.drop) return o('airdrop', '空投有密诏，能查人身份', 'Airdrop: its edict reveals one role', 'go');
  if (guard && i.lord && i.lord.dist > GUARD_DIST && i.elapsed > OPENING_SECS) {
    return o('backToLord', '离主公太远了，靠过去', 'Too far from the Lord: close in');
  }

  // ── the plan ──
  if (i.elapsed < OPENING_SECS) {
    switch (role) {
      case 'loyalist':
        return o('openGuard', '先搜装备，再靠近主公', 'Gear up, then head to the Lord');
      case 'double':
        return o('openDouble', '先搜装备，把主公演像', 'Gear up and play the Lord well');
      case 'rebel':
        return o('openRebel', '先搜装备，别急着露底', 'Gear up, keep your role quiet');
      case 'traitor':
        return o('openTraitor', '先搜装备，装成忠臣', 'Gear up, pass for a Loyalist');
      default:
        return o('open', '先搜装备，看清谁朝谁开枪', 'Gear up, note who shoots whom');
    }
  }
  const late = i.alive <= 3;
  switch (role) {
    case 'lord':
      return late ? o('lateLord', '人不多了，看准了再开枪', 'Few are left: be sure, then shoot') : o('planLord', '谁朝你开枪，谁就可疑', 'Whoever shoots you is a suspect');
    case 'loyalist':
      return late ? o('lateGuard', '最后关头，贴身护主', 'The end is near: stick to the Lord') : o('planGuard', '守着主公，打朝他开枪的人', 'Stay close, shoot who shoots the Lord');
    case 'double':
      return o('planDouble', '扮成主公，把火力引开', 'Play the Lord, draw their fire');
    case 'rebel':
      if (i.rebelsLeft === 1) return o('lastRebel', '只剩你一个反贼，偷袭主公', 'You are the last Rebel: ambush the Lord', 'go');
      return i.elapsed >= PUSH_SECS ? o('push', '时候到了，集合强攻主公', 'It is time: gather and rush the Lord', 'go') : o('planRebel', '认出同伙，一起打主公', 'Spot your allies, hit the Lord together');
    case 'traitor':
      return late ? o('lateTraitor', '先清旁人，主公留到最后', 'Clear the rest, the Lord comes last') : o('planTraitor', '哪边弱帮哪边，别太显眼', 'Help the weaker side, stay unseen');
    case 'opportunist':
      return o('planOpp', '别站队，活到最后就赢', 'Take no side: survive and you win');
    case 'bounty':
      return i.bounty ? o('planBounty', `亲手拿下${i.bounty.zh}，再活到最后`, `Take down ${i.bounty.en}, then survive`) : o('planBountyDone', '活到最后，赏金才算数', 'Survive to the end to cash in');
    default:
      return o('open', '先搜装备，看清谁朝谁开枪', 'Gear up, note who shoots whom');
  }
}

export interface ObjectiveSignals {
  mode?: GameMode;
  /** airdrops that were announced and not yet opened, as far as this player saw */
  drop: boolean;
  accused: boolean;
  rally: boolean;
  bountyName(id: EntityId): { zh: string; en: string } | undefined;
}

/** What this player's own snapshot says (null: no line — dead, downed, not in the match yet). */
export function objectiveInput(f: Pick<HudFrame, 'me' | 'myEnt' | 'ents' | 'players' | 'elapsed' | 'touch' | 'zone'>, s: ObjectiveSignals): ObjectiveInput | null {
  const me = f.me;
  if (!me || me.dead || me.downed) return null;
  let lord: ObjectiveInput['lord'] = null;
  if (me.role !== 'lord') {
    for (const e of f.ents) {
      // the crowns as this player sees them (a 影武者 he saw through is no lord)
      if (e.kind !== 'hero' || e.id === me.entityId || !(e.flags & VF_LORD) || e.role === 'double' || !(e.maxHp > 0)) continue;
      if (f.players.some((p) => p.entityId === e.id && !p.alive)) continue;
      const c = { hp: e.hp / e.maxHp, downed: (e.flags & VF_DOWNED) !== 0, dist: f.myEnt ? Math.hypot(e.x - f.myEnt.x, e.z - f.myEnt.z) : 0 };
      if (!lord || (c.downed ? -1 : c.hp) < (lord.downed ? -1 : lord.hp)) lord = c;
    }
  }
  return {
    role: me.role,
    elapsed: f.elapsed,
    alive: f.players.reduce((n, p) => n + (p.alive ? 1 : 0), 0),
    hp: me.maxHp > 0 ? me.hp / me.maxHp : 1,
    lord,
    // (his own secrets are his to use here: this line is for him alone)
    rebelsLeft: leftOf('rebel', { players: f.players, mode: s.mode }),
    drop: s.drop,
    edict: me.items.some((it) => it?.id === 'mizhao') && canRead(f),
    accused: s.accused,
    rally: s.rally,
    bounty: me.bountyTargetId !== undefined ? s.bountyName(me.bountyTargetId) : undefined,
    touch: f.touch,
  };
}

/** Someone is left whose role this player does not know (else a 密诏 is of no use). */
function canRead(f: Pick<HudFrame, 'me' | 'players'>): boolean {
  return f.players.some((p) => p.alive && p.role === undefined && p.entityId !== f.me?.entityId);
}

/** Outside the circle the zone warning speaks: the objective waits. */
export function objectiveMuted(f: Pick<HudFrame, 'myEnt' | 'zone'>): boolean {
  return !!f.myEnt && distanceOutsideZone(f.myEnt.x, f.myEnt.z, f.zone) > 0;
}
