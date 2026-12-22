// The sound of the written play (reactTimeline.ts), rendered offline through the game's own router and mix, so
// a clip made frame by frame has its sound too (tests/e2e/reactShots.spec.ts) and the levels can be checked.
import { EventRouter } from '../../audio/router';
import { bakedBank, offlineSink, renderOffline, type RenderStats } from '../../audio/render';
import { camPose, parseCam } from './reactCameras';
import { ReactTimeline } from './reactTimeline';

/** [from second, camera] in order: where the listener stands */
export type ReactCut = readonly (readonly [number, string])[];

/** Seconds t0…t1 of the play as heard from the cameras of `cuts`. */
export async function renderReactSound(t0: number, t1: number, cuts: ReactCut, sampleRate = 44100): Promise<{ buffer: AudioBuffer; stats: RenderStats }> {
  const bank = await bakedBank(sampleRate);
  return renderOffline(
    t1 - t0,
    (s) => {
      const view = new ReactTimeline();
      const router = new EventRouter(offlineSink(s));
      const lead = Math.max(0, t0 - 0.2);
      for (let t = 0; t < lead; t += 1 / 30) view.update(1 / 30);
      view.drainEvents();
      let cut = -1;
      for (let f = 0; f < (t1 - t0) * 30; f++)
        s.at(f / 30 + 0.003, () => {
          const now = t0 + f / 30;
          view.update(Math.max(0, now - view.t));
          let k = 0;
          while (k < cuts.length - 1 && cuts[k + 1][0] <= now) k++;
          if (k !== cut) {
            cut = k;
            const p = camPose(parseCam(cuts[k]?.[1]));
            s.graph.setListener(p.pos, p.yaw, p.pitch);
          }
          router.handle(view.drainEvents(), view);
        });
    },
    { sampleRate, bank },
  );
}

/** 16-bit WAV file of a buffer. */
export function wavBytes(b: AudioBuffer): Uint8Array {
  const ch = Math.min(2, b.numberOfChannels);
  const n = b.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (at: number, s: string): void => {
    for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i));
  };
  str(0, 'RIFF');
  out.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, b.sampleRate, true);
  out.setUint32(28, b.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, i) => b.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++, o += 2) out.setInt16(o, Math.max(-1, Math.min(1, data[c][i])) * 32767, true);
  return new Uint8Array(out.buffer);
}
