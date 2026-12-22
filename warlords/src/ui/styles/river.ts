// 演武场·水战: its card on the single-player screen, the score of the two sides, 葬身火海 rows in the feed,
// borrowed arrows and the signs for sounds. Same --u unit as styles/hud.ts.
const u = (n: number): string => `calc(var(--u) * ${n})`;
const fs = (n: number, min = 11): string => `max(${min}px, calc(var(--u) * ${n}))`;

export const RIVER_CSS = /* css */ `
/* ── single-player screen ──────────────────────────────────────────── */
.sg-single { flex-direction: column; align-items: center; justify-content: flex-start; gap: 0.9em; }
.sg-single > .sg-sheet { margin: 0; flex: none; }
.sg-river { order: -1; position: relative; overflow: hidden; display: flex; align-items: center; gap: 1.2em; padding: 0.8em 1.2em; background: #1b120b; color: #f5ead0; }
.sg-river .rv-art { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(20, 11, 6, 0.94) 22%, rgba(20, 11, 6, 0.5) 62%, rgba(20, 11, 6, 0.75)), var(--rv, none) center 62% / cover no-repeat; }
.sg-river .rv-text { position: relative; flex: 1; min-width: 0; }
.sg-river .rv-text h2 { margin: 0 0 0.15em; color: #f7d98a; }
.sg-river .rv-text p { margin: 0; font-size: 0.86em; line-height: 1.5; color: #ecdcb8; }
.sg-river .rv-actions { position: relative; display: flex; flex: none; align-items: center; gap: 0.6em; }
@media (max-width: 640px) { .sg-river { flex-direction: column; align-items: stretch; } .sg-river .rv-actions { justify-content: flex-end; } }
@media (max-height: 560px) { .sg-river { padding: 0.6em 1em; } .sg-river .rv-text p { font-size: 0.78em; } }

/* ── 吴 12 · 1:37 · 9 魏 ──────────────────────────────────────────── */
.open-score { display: inline-flex; align-items: stretch; height: ${u(38)}; min-height: 24px; border: 1px solid var(--hud-line); border-radius: ${u(5)}; overflow: hidden; background: var(--hud-bg); white-space: nowrap; }
.open-score .os-side { display: inline-flex; align-items: center; gap: ${u(8)}; padding: 0 ${u(12)}; font-family: var(--font-display); font-size: ${fs(20, 13)}; font-weight: 900; color: #fff3da; }
.open-score .os-side b { display: inline-block; min-width: 1.15em; text-align: center; font-size: 1.15em; font-variant-numeric: tabular-nums; }
.open-score .wu { background: linear-gradient(180deg, #a83a26, #6f1f14); }
.open-score .wei { background: linear-gradient(180deg, #2f5f9c, #1c3a66); flex-direction: row-reverse; }
.open-score .os-time { display: inline-grid; place-items: center; min-width: ${u(74)}; padding: 0 ${u(10)}; font-size: ${fs(18, 12)}; font-weight: 800; font-variant-numeric: tabular-nums; }
.open-score.last .os-time { color: #ff9a6a; animation: sg-hud-blink 0.5s ease-in-out infinite alternate; }

/* ── 关羽 葬身火海 / 死于自己的箭 ──────────────────────────────────── */
.kf.fate { border-left-color: #ff7a2e; background: linear-gradient(90deg, rgba(84, 28, 8, 0.86), rgba(18, 12, 7, 0.72)); }
.kf.fate .verb.fate { background: #d9561c; }
.kf.fate .fate-tx { color: #ffd9b4; font-weight: 700; }
.kf.fate .fate-lit { padding: 0 ${u(5)}; border-radius: ${u(3)}; background: rgba(255, 200, 120, 0.2); color: #ffe2ac; font-size: 0.82em; }

/* ── 夏侯惇的箭 ×30 ────────────────────────────────────────────────── */
.hud-lent { position: absolute; left: 50%; top: calc(50% + ${u(118)}); transform: translate(-50%, ${u(6)}); display: inline-flex; align-items: center; gap: ${u(7)}; padding: ${u(3)} ${u(12)} ${u(3)} ${u(8)}; border-radius: 999px; background: var(--hud-bg); border: 1px solid var(--fc, #e8e2d0); font-size: ${fs(14, 11)}; font-weight: 700; white-space: nowrap; opacity: 0; transition: opacity 0.2s, transform 0.2s; }
.hud-lent.on { opacity: 1; transform: translate(-50%, 0); }
.hud-lent i { width: ${u(20)}; height: ${u(8)}; min-width: 12px; min-height: 5px; background: var(--fc, #e8e2d0); clip-path: polygon(0 0, 78% 0, 100% 50%, 78% 100%, 0 100%, 18% 50%); }
.hud-lent b { font-variant-numeric: tabular-nums; color: #ffe2ac; }

/* ── 战鼓、绳响、雷: where it came from ─────────────────────────────── */
.hud-ears { position: absolute; left: 50%; top: 50%; width: 0; height: 0; }
.hud-ears .ear { position: absolute; left: 0; top: 0; width: 0; height: 0; opacity: 0; transform: rotate(var(--a, 0deg)); transition: opacity 0.35s; --c: #ffd27a; }
.hud-ears .ear.on { opacity: 1; transition: opacity 0.1s; }
.hud-ears .ear[data-kind="thunder"] { --c: #9fd4ff; }
.hud-ears .ear[data-kind="rope"] { --c: #f2e2bd; }
.hud-ears .ear > i { position: absolute; left: ${u(-10)}; top: calc(-1 * ${u(214)}); border: ${u(10)} solid transparent; border-top: 0; border-bottom: ${u(15)} solid var(--c); filter: drop-shadow(0 1px 1px #000); }
.hud-ears .ear-in { position: absolute; left: 0; top: calc(-1 * ${u(172)}); display: flex; flex-direction: column; align-items: center; transform: translate(-50%, -50%) rotate(calc(-1 * var(--a, 0deg))); }
.hud-ears .ear-ic { display: grid; place-items: center; width: ${u(40)}; height: ${u(40)}; min-width: 25px; min-height: 25px; border-radius: 50%; background: rgba(18, 12, 7, 0.78); border: 1.5px solid var(--c); }
.hud-ears .ear.on .ear-ic { animation: sg-ear 0.45s ease-out 3; }
.hud-ears svg { width: 68%; height: 68%; fill: none; stroke: var(--c); stroke-width: 1.9; stroke-linejoin: round; stroke-linecap: round; }
.hud-ears .ear[data-kind="thunder"] path { fill: var(--c); }
.hud-ears .ear-tx { font-size: ${fs(12, 10)}; font-weight: 800; color: var(--c); }
@keyframes sg-ear { 0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--c) 80%, transparent); } 100% { box-shadow: 0 0 0 ${u(16)} transparent; } }
.sg-hud.dead :is(.hud-ears, .hud-lent), .sg-hud.downed .hud-lent { display: none; }
`;
