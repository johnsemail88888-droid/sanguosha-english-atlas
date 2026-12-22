// Dev harness of the reactions (render-dev.html?mode=react): the 演武场 with its written play
// (reactTimeline.ts), or with the real rules behind it (&live=1, reactLive.ts).
//   &t=<s>        start at this second (default 0)
//   &cam=<name>   reactCameras.ts, or px,py,pz,lx,ly,lz (default wide); drag turns, WASD + Q/E fly, 1–9 other cameras
//   &quality=     potato | low | medium | high | ultra
//   &speed=       1 = real time, 0 = stands still
//   &step=1       frame by frame: nothing moves until __reactAt(t, cam?) is called (pictures, clips)
//   &live=1       the real simulation; with &play=1 you are 周瑜 and nothing is scripted
//   &sound=1      with sound (after the first click)
import type { GameEvent } from '../../core/types';
import { audio } from '../../audio';
import { InputController } from '../../game/input';
import { migrateQuality } from '../../game/settings';
import { GameRenderer } from '../renderer';
import type { ViewSource } from '../view';
import type { ReactStats } from '../react/reactLayer';
import { REACT_CAMS, camPose, parseCam } from './reactCameras';
import { ReactLive } from './reactLive';
import { renderReactSound, wavBytes, type ReactCut } from './reactSound';
import { ReactTimeline, TIMELINE_END } from './reactTimeline';

export interface ReactShotInfo {
  t: number;
  drawCalls: number;
  triangles: number;
  particles: number;
  react: ReactStats | null;
}
declare global {
  interface Window {
    /** live to second `t` (only forward), look from `cam` and draw one frame; the canvas can be read right after */
    __reactAt?: (t: number, cam?: string) => ReactShotInfo;
    /** the same, and the picture as a data URL */
    __reactShot?: (t: number, cam?: string, type?: string, quality?: number) => string;
    /** the sound of seconds t0…t1 (WAV, base64) from the cameras of `cuts` ([from second, camera]…), and its levels */
    __reactSound?: (t0: number, t1: number, cuts: ReactCut) => Promise<{ wav: string; peak: number; rms: number }>;
  }
}

/** one step of the clock while drawing (s): what every picture is made with */
const FRAME = 1 / 60;

