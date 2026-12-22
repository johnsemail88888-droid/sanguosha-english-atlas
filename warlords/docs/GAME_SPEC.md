# 三国杀·枪火乱世 (Sanguo Warlords) — Game Spec v1

> Master design + architecture document. Every contributor (human or agent) reads this first.
> Contracts (TypeScript) live in `src/core/*`, `src/data/types.ts`, `src/sim/api.ts`,
> `src/sim/host.ts`, `src/render/view.ts`, `src/game/session.ts`. This doc explains them.

## 1. Vision

A **third-person hero shooter** that fuses:

- **三国杀 身份局** — hidden roles 主公 / 忠臣 / 反贼 / 内奸 (+ optional 乱世 fun roles), the same
  win conditions, rewards and penalties as the card game. Each player knows only their own role;
  the Lord is public.
- **三国杀 武将** — 30 heroes; each hero's card skills are reimagined as action abilities
  (passive + Q + E, lord skill on G when playing the Lord).
- **和平精英 / PUBG feel** — loot 锦囊 crates, ancient weapons reimagined as modern guns
  (诸葛连弩 = SMG, 麒麟弓 = anti-materiel sniper, 方天画戟 = triple rocket launcher …),
  a shrinking **烽火圈** zone, airdrops (天降锦囊), first-person or third-person over-the-shoulder camera, ADS.
- **带兵 (squad command)** — every hero leads AI soldiers of their kingdom and can order them
  (follow / hold / attack / charge, mark target).

Target: **5–8 player matches (humans + bots), 6–10 minutes**, playable in a browser with zero
install, as a desktop app, single-player vs bots, and online with friends via a room code.

## 2. Tech & repository

- Lives in `warlords/` inside this repo. The rest of the repository (the 三国杀英文图鉴 atlas at the
  repo root) is **legacy and must not be touched**.
- TypeScript (strict) + Vite 8 + three.js r186. No UI framework: DOM + CSS for UI.
- Networking: PeerJS (WebRTC data channels) for internet P2P with room codes, plus a WebSocket
  relay (`server/server.mjs`, Node `ws`) for LAN / self-hosted servers. The same Node server also
  hosts a PeerJS signalling server (`peer` package) so users in regions where the public PeerJS
  cloud is slow/blocked can self-host one server for everything.
- Tests: vitest (`tests/unit/**`, node env, sim is headless) and Playwright (`tests/e2e/**`).
  Headless Chromium lives at `/opt/pw-browsers/chromium` (Playwright 1.56.1 is pinned to match).
  WebGL in headless Chromium: launch with `args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']`.
- Commands (run inside `warlords/`): `npm run dev`, `npm run build`, `npm run typecheck`,
  `npm test`, `npm run e2e`, `npm run build:single` (one self-contained HTML file),
  `npm run server` (LAN/self-host server on :8787).
- The container has **no internet** except the npm registry. PeerJS cloud, CDNs and Google Fonts
  are unreachable here — never depend on them at runtime without a fallback; test networking
  with the local server (`peer` + `ws`) instead.

### Layout & ownership

```
src/core/      contracts: types.ts, math.ts, rng.ts, map.ts           (frozen, orchestrator)
src/data/      content: heroes, weapons, items/armor/mounts, troops,   (DATA)
               roles, statuses, loot tables, i18n strings for content
src/sim/       headless authoritative simulation                       (SIM-CORE)
  api.ts host.ts                                                       (frozen contracts)
  world.ts physics.ts combat.ts status.ts spatial.ts rules.ts zone.ts
  loot.ts troops.ts npc.ts snapshot.ts ...
  abilities/registry.ts  (+ per-kingdom impl files in wave 2)
  items/registry.ts      (+ item impls in wave 2)
  ai/                    (basic bot in wave 1, full AI in wave 2)
  map/                   map generator + nav grid                      (MAP)
src/render/    three.js renderer, characters, weapons, vfx, camera     (RENDER)
src/game/      input.ts (keyboard/mouse/touch → InputFrame), match glue (RENDER + INTEGRATION)
src/net/       transports, protocol, host/client sessions, views       (NET)
server/        Node LAN/self-host server                               (NET)
src/ui/        all DOM screens, HUD, i18n, styles, touch controls      (UI)
src/audio/     procedural WebAudio SFX + music                        (AUDIO)
electron/, .github/workflows, scripts/  packaging + CI                  (PACKAGING, wave 2)
```

### Hard rules for all code

1. `src/sim/**` must never import three.js, DOM, or anything in `render/ ui/ audio/ net/`.
   It must run in Node (unit tests) and in the browser.
2. The host's sim is the single source of truth. Clients never roll gameplay randomness.
3. Renderer/UI/audio only read `ViewSource` / `GameSession` and never mutate sim state.
4. Every user-facing string is bilingual (zh primary, en secondary). Default language zh.
5. Named exports only. No new runtime dependencies without the orchestrator's approval
   (installed: three, peerjs; dev: ws, peer, vite-plugin-singlefile, vitest, playwright, electron).
6. Contracts are frozen during parallel waves. Allowed: **additive optional** fields or new
   exported types. Log every contract change in `docs/CONTRACT_CHANGES.md` (append a line).
7. Performance: sim tick < 4 ms for 8 heroes + 50 troops + 30 NPCs; render 60 fps at 1080p on an
   integrated GPU (instancing, few draw calls, one shadow-casting light).

## 3. Match flow

1. **Title** → 单人练习 (vs bots) · 创建房间 · 加入房间 · 武将图鉴 · 玩法说明 · 设置.
2. **Lobby** (host): player count 5/6/7/8, mode 标准身份 / 乱世身份, bot difficulty, free-pick toggle.
   Humans join by room code; empty seats are bots. Host presses 开始.
