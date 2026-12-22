// Touch controls: where each one sits by default (the arrangement mobile battle-royale players know)
// and how it looks. --b is the button unit; --sx / --sb keep everything inside the notches and above
// the home bar. A control the player moved (touchLayout.ts) carries inline left / top / scale instead.
const u = (n: number): string => `calc(var(--u) * ${n})`;
const b = (n: number): string => `calc(var(--b) * ${n})`;

export const TOUCH_CSS = /* css */ `
/* ── safe area ─────────────────────────────────────────── */
/* both sides get the wider inset: the phone may be held either way round, and the crosshair stays centred */
.sg-root { --sal: env(safe-area-inset-left, 0px); --sar: env(safe-area-inset-right, 0px); --sat: env(safe-area-inset-top, 0px); --sab: env(safe-area-inset-bottom, 0px); }
/* menus, dialogs and toasts keep clear of the notch; the match itself fills the glass */
.sg-screen-layer, .sg-modal-layer { left: var(--sal); right: var(--sar); }
.sg-hud.touch, .sg-touch, .hud-scopebtn { --sx: max(var(--sal), var(--sar)); --sb: min(var(--sab), 14px); --b: clamp(44px, 12vmin, 62px); --stick-x: clamp(70px, 16vmin, 110px); --stick-h: clamp(80px, 22vmin, 130px); --mm: ${u(210)}; }
/* --t0: the first line under the top edge (a browser or app bar may lie over the page there) */
.sg-hud.touch, .sg-touch { --t0: max(${u(16)}, calc(var(--sat) + 4px)); --tb: var(--b); --stick-top: calc(var(--stick-h) + 60px); }
/* long phones held sideways (iPhone Pro Max 956×440: 5.9 px to a millimetre): bigger buttons, the stick and
   the fire button further in, where the thumbs rest */
@media (min-width: 800px) and (max-height: 500px) {
  .sg-hud.touch, .sg-touch, .hud-scopebtn { --b: clamp(44px, 13.2vmin, 60px); --stick-x: clamp(70px, 18vmin, 90px); --stick-h: clamp(80px, 24vmin, 110px); }
  /* (an app bar over the top: the map ends above the aim button) */
  .sg-hud.touch, .sg-touch { --mm: min(${u(210)}, 100vh - var(--t0) - var(--sb) - ${b(4.12)} - 4px); }
}
/* the same phone inside a page with its own bars (≈ 300 px left): the map gives way to the buttons */
@media (max-height: 345px) {
  .sg-hud.touch, .sg-touch { --mm: 96px; --stick-h: 76px; }
  .sg-hud.touch .mm-region, .sg-touch .tbtn.viewb { display: none; }
  .sg-hud.touch .hud-chat:not(.open) { display: none; }
}
/* Safari with its bars up: no room for the place's name between the map and the aim button */
@media (max-height: 380px) { .sg-hud.touch .mm-region { display: none; } }

/* ── the HUD round the controls (touch) ─────────────────── */
.sg-hud.touch .hud-top { top: var(--t0); left: calc(${u(16)} + var(--sx)); right: calc(${u(16)} + var(--sx)); }
.sg-hud.touch .hud-minimap { top: var(--t0); right: calc(${u(16)} + var(--sx)); width: var(--mm); }
.sg-hud.touch .mm-ring { width: var(--mm); height: var(--mm); }
.sg-hud.touch .hud-touchbar { left: calc(${u(16)} + var(--sx)); top: calc(var(--t0) + 40px); }
/* the two weapons are bottom centre now, with their rounds: the panel top right goes */
.sg-hud.touch .hud-weapon { display: none; }
/* the chat log starts right of the left fire button */
.sg-hud.touch .hud-chat { top: calc(var(--t0) + 92px); left: calc(${b(1.65)} + var(--sx)); max-width: 34vw; }
.sg-hud.touch .hud-chat.open { left: calc(${u(16)} + var(--sx)); max-width: 44vw; }
.sg-hud.touch .hud-feed { right: calc(var(--mm) + ${u(40)} + var(--sx)); top: calc(var(--t0) + 50px); max-width: 34vw; }
/* (from 761 px on it also keeps left of the eye, which stands beside the map) */
@media (min-width: 761px) { .sg-hud.touch .hud-feed { --fr: calc(var(--mm) + ${u(16)} + 12px + ${b(0.86)}); right: calc(var(--fr) + var(--sx)); max-width: calc(50vw - var(--fr) - var(--sx)); } }
@media (min-width: 901px) and (min-height: 501px) { .sg-hud.touch .hud-feed { top: var(--t0); max-width: min(30vw, calc(50vw - var(--fr) - var(--sx) - 92px)); } }
.sg-hud.touch.loot-open .hud-feed .kf:nth-last-child(n + 3) { display: none; }
/* phones: two lines, one while the pickup list is up */
@media (min-width: 761px) and (max-height: 500px) { .sg-hud.touch.loot-open .hud-feed .kf:nth-last-child(n + 2) { display: none; } }
@media (max-width: 900px), (max-height: 500px) { .sg-hud.touch .hud-feed .kf:nth-last-child(n + 3) { display: none; } }
/* first-ready skill tips: over the vitals, short of the skill buttons */
.sg-hud.touch .hud-sktips { bottom: calc(${b(0.95)} + 62px + var(--sb)); }
.sg-hud.touch .hud-sktips .tip { max-width: calc(100vw - 2 * var(--sx) - ${b(9)}); overflow: hidden; white-space: nowrap; }
.sg-hud.touch.loot-open .hud-sktips { visibility: hidden; }
@media (max-width: 760px) { .sg-hud.touch .hud-touchbar { top: calc(var(--t0) + 43px); } }
/* vitals: over the weapons and cards, on the same centre line */
.sg-hud.touch { --iw: calc(var(--b) * 2.8 + 12px); --gw: calc(var(--b) * 3.3 + 5px); --barw: calc(var(--iw) + var(--gw) + 8px); }
.sg-hud.touch .hud-left { left: calc(var(--sx) + max(var(--stick-x) + 62px, min(50% - var(--sx) - var(--barw) / 2, 100% - 2 * var(--sx) - ${b(4.72)} - var(--barw)))); transform: none; bottom: calc(${b(0.95)} + 14px + var(--sb)); }
.sg-hud.touch .hud-vitals { width: var(--barw); }
/* pickup lines: right of the marker button, short of the crosshair */
.sg-hud.touch .hud-pickups { left: calc(${b(3.56)} + var(--sx)); max-width: calc(50% - ${b(3.56)} - var(--sx) - 32px); bottom: calc(${b(0.95)} + 88px + var(--sb)); }
.sg-hud.touch .hud-overlay-slot.score { padding-left: calc(8px + var(--sx)); padding-right: calc(${b(3.3)} + var(--sx)); }
/* a row of the pickup list says it already */
.sg-hud.touch.loot-open .hud-interact { display: none; }
/* a held skill: the preview on the ground and the one-line hint say enough on a phone */
.sg-hud.touch .hud-sktip { display: none; }
/* free look: the crosshair is not where the camera points */
.sg-hud.free-look :is(.hud-xhair, .hud-sight, .hud-interact) { visibility: hidden; }
/* scoped: 4×⇄8× left of the skill buttons (the pickup list is away while aiming) */
.sg-hud.touch .hud-scopebtn { right: calc(${b(4.7)} + var(--sx)); }
/* 屏息 is the left hand's (the right thumb aims meanwhile): it takes the squad order's place while a scope is up */
.sg-hud.touch .hud-breathbtn { right: auto; left: calc(${b(1.65)} + var(--sx)); bottom: calc(var(--stick-h) + 64px + var(--sb)); width: ${b(0.92)}; height: ${b(0.92)}; font-size: 14px; }
.sg-hud.touch:has(.hud-breathbtn.on) .sg-touch .order { visibility: hidden; }
.sg-hud.touch .hud-zoombtn { bottom: calc(${b(2.6)} + var(--sb)); }
.sg-hud.touch .hud-guide { right: calc(${b(4.7)} + var(--sx)); top: calc(var(--t0) + 50px); max-height: calc(100% - var(--t0) - 50px - ${b(2.35)} - var(--sb)); }
.sg-hud.touch[data-lord-btn] .hud-guide { right: calc(${b(4.7)} + var(--sx)); }
.sg-hud.touch { --gl: 42%; }
/* (first two matches only) the card needs the room: the eye and the view switch wait until it is closed */
.sg-hud.touch[data-guide] .sg-touch :is(.eye, .viewb) { visibility: hidden; }
/* a phone: a strip in two columns above the crosshair, between the menu buttons and the minimap; clipped even in tight type → the column below */
@media (min-width: 761px) and (max-height: 500px) {
  .sg-hud.touch[data-lord-btn] .hud-guide:not(.fit-wide), .sg-hud.touch .hud-guide:not(.fit-wide) { left: calc(${u(16)} + 238px + var(--sx)); right: max(calc(var(--mm) + ${u(16)} + 8px + var(--sx)), calc(${b(4.2)} + var(--sx))); top: calc(var(--t0) + 45px); max-height: calc(50% - var(--t0) - 45px - 20px); }
  .sg-hud.touch .hud-guide:not(.fit-wide) .gd-list { display: grid; grid-template-columns: 1fr 1fr; column-gap: 8px; }
  .sg-hud.touch .hud-guide:not(.fit-wide) .gd-claim { margin: 0.2em 0 0; }
  .sg-hud.touch:is([data-guide="on"], [data-guide="fit-tight"]) .hud-interact { left: 50%; transform: translateX(-50%); }
  .sg-hud.touch:is([data-guide="on"], [data-guide="fit-tight"]) .hud-zonewarn { left: 50%; transform: translateX(-50%); top: calc(50% + 34px); }
}
.sg-hud.touch .hud-guide.fit-wide { top: calc(var(--t0) + 45px); right: calc(${b(4.35)} + var(--sx)); max-height: calc(100% - var(--t0) - 45px - ${b(2.8)} - var(--sb)); }
/* the last step may reach down to the health bar (over the status icons) */
.sg-hud.touch .hud-guide.fit-lean { left: max(36%, calc(${u(16)} + 235px + var(--sx))); max-height: calc(100% - var(--t0) - 45px - ${b(2.38)} - var(--sb)); }

/* ── in a fight (firing, aiming, hit): what is only read steps back, the thumbs' buttons stay ── */
.sg-hud.touch :is(.hud-chat, .hud-touchbar, .role-chip, .mm-region, .hud-feed .kf), .sg-touch :is(.order, .viewb, .loot-list) { transition: opacity 0.25s; }
.sg-hud.touch.fighting :is(.hud-chat:not(.open), .mm-region, .hud-sktips, .hud-pickups, .hud-announce) { opacity: 0; }
.sg-hud.touch.fighting .hud-feed .kf:nth-last-child(n + 2) { opacity: 0; }
.sg-hud.touch.fighting:not([data-overlay="wheel"], [data-overlay="chat"], [data-overlay="map"], .show-score) .hud-touchbar { opacity: 0.4; }
.sg-hud.touch.fighting .role-chip { opacity: 0.5; }
.sg-hud.touch.fighting .sg-touch :is(.order, .viewb) { opacity: 0.45; }
/* the map sits right over the aim button: in a fight only 图 opens it */
.sg-hud.touch.fighting .mm-ring { pointer-events: none; }
/* firing or aiming: the pickup rows beside the crosshair fade and let the thumb through (one tap would swap the gun) */
.sg-hud.touch.engaged .loot-list { opacity: 0.2; }
.sg-hud.touch.engaged .sg-touch .lr { pointer-events: none; }

/* ── overlay ───────────────────────────────────────────── */
.sg-touch { position: absolute; inset: 0; z-index: 5; pointer-events: auto; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
.sg-touch .zone { position: absolute; inset: 0; touch-action: none; }
.sg-touch .zone.move { right: auto; top: 36%; width: 42%; }
.sg-touch.fixed-stick .zone.move { display: none; }
/* the safe area: what the controls are placed in (touches fall through to the zones) */
.sg-touch .tc { position: absolute; inset: 0 var(--sx) var(--sb); pointer-events: none; }
.sg-touch .tc > * { position: absolute; }
.sg-touch :is(.tbtn, .lr) { pointer-events: auto; }

/* ── stick ─────────────────────────────────────────────── */
/* its resting place: the HUD's --stick-x / --stick-top (the pickup lines keep off the ring) say the same */
.sg-touch .stick-base { left: var(--stick-x); top: calc(100% - var(--stick-h)); width: 120px; height: 120px; border-radius: 50%; translate: -50% -50%; border: 2px solid rgba(245, 220, 152, 0.4); background: radial-gradient(circle, rgba(0, 0, 0, 0.28) 55%, rgba(0, 0, 0, 0.08)); opacity: 0.6; pointer-events: none; }
.sg-touch .stick-base:is(.active, .running) { opacity: 1; z-index: 2; }
.sg-touch .stick-base.sprint { border-color: #ff9a6a; }
.sg-touch .stick-knob { position: absolute; left: 50%; top: 50%; width: 52px; height: 52px; border-radius: 50%; transform: translate(-50%, -50%); background: radial-gradient(circle at 35% 30%, #f5dc98, #8c6a26); box-shadow: 0 2px 6px rgba(0, 0, 0, 0.5); }
.sg-touch .stick-base.sprint .stick-knob { background: radial-gradient(circle at 35% 30%, #ffc8a0, #b3261e); }
/* the run lock: shows while sprinting; let go on it and he keeps running */
.sg-touch .run-lock { position: absolute; left: 50%; top: -58px; width: 46px; height: 46px; border-radius: 50%; transform: translateX(-50%); display: none; place-items: center; background: rgba(20, 12, 6, 0.72); border: 2px solid rgba(255, 176, 138, 0.7); color: #ffd9a0; }
.sg-touch .run-lock .ti { width: 26px; height: 26px; }
.sg-touch .stick-base:is(.sprint, .running) .run-lock { display: grid; }
.sg-touch .stick-base:is(.lock-ready, .running) .run-lock { background: rgba(179, 38, 30, 0.92); border-color: #ffd9a0; color: #fff; }

/* ── round buttons ─────────────────────────────────────── */
.sg-touch .tbtn { width: var(--b); height: var(--b); border-radius: 50%; display: grid; place-items: center; align-content: center; overflow: hidden; background: rgba(20, 12, 6, 0.5); border: 1.5px solid rgba(245, 220, 152, 0.55); color: #f5dc98; font-family: var(--font-display); font-weight: 900; font-size: ${b(0.38)}; text-shadow: 0 1px 2px #000; touch-action: none; }
.sg-touch .tbtn .l { position: relative; z-index: 1; }
.sg-touch .ti { width: 54%; height: auto; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.9)); }
/* icon + its name under it */
.sg-touch .tbtn.ic .l, .sg-touch .tbtn.ic.two .l, .sg-touch .tbtn.ic.word .l { font-family: var(--font-body); font-size: max(10px, ${b(0.22)}); font-weight: 800; line-height: 1.05; letter-spacing: 0; white-space: nowrap; margin-top: 1px; }
.sg-touch .tbtn.ic .l:empty { display: none; }
.sg-touch .tbtn.ic:has(.l:empty) .ti { width: 62%; }
.sg-touch .tbtn.word .l { font-family: var(--font-body); font-size: max(10px, ${b(0.2)}); font-weight: 800; letter-spacing: -0.01em; text-align: center; line-height: 1.05; max-width: 94%; overflow: hidden; }
.sg-touch .tbtn.two .l { font-size: max(12px, ${b(0.3)}); letter-spacing: -0.04em; white-space: nowrap; }
.sg-touch .tbtn.ab .l { font-size: ${b(0.27)}; letter-spacing: -0.04em; white-space: nowrap; }
.sg-touch .tbtn.ab.word .l { font-size: max(10px, ${b(0.18)}); }
/* the key letter on the skill buttons: ≥ 10 px (it was ~7 px on a phone, PLATFORM-6) */
.sg-touch .tbtn .k { position: absolute; top: 5%; left: 50%; transform: translateX(-50%); z-index: 1; font-family: var(--font-body); font-size: max(10px, ${b(0.19)}); font-weight: 800; opacity: 0.85; line-height: 1; }
.sg-touch .tbtn .cs { position: absolute; inset: 0; z-index: 2; display: grid; place-items: center; font-family: var(--font-body); font-size: ${b(0.34)}; font-weight: 900; color: #fff; text-shadow: 0 1px 3px #000; }
.sg-touch .tbtn .cs:empty { display: none; }
.sg-touch .tbtn.cooling .l { opacity: 0.35; }
.sg-touch .tbtn.down { background: rgba(179, 38, 30, 0.72); }
.sg-touch .tbtn.on { background: rgba(46, 139, 87, 0.72); border-color: #c8f0cf; color: #eaffef; }
.sg-touch .tbtn .cd { position: absolute; inset: 0; border-radius: 50%; background: conic-gradient(rgba(0, 0, 0, 0.72) calc(var(--p, 0) * 1turn), transparent 0); }
.sg-touch .tbtn.cooling { color: rgba(245, 220, 152, 0.5); }
.sg-touch .tbtn.aiming { border-color: #fff; box-shadow: 0 0 0 3px rgba(255, 207, 106, 0.55); }

/* right hand: fire inside, aim / jump / dodge down the edge, reload under it, the skills round it */
.sg-touch .fire { width: ${b(1.62)}; height: ${b(1.62)}; right: ${b(1.5)}; bottom: ${b(1.4)}; background: rgba(150, 30, 20, 0.5); border-color: #ffb08a; border-width: 2px; }
.sg-touch .ads { width: ${b(1.1)}; height: ${b(1.1)}; right: ${b(0.22)}; bottom: ${b(3.02)}; }
.sg-touch .jump { right: ${b(0.27)}; bottom: ${b(1.82)}; }
.sg-touch .dodge { right: ${b(0.42)}; bottom: ${b(0.2)}; }
.sg-touch .reload { right: ${b(1.78)}; bottom: ${b(0.2)}; width: ${b(0.95)}; height: ${b(0.95)}; }
.sg-touch .ab-q { right: ${b(3.45)}; bottom: ${b(1.05)}; width: ${b(1.1)}; height: ${b(1.1)}; }
.sg-touch .ab-e { right: ${b(3.2)}; bottom: ${b(2.4)}; width: ${b(1.1)}; height: ${b(1.1)}; }
.sg-touch .ab-lord { right: ${b(1.75)}; bottom: ${b(3.3)}; width: ${b(1.05)}; height: ${b(1.05)}; border-color: #f2c14e; }
/* under the minimap's shoulder: the eye (free look), the view switch beside it */
.sg-touch .eye { right: calc(var(--mm) + ${u(16)} + 4px); top: calc(var(--t0) + var(--mm) * 0.71); width: ${b(0.86)}; height: ${b(0.86)}; }
.sg-touch .viewb { right: calc(var(--mm) + ${u(16)} + 10px + ${b(0.86)}); top: calc(var(--t0) + var(--mm) * 0.75); width: ${b(0.72)}; height: ${b(0.72)}; opacity: 0.8; }
/* wider phones: both in a column beside the map, clear of 互动 and the pickup list */
@media (min-width: 761px) {
  .sg-touch .viewb { right: calc(var(--mm) + ${u(16)} + 4px + ${b(0.07)}); top: var(--t0); }
  .sg-touch .eye { top: calc(var(--t0) + ${b(0.72)} + 6px); }
}
@media (min-width: 761px) and (max-height: 345px) { .sg-touch .eye { top: var(--t0); } }
/* the trigger would strike: a small blade on its corner, the ring brighter */
.sg-touch .blade-tag { position: absolute; right: -4%; top: -4%; width: 38%; height: 38%; display: none; align-items: center; justify-content: center; border-radius: 50%; background: #f4e6c8; color: #7a1d12; box-shadow: 0 0 0 2px rgba(30, 10, 5, 0.6); }
.sg-touch .blade-tag svg { width: 74%; height: 74%; }
.sg-touch .blade .blade-tag { display: flex; }
.sg-touch .tbtn.blade { border-color: #fff0d0; }
/* left hand: the second fire button over the stick, the squad's order and the marker beside it */
.sg-touch .fire-l { width: ${b(1.2)}; height: ${b(1.2)}; left: ${b(0.2)}; top: calc(100% - var(--stick-h) - 64px - ${b(1.2)}); background: rgba(150, 30, 20, 0.42); border-color: #ffb08a; }
.sg-touch .order { left: ${b(1.65)}; top: calc(100% - var(--stick-h) - 64px - ${b(0.86)}); width: ${b(0.86)}; height: ${b(0.86)}; background: rgba(46, 139, 87, 0.45); }
.sg-touch .mark { left: ${b(2.62)}; top: calc(100% - var(--stick-h) - 64px - ${b(0.86)}); width: ${b(0.86)}; height: ${b(0.86)}; }

/* something to do here (打开 / 救援 / 招魂 / 呼救): the button comes up over the skills */
.sg-touch .interact { right: ${b(3.0)}; bottom: ${b(3.65)}; width: ${b(1.12)}; height: ${b(1.12)}; background: rgba(46, 125, 72, 0.85); border-color: #c8f0cf; color: #f2fff4; box-shadow: 0 0 10px rgba(140, 230, 160, 0.45); }
.sg-touch .interact.idle { display: none; }

/* ── pickup list ───────────────────────────────────────── */
.sg-touch .loot-list { right: ${b(4.45)}; bottom: ${b(2.55)}; width: min(clamp(118px, 21vw, 220px), calc(50vw - var(--sx) - ${b(4.45)} - 34px)); display: flex; flex-direction: column-reverse; gap: 4px; --lrh: max(34px, ${b(0.74)}); height: calc(var(--lrh) * 4 + 12px); }
@media (max-height: 500px) { .sg-touch .loot-list { height: calc(var(--lrh) * 3 + 8px); } }
/* (room for a full list whatever lies there: the best row keeps its place, a moved list stays on the screen) */
/* narrow phones: it would reach the crosshair — over the skill buttons instead */
@media (max-width: 760px) { .sg-touch .loot-list { right: ${b(3.0)}; bottom: ${b(3.54)}; width: calc(50vw - var(--sx) - ${b(3.0)} - 34px); --lrh: 29px; gap: 3px; height: 61px; } }
/* a phone's rows are short: the name says enough, only a swap is spelled out */
@media (max-width: 760px) { .sg-touch .lr > .lr-art { display: none; } }
@media (max-width: 960px) { .sg-touch .loot-list > .lr { gap: 4px; padding-right: 5px; } .sg-touch .lr > .lr-art.weapon { width: 28px; } .sg-touch .lr.take .lr-v { display: none; } }
/* a button that opens / revives stands over part of the narrow list: the rows end left of it */
@media (max-width: 760px) { .sg-hud.can-use .sg-touch .loot-list { right: ${b(4.2)}; width: calc(50vw - var(--sx) - ${b(4.2)} - 34px); } }
.sg-touch .lr { --rc: #d6ad52; display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 6px; flex: none; height: var(--lrh); padding: 0 7px 0 5px; border-radius: 6px; background: linear-gradient(90deg, rgba(18, 12, 7, 0.86), rgba(18, 12, 7, 0.66)); border: 1px solid rgba(214, 173, 82, 0.45); border-left: 3px solid var(--rc); color: #f5ead0; font-size: max(11px, ${b(0.22)}); touch-action: none; }
.sg-touch .lr.down { background: rgba(46, 125, 72, 0.92); }
.sg-touch .lr-art { width: 24px; }
.sg-touch .lr-art.weapon { width: 42px; }
.sg-touch .lr-art:not(:has(> *)) { display: none; }
.sg-touch .lr-art > .sg-art { width: 100%; }
.sg-touch .lr-n { font-weight: 800; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sg-touch .lr-v { font-size: 10px; font-weight: 700; color: #bfe8c8; white-space: nowrap; }
.sg-touch .lr.swap .lr-v { color: #ffcf6a; }

/* ── bottom centre: cards, then the two weapons ────────── */
.sg-touch .tc { --iw: calc(var(--b) * 2.8 + 12px); --gw: calc(var(--b) * 3.3 + 5px); --barw: calc(var(--iw) + var(--gw) + 8px); --bl: max(var(--stick-x) + 62px, min(50% - var(--barw) / 2, 100% - ${b(4.72)} - var(--barw))); }
.sg-touch .item-bar { left: var(--bl); bottom: 6px; width: var(--iw); display: flex; gap: 4px; }
.sg-touch .gun-bar { left: calc(var(--bl) + var(--iw) + 8px); bottom: 6px; width: var(--gw); display: flex; gap: 5px; }
.sg-touch :is(.item-bar, .gun-bar).moved { bottom: auto; }
.sg-touch .item { position: relative; width: ${b(0.7)}; height: ${b(0.95)}; border-radius: 5px; background: linear-gradient(#fbf3de, #e2cf9f); border: 1.5px solid color-mix(in srgb, var(--ic, #999) 70%, #000 20%); color: var(--ic); font-size: ${b(0.4)}; text-shadow: 0 1px 0 rgba(255, 255, 255, 0.6); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0; padding: 0 1px; }
.sg-touch .item .g { font-family: var(--font-display); font-weight: 900; line-height: 1; color: var(--ig, var(--ic)); }
.sg-touch .item .n { max-width: 100%; font-size: 10px; letter-spacing: -0.03em; font-weight: 700; line-height: 1.1; color: var(--in, #2b1d12); text-shadow: none; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sg-touch .item:not(.art-on) .n.dup { display: none; }
.sg-touch .item .c { position: absolute; right: 1px; bottom: 0; font-size: 11px; color: #b3261e; font-family: var(--font-body); }
.sg-touch .item .k { position: absolute; left: 2px; top: 0; transform: none; font-size: 9px; color: #6d5639; font-family: var(--font-body); text-shadow: none; opacity: 1; }
.sg-touch .item.empty { background: rgba(0, 0, 0, 0.35); border: 1.5px dashed rgba(214, 173, 82, 0.4); }
.sg-touch .tw { --rc: #8c7a56; position: relative; width: ${b(1.65)}; height: ${b(0.95)}; border-radius: 6px; display: block; background: rgba(18, 12, 7, 0.55); border: 1px solid rgba(214, 173, 82, 0.4); border-bottom: 3px solid var(--rc); color: #f5ead0; font-family: var(--font-body); text-shadow: 0 1px 2px #000; opacity: 0.8; }
.sg-touch .tw.on { background: rgba(70, 42, 16, 0.85); border-color: #f5dc98; border-bottom-color: var(--rc); opacity: 1; }
.sg-touch .tw.down { background: rgba(179, 38, 30, 0.72); }
.sg-touch .tw.empty { border-style: dashed; border-bottom-width: 1px; opacity: 0.5; }
.sg-touch .tw .k { top: 1px; left: 4px; transform: none; font-size: 10px; color: var(--gold); }
.sg-touch .tw .n { position: absolute; left: 14px; right: 3px; top: 1px; font-size: 10px; font-weight: 700; line-height: 1.25; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sg-touch .tw > .tw-art { position: absolute; left: 3px; top: 24%; width: 62%; opacity: 0.9; }
.sg-touch .tw .a { position: absolute; right: 4px; bottom: 1px; font-variant-numeric: tabular-nums; line-height: 1.1; font-size: 10px; }
.sg-touch .tw .a b { font-size: max(14px, ${b(0.34)}); font-weight: 900; }
.sg-touch .tw.low .a b { color: #ffb070; }
.sg-touch .tw .rl { position: absolute; left: 0; right: 0; bottom: 0; height: 3px; background: #f5dc98; transform-origin: left center; transform: scaleX(0); }

/* ── dropping a held skill ─────────────────────────────── */
.sg-touch .skill-cancel { right: ${b(5.0)}; bottom: ${b(4.1)}; width: ${b(1.5)}; height: ${b(1.5)}; border-radius: 50%; display: grid; place-items: center; align-content: center; background: rgba(60, 16, 10, 0.78); border: 2px solid #ff8a6a; color: #ffd9cc; font-weight: 800; font-size: 12px; }
.sg-touch .skill-cancel .ti { width: 40%; }
.sg-touch .skill-cancel.over { background: rgba(200, 40, 24, 0.95); color: #fff; }

.sg-touch.dead .tc { display: none; }
.sg-touch.downed :is(.fire, .fire-l, .ads, .ab, .tw) { opacity: 0.35; }
/* the scoreboard / big map keep the thumbs' buttons, not the list */
.sg-hud:is([data-overlay="map"], .show-score) .loot-list { display: none; }

/* ── layout editor (设置 → 操作 → 自定义按键) ─────────────── */
.sg-tedit { position: fixed; inset: 0; z-index: 70; background: linear-gradient(#6f8fae, #d9b98a 48%, #7d8a55 52%, #4f5a32); touch-action: none; overflow: hidden; }
.sg-tedit::before { content: ''; position: absolute; inset: 0; background: rgba(10, 7, 4, 0.42); }
.sg-tedit .sg-hud { font-size: 14px; }
.sg-tedit .zone { display: none; }
.sg-tedit .sg-touch .tc > * { pointer-events: auto; cursor: move; }
.sg-tedit .sg-touch .tc > * * { pointer-events: none; }
.sg-tedit .sg-touch .skill-cancel { display: none; }
.sg-tedit .sg-touch .interact.idle { display: grid; }
.sg-tedit [data-ctl].sel { outline: 2px dashed #fff; outline-offset: 3px; opacity: 1; }
.sg-tedit .te-bar { position: absolute; left: 50%; top: calc(6px + var(--sat)); transform: translateX(-50%); z-index: 10; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 10px; width: max-content; max-width: min(94vw, 620px); padding: 8px 12px; border-radius: 10px; background: rgba(18, 12, 7, 0.94); border: 1px solid var(--gold-lo); color: var(--paper); font-size: 13px; }
.sg-tedit .te-bar .sg-btn { padding: 0.25em 0.8em; min-height: 32px; font-size: 13px; }
.sg-tedit .te-bar .te-name { min-width: 5em; font-weight: 800; color: var(--gold-hi); }
.sg-tedit .te-bar label { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.sg-tedit .te-bar input[type="range"] { width: clamp(80px, 14vw, 130px); }
.sg-tedit .te-bar .off { opacity: 0.4; pointer-events: none; }
.gyro-no { margin: 0.2em 0 0; color: #ffb09a; font-size: 0.85em; }
.sg-tedit .te-map { position: absolute; top: var(--t0); right: calc(${u(16)} + var(--sx)); width: var(--mm); height: var(--mm); border-radius: 50%; border: 2px solid rgba(214, 173, 82, 0.5); display: grid; place-items: center; color: rgba(255, 255, 255, 0.6); font-size: 12px; }
`;