export function startReactPreview(canvas: HTMLCanvasElement, params: URLSearchParams): void {
  const live = params.get('live') === '1';
  const play = live && params.get('play') === '1';
  const still = params.get('step') === '1';
  const speed = Number(params.get('speed') ?? 1);
  const real = live ? new ReactLive(play) : null;
  const script = real ? null : new ReactTimeline();
  const view: ViewSource = real ? real.view : (script as ReactTimeline);
  const step = (dt: number): void => (real ? real.update(dt) : (script as ReactTimeline).update(dt));
  const now = (): number => (real ? real.t : (script as ReactTimeline).t);
  const renderer = new GameRenderer(canvas, view, { quality: migrateQuality(params.get('quality')) ?? undefined, adaptiveResolution: false });
  const resize = (): void => renderer.resize(window.innerWidth, window.innerHeight);
  window.addEventListener('resize', resize);
  resize();
  const input = new InputController(canvas, { view: 'third' });
  input.setEnabled(play);
  const cross = document.getElementById('crosshair');
  if (cross) cross.hidden = !play;

  const pose = camPose(parseCam(params.get('cam')));
  const aim = (): void => renderer.setFreeCamera(play ? null : pose);
  aim();

  const draw = (dt: number): void => {
    step(dt);
    renderer.frame(dt);
  };
  const goTo = (t: number): void => {
    const left = t - now();
    // the next frame of a film: one picture
    if (left > 0 && left < 0.15) {
      if (left > FRAME) renderer.advance(left - FRAME, step);
      return draw(Math.max(1e-3, t - now()));
    }
    // (after a jump two are drawn: textures written in one frame are on screen in the next)
    if (left > 2 * FRAME) renderer.advance(left - 2 * FRAME, step);
    draw(Math.max(1e-3, Math.min(FRAME, (t - now()) / 2)));
    draw(Math.max(1e-3, t - now()));
  };
  window.__reactAt = (t, cam) => {
    if (cam !== undefined) Object.assign(pose, camPose(parseCam(cam)));
    aim();
    goTo(t);
    const s = renderer.stats();
    return { t: now(), drawCalls: s.drawCalls, triangles: s.triangles, particles: s.particles, react: renderer.reactStats() };
  };
  window.__reactShot = (t, cam, type = 'image/jpeg', quality = 0.9) => {
    window.__reactAt?.(t, cam);
    return canvas.toDataURL(type, quality);
  };

  window.__reactSound = async (t0, t1, cuts) => {
    const { buffer, stats } = await renderReactSound(t0, t1, cuts);
    const bytes = wavBytes(buffer);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { wav: btoa(s), peak: stats.peak, rms: stats.rms };
  };

  const keys = new Set<string>();
  if (!play) fly(canvas, keys, pose);

  const heard: GameEvent[] = [];
  if (params.get('sound') === '1') {
    window.addEventListener('pointerdown', () => void audio.unlock(), { once: true });
    renderer.onEvents((evs) => heard.push(...evs));
  }
  const listen = (): void => {
    if (!audio.ready) return void (heard.length = 0);
    const c = renderer.getCameraPose();
    audio.setListener(c.pos, c.yaw, c.pitch);
    audio.handleEvents(heard, view);
    heard.length = 0;
  };

  const stats = document.getElementById('stats');
  let last = performance.now();
  let frames = 0;
  const loop = (at: number): void => {
    const dt = Math.min(0.1, (at - last) / 1000);
    last = at;
    if (!play) move(keys, pose, dt);
    aim();
    if (play) {
      real?.input(input.sample(renderer));
    }
    step(dt * speed);
    renderer.frame(dt);
    listen();
    if (stats && ++frames % 15 === 0) {
      const s = renderer.stats();
      const r = renderer.reactStats();
      stats.textContent = `${now().toFixed(1)} / ${live ? '∞' : TIMELINE_END} s   fps ${s.fps}  calls ${s.drawCalls}  tris ${(s.triangles / 1000).toFixed(0)}k\nflames ${r?.flames}  puffs ${r?.puffs}  cells ${r?.cells}  plants ${r?.plants}  arrows ${r?.arrows}\n1–9 cameras: ${Object.keys(REACT_CAMS).join(' ')}`;
    }
    if (frames === 6) window.__ready = true;
    // the play begins again
    if (!live && speed > 0 && now() > TIMELINE_END) location.reload();
    requestAnimationFrame(loop);
  };
  const t1 = performance.now();
  void renderer.warmup().then(() => {
    window.__warmMs = Math.round(performance.now() - t1);
    goTo(Math.max(2 * FRAME, Number(params.get('t') ?? 0)));
    window.__renderer = renderer;
    if (still) {
      window.__ready = true;
      return;
    }
    last = performance.now();
    requestAnimationFrame(loop);
  });
}

type Pose = ReturnType<typeof camPose>;

function fly(canvas: HTMLCanvasElement, keys: Set<string>, pose: Pose): void {
  window.addEventListener('keydown', (e) => {
    keys.add(e.code);
    const n = /^Digit([1-9])$/.exec(e.code);
    const name = n ? Object.keys(REACT_CAMS)[Number(n[1]) - 1] : undefined;
    if (name) Object.assign(pose, camPose(parseCam(name)));
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  let drag: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => (drag = { x: e.clientX, y: e.clientY }));
  window.addEventListener('pointerup', () => (drag = null));
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    pose.yaw -= (e.clientX - drag.x) * 0.004;
    pose.pitch = Math.max(-1.5, Math.min(1.5, pose.pitch - (e.clientY - drag.y) * 0.004));
    drag = { x: e.clientX, y: e.clientY };
  });
}

function move(keys: ReadonlySet<string>, pose: Pose, dt: number): void {
  const sp = (keys.has('ShiftLeft') ? 30 : 9) * dt;
  const fx = -Math.sin(pose.yaw) * sp;
  const fz = -Math.cos(pose.yaw) * sp;
  const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
  const r = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  pose.pos.x += fx * f - fz * r;
  pose.pos.z += fz * f + fx * r;
  pose.pos.y += ((keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0)) * sp;
}
