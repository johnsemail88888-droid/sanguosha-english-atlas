// The sound of one shot of the film (battleFilm.ts), rendered offline through the game's own router and mix.
import { EventRouter } from '../../audio/router';
import { bakedBank, offlineSink, renderOffline, type RenderStats } from '../../audio/render';
import { BATTLE_FILM, BattleFilm } from './battleFilm';
import { camPose } from './reactCameras';
import { wavBytes } from './reactSound';

/** Shot `k` with `pad` seconds before and after it (for the cross-fades): 16-bit WAV in base64. */
export async function filmShotSound(k: number, pad = 0.25, sampleRate = 44100): Promise<{ wav: string; stats: RenderStats }> {
  const bank = await bakedBank(sampleRate);
  const shot = BATTLE_FILM[k];
  const t0 = Math.max(0, shot.from - pad);
  const len = shot.to + pad - t0;
  const { buffer, stats } = await renderOffline(
    len,
    (s) => {
      const film = new BattleFilm();
      const router = new EventRouter(offlineSink(s));
      while (film.t < t0 - 0.05) film.update(1 / 30);
      film.view.drainEvents();
      for (let f = 0; f < len * 30; f++)
        s.at(f / 30 + 0.003, () => {
          const now = t0 + f / 30;
          film.update(Math.max(0, now - film.t));
          const free = BattleFilm.camera(shot, now);
          const e = film.me;
          const p = free ? camPose(free) : { pos: { x: e.pos.x + Math.sin(e.yaw) * 2.5, y: e.pos.y + 1.8, z: e.pos.z + Math.cos(e.yaw) * 2.5 }, yaw: e.yaw, pitch: e.pitch };
          s.graph.setListener(p.pos, p.yaw, p.pitch);
          router.handle(film.view.drainEvents(), film.view);
        });
    },
    { sampleRate, bank },
  );
  const b = wavBytes(buffer);
  let str = '';
  for (let i = 0; i < b.length; i += 0x8000) str += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return { wav: btoa(str), stats };
}