3. **身份分配 (roles)**: a role card flips for each player (only you see yours). Lord is announced
   (in 乱世 mode with 影武者, two crowns are announced — see §4).
4. **选将 (hero select)**: the Lord first picks from the 5 lord candidates + 3 random heroes (15 s);
   the Lord's pick is shown to everyone; then all others pick simultaneously from 3 random
   heroes (20 s; `freePick` shows all). Duplicate heroes are not allowed. Bots pick instantly (a bot
   Lord takes one of the lord candidates at random, the others by role suitability) —
   except with `freePick`: the humans choose first (bots pick once every human locked in, or at
   the deadline), each bot from a random handful of the roster; single player gets 4× the time.
   When the timer runs out a human gets the card shown selected (clicked or default).
5. **Battle**: everyone spawns (Lord at the palace, others at shuffled spawn points ~110 m out)
   with their signature weapon, a pistol, 1 × 桃, and their squad.
6. **Game over** screen: winners, every role revealed, stats (kills/damage/healing/rescues), MVP;
   host can return everyone to the lobby.

## 4. Rules (三国杀 身份局, action edition)

### Roles & distribution (`src/data/roles.ts`)

| Players | Standard (official counts) |
|---|---|
| 5 | 主公1 忠臣1 反贼2 内奸1 |
| 6 | 主公1 忠臣1 反贼3 内奸1 |
| 7 | 主公1 忠臣2 反贼3 内奸1 |
| 8 | 主公1 忠臣2 反贼4 内奸1 |

