// The hidden-role talk (src/ui/hud/story.ts, edict.ts, will.ts), the 密 mark, the first-match
// guide's role lines and the end screen's 战报 (src/ui/screens/recap.ts). Same --u unit as styles/hud.ts.
const u = (n: number): string => `calc(var(--u) * ${n})`;
const fs = (n: number, min = 11): string => `max(${min}px, calc(var(--u) * ${n}))`;

export const STORY_CSS = /* css */ `
/* ── 密: a role only you know ──────────────────────────────────────── */
.sg-secret { display: inline-block; flex: none; margin-left: 0.35em; padding: 0 0.35em; border-radius: 3px; background: #1d140d; box-shadow: inset 0 0 0 1px #d6ad52; color: #f5dc98; font-family: var(--font-display); font-size: 0.8em; font-weight: 800; line-height: 1.45; text-shadow: none; }
.hud-scoreboard .role-cell.secret { padding: 0.05em 0.4em 0.05em 0.1em; border-radius: 4px; outline: 1px dashed var(--gold-lo); outline-offset: 1px; }

/* ── what now: one line in the role chip ───────────────────────────── */
.role-chip .rc-now { display: block; margin-top: ${u(2)}; font-size: ${fs(13, 10)}; font-weight: 700; line-height: 1.3; color: #f5dc98; overflow: hidden; }
.role-chip .rc-now::before { content: '◆'; margin-right: 0.4em; font-size: 0.7em; vertical-align: 0.12em; color: #d6ad52; }
.role-chip .rc-now[data-tone="go"] { color: #ffd27a; }
.role-chip .rc-now[data-tone="go"]::before { color: #ff9a4a; }
.role-chip .rc-now[data-tone="alert"] { color: #ffb8a4; }
.role-chip .rc-now[data-tone="alert"]::before { color: #ff5a40; }
/* touch: name + this line fill the chip's height (令聊图战 sit right under it), left of the zone banner */
.sg-hud.touch .role-chip { max-width: calc(50vw - 104px); }
.sg-hud.touch .role-chip .rc-now { margin-top: 0; white-space: nowrap; text-overflow: ellipsis; }
.sg-hud.touch .role-chip:has(.bounty) .rc-now { display: none; }

/* ── 指认 / 担保 / 密诏 in the feed and the chat ───────────────────── */
.kf.say { flex-wrap: wrap; row-gap: 0; white-space: normal; border-left-color: #d6ad52; background: rgba(26, 16, 8, 0.82); }
.kf.say.accuse { border-left-color: #d94a3a; }
.kf.say .who { color: #fff0d0; flex: none; }
.kf.say .verb { height: auto; padding: 0 ${u(5)}; font-size: ${fs(12, 10)}; font-family: var(--font-body); }
.kf.say.vouch .verb { background: #8c6a26; }
.kf.say .verb.mi { background: #1d140d; box-shadow: inset 0 0 0 1px #d6ad52; color: #f5dc98; font-family: var(--font-display); }
.kf.say .say-why { padding: 0 ${u(5)}; border-radius: ${u(3)}; background: rgba(255, 240, 200, 0.12); font-size: 0.86em; color: #e8d8b0; }
/* about you: bigger, framed */
.kf.say.w-me { font-size: ${fs(16, 12)}; padding: ${u(6)} ${u(12)}; border: 1px solid #d6ad52; border-left-width: ${u(4)}; animation: sg-kf-in 0.25s ease-out, sg-say-me 0.7s ease-out 0.2s 2; }
.kf.say.accuse.w-me { border-color: #ff6a50; background: rgba(96, 16, 10, 0.88); }
.kf.say .who.you { color: #ffd27a; font-weight: 900; }
.kf.say.w-lord { border-left-color: #f2c14e; box-shadow: inset 0 0 0 1px rgba(242, 193, 78, 0.45); }
@keyframes sg-say-me { 0% { box-shadow: 0 0 0 0 rgba(255, 190, 90, 0.75); } 100% { box-shadow: 0 0 0 ${u(14)} rgba(255, 190, 90, 0); } }
.hud-chat .line.k-accuse { border-left: ${u(3)} solid #d94a3a; }
.hud-chat .line.k-vouch { border-left: ${u(3)} solid #d6ad52; }
.hud-chat .line.k-deny { border-left: ${u(3)} solid #8a8a8a; }
.hud-chat .line:is(.k-accuse, .k-vouch, .k-deny) span { color: #ffe9c4; }
.hud-chat .line.k-edict { color: #f5dc98; font-style: italic; }

/* ── 密诏: the reader's card (upper middle, clear of the crosshair) ── */
.hud-edict { position: absolute; left: 50%; top: 13%; z-index: 24; display: flex; align-items: center; gap: ${u(20)}; max-width: min(92vw, ${u(620)}); padding: ${u(14)} ${u(26)} ${u(14)} ${u(16)}; opacity: 0; visibility: hidden; transform: translate(-50%, ${u(-12)}); transition: opacity 0.3s, transform 0.3s, visibility 0s 0.3s; pointer-events: none; background: linear-gradient(100deg, rgba(24, 14, 7, 0.96), rgba(40, 24, 12, 0.94)); border: 1px solid #d6ad52; border-radius: ${u(8)}; box-shadow: 0 0 0 ${u(4)} rgba(12, 7, 3, 0.6), 0 0 ${u(36)} color-mix(in srgb, var(--rc, #d6ad52) 45%, transparent); }
.hud-edict.on { opacity: 1; visibility: visible; transform: translate(-50%, 0); transition: opacity 0.18s, transform 0.18s; }
.hud-edict .ed-card { position: relative; flex: none; width: ${u(98)}; aspect-ratio: 5 / 7; transform-style: preserve-3d; }
.hud-edict.on .ed-card { animation: sg-ed-turn 0.75s cubic-bezier(0.3, 0.8, 0.3, 1) 0.15s both; }
.hud-edict :is(.ed-back, .ed-front) { position: absolute; inset: 0; border-radius: ${u(6)}; overflow: hidden; backface-visibility: hidden; -webkit-backface-visibility: hidden; box-shadow: inset 0 0 0 2px #d6ad52; }
.hud-edict .ed-back { display: grid; place-items: center; transform: rotateY(180deg); background: repeating-linear-gradient(45deg, #5a1710 0 ${u(6)}, #6e1d14 ${u(6)} ${u(12)}); font-family: var(--font-display); font-size: ${fs(44, 24)}; font-weight: 900; color: #f5dc98; }
.hud-edict .ed-front { background: radial-gradient(#8a6a3a, #2a1a0c); }
.hud-edict .ed-front .portrait, .hud-edict .ed-front .portrait img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.hud-edict .ed-front .portrait .ph { position: absolute; inset: 0; display: grid; place-items: center; font-family: var(--font-display); font-size: 2em; color: rgba(255, 245, 220, 0.6); }
.hud-edict .ed-front > .sg-seal { position: absolute; right: ${u(4)}; bottom: ${u(4)}; font-size: ${fs(15, 10)}; }
.hud-edict.on .ed-front > .sg-seal { animation: sg-stamp 0.45s cubic-bezier(0.2, 1.6, 0.4, 1) 0.75s both; }
@keyframes sg-ed-turn { from { transform: rotateY(180deg); } to { transform: rotateY(0deg); } }
.hud-edict .ed-text { display: flex; flex-direction: column; gap: ${u(5)}; min-width: 0; }
.hud-edict .ed-ttl { display: flex; align-items: center; gap: ${u(8)}; font-size: ${fs(14, 11)}; color: #e8d3a0; }
.hud-edict .ed-ttl .mi { display: inline-grid; place-items: center; width: 1.7em; height: 1.7em; border-radius: 3px; box-shadow: inset 0 0 0 1px #d6ad52; font-family: var(--font-display); font-weight: 900; color: #f5dc98; }
.hud-edict .ed-main { font-family: var(--font-display); font-size: ${fs(32, 19)}; font-weight: 900; line-height: 1.15; color: #fff3d6; white-space: nowrap; }
.hud-edict .ed-main b { color: var(--rc); }
.hud-edict .ed-tell { font-size: ${fs(14, 11)}; color: #ffe9c4; }
.sg-hud:has(.hud-edict.on) .hud-announce { visibility: hidden; }
.sg-hud.touch .hud-edict { top: calc(${u(16)} + 50px); }

/* ── 遗言 / 押宝 (death card and spectate panel) ───────────────────── */
.hud-will { display: flex; flex-direction: column; gap: ${u(8)}; margin-top: ${u(8)}; padding: ${u(8)} ${u(10)}; border-radius: ${u(5)}; background: rgba(0, 0, 0, 0.35); border: 1px solid rgba(214, 173, 82, 0.45); font-size: ${fs(14, 11)}; color: #f5ead0; }
.sp-slot .hud-will { width: 100%; margin: 0; }
.hud-will .wl-will { display: flex; flex-direction: column; gap: ${u(6)}; }
.hud-will .wl-head { display: flex; align-items: baseline; gap: ${u(8)}; }
.hud-will .wl-head b, .hud-will .wl-bet b { font-family: var(--font-display); font-size: 1.12em; color: #f5dc98; }
.hud-will .wl-hint { flex: 1; min-width: 0; font-size: 0.9em; color: #cbb892; }
.hud-will .wl-secs { font-weight: 800; font-variant-numeric: tabular-nums; color: #ffb070; white-space: nowrap; }
.hud-will .wl-heroes { display: flex; flex-wrap: wrap; gap: ${u(6)}; }
.hud-will button { pointer-events: auto; cursor: pointer; min-height: max(28px, ${u(32)}); border-radius: ${u(4)}; border: 1px solid rgba(214, 173, 82, 0.5); background: rgba(34, 22, 12, 0.9); color: #f5ead0; font: inherit; font-weight: 700; }
.hud-will .wl-hero { display: inline-flex; align-items: center; gap: ${u(5)}; padding: 0 ${u(10)} 0 ${u(5)}; }
.hud-will .wl-hero:not(:has(.wl-ava)) { padding-left: ${u(10)}; }
.hud-will .wl-ava { --sz: ${u(24)}; }
.hud-will .wl-hero.on { border-color: #f5dc98; background: #6a1e12; color: #fff3d6; }
.hud-will .wl-acts, .hud-will .wl-sides { display: flex; gap: ${u(8)}; }
.hud-will :is(.wl-act, .wl-side) { flex: 1; padding: 0 ${u(8)}; }
.hud-will .wl-act.accuse:not(:disabled) { background: #7c1d10; border-color: #ff8a6a; }
.hud-will .wl-act.vouch:not(:disabled) { background: #6b5118; border-color: #f2c14e; }
.hud-will .wl-act:disabled { opacity: 0.45; cursor: default; }
.hud-will .wl-side.rebel { border-color: #d94a3a; }
.hud-will .wl-side.traitor { border-color: #5aa0e0; }
.hud-will .wl-bet { display: flex; align-items: center; flex-wrap: wrap; gap: ${u(6)} ${u(12)}; }
.hud-will .wl-sides { flex: 1; min-width: ${u(220)}; }
.hud-will .wl-done { color: #f5dc98; font-weight: 700; }
.hud-will .wl-done.dim { color: #b9a37a; font-weight: 400; }
.hud-spectate2 .sp-slot { align-self: stretch; }
.hud-spectate2 .sp-slot:not(:has(> .hud-will)) { display: none; }
@media (max-height: 520px) {
  .hud-spectate2 { max-width: 76vw; }
  /* the last words come first while their clock runs; the buttons never scroll away */
  .hud-deathcard:has(.wl-will:not(.sg-hidden) .wl-heroes) .dc-recap { display: none; }
  .hud-deathcard .dc-actions { position: sticky; bottom: -8px; z-index: 1; margin: 8px -14px -8px; padding: 6px 14px 8px; background: linear-gradient(180deg, rgba(29, 20, 13, 0), #1d140d 30%); }
}

/* ── the T wheel's 指认 / 担保 and the ring of heroes ──────────────── */
.wh-item.accuse .lbl { color: #ffb8a4; }
.wh-item.vouch .lbl { color: #ffe2a0; }
.wh-item.deny { border-color: #f5dc98; background: rgba(106, 30, 18, 0.94); }
.wh-item.name .lbl { white-space: normal; max-width: 9.5em; text-align: center; line-height: 1.15; }
.wh-item .glyph.ring { background: transparent; box-shadow: inset 0 0 0 2px var(--seal); color: var(--seal); }
.wh-item .wh-ava { --sz: 1.9em; }
.wh-item.hero .wh-ava { --sz: 2.4em; }
.wh-center.back .x { display: block; }
@media (max-height: 520px) { .wh-ring.many .wh-item { font-size: 0.78em; } }

/* ── the first-match guide, for your role ──────────────────────────── */
.hud-guide h3 { display: flex; align-items: center; gap: 0.35em; }
.hud-guide .gd-role { list-style: none; margin: 0 0 0.6em; padding: 0 0 0.6em; display: flex; flex-direction: column; gap: 0.35em; border-bottom: 1px solid rgba(140, 106, 38, 0.45); }
.hud-guide .gd-role li { display: flex; gap: 0.6em; line-height: 1.35; }
.hud-guide .gd-role b { flex: none; min-width: 3.1em; font-family: var(--font-display); color: var(--red-lo); }
.hud-guide .gd-list { gap: 0.22em; }
.sg-hud.touch .hud-guide .gd-role { flex: 1 0 100%; min-width: 0; margin: 0 0 0.3em; padding: 0 0 0.3em; gap: 0.1em; }
.sg-hud.touch .hud-guide .gd-role li { line-height: 1.25; }
/* touch: the controls run on in lines instead of one per row */
.sg-hud.touch .hud-guide .gd-list { flex-direction: row; flex-wrap: wrap; column-gap: 0.9em; }
.sg-hud.touch .hud-guide .gd-list .keys { min-width: 0; }
.sg-hud.touch .hud-guide .gd-list .keys:empty { display: none; }
.sg-hud.touch .hud-guide.fit-min { left: 36%; }
.sg-hud.touch:is([data-guide="fit-min"], [data-guide="fit-bare"]) { --gl: 36%; }
.sg-hud.touch .hud-guide.fit-min .gd-list .extra { display: none; }
.sg-hud.touch .hud-guide.fit-bare .gd-list { display: none; }

/* ── the end screen: 战报 ──────────────────────────────────────────── */
/* the banner and the buttons stay put, the story scrolls between them */
.over-sheet.story { display: flex; flex-direction: column; width: min(76em, 100%); max-height: 100%; }
.story .over-banner { flex: none; flex-wrap: nowrap; justify-content: flex-start; gap: 1.1em; margin-bottom: 0.7em; }
.story .over-banner .sg-seal { flex: none; --sz: 4.2em !important; }
.story .ob-text { flex: 1; min-width: 0; }
.story .ob-title { font-size: 2.5em; }
.story .over-banner .over-stats { flex: none; }
.story .over-stats h3 { display: none; }
.story .stat-row { grid-template-columns: repeat(4, minmax(3.6em, auto)); gap: 0.4em; text-align: center; }
.story .stat-row .stat { padding: 0.25em 0.6em; align-items: center; }
.story .over-actions { flex: none; margin-top: 0.8em; }
.ob-bet { margin-top: 0.15em; padding: 0.05em 0.6em; border-radius: 4px; background: rgba(140, 106, 38, 0.16); font-size: 0.9em; font-weight: 700; color: #6d5639; }
.ob-bet.won { background: rgba(46, 139, 87, 0.18); color: #1f6a34; }
.over-story { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 0.15em 0.2em 0.4em; border-top: 1px solid rgba(140, 106, 38, 0.45); }
.over-story h3 { display: flex; align-items: baseline; gap: 0.8em; margin: 0 0 0.4em; color: var(--red-lo); }
.aw-list { list-style: none; margin: 0.6em 0 0.9em; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.6em; }
.aw-card { display: flex; gap: 0.75em; align-items: stretch; min-width: 0; padding: 0.45em 0.7em 0.45em 0.45em; border-radius: 6px; background: linear-gradient(120deg, #2c1d12, #1d130b); box-shadow: inset 0 0 0 1px rgba(214, 173, 82, 0.55); color: #f5ead0; animation: sg-pop 0.3s ease-out both; animation-delay: calc(0.12s * var(--i, 0) + 0.25s); }
.aw-card.me { box-shadow: inset 0 0 0 2px #f5dc98; }
.aw-card.aw-mvp { background: linear-gradient(120deg, #6a1e12, #2a0f08); }
.aw-face { position: relative; flex: none; width: 3.9em; aspect-ratio: 5 / 6; border-radius: 4px; overflow: hidden; background: radial-gradient(#8a6a3a, #2a1a0c); box-shadow: 0 0 0 1px #d6ad52; }
.aw-face .portrait, .aw-face .portrait img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.aw-face .portrait .ph { position: absolute; inset: 0; display: grid; place-items: center; font-family: var(--font-display); font-size: 1.9em; color: rgba(255, 245, 220, 0.6); }
.aw-text { display: flex; flex-direction: column; justify-content: center; min-width: 0; line-height: 1.3; }
.aw-title { font-family: var(--font-display); font-size: 1.25em; font-weight: 900; color: var(--gold-hi); letter-spacing: 0.06em; }
.aw-name { font-weight: 700; }
.aw-name small { color: #ffd27a; }
.aw-line { font-size: 0.86em; color: #dcc9a0; }
.st-cols { display: grid; grid-template-columns: minmax(0, 0.95fr) minmax(0, 1.05fr); gap: 1.3em; align-items: start; }
.st-cols > :only-child { grid-column: 1 / -1; }
.tl-key { font-family: var(--font-body); font-size: 0.72em; font-weight: 400; letter-spacing: 0; color: var(--paper-mute); }
.tl-list { list-style: none; margin: 0; padding: 0; }
.tl-row { position: relative; display: grid; grid-template-columns: 2.9em 1.6em minmax(0, 1fr) auto; align-items: center; gap: 0.55em; padding: 0.2em 0.3em; font-size: 0.93em; line-height: 1.35; }
.tl-row.me { background: rgba(179, 38, 30, 0.08); border-radius: 4px; }
.tl-t { text-align: right; font-variant-numeric: tabular-nums; color: var(--paper-mute); font-size: 0.9em; }
.tl-g { display: grid; place-items: center; width: 1.6em; height: 1.6em; border-radius: 50%; background: #8c6a26; color: #fff8e8; font-family: var(--font-display); font-weight: 900; font-size: 0.95em; box-shadow: 0 0 0 2px #e8d7ae; z-index: 1; }
/* the thread the moments hang on */
.tl-row::before { content: ''; position: absolute; left: calc(0.3em + 2.9em + 0.55em + 0.76em); top: 0; bottom: 0; width: 2px; background: rgba(140, 106, 38, 0.4); }
.tl-row.k-kill .tl-g { background: #b3261e; }
.tl-row.k-edict .tl-g { background: #1d140d; color: #f5dc98; }
.tl-row:is(.k-claim, .k-accuse, .k-vouch) .tl-g { background: #6d5639; }
.tl-x small { margin-left: 0.5em; color: var(--paper-mute); font-size: 0.88em; }
.tl-m { font-weight: 900; white-space: nowrap; }
.tl-m.lie { padding: 0 0.4em; border: 2px solid #b3261e; border-radius: 3px; color: #b3261e; font-family: var(--font-display); font-size: 0.9em; line-height: 1.3; transform: rotate(-6deg); }
.tl-m.true { padding-right: 0.4em; color: #1f7a3a; }
.tl-more { width: 100%; margin-top: 0.4em; padding: 0.35em; border-radius: 4px; border: 1px dashed var(--gold-lo); background: rgba(140, 106, 38, 0.1); color: var(--paper-ink); font-weight: 600; cursor: pointer; }
.story-table .rl { display: inline-flex; flex-direction: column; line-height: 1.15; }
.story-table .claimed { font-size: 0.78em; font-weight: 600; color: var(--paper-mute); }
.story-table .claimed.lie { text-decoration: line-through; text-decoration-color: #b3261e; text-decoration-thickness: 2px; }
.story-table .c-fate { white-space: nowrap; }
.story-table .c-fate small { margin-left: 0.5em; color: var(--paper-mute); }
@media (max-width: 1100px) { .story-table .c-player { display: none; } }
@media (max-width: 860px), (max-height: 560px) and (max-width: 980px) { .st-cols { grid-template-columns: minmax(0, 1fr); gap: 0.9em; } }
@media (max-width: 620px) { .aw-list { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-height: 560px) {
  .over-sheet.story { padding: 0.5em 1em 0.4em; }
  .sg-over:has(.story) { padding: 0.4em 0.6em; }
  .story .over-banner { margin-bottom: 0.3em; gap: 0.7em; }
  .story .over-banner .sg-seal { --sz: 2.7em !important; }
  .story .ob-title { font-size: 1.5em; }
  .story .ob-text { gap: 0; }
  .story .ob-reason { font-size: 0.85em; line-height: 1.25; }
  .story .ob-meta { font-size: 0.75em; }
  .story .ob-bet { font-size: 0.78em; }
  .story .stat-row { grid-template-columns: repeat(4, auto); gap: 0.25em; }
  .story .stat-row .stat { padding: 0.1em 0.45em; }
  .story .stat-row .stat b { font-size: 1.05em; }
  .story .stat-row .stat span { font-size: 0.7em; white-space: nowrap; }
  .story .over-actions { position: static; margin: 0.3em 0 0; padding: 0; background: none; }
  .aw-list { margin: 0.4em 0 0.6em; gap: 0.4em; }
  .aw-card { gap: 0.5em; padding: 0.3em 0.5em 0.3em 0.3em; }
  .aw-face { width: 3em; }
  .aw-title { font-size: 1.1em; }
  .aw-line { font-size: 0.8em; line-height: 1.2; }
}
`;
