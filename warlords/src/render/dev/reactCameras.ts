// Where to look at the reactions from (?mode=react&cam=…, tests/e2e/reactShots.spec.ts).
import type { Vec3 } from '../../core/math';

export interface ReactCam {
  pos: Vec3;
  look: Vec3;
}
const cam = (px: number, py: number, pz: number, lx: number, ly: number, lz: number): ReactCam => ({ pos: { x: px, y: py, z: pz }, look: { x: lx, y: ly, z: lz } });

export const REACT_CAMS: Readonly<Record<string, ReactCam>> = {
  /** the whole patch from over the south bank */
  wide: cam(14, 17, 48, -8, 0, -4),
  /** eye height in the dry field, the lantern ahead */
  lantern: cam(-11.5, 3.0, -20.5, -20, 2.8, -26.5),
  /** down the wind, the fire coming at you */
  field: cam(-4, 4.2, 1.5, -14, 0.8, -20),
  /** standing in the reeds */
  reeds: cam(-15, 2.7, 5.2, -9, 1.7, -3),
  /** along the chained boats */
  chain: cam(-40, 6.5, 24, -8, 1.2, 13),
  /** on a boat's deck, looking at the next */
  deck: cam(-11.5, 3.3, 15.8, 4, 1.8, 13.4),
  /** the boats from the south bank, a phone's view of a fight */
  bank: cam(2, 3.2, 31, -7, 1.2, 13),
  bridge: cam(30, 5.2, 34, 44, 1.2, 12),
  altar: cam(-26.5, 5.6, -27.5, -34, 3.6, -36),
  straw: cam(-41, 3.6, 22, -46, 1.8, 14.5),
  /** a flag, the reeds and the last burning boat when the wind turns */
  turn: cam(5, 3.4, 41, 16, 2.7, 24),
  yard: cam(-2, 3.4, 40.5, 4, 1.0, 33),
};

/** `cam` parameter: a name above, or `px,py,pz,lx,ly,lz`. */
export function parseCam(s: string | null | undefined): ReactCam {
  const n = (s ?? '').split(',').map(Number);
  if (n.length === 6 && n.every(Number.isFinite)) return cam(n[0], n[1], n[2], n[3], n[4], n[5]);
  return REACT_CAMS[s ?? 'wide'] ?? REACT_CAMS.wide;
}

/** Yaw / pitch of the renderer's free camera for it. */
export function camPose(c: ReactCam): { pos: Vec3; yaw: number; pitch: number } {
  const dx = c.look.x - c.pos.x;
  const dy = c.look.y - c.pos.y;
  const dz = c.look.z - c.pos.z;
  return { pos: { ...c.pos }, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

/** The written play as a film: from this second, this camera. */
export const REACT_FILM: readonly (readonly [number, string])[] = [
  [0, 'altar'], [2.2, 'lantern'], [5.4, 'field'], [10.6, 'reeds'], [14.6, 'wide'], [17.2, 'bank'], [21.6, 'chain'], [25.6, 'wide'], [27.4, 'bank'], [32, 'turn'], [35.6, 'bridge'], [38.4, 'wide'],
];