乱世 (chaos) mode deals one random variant per count from `ROLE_DISTRIBUTION.chaos` (every variant
keeps the Traitor and deals at least as many rebels as lord-side seats — lord + loyalists + Double —
since both crowns carry the lord's bonus), swapping in:

- **影武者 Body Double** (lord side): everyone sees a crown on both the real Lord and the Double;
  only the real Lord knows which is the decoy. The Double gets the Lord's +100 HP but **no lord
  skill** (a tell for sharp players). Revealed on death.
- **墙头草 Opportunist** (neutral): wins alongside whichever side wins if alive at the end.
- **赏金猎人 Bounty Hunter** (neutral): secretly assigned a random non-lord target; killing it
  personally pays 2 rare items; if someone else kills the target a new target is assigned.
  Bonus-wins if they killed at least one bounty target and are alive at the end.
  Neutral roles never block or cause other factions' victories.

### Win conditions (checked every tick, `sim/rules.ts`)

- **Lord dies** → if the only living non-neutral hero is the Traitor ⇒ **Traitor wins**;
  otherwise ⇒ **Rebels win** (even if every rebel is already dead — official rule).
- **All Rebels and the Traitor are dead** while the Lord lives ⇒ **Lord + Loyalists (+ Double) win**.
- Neutral extra winners are appended to `GameResult.winners`.
- Everyone dead at the same tick ⇒ draw. Hard cap 15:00: the final zone collapses to 0.

### Life, dying, rewards

- HP = 三国杀 体力 × 100 (3 → 300, 4 → 400). Lord (and Double) +100 max HP in all counts.
- **休整**: a standing hero who was hurt and then left alone for 10 s recovers 4 HP/s, up to half his max HP
  (`sim/rules.ts REST_AFTER / REST_RATE / REST_CAP`; the clock restarts when he is hit, gets up from a knock
  or pays HP with 苦肉). Beyond half, healing comes from 桃 / abilities only.
- **濒死 (downed)** at 0 HP: bleed-out of **30 s** on the first knock in one life, **20 s** on the
  second, **12 s** from the third on (`sim/rules.ts BLEED_OUT_TIMES`); crawling at 25 % speed, cannot
  shoot. Anyone can revive with a 桃 (hold F on them, 1.5 s → 100 HP) — the bleed-out pauses while a
  revive channel runs; the downed hero may drink 酒 to self-revive (50 HP) or play his own 桃 (a 1.5 s
  channel → 100 HP — 三国杀: a dying player may save himself; this does not pause the bleed-out).
  Damage while downed shortens bleed-out in proportion: **150 damage finishes any fresh knock**
  (`DOWNED_FINISH_DAMAGE`). F while downed calls 「需要桃！」 (public SOS marker for 30 s).
  Bleed-out or finishing → **death**.
- **战场急救 (squad aid)**: on his first knock in a life, while no hero hostile to him stands within 20 m
  (and he was not hit in the last second), the downed commander's nearest soldier runs to him and
  bandages him for 5 s (bleed-out paused; a hit on either breaks it) → up with 60 HP; that soldier is spent.
- **Death reveals the role** to everyone (kill feed: "张飞(反贼) 被 曹操 击杀"). Dead players spectate
  (cycle alive heroes, V = first / third person). Their squad disbands (troops become neutral NPCs that
  flee/fight 20 s, then vanish). **Death box**: the dead hero's items, armor, mount and secondary weapon
  drop at the body (PUBG); the 杀反贼 reward still goes to the killer.
- **招魂 (recall)**: for 60 s after death the body keeps a 魂幡. Anyone holding F at the body for 5 s
  (a `revive` channel with `recall`) calls the hero back: 150 HP, no squad, his primary weapon, 2 s
  invulnerable, role still public. Once per match per hero. Bots recall fallen heroes of their own side.
- **Rewards/penalties** (official): whoever kills a **Rebel** draws **3 random items**
  (dropped straight into their slots / at their feet). If the **Lord kills a Loyalist or the Double**
  by his own hand (his shots, projectiles, fields, turrets — or he downed him and a soldier finished;
  a kill his troops / summons make alone doesn't count), the Lord **drops every item, armor, mount
  and the secondary weapon**.
- Friendly fire is ON (it's an identity game). A commander's own troops/turrets never damage him
  and are immune to his own AoE.

### 跳身份 (claims) and quick-chat

Players may publicly claim a role at any time (T wheel: 我是忠臣 / 我是反贼 / 我是内奸 / 保护主公 /
集火此人 / 需要桃 / 跟我来). Claims show as a small tag above the nameplate and in the scoreboard.
Lies are allowed. Bots claim too: one bot rebel in five or so 跳反 in the first three minutes (a quarter bluff 忠,
the rest keep quiet until the push), the 内奸 bluffs 忠. Loyalists hunt a rebel who admitted it
and rebels stand by one who is being shot. A bot standing in for a dropped player never claims
(or sends identity quick-chat) in his name. A bot Lord holds his post: before the endgame he
leaves a hero farther than 40 m that is not hurting the lord side to his loyalists. A field /
burn someone laid is not read as an attack on whoever walks into it, and nobody is executed over
a scuffle in the opening minute (bots stop at 35 % on a hero whose role they don't know).

Bots leave a downed stranger alone until 4:00 (`heroBot.ts EARLY_MERCY`), unless he has just shot a crown:
a new player's match should not end in its third minute. The bot rebels' shared push comes 205–290 s after
the loot phase (`strategy.ts PUSH_AFTER_LOOT / PUSH_SPREAD`).

### 指认 / 担保 / 喊冤 / 遗言 (`world.ts speakAbout`, `ai/talk.ts`)

- A living hero may say 「X 是反贼」 (accuse) or 「X 是忠臣」 (vouch) about any living hero: quick-chat ids
  `accuse:SEAT` / `vouch:SEAT`, or without a seat the hero under the crosshair. One line every 6 s
  (`SPEAK_GAP`); 「冤枉！」 (`deny`) runs on its own 6 s clock. A claim can change once a second.
- **遗言**: a dead hero may accuse or vouch once, within 40 s of his death (`WILL_TIME`).
- A bot gives its reason (`why`: hitLord, killedLoyal, edict …; rebels and the 内奸 may lie). A player's line
  carries a reason only when the host can vouch for it: 遗言, or he read that hero's 密诏.
- Bots weigh a line by how much they trust the speaker (`beliefs.ts hearsay`): a stranger counts a little, a
  known rebel's word counts the other way round, and repeating a line adds nothing.
- `GameResult.recap` tells the story at the end (claims, 指认, 密诏, kills, damage, 称号), lies marked.

### Zone 烽火圈 (`sim/zone.ts`)

| Phase | wait (s) | shrink (s) | radius → | dps outside | closes at |
|---|---|---|---|---|---|
| 0 | 150 | — | 230 (whole map) | 0 | — |
| 1 | 0 | 75 | 160 | 4 | 3:45 |
| 2 | 75 | 60 | 100 | 8 | 6:00 |
| 3 | 60 | 45 | 55 | 15 | 7:45 |
| 4 | 45 | 40 | 25 | 30 | 9:10 |
| 5 | 45 | 45 | 0 | 60 | 10:40 |

The circle reaches 0 at 10:40 (most matches end before the last two circles); the 15:00 hard cap below is
only a backstop (collapse + escalating damage).

Next center is random but inside the current circle, biased towards the map center.
Zone damage is type `zone` (ignores armor/dodge/shields; troops/NPCs take it too).

### Loot & airdrops (`sim/loot.ts`)

- ~40 tier-1 wooden 锦囊 crates (1–2 items, common/rare), ~12 tier-2 bronze crates in camps and
  important buildings (2–3 items incl. rare/epic weapons), ~60 ground loot spots.
- **天降锦囊 airdrop** every 90 s from 1:40, announced and marked on the minimap; lands after a
  12 s fall (visible smoke + flare): 1 legendary/epic weapon + armor or mount + items, and one **密诏**.
  It lands at least 58 m from a living crown and takes 3 s to open. The 密诏 goes straight into the opener's
  hand (a full hand lays down its commonest card).
- **密诏**: used on a hero within 60 m it shows his role to the reader alone; everybody sees who read whom.
  无懈可击 cancels it. The host sends that role only in the reader's own snapshot, without `VF_REVEALED`.
- Picking up: walk over ammo/items auto-pickup if a slot is free; weapons/armor/mounts need F
  (swaps with current, dropping the old one beside you — never behind you, in front of the camera).
  Items stack up to `maxStack`. A card you discarded (X + slot) or swapped out with F is never
  auto-picked back up by you — only an explicit F takes it (anyone else picks it up as usual).

## 5. Heroes (30) — design intent

Each hero: `sgsHp`, a signature weapon, a troop type (by kingdom), **passive + Q + E**, and for the
five lord candidates a **lord skill (G)** that only works when that hero is the actual Lord.
Kingdom colors: 魏 blue `#2e5fa8`, 蜀 red `#c0392b`, 吴 green `#2e8b57`, 群 grey `#8a8a8a`.
DATA writes full numbers + bilingual text; wave-2 ABILITY agents implement them. Numbers below
are guidance; DATA tunes them for balance (TTK for a 400 HP hero under sustained rifle fire ≈ 2.5 s).

### 蜀 Shu
| id | 名 | HP | passive | Q | E | lord (G) |
|---|---|---|---|---|---|---|
| liubei | 刘备 ★ | 4 | 仁德: heals you give also heal you 30 %; squad +2 | 仁德: toss a supply pack to the ally under crosshair (heal 80 + 1 common item); 2nd toss within 12 s heals you 60 | 蜀汉旌旗: plant a rally banner 10 s (allies regen 15/s, your troops +30 % dmg) | 激将: summon 4 temporary Shu militia (30 s) + nearby Shu heroes fire-rate ×1.3 |
| guanyu | 关羽 | 4 | 武圣: fire/explosive/melee dmg +25 % | 青龙斩: 8 m charge + 110° glaive sweep 90 dmg, knockback | 义绝: target silenced 8 s, you deal +30 % to it | — |
| zhangfei | 张飞 | 4 | 咆哮(被动): shotgun reload −40 %; kills grant 3 s no-reload | 咆哮: 6 s no-reload + fire-rate ×1.5; enemies within 8 m slowed 30 % | 据水断桥: cone shout, knockback; stuns troops/NPCs 2 s, heroes 0.8 s | — |
| zhugeliang | 诸葛亮 | 3 | 观星: every 20 s reveal heroes within 60 m on your minimap for 3 s | 八阵图: 7 m stone formation 8 s: enemies inside slowed & confused, allies inside +30 % dodge | 空城: 3 s invulnerable + untargetable, cannot attack (guqin); nearby troops/NPCs lose aggro | — |
| zhaoyun | 赵云 | 4 | 龙胆: 3 dodge charges; after a dodge your next 3 shots +40 % | 七进七出: up to 3 chained 7 m dashes with i-frames, 40 melee to enemies passed through | 长坂救主: dash to ally/self under crosshair and grant 150 shield 6 s | — |
| machao | 马超 | 4 | 马术: permanently mounted (+20 % speed, rides a warhorse) | 铁骑: 6 s your shots are undodgeable + pierce armor, hits silence 1 s | 西凉冲锋: 15 m charge, 70 dmg + knockback to everything in the path | — |
| huangyueying | 黄月英 | 3 | 集智: using an item cuts all your cooldowns by 3 s | 木牛流马: deploy an auto-turret (200 HP, 25 s, SMG) | 奇才: 6 s your turrets/troops fire-rate ×1.6 and your weapon doesn't consume ammo | — |
| huangzhong | 黄忠 | 4 | 烈弓: shots vs targets > 30 m are undodgeable and +25 % | 百步穿杨: next shot within 5 s: charged penetrating round (pierces 3, 180 dmg) | 老当益壮: heal 25 % of max + 5 s haste | — |

### 魏 Wei
| id | 名 | HP | passive | Q | E | lord (G) |
|---|---|---|---|---|---|---|
| caocao | 曹操 ★ | 4 | 奸雄: 25 % of weapon damage you take becomes shield (5 s) | 宁教我负天下人: your troops +50 % dmg and charge the crosshair target; you gain 20 % lifesteal 6 s | 望梅止渴: fully heal your squad, squad + you haste 5 s | 护驾: summon 3 虎豹骑 guards (40 s); 6 s: 50 % of damage you take is redirected to nearby Wei units |
| simayi | 司马懿 | 3 | 反馈: when a hero damages you, steal 1 random item from them (8 s cd) | 鬼才: 3 s field reflecting 100 % bullet damage back to shooters | 狼顾: reveal enemies within 40 m 5 s; your shots at revealed targets +40 % | — |
| xiahoudun | 夏侯惇 | 4 | 刚烈: 30 % of any damage you take is dealt back to the attacker | 拔矢啖睛: heal 30 % of missing HP + dmg ×1.3 for 6 s | 独目怒冲: charge 12 m, stun first hero hit 1 s | — |
| zhangliao | 张辽 | 4 | 突袭(被动): +50 % damage to targets facing away | 突袭: blink ≤ 12 m to crosshair target, steal 1 item from up to 2 enemies within 6 m, slow them | 威震逍遥津: 10 m shout: enemies silenced 2 s, their troops flee 3 s | — |
| xuchu | 许褚 | 4 | 虎痴: immune to knockback; squad +1 | 裸衣: 8 s dmg ×1.6, damage taken ×1.25 | 虎卫猛击: ground slam 6 m, 80 dmg + knock-up | — |
| guojia | 郭嘉 | 3 | 天妒/遗计: taking ≥ 35 dmg in one hit gives you 1 random item and refills your mag (5 s cd) | 遗计: call a supply airdrop at crosshair (lands in 3 s, 2 items; 20 s cd) | 鬼谋: mark target 7 s — takes +30 % from all sources and is revealed (14 s cd) | — |
| zhenji | 甄姬 | 3 | 倾国: 35 % chance to evade bullets while moving | 洛神: gamble up to 4 draws (60 %, 50 %, 40 %, 30 %), each success = 1 random item | 凌波微步: blink 10 m — a frost burst at the landing (45 dmg + slow in 4 m), the frost field left behind slows 40 % and deals 15/s | — |
| xiahouyuan | 夏侯渊 | 4 | 神速(被动): +15 % move speed; sprint doesn't break ADS | 神速: blink 14 m to point + instant free 5-round volley | 虎步关右: 5 s haste 40 % + dodge recharge | — |

### 吴 Wu
| id | 名 | HP | passive | Q | E | lord (G) |
|---|---|---|---|---|---|---|
| sunquan | 孙权 ★ | 4 | 制衡(被动): reload 20 % faster | 制衡: discard all items and redraw the same number +1; instantly reload everything; reset dodges | 坐断东南: recruit 2 troops (up to squad cap + 2) | 救援: 6 s: nearby Wu units take 30 % less; heals from Wu heroes on you ×2 |
| ganning | 甘宁 | 4 | 锦帆: +10 % speed; kills refill your mag | 奇袭: EMP bolt — target's armor & mount knocked 2.5 m away (locked for it 5 s), loses shield, silenced 2.5 s | 百骑劫营: 8 s stealth for you + squad; first attack from stealth +60 % | — |
| lumeng | 吕蒙 | 4 | 克己: not firing for 4 s ⇒ stealth (breaks on firing) | 白衣渡江: 6 s stealth while moving + 30 % haste | 攻心: target disarmed 2.5 s and you steal 1 item | — |
| huanggai | 黄盖 | 4 | 苦肉(被动): below 50 % HP, fire damage +30 % | 苦肉: lose 40 HP ⇒ gain 2 random items + fire-rate ×1.4 5 s | 诈降火船: launch a burning fire-ship drone (12 m/s), explodes 7 m: 120 fire + fire field | — |
| zhouyu | 周瑜 | 3 | 英姿: reload +25 %, ability cooldowns −20 % | 反间: charm the crosshair enemy 2.5 s — they attack the nearest other hero (shots ×0.35, like 离间; both squads sit it out) (18 s cd) | 火烧赤壁: napalm strike along a 25 m line after 1.5 s: 110 fire + burning ground 18/s (24 s cd) | — |
| daqiao | 大乔 | 3 | 流离: 35 % of bullets hitting you are redirected to another unit within 8 m | 国色: throw 乐不思蜀 at crosshair enemy (25 m): dance 3 s (14 s cd) | 安娴: heal you, your soldiers and heroes within 8 m for 90 (15 s cd) | — |
| luxun | 陆逊 | 3 | 谦逊: immune to stun/charm/dance/silence/steal. 连营: when your mag empties, instantly reload 50 % | 火烧连营: lay 5 fire fields in a line ahead | 连营: 6 s no-reload; your fire fields spread | — |
| sunshangxiang | 孙尚香 | 3 | 枭姬: when you lose armor/mount or first drop < 50 % HP: haste + full ammo + 1 item | 结姻: heal yourself and the male hero under crosshair 100 each | 弓腰姬: fire 5 explosive arrows in a fan | — |

### 群 Qun
| id | 名 | HP | passive | Q | E | lord (G) |
|---|---|---|---|---|---|---|
| huatuo | 华佗 | 3 | 急救: revives take 0.5 s and give +80 HP; revive without 桃 once per 30 s | 青囊: heal crosshair ally/self 150 over 3 s + cleanse debuffs | 麻沸散: gas grenade 5 m: enemies stunned 1.5 s + slowed | — |
| lubu | 吕布 | 4 | 无双: your damage is undodgeable and ignores 50 % of shields; rides 赤兔 (+15 %) | 方天画戟: 360° halberd spin 5 m, 110 dmg + knockback | 辕门射戟: precise long shot 150 dmg, stun 1 s | — |
| diaochan | 貂蝉 | 3 | 闭月: regen 6 HP/s after 5 s without damage | 离间: crosshair enemy + the nearest other hero to it are charmed to fight each other 2.5 s (their shots at each other ×0.35; the grudge is forgotten when it ends) | 连环计: chain up to 3 enemies near the target for 8 s (fire/thunder spreads) | — |
| zhangjiao | 张角 ★ | 3 | 鬼道: thunder damage +30 % | 雷击: 3 lightning bolts at the crosshair point (0.6 s apart), 42 thunder each in 3 m, the first stuns 0.5 s (15 s cd) | 太平要术: a storm cloud follows the crosshair enemy 8 s, striking every 1.5 s | 黄天: summon 5 黄巾力士 allies (40 s) |
| yuanshao | 袁绍 ★ | 4 | 名门: squad +1; troops +20 % HP | 乱击: arrow-rain barrage 12 m radius at crosshair for 3 s | 四世三公: summon 4 crossbowmen (30 s) | 血裔: +50 max HP per living Qun hero; squad +2 |
| menghuo | 孟获 | 4 | 祸首/再起: immune to barbarians; once per match, when downed instantly rise with 50 % HP | 南蛮入侵: summon 4 barbarian warriors (15 s, 30 s cd) rushing the crosshair point | 象兵: a war elephant charges forward 30 m trampling everything | — |

★ = lord candidate. Lord skills (G) only function if the hero is the real Lord.

## 6. Weapons (`src/data/weapons.ts`) — ancient → modern

Every hero carries a **primary** (signature or looted) and a **secondary** (pistol). Hitscan unless
`projectile` is set. Damage falloff from `falloffStart` to `maxRange` (→ 50 %).

| id | 三国杀 card | Modern form | special |
|---|---|---|---|
| pistol | — | 制式手枪 | — |
| carbine | — | 制式卡宾枪 (common AR) | — |
| smg | — | 制式冲锋枪 | — |
| zhuge | 诸葛连弩 | extreme fire-rate SMG | `rapid` |
| qinggang | 青釭剑 | armor-piercing DMR | `pierceArmor` |
| cixiong | 雌雄双股剑 | dual pistols (akimbo) | `genderBonus` +40 % vs opposite gender |
| hanbing | 寒冰剑 | cryo rifle | `freeze` (slow stacks → freeze) |
| guding | 古锭刀 | combat shotgun with blade | `noArmorBonus` +50 % vs no-armor targets |
| qinglong | 青龙偃月刀 | assault rifle + crescent bayonet | `followUp` |
| zhangba | 丈八蛇矛 | serpent-blade pump shotgun | wide spread, 10 pellets |
| guanshi | 贯石斧 | grenade launcher | `forceHit` (splash ignores dodge) |
| zhuque | 朱雀羽扇 | phoenix flamethrower | `fireConvert` (burn) |
| fangtian | 方天画戟 | triple rocket launcher | `multiTarget` (3 rockets) |
| qilin | 麒麟弓 | anti-materiel sniper | `dismount`, 3.5× zoom |

Hero signature (non-lootable) variants: longdan (赵云 bayonet carbine), liegong (黄忠 sniper-bow),
jinfan (甘宁 dual SMGs with bells), xiaoji (孙尚香 compound bow, explosive arrows), taiping (张角
tesla staff, `chainLightning`), wushuang (吕布 heavy battle rifle), huben (许褚 LMG), qingnang
(华佗 dart pistol). Troop weapons (non-lootable): troop_rifle, troop_smg, troop_crossbow,
troop_shotgun, troop_melee, turret_smg.

**白刃, the blade on every gun** (`src/sim/blade.ts`, weapon id `hero_blade`, never loot): 55 damage,
2.2 m, 100° arc, one stroke per 0.45 s, the gun back up 0.3 s after it. With an **empty magazine and
somebody who is not yours in reach, the fire button strikes** (held on: again and again; the reload goes
on underneath); key **3** or a mouse side button (`InputAction {a:'melee'}`) strikes at any time. Not
while disarmed, stunned, dancing or down. It goes through the same swing as every melee weapon, so it cuts
lantern strings, chains and bridge ropes. Your own client draws the stroke on the frame you press
(`src/render/localBlade.ts`); the host's 'melee' event is then not drawn twice. **Hit stop** exists only
here: your picture's figures hold 60 ms on a hit, 100 ms on a knock; the sim, bullets, the camera and
your input never stop. Touch: a small blade shows on the fire button while it would strike.

## 7. Items — 三国杀 cards as consumables (`src/data/items.ts`)

Four item slots (keys 4–7). Basic cards: **杀** ammo box (refill 50 % reserve), **闪** +1 dodge
charge, **桃** medkit/revive, **酒** next hit ×2 (8 s) or self-revive when downed.
Tricks (锦囊): **无中生有** 2 random items · **过河拆桥** EMP grenade (strip armor/mount/shield) ·
**顺手牵羊** grapple-steal an item (8 m) · **决斗** 8 s tether duel; each side's soldiers focus the
other; whoever lost more HP + shield takes 80; ends early at 35 m or when someone falls ·
**借刀杀人** hack the target's troops/turret to attack their owner 6 s · **无懈可击** gain
`nullify` 20 s · **南蛮入侵** summon 5 barbarians (20 s) that attack everyone but you ·
**万箭齐发** arrow-rain on a point · **桃园结义** heal every hero within 15 m by 80 (enemies too) ·
**五谷丰登** burst 4 random items onto the ground around you · **火攻** incendiary grenade ·
**铁索连环** chain up to 3 targets.
Delayed tricks = deployables: **乐不思蜀** trap (dance 3 s) · **兵粮寸断** trap (root 2.5 s + lose
reserve ammo) · **闪电** storm cloud that wanders to the nearest hero (could be you!).
Utility: **征兵令** recruit 2 soldiers.
Armor: 八卦阵 (35 % bullet evade), 仁王盾 (−70 % bullet damage from the front 90°), 藤甲 (−40 %
bullets, immune to troop/NPC bullets, fire ×2), 白银狮子 (caps any single hit at 60; heals 100 when
removed). Mounts: offensive −1 马 赤兔/大宛/紫骍 (+30–40 % speed); defensive +1 马 的卢/绝影/爪黄飞电
(+15 % speed, −15 % damage taken). 麒麟弓 hits knock riders off.

## 8. Troops & NPCs (带兵)

- Squad size = `settings.troopsPerHero` (4) + hero `troopBonus` (+2 for the Lord at 6 and 8 seats: `data/roles.ts LORD_SQUAD_BONUS`). Troop types by
  kingdom: 蜀 白毦兵 riflemen · 魏 虎豹骑 shield troopers (SMG, 120 HP) · 吴 解烦军 crossbow
  marksmen · 群 飞熊军 shotgun raiders. NPCs: 黄巾贼 (SMG), 黄巾力士 (melee brute), 南蛮勇士
  (spear rusher), 战象 (600 HP trampler), temporary militia/guards/crossbowmen from abilities.
- Orders: **Z 跟随** (wedge formation behind), **X 驻守** (hold the crosshair point),
  **C 进攻** (attack crosshair target, or attack-move to point), **V 冲锋** (free engage: hunt the
  nearest hostile within 40 m). **Middle mouse / B 标记** marks the crosshair enemy (troops focus).
- Hostility (identity-aware!): troops engage (a) anyone who damaged their commander or them in
  the last 10 s, (b) whatever their commander is shooting at / marked, (c) NPCs that aggro,
  (d) heroes whose **known** role is hostile to the commander's role (e.g. revealed rebels for the
  Lord's troops). That holds for a commander whose own role is public. **A hidden role is never read**,
  neither the commander's nor anybody's: his soldiers and turrets engage another hero's side only on his
  order or mark, in a feud (`World.feud`: he dealt that hero ≥ 75 by his own hand, or took ≥ 60 from
  him, in the last 8 s), or to answer soldiers who shoot at them. An idle player's squad does exactly the
  same whatever card he holds (`tests/unit/ai/squadTell.test.ts`); it used to open fire on the Lord by
  itself when he was a rebel. For public commanders one stray hit on a hero on their side is no reason
  either: (a)/(b) need their sustained fire (~90 damage by hand), a mark or an order. A charm duel
  (离间 / 反间) is no reason: the hits and aim it forces don't count, both heroes' squads (and turrets) sit
  it out, and both sides forget it when the charm ends.
- **伏兵**: a squad told to hold (X) where it stands in reeds lies low: no shot until its commander fires,
  one of them or he is hit, or an enemy is 6 m away; then it fights for 12 s, whom he shoots at first.
  Troops don't respawn; recruit with 征兵令 / abilities.
- **Troops vs heroes** (`sim/combat.ts TROOP_VS_HERO`): units a hero commands (troops, summons,
  turrets; not the wild camps) deal 80 % of their weapon damage to heroes, and past 55 damage a second
  from ONE commander's units on one hero only 30 % of the rest lands (a decaying one-second heat per
  target and commander) — a 4-man squad (≈ 60 DPS) barely notices, a lord's 12-man guard focusing one
  hero lands ≈ 65 a second instead of 200+, and two squads on one hero are still two squads (a
  per-target cap made the Lord, focused by every rebel squad, too hard to kill). Their fire drains a
  downed hero's bleed-out at 40 %. The bot Lord opens a fight with his gun and guard, not his
  offensive abilities (2.5 s), and holds them while his target is already dropping fast (−30 % HP
  in 2 s) unless he is in trouble himself. A hero focused by the Lord and his whole guard at 18 m
  now lasts 3.5–6.8 s, median 4.5 (was 1.1–2.7 s, median 2.1, and dead as little as 0.3 s after
  going down); the HUD warns
  「主公卫队正在攻击你」 (red screen edges) while ≥ 3 soldiers of one commander keep hitting you.
- 黄巾 camps (4–6 bandits + bronze crate) guard the best early loot; they leash back home.

## 9. Map — 虎牢·赤壁 (`src/sim/map/`)

320 × 320 m, deterministic from `mapSeed`. Rolling terrain 0–25 m, impassable mountain rim.

- **洛阳宫城** (center): 80 × 80 m walled city, 4 gate towers, central palace (Lord spawn),
  streets with houses, 4 corner watchtowers, courtyard pavilions.
- **虎牢关** (north): pass between two ridges closed by a fortress wall with a gate tower.
- **赤壁** (south): an east-west river (water, slows 40 %, no sprint) with 3 bridges, docks and
  moored warships (walkable decks), braziers.
- **官渡大营** (east): military camp — tents, barricades, crate stacks, 黄巾 camp.
- **长坂坡** (west): hills + bamboo forest + farming village + 黄巾 camp.
- Scattered cover everywhere: rocks, trees, ruins, crate stacks, banners. 8+ spawn points ~110 m
  from the center. Named regions shown on the minimap.
- A walkability nav grid (2 m cells) for AI pathfinding (A* with line-of-sight smoothing).

## 10. Controls

| Key | Action |
|---|---|
| WASD / mouse | move / aim (pointer lock) |
| LMB / RMB | fire / aim down sights |
| R | reload |
| Shift | sprint |
| Space | jump |
| Ctrl / Alt | dodge roll (闪) — 2 charges (8 s recharge), i-frames 0.35 s |
| Q / E | abilities · **G** lord skill |
| F | interact: pick up / open crate / revive (hold) |
| 1 / 2 / wheel | primary / secondary weapon |
| 3 / mouse side buttons | blade (白刃); fire does it by itself when empty and at arm's length |
| 4 5 6 7 | use item slots |
| Z X C V | squad: follow / hold / attack / charge |
| B / MMB | mark target |
| T | quick-chat & 跳身份 wheel |
| Tab / M | scoreboard / big map |
| H | first / third person |
| Enter | chat · Esc menu |

**Camera**: first person by default with mouse + keyboard (third person on touch; H or 设置 →
视角 switches). The first-person camera is the hero's eye (1.62 m, 2.05 m riding, 0.5 m downed)
with no shoulder offset; the input carries `BTN_FIRST_PERSON` and the host rebuilds the same ray
and starts the hero's shots at the eye (`sim/aim.ts firstPersonRig`), so hits land where the
crosshair points at any range. Your body is hidden from your own camera only (its shadow stays);
the held weapon is a viewmodel drawn over the world (never clips into walls) with recoil, reload,
sprint, sway and ADS poses; scoped weapons show the scope. Dead / spectating: the third-person
spectator camera.

**What your movement does to the picture** (`src/render/camera/leads.ts`, render only; the centre keeps
looking along the aim ray): a landing dips the camera 2–6 cm by falling speed (60 ms down, 180 ms back),
a sprint opens the view by 5° within 0.2 s, a dodge leans it 3° to its side (about 1° straight on).
设置 → 画面晃动 (`cameraMotion`, 0–100 %) scales these and the blast shake, not the recoil: 100 % with a
mouse, 60 % on a phone, 0 % when the system asks for reduced motion.

Touch (mobile): left virtual stick, right side drag = aim, buttons: fire, ADS, jump, dodge,
reload, Q, E, G, interact, item bar, squad button (cycles order). Auto-detected.

## 11. Netcode

- **Host-authoritative**: the host runs the sim at 30 Hz. The host player is local (zero latency).
- Clients send `InputFrame` at 30 Hz (unreliable channel; actions duplicated across the next 3
  frames with seq-based dedup so edge events survive loss). The host plays one numbered frame per
  tick (`net/inputPlayout.ts`): a late frame is stood in for by the newest one, its key presses
  come with the next; how long frames wait follows the link.
- Host sends each client a `Snapshot` every tick (30 Hz; unreliable; binary-encoded, quantized,
  only what changed since one the client has) and all `GameEvent`s on the reliable channel. A
  client that does not say `CAP_COMPACT` in its hello gets the older, bigger form at 20 Hz.
- Clients render remote entities 40–250 ms in the past (`net/snapshotClock.ts`: as little as the
  link allows; `INTERP_DELAY` 100 ms is the first guess) with interpolation; the local hero is
  **predicted** — dodges included — using the shared movement function from `sim/physics.ts`
  (`predictMove`) and reconciled with `ackSeq` + replay; small errors are smoothed.
- Local shots play muzzle/tracer/sound instantly; the host resolves hits with **lag
  compensation** (rewind hero/troop positions to `viewTick`, max 400 ms).
- Hidden information: snapshots never contain another player's role unless public.
- Transports (`src/net/`): `LoopbackTransport` (single player / tests), `PeerTransport`
  (PeerJS; host id `sgwl-<ROOM>`; configurable signalling server; ICE servers include
  China-reachable STUN: stun.miwifi.com, stun.chat.bilibili.com, stun.cloudflare.com, Google),
  `WsTransport` (relay through `server/server.mjs` rooms; a guest has two sockets, snapshots take
  turns on them, so that a lost packet holds up one of them only). Disconnected humans are replaced by bots;
  rejoining with the same name reclaims the seat.

## 12. Art direction

- Stylized low-poly "ink & gold" look: saturated kingdom colors, warm late-afternoon sun, soft
  ink-wash sky gradient + distant mountain silhouettes, atmospheric fog, bloom on fire/muzzle/
  lightning, subtle vignette. Chinese architecture: red pillars, grey tile curved roofs (upturned
  eaves), white walls, gold trims. Banners with kingdom glyphs (魏 蜀 吴 群).
- Characters: procedural, readable silhouettes built from primitives per `HeroVisual`
  (headgear, beard, cape, body type, extras such as 夏侯惇's eyepatch, 诸葛亮's fan, 许褚's bare
  chest). Height ≈ 1.8 m. Procedural animation (walk/run cycle, aim pose, recoil, reload, dodge
  roll, downed crawl, death ragdoll-ish fall, dance for 乐不思蜀). If `public/assets/heroes/<id>.glb`
  exists it replaces the procedural model (future AI-generated assets).
- **Bodies answer a hit** (`src/render/anim/flinch.ts`, `src/render/vfx/hitDir.ts`): the upper body is
  thrown the way the shot flew — 6° under 25 damage, 12° at 40, 20° from 80, out in 40 ms, back in
  200 ms, never beyond 24° under a fast gun; a headshot snaps the head 25°. Your own body in third person
  takes 35 % of it; your aim is never touched. A man falls the way of the last shot (0.6 s memory): back,
  forward, left or right. Damage without a direction (zone, burning, poison) uses the old flinch.
- Weapons: procedural guns fused with ancient ornaments (dragon heads, crescent blades, tassels,
  phoenix feathers) per `WeaponModelSpec`.
- Nameplates: hero name + player name, HP bar, crown for Lord, role badge when public, claim tag.
  Troops show a small kingdom-colored pennant; your own squad has a green chevron.

## 13. Audio

Procedural WebAudio (no files needed): per-weapon-class gunshots (noise bursts + filtered clicks),
explosions, fire crackle, thunder, sword swings, footsteps, UI clicks, heartbeat when downed, zone
warning horn, war drums (战鼓) + pentatonic guzheng/erhu-like synth music for menus & battle,
intensity rising with zone phase. 3D positional audio for world events. Master/music/sfx volume.
Combat cues only you hear: hit tick (climbs on consecutive hits of one target), headshot bell, armor /
shield tick, shield break, knock confirm, kill confirm (climbs with the streak), assist bell — each in
its own throttle group (`src/audio/voices.ts`), so none is dropped next to another.
**Footsteps by danger** (`src/audio/steps.ts`): six slots; whoever holds his gun on you within 40 m
first (+6 dB), then every hero that is not you within 28 m — all alike, so a step never hints at a role —
then other people's soldiers, your own squad last (two slots, a third of the volume).
**Guns**: the first shot after 0.5 s of quiet is +3 dB with a deeper layer; the last five rounds of a
magazine (a quarter of a small one) lose 4 dB of powder and gain metal; phones hear a cheap outdoor echo.
Six guns have a voice of their own (`src/audio/recipes/famous.ts`): 诸葛连弩 string and wood, over at
once; 青龙偃月刀 a ringing blade; 丈八蛇矛 a hissing spread and the pump; 方天画戟 three rockets one after
the other; 麒麟弓 a crack and a long cry; 贯石斧 a thud and iron. Hits of your
soldiers / turrets / summons (`hit.squad`) make none of them.

## 14. UI screens (`src/ui/`)

三国杀-inspired: parchment + ink + gold borders, red seal stamps, kingdom color frames, calligraphy
display font stack (`"STKaiti","KaiTi","Kaiti SC","楷体",serif`) — **no web fonts** (offline/China).
Screens: Title (animated), Lobby (seats, settings, room code + copy link, chat), Role reveal (card
flip), Hero select (cards with portrait render, abilities, kingdom), HUD (HP/shield bar, weapon +
ammo, ability icons with cooldown sweeps, item slots, dodge charges, squad panel with order,
minimap + zone, kill feed with role reveals, announcements, damage numbers, hit marker (a shape per
layer, not only a colour: shield 「( )」, flesh ✕, head ✕ with a dot, knock ✕ in a ring), crosshair
per weapon, downed overlay, spectate bar), Scoreboard (Tab), Big map (M), Pause/settings (Esc),
Game over, 武将图鉴 gallery (3D model turntable + skills), 玩法说明 (rules + controls), Settings
(language, sensitivity, FOV, volume, graphics quality, server config). Mobile touch overlay.

Combat feel (`src/ui/hud/hitFeel.ts`, `src/game/killMoments.ts`): kill moments under the 斩 stamp —
双杀 / 三杀 / 四杀 / 无双 (each kill within 12 s of the last), 首杀, 复仇, 终结 (2+ kills in this life),
助攻 (≥ 40 damage of your own in the last 10 s). They use your own hits and public events only and
never hint at a hidden role or a bounty.

## 15. Testing requirements

- Unit (vitest): damage pipeline, statuses, win conditions for every role combo, rewards/penalties,
  zone schedule, map generator determinism + no spawn inside colliders, snapshot encode/decode,
  prediction reconciliation, flow (role dealing counts, hero options).
- Headless full match: 8 bots, fixed seed, runs to a valid `GameResult` within 15 sim-minutes.
- E2E (Playwright + swiftshader): title → single player → match renders (canvas non-blank), no
  console errors, HUD visible; two browser contexts join via the local server and see each other.
