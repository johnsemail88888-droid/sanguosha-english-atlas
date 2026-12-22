// Non-building props: tents, barricades, crates, bridges, docks, ships,
// statues, ruins, fields, stairs, brazier stands and banner poles.
import * as THREE from 'three';
import { ARCH, NATURE } from '../palette';
import { packSurf } from '../core/structureMaterial';
import { buildCharacter } from '../models/humanoid';
import { hipRoof } from './roof';
import { face, tri } from './roof';
import { cauldron } from './buildings';
import { lowBuildDetail } from '../core/geo';
import { PropCtx, SURF, boxMM, boxWalls, floorFace, inFrame, jitter, lantern, lattice, paintedBeam, panel, pillar, roofExtras, shade, mixCol, strip, surf, trs, wallFace, wallRows, wearNoise, PRIM, V, col } from './propkit';
import {
  BRIDGE_DECK_T,
  BRIDGE_RAIL_H,
  BRIDGE_RAIL_T,
  DOCK_DECK_T,
  SHIP_BULWARK_H,
  SHIP_BULWARK_T,
  SHIP_CABIN_H,
  SHIP_CHAINED,
  SHIP_END_GAP,
  SHIP_GANG_GAP,
  SHIP_PLANK,
  bridgePiers,
  stairSteps,
} from '../../sim/map/props';

const cloth = (c: PropCtx, fallback: string): string => c.p.color ?? fallback;

/** Draw with plain (untextured) surfaces, restoring the current one. */
function plainBox(c: PropCtx, fn: () => void): void {
  const prev = c.b.extra;
  c.b.extra = SURF.plain;
  fn();
  c.b.extra = prev;
}

export function buildTent(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  const hz = sz / 2;
  const cc = jitter(c, cloth(c, p.variant === 3 ? '#b89a50' : '#d8cfb8'), 0.05);
  const trim = p.variant === 1 ? ARCH.gold : shade(cc, 0.7);
  surf(c, SURF.cloth);
  switch (p.variant) {
    case 1: {
      // large command tent: cloth walls + hip roof + valance + door
      const wallH = sy * 0.45;
      boxWalls(b, -hx, -hz, hx, hz, wallRows(-0.2, wallH), shade(cc, 0.8), 2, 0.08, cc);
      boxMM(b, -hx - 0.05, wallH - 0.35, -hz - 0.05, hx + 0.05, wallH, hz + 0.05, mixCol(cc, '#c0392b', 0.6));
      for (let x = -hx + 0.4; x < hx; x += 0.8) b.add(PRIM.cone(3), trs(x, wallH - 0.45, -hz - 0.06, Math.PI, 0, 0, 0.18, 0.2, 0.03), trim);
      boxMM(b, -0.9, 0, -hz - 0.03, 0.9, wallH * 0.95, -hz - 0.01, '#2a1d14');
      hipRoof(b, 0, wallH, 0, sx, sz, sy - wallH, { ...roofExtras(c), color: cc, overhang: 0.35, ridge: 0.5, upturn: 0.1, curve: 1.15, stripes: false, plain: true, underside: shade(cc, 0.6), surface: SURF.cloth });
      surf(c, SURF.woodV);
      b.rod(V(0, sy - 0.2, 0), V(0, sy + 2.6, 0), 0.05, ARCH.woodDark, 5);
      b.add(PRIM.cone(4), trs(0, sy + 2.75, 0, 0, 0, 0, 0.07, 0.3, 0.07), ARCH.gold);
      break;
    }
    case 2: {
      // 南蛮 hide tent: cone with poles poking out
      const r = Math.min(sx, sz) / 2;
      b.add(PRIM.coneOpen(8), trs(0, sy / 2, 0, 0, 0, 0, r, sy, r), jitter(c, cloth(c, '#8a6a44'), 0.08));
      surf(c, SURF.plain);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        b.rod(V(Math.cos(a) * r * 0.9, 0, Math.sin(a) * r * 0.9), V(Math.cos(a) * 0.25, sy + 0.6, Math.sin(a) * 0.25), 0.05, ARCH.woodDark, 4);
      }
      b.boxAt(0, 0.8, -r * 0.55, 0.9, 1.6, 0.05, '#2a1d14');
      for (let i = 0; i < 3; i++) b.boxAt(0, sy * (0.3 + i * 0.12), 0, r * (1.6 - i * 0.35), 0.1, r * (1.6 - i * 0.35), '#c0392b');
      break;
    }
    default: {
      // ridge tent (ridge along local X); v3 = ragged 黄巾 tent
      const v = (x: number, y: number, z: number): THREE.Vector3 => V(x, y, z);
      const col2 = p.variant === 3 ? mixCol(cc, '#6b5530', 0.25) : cc;
      face(b, v(-hx, 0, -hz), v(hx, 0, -hz), v(hx, sy, 0), v(-hx, sy, 0), col2, V(0, 1, -1));
      face(b, v(-hx, 0, hz), v(hx, 0, hz), v(hx, sy, 0), v(-hx, sy, 0), shade(col2, 0.88), V(0, 1, 1));
      tri(b, v(-hx, 0, -hz), v(-hx, 0, hz), v(-hx, sy, 0), shade(col2, 0.8), V(-1, 0, 0));
      tri(b, v(hx, 0, -hz), v(hx, 0, hz), v(hx, sy, 0), shade(col2, 0.8), V(1, 0, 0));
      surf(c, SURF.plain);
      // door flap on the front slope
      face(b, v(-0.5, 0.02, -hz - 0.02), v(0.5, 0.02, -hz - 0.02), v(0.2, sy * 0.75, -hz * 0.25 - 0.02), v(-0.2, sy * 0.75, -hz * 0.25 - 0.02), '#2a1d14', V(0, 1, -1));
      b.rod(v(-hx - 0.1, 0, 0), v(-hx - 0.1, sy + 0.3, 0), 0.05, ARCH.woodDark, 4);
      b.rod(v(hx + 0.1, 0, 0), v(hx + 0.1, sy + 0.3, 0), 0.05, ARCH.woodDark, 4);
      b.boxAt(0, sy + 0.02, 0, sx + 0.1, 0.08, 0.1, trim);
      if (p.variant === 3) {
        for (let i = 0; i < 4; i++) {
          const px = (c.rand() - 0.5) * sx * 0.8;
          const pv = c.rand() * 0.6 + 0.15;
          b.add(PRIM.box(), trs(px, sy * pv, -hz * (1 - pv) - 0.03, Math.atan2(hz, sy), 0, 0, 0.6, 0.5, 0.02), c.rand() < 0.5 ? '#6b5530' : '#9a8a60');
        }
      }
      // guy ropes
      for (const sgn of [-1, 1]) {
        b.rod(v(-hx - 0.1, sy + 0.2, 0), v(-hx - 1.2, 0, sgn * 0.8), 0.012, ARCH.rope, 3);
        b.rod(v(hx + 0.1, sy + 0.2, 0), v(hx + 1.2, 0, sgn * 0.8), 0.012, ARCH.rope, 3);
      }
      break;
    }
  }
}

export function buildBarricade(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  switch (p.variant) {
    case 1: {
      // 拒马 cheval-de-frise: a log with crossed sharpened stakes
      const logY = sy * 0.5;
      surf(c, SURF.planks);
      b.add(PRIM.cyl(8), trs(0, logY, 0, 0, 0, Math.PI / 2, 0.16, sx, 0.16), ARCH.wood);
      surf(c, SURF.woodV);
      const n = Math.max(2, Math.round(sx / 0.9));
      for (let i = 0; i < n; i++) {
        const x = -hx + ((i + 0.5) * sx) / n;
        for (const sgn of [-1, 1]) {
          const a = V(x, logY - (sgn * sy) / 2, (-sgn * sz) / 2);
          const e = V(x, logY + (sgn * sy) / 2, (sgn * sz) / 2);
          b.rod(a, e, 0.06, jitter(c, ARCH.woodLight, 0.1), 5);
          // sharpened tip continuing the stake direction
          b.rod(e, e.clone().add(e.clone().sub(a).normalize().multiplyScalar(0.25)), 0.06, '#d8c9a0', 5, 0.05);
        }
      }
      break;
    }
    case 2: {
      // plank wall with struts
      surf(c, SURF.woodV);
      const n = Math.max(2, Math.round(sx / 0.3));
      for (let i = 0; i < n; i++) {
        const x = -hx + ((i + 0.5) * sx) / n;
        b.boxAt(x, sy / 2 - 0.15, 0, sx / n - 0.03, sy + 0.3 - c.rand() * 0.2, Math.min(0.12, sz), jitter(c, ARCH.woodLight, 0.15));
      }
      surf(c, SURF.planks);
      b.boxAt(0, sy * 0.3, -Math.min(0.12, sz) / 2 - 0.05, sx, 0.15, 0.08, ARCH.woodDark);
      b.boxAt(0, sy * 0.75, -Math.min(0.12, sz) / 2 - 0.05, sx, 0.15, 0.08, ARCH.woodDark);
      surf(c, SURF.woodV);
      for (let x = -hx + 0.5; x < hx; x += 2) b.add(PRIM.box(), trs(x, sy * 0.4, sz / 2 * 0.6, -0.6, 0, 0, 0.1, sy * 1.1, 0.1), ARCH.woodDark);
      break;
    }
    default: {
      // sandbags: a packed core with bags on the outer faces and the top layer
      const rows = Math.max(1, Math.round(sy / 0.28));
      const rh = sy / rows;
      const bagCol = '#b8a47a';
      boxMM(b, -hx + 0.05, 0, -sz / 2 + 0.12, hx - 0.05, sy - 0.05, sz / 2 - 0.12, shade(bagCol, 0.8));
      const depthN = Math.max(1, Math.round(sz / 0.5));
      for (let r = 0; r < rows; r++) {
        const n = Math.max(1, Math.round(sx / 0.75));
        const off = r % 2 ? 0.5 : 0;
        const top = r === rows - 1;
        const ks = top ? Array.from({ length: depthN }, (_, k) => k) : depthN > 1 ? [0, depthN - 1] : [0];
        for (let i = 0; i < n + (r % 2 ? -1 : 0); i++) {
          const x = -hx + (i + 0.5 + off) * (sx / n);
          for (const k of ks) {
            const z = -sz / 2 + (k + 0.5) * (sz / depthN);
            b.add(PRIM.sphere(6, 3), trs(x, r * rh + rh / 2, z, 0, c.rand() * 0.2 - 0.1, 0, sx / n / 2 + 0.02, rh / 2 + 0.03, 0.27), jitter(c, bagCol, 0.1));
          }
        }
      }
      break;
    }
  }
}

function crate(c: PropCtx, x: number, y0: number, z: number, w: number, h: number, d: number): void {
  const { b } = c;
  surf(c, SURF.planks);
  const wood = jitter(c, '#a07a48', 0.12);
  const dark = shade(wood, 0.6);
  b.boxAt(x, y0 + h / 2, z, w - 0.04, h - 0.04, d - 0.04, wood);
  b.boxAt(x, y0 + 0.06, z, w, 0.12, d, dark);
  b.boxAt(x, y0 + h - 0.06, z, w, 0.12, d, dark);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.boxAt(x + (sx * (w - 0.1)) / 2, y0 + h / 2, z + (sz * (d - 0.1)) / 2, 0.11, h, 0.11, dark);
  // diagonal brace on the front
  b.add(PRIM.box(), trs(x, y0 + h / 2, z - d / 2 - 0.01, 0, 0, Math.atan2(h, w), Math.hypot(w, h) * 0.85, 0.09, 0.03), dark);
}

function fillCrates(c: PropCtx, cx: number, y0: number, cz: number, w: number, h: number, d: number): void {
  const nx = Math.max(1, Math.round(w / 1.15));
  const nz = Math.max(1, Math.round(d / 1.15));
  const ny = Math.max(1, Math.round(h / 1.15));
  for (let i = 0; i < nx; i++)
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        crate(c, cx - w / 2 + (i + 0.5) * (w / nx), y0 + (j * h) / ny, cz - d / 2 + (k + 0.5) * (d / nz), w / nx, h / ny, d / nz);
}

export function buildCrateStack(c: PropCtx): void {
  const { p } = c;
  const { sx, sy, sz } = p;
  if (p.variant === 1) {
    fillCrates(c, 0, 0, 0, sx, sy / 2, sz);
    fillCrates(c, -sx / 4, sy / 2, 0, sx / 2, sy / 2, sz);
  } else if (p.variant === 2) {
    fillCrates(c, 0, 0, 0, sx, sy / 2, sz);
    fillCrates(c, 0, sy / 2, 0, sx / 2, sy / 2, sz / 2);
  } else fillCrates(c, 0, 0, 0, sx, sy, sz);
}

export function buildBridge(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  const hz = sz / 2;
  const v = p.variant;
  const deckCol = v === 0 ? mixCol(ARCH.stoneLight, ARCH.marble, 0.3) : ARCH.woodLight;
  // deck
  if (v === 0) {
    surf(c, SURF.paving);
    floorFace(b, -hx, -hz, hx, hz, 0, deckCol, 2.1);
    floorFace(b, -hx, -hz, hx, hz, -BRIDGE_DECK_T, ARCH.stoneDark, 4, false);
    boxWalls(b, -hx, -hz, hx, hz, [-BRIDGE_DECK_T, 0], ARCH.stone, 4);
  } else {
    // boards run across the deck (local Z)
    surf(c, SURF.planks, Math.PI / 2);
    const n = Math.max(2, Math.round(sx / 0.35));
    for (let i = 0; i < n; i++) {
      const x = -hx + ((i + 0.5) * sx) / n;
      b.boxAt(x, -0.1, 0, sx / n - 0.03, 0.2, sz, jitter(c, deckCol, 0.12));
    }
    surf(c, SURF.planks);
    boxMM(b, -hx, -BRIDGE_DECK_T, -hz + 0.3, hx, -0.2, hz - 0.3, ARCH.woodDark);
  }
  surf(c, v === 0 ? SURF.marble : SURF.planks);
  // rails: rz = sz/2 - 0.1, length sx - 2
  const rz = hz - BRIDGE_RAIL_T / 2;
  for (const sgn of [-1, 1]) {
    const z = sgn * rz;
    if (v === 0) {
      // carved marble slabs between bud-headed posts, stained where the rain runs off the rail
      const m = col(ARCH.marble);
      boxWalls(b, -hx + 1, z - BRIDGE_RAIL_T / 2, hx - 1, z + BRIDGE_RAIL_T / 2, [0, 0.22, BRIDGE_RAIL_H * 0.75], shade(m, 0.8), 2, 0.07, shade(m, 0.95));
      boxMM(b, -hx + 1, BRIDGE_RAIL_H * 0.75, z - BRIDGE_RAIL_T / 2 - 0.02, hx - 1, BRIDGE_RAIL_H * 0.85, z + BRIDGE_RAIL_T / 2 + 0.02, ARCH.marble);
      for (let x = -hx + 1; x <= hx - 1 + 1e-3; x += 2) {
        const mk = shade(m, 0.9 + 0.14 * c.rand());
        boxWalls(b, x - 0.13, z - 0.13, x + 0.13, z + 0.13, [0, BRIDGE_RAIL_H + 0.1], shade(mk, 0.82), 9, 0.04, mk);
        b.add(PRIM.octa(), trs(x, BRIDGE_RAIL_H + 0.16, z, 0, 0, 0, 0.17, 0.16, 0.17), mk);
        if (x < hx - 1.5 && !lowBuildDetail()) {
          // sunk panel on both faces
          for (const f of [-1, 1]) {
            const zf = z + f * (BRIDGE_RAIL_T / 2 + 0.004);
            panel(b, x + 0.3, 0.16, x + 1.7, 0.62, zf, shade(m, 0.6), f, shade(m, 0.72));
            panel(b, x + 0.38, 0.22, x + 1.62, 0.56, zf + f * 0.003, shade(m, 0.88), f, shade(m, 0.98));
          }
        }
      }
    } else {
      surf(c, SURF.woodV);
      for (let x = -hx + 1; x <= hx - 1 + 1e-3; x += 1.6) b.boxAt(x, BRIDGE_RAIL_H / 2, z, 0.14, BRIDGE_RAIL_H, 0.14, ARCH.woodDark);
      surf(c, SURF.planks);
      boxMM(b, -hx + 1, BRIDGE_RAIL_H - 0.12, z - 0.07, hx - 1, BRIDGE_RAIL_H, z + 0.07, ARCH.wood);
      boxMM(b, -hx + 1, BRIDGE_RAIL_H * 0.5 - 0.05, z - 0.05, hx - 1, BRIDGE_RAIL_H * 0.5 + 0.05, z + 0.05, ARCH.wood);
    }
  }
  // piers
  const waterY = c.map.waterLevel - p.y;
  for (const lx of bridgePiers(p)) {
    if (v === 2) {
      // chained boats as floating piers
      boat(c, lx, waterY, 0, 1.6, sz + 0.8);
      b.boxAt(lx, (waterY - BRIDGE_DECK_T) / 2, 0, 0.3, Math.max(0.1, -waterY - BRIDGE_DECK_T), sz - 1, ARCH.woodDark);
    } else if (v === 1) {
      surf(c, SURF.woodV);
      for (const pz of [-hz + 0.5, 0, hz - 0.5]) b.cylAt(lx, -sy, pz, 0.18, sy - BRIDGE_DECK_T, ARCH.woodDark, 6);
      b.boxAt(lx, -BRIDGE_DECK_T - 0.15, 0, 0.3, 0.3, sz, ARCH.woodDark);
    } else {
      surf(c, SURF.paving);
      boxWalls(b, lx - 0.6, -(sz - 0.4) / 2, lx + 0.6, (sz - 0.4) / 2, [-sy, waterY + 0.35, -BRIDGE_DECK_T], shade(ARCH.stone, 0.6), 3, 0.08, ARCH.stone);
      // cutwaters
      b.add(PRIM.prism(), trs(lx, -sy / 2 - BRIDGE_DECK_T / 2, -(sz - 0.4) / 2 - 0.5, Math.PI / 2, 0, 0, 1.2, 1.0, sy - BRIDGE_DECK_T), ARCH.stone);
    }
  }
  if (v === 2) {
    surf(c, SURF.plain);
    for (const sgn of [-1, 1]) b.rod(V(-hx, 0.05, sgn * (hz + 0.05)), V(hx, 0.05, sgn * (hz + 0.05)), 0.04, '#3a3a3a', 4);
  }
}

/** Small hull (for boat bridges / docks). Length along Z. */
function boat(c: PropCtx, x: number, waterY: number, z: number, beam: number, length: number): void {
  const { b } = c;
  surf(c, SURF.planks);
  const hull = jitter(c, '#5a3f28', 0.1);
  b.add(PRIM.sphere(8, 5), trs(x, waterY + 0.05, z, 0, 0, 0, beam / 2, 0.55, length / 2), hull);
  b.boxAt(x, waterY + 0.35, z, beam * 0.9, 0.12, length * 0.85, shade(hull, 1.2));
}

export function buildDock(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  const hz = sz / 2;
  const n = Math.max(2, Math.round(sz / 0.4));
  surf(c, SURF.planks);
  for (let i = 0; i < n; i++) {
    const z = -hz + ((i + 0.5) * sz) / n;
    b.boxAt(0, -0.09, z, sx, 0.18, sz / n - 0.03, jitter(c, ARCH.woodLight, 0.12));
  }
  boxMM(b, -hx, -DOCK_DECK_T, -hz, hx, -0.18, hz, ARCH.woodDark);
  // the low space between the water and the planks is no place for the camera
  // (a hero wading beside the dock would otherwise look up at the dark underside)
  c.occ?.addLocalBox(b.frame, 0, (-sy - DOCK_DECK_T) / 2, 0, hx, (sy - DOCK_DECK_T) / 2, hz);
  surf(c, SURF.woodV);
  for (let x = -hx + 0.3; x <= hx - 0.3 + 1e-3; x += Math.max(2, (sx - 0.6) / Math.max(1, Math.round((sx - 0.6) / 2.5)))) {
    for (const z of [-hz + 0.3, hz - 0.3]) b.cylAt(x, -sy, z, 0.16, sy + 0.1, ARCH.woodDark, 6);
  }
  for (const x of [-hx + 1, hx - 1]) {
    b.cylAt(x, 0, -hz + 0.4, 0.14, 0.5, ARCH.woodDark, 6);
    surf(c, SURF.plain);
    b.add(PRIM.torus(0.3, 3, 8), trs(x, 0.35, -hz + 0.4, Math.PI / 2, 0, 0, 0.15), ARCH.rope);
    surf(c, SURF.woodV);
  }
  b.rod(V(hx - 0.5, 0, hz - 0.5), V(hx - 0.5, 3, hz - 0.5), 0.06, ARCH.woodDark, 5);
  b.rod(V(hx - 0.5, 2.98, hz - 0.45), V(hx - 0.5, 2.98, hz - 1.0), 0.035, ARCH.woodDark, 4);
  lantern(c, hx - 0.5, 2.6, hz - 0.9, 0.25);
}

export function buildShip(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const hx = sx / 2;
  const v = p.variant;
  const hullCol = jitter(c, v === 1 ? '#3a2e24' : '#4e3726', 0.08);
  const paint = p.color ?? (v === 2 ? '#6b5530' : '#8a2a22');
  // hull cross-sections along X (bow at −X)
  const N = 14;
  // 连环船: bow and stern stand open and blunt, so that men run from deck to deck over the gangplanks
  const open = v === SHIP_CHAINED;
  const halfW = (t: number): number => {
    if (open) return Math.max(SHIP_END_GAP / 2 + SHIP_BULWARK_T, (sz / 2) * (0.7 + 0.3 * Math.sin((Math.PI / 2) * Math.min(1, t / 0.4, (1 - t) / 0.34))));
    const bow = Math.min(1, t / 0.22);
    const stern = Math.min(1, (1 - t) / 0.12);
    return (sz / 2) * (0.3 + 0.7 * Math.sqrt(Math.min(bow, 1))) * (0.6 + 0.4 * Math.sqrt(Math.min(stern, 1)));
  };
  const sheer = (t: number): number => (open ? 0.35 : 1) * 0.9 * Math.pow(1 - t, 3) + (open ? 0.2 : 0.6) * Math.pow(t, 4);
  const sec = (i: number): { x: number; w: number; top: number } => {
    const t = i / N;
    return { x: -hx + t * sx, w: halfW(t), top: sheer(t) };
  };
  // (the fleet's colour as a mineral pigment brushed on timber, not a poster paint)
  const wash = mixCol(paint, '#6d7466', 0.42);
  const paintLo = shade(wash, 0.6);
  const timber = mixCol(hullCol, ARCH.woodLight, 0.35);
  const wet = mixCol(hullCol, '#1c2a26', 0.55);
  const trim = mixCol(ARCH.gold, hullCol, 0.15);
  const gang = (x: number): boolean => Math.abs(x) < SHIP_GANG_GAP / 2;
  for (let i = 0; i < N; i++) {
    const a = sec(i);
    const e = sec(i + 1);
    surf(c, SURF.planks);
    for (const sgn of [-1, 1]) {
      const out = V(0, 0, sgn);
      if (sgn < 0 && gang((a.x + e.x) / 2)) {
        // the gangway: no bulwark where people come aboard, a worn sill
        hullQuad(b, a.x, e.x, 0, 0, sgn * a.w, sgn * e.w, -sy, -sy, sgn * a.w * 0.35, sgn * e.w * 0.35, timber, wet, sgn);
        b.boxAt((a.x + e.x) / 2, 0.01, sgn * (a.w - 0.12), e.x - a.x, 0.04, 0.3, ARCH.wood);
        continue;
      }
      // upper strake (painted band) and lower hull
      // (paint faded by spray towards the waterline, a gilt rubbing strake, the wet hull below)
      hullQuad(b, a.x, e.x, a.top + SHIP_BULWARK_H, e.top + SHIP_BULWARK_H, sgn * a.w, sgn * e.w, 0.3, 0.3, sgn * a.w, sgn * e.w, wash, paintLo, sgn);
      hullQuad(b, a.x, e.x, 0.3, 0.3, sgn * a.w, sgn * e.w, 0.02, 0.02, sgn * a.w, sgn * e.w, timber, shade(timber, 0.7), sgn);
      hullQuad(b, a.x, e.x, 0.02, 0.02, sgn * (a.w + 0.05), sgn * (e.w + 0.05), -0.14, -0.14, sgn * (a.w + 0.05), sgn * (e.w + 0.05), trim, shade(trim, 0.6), sgn);
      hullQuad(b, a.x, e.x, -0.14, -0.14, sgn * a.w, sgn * e.w, -sy, -sy, sgn * a.w * 0.35, sgn * e.w * 0.35, timber, wet, sgn);
      // inner bulwark face
      face(b, V(a.x, a.top + SHIP_BULWARK_H, sgn * (a.w - SHIP_BULWARK_T)), V(e.x, e.top + SHIP_BULWARK_H, sgn * (e.w - SHIP_BULWARK_T)), V(e.x, 0, sgn * (e.w - SHIP_BULWARK_T)), V(a.x, 0, sgn * (a.w - SHIP_BULWARK_T)), shade(hullCol, 1.3), out.clone().negate());
      // gunwale cap
      surf(c, SURF.plain);
      face(b, V(a.x, a.top + SHIP_BULWARK_H, sgn * a.w), V(e.x, e.top + SHIP_BULWARK_H, sgn * e.w), V(e.x, e.top + SHIP_BULWARK_H, sgn * (e.w - SHIP_BULWARK_T)), V(a.x, a.top + SHIP_BULWARK_H, sgn * (a.w - SHIP_BULWARK_T)), ARCH.gold, V(0, 1, 0));
      surf(c, SURF.planks);
    }
    // keel bottom + deck
    face(b, V(a.x, -sy, -a.w * 0.35), V(e.x, -sy, -e.w * 0.35), V(e.x, -sy, e.w * 0.35), V(a.x, -sy, a.w * 0.35), hullCol, V(0, -1, 0));
    face(b, V(a.x, 0, -a.w + 0.05), V(e.x, 0, -e.w + 0.05), V(e.x, 0, e.w - 0.05), V(a.x, 0, a.w - 0.05), i % 2 ? ARCH.woodLight : shade(ARCH.woodLight, 0.92), V(0, 1, 0));
  }
  // bow / stern caps
  for (const [i, sgn] of [
    [0, -1],
    [N, 1],
  ] as const) {
    const s = sec(i);
    if (open) {
      const g = SHIP_END_GAP / 2;
      const t = s.top + SHIP_BULWARK_H;
      // the stem below the deck, a cheek of bulwark on either side of the gap with a carved post at its edge
      face(b, V(s.x, 0, -s.w), V(s.x, 0, s.w), V(s.x, -sy, s.w * 0.35), V(s.x, -sy, -s.w * 0.35), shade(timber, 0.85), V(sgn, 0, 0));
      for (const q of [-1, 1]) {
        if (s.w > g + 0.05) {
          const xo = s.x - sgn * SHIP_BULWARK_T;
          b.boxAt((s.x + xo) / 2, t / 2, q * ((g + s.w) / 2), SHIP_BULWARK_T, t, s.w - g, wash);
          b.boxAt((s.x + xo) / 2, t + 0.03, q * ((g + s.w) / 2), SHIP_BULWARK_T + 0.06, 0.06, s.w - g + 0.06, trim);
        }
        surf(c, SURF.lacquer);
        b.cylAt(s.x - sgn * SHIP_BULWARK_T * 0.5, 0, q * g, 0.13, t + 0.22, ARCH.lacquerDeep, 8);
        surf(c, SURF.bronze);
        b.add(PRIM.cyl(9, 1.3), trs(s.x - sgn * SHIP_BULWARK_T * 0.5, t + 0.25, q * g, 0, 0, 0, 0.15, 0.07, 0.15), ARCH.goldDark);
        b.add(PRIM.sphere(12, 8), trs(s.x - sgn * SHIP_BULWARK_T * 0.5, t + 0.37, q * g, 0, 0, 0, 0.115, 0.15, 0.115), ARCH.gold);
        surf(c, SURF.planks);
      }
      // the gangplank: three boards on two bearers, worn pale down the middle, cleats across
      for (const q of [-1, 0, 1]) b.boxAt(s.x + sgn * (SHIP_PLANK / 2 - 0.12), -0.05, q * 0.57, SHIP_PLANK + 0.3, 0.09, 0.53, q ? ARCH.wood : ARCH.woodLight);
      surf(c, SURF.plain);
      for (const q of [-1, 1]) b.boxAt(s.x + sgn * (SHIP_PLANK / 2 - 0.12), -0.14, q * 0.5, SHIP_PLANK + 0.3, 0.1, 0.12, ARCH.woodDark);
      for (const k of [0.12, 0.42]) b.boxAt(s.x + sgn * k, 0.012, 0, 0.07, 0.035, 1.5, ARCH.woodDark);
      surf(c, SURF.planks);
      continue;
    }
    face(b, V(s.x, s.top + SHIP_BULWARK_H, -s.w), V(s.x, s.top + SHIP_BULWARK_H, s.w), V(s.x, -sy, s.w * 0.35), V(s.x, -sy, -s.w * 0.35), sgn < 0 ? paint : hullCol, V(sgn, 0, 0));
  }
  // round shields hung along the bulwark, inside its height
  if (v !== 2 && !lowBuildDetail()) {
    surf(c, SURF.lacquer);
    for (let i = 3; i < N - 1; i++) {
      const s0 = sec(i);
      const s1 = sec(i + 1);
      const x = (s0.x + s1.x) / 2;
      const w = (s0.w + s1.w) / 2;
      for (const sgn of [-1, 1]) {
        if (sgn < 0 && gang(x)) continue;
        b.add(PRIM.coneOpen(9), trs(x, 0.64, sgn * (w + 0.05), sgn * (Math.PI / 2), 0, 0, 0.31, 0.1, 0.31), i % 2 ? ARCH.lacquer : ARCH.lacquerDeep);
        b.add(PRIM.coneOpen(6), trs(x, 0.64, sgn * (w + 0.1), sgn * (Math.PI / 2), 0, 0, 0.11, 0.1, 0.11), ARCH.gold);
      }
    }
  }
  // bow dragon head / ram
  surf(c, SURF.plain);
  if (!open) b.add(PRIM.cone(6), trs(-hx - 0.8, 0.6, 0, 0, 0, Math.PI / 2, 0.35, 1.8, 0.35), v === 1 ? '#6a6a6a' : ARCH.gold);
  // eyes on the bow
  for (const sgn of [-1, 1]) {
    // (flat on the planking, whichever way it runs there)
    const ex = 0.95;
    const slope = Math.atan2(halfW((ex + 0.3) / sx) - halfW((ex - 0.3) / sx), 0.6);
    inFrame(c, trs(-hx + ex, 0.36, sgn * (halfW(ex / sx) + 0.02), 0, -sgn * slope, 0), () => {
      b.add(PRIM.cyl(14), trs(0, 0, 0, Math.PI / 2, 0, 0, 0.3, 0.07, 0.21), '#e8dcbc');
      b.add(PRIM.cyl(10), trs(-0.06, 0, sgn * 0.012, Math.PI / 2, 0, 0, 0.13, 0.07, 0.13), '#17120f');
      b.boxAt(0.02, 0.25, 0, 0.72, 0.07, 0.07, ARCH.gold);
    });
  }
  // oars
  surf(c, SURF.woodV);
  for (let x = -hx * 0.6; x < hx * 0.7; x += 1.6) {
    for (const sgn of [-1, 1]) {
      if (open || (sgn < 0 && gang(x))) continue; // (chained ships do not row)
      const w = halfW((x + hx) / sx);
      b.rod(V(x, 0.8, sgn * (w - 0.3)), V(x - 0.4, -sy * 0.8, sgn * (w + 2.2)), 0.05, ARCH.wood, 4);
    }
  }
  const cabinX0 = 0.18 * sx;
  const cabinX1 = 0.44 * sx;
  const cz = sz / 2 - 1.2;
  surf(c, SURF.plain);
  if (v === 2) {
    // fire ship: straw bundles
    for (let x = -hx * 0.6; x < hx * 0.8; x += 1.4) {
      for (const z of [-cz * 0.5, cz * 0.5]) b.add(PRIM.cyl(7), trs(x, 0.55, z, 0, 0.3, Math.PI / 2, 0.55, 1.2, 0.55), jitter(c, '#c8a050', 0.1));
    }
  } else if (v === 1) {
    // 艨艟: hide-covered armoured deck
    hipRoof(b, 0, 0.2, 0, sx * 0.8, sz - 1, 2.2, { ...roofExtras(c), color: '#5a4030', overhang: 0.1, ridge: 0.9, curve: 0.8, upturn: 0, stripes: false, plain: true, surface: SURF.cloth });
  } else {
    // 楼船 deck house (+ second tier): lacquered walls, lamp-lit lattices, painted beams
    const mx = (cabinX0 + cabinX1) / 2;
    const w2 = (cabinX1 - cabinX0) * 0.6;
    const cabin = (hx2: number, hz2: number, ya: number, yb: number, pitch: number, wh: number): void => {
      for (const [ox, oz, ry, half] of [
        [mx, -hz2, 0, hx2],
        [mx, hz2, Math.PI, hx2],
        [mx - hx2, 0, Math.PI / 2, hz2],
        [mx + hx2, 0, -Math.PI / 2, hz2],
      ] as const)
        inFrame(c, trs(ox, 0, oz, 0, ry, 0), () => {
          surf(c, SURF.planks);
          wallFace(b, half, 0, -half, 0, wallRows(ya, yb), ARCH.lacquer, 1.6, 0.06);
          const n = Math.max(1, Math.round((2 * half) / pitch));
          for (let i = 0; i < n; i++) lattice(b, -half + ((i + 0.5) * 2 * half) / n, ya + (yb - ya) * 0.52, -0.004, 0.85, wh, ARCH.goldDark, -1, ARCH.paperDim, c.glow);
          surf(c, SURF.lacquer);
          paintedBeam(b, -half, half, yb - 0.3, yb, -0.05, 0, 2.4, 'front');
        });
    };
    cabin((cabinX1 - cabinX0) / 2, cz, 0, SHIP_CABIN_H, 1.5, 1.1);
    hipRoof(b, mx, SHIP_CABIN_H, 0, cabinX1 - cabinX0, cz * 2, 1.0, { ...roofExtras(c), color: ARCH.roofTile, overhang: 0.5, ridge: 0.8, upturn: 0.35, plain: true, inner: [w2 / 2, cz * 0.6], rafters: 0.6, rafterColor: ARCH.malachite, fascia: ARCH.lacquerDeep });
    c.ao.push(mx, SHIP_CABIN_H + 1.6, 0, w2 / 2, 1.0, cz * 0.6);
    cabin(w2 / 2, cz * 0.6, SHIP_CABIN_H + 0.6, SHIP_CABIN_H + 2.6, 1.3, 0.8);
    hipRoof(b, mx, SHIP_CABIN_H + 2.6, 0, w2, cz * 1.2, 1.3, { ...roofExtras(c), color: ARCH.roofTile, overhang: 0.5, ridge: 0.6, upturn: 0.45, ornate: true, rafters: 0.6, rafterColor: ARCH.malachite, fascia: ARCH.lacquerDeep });
    for (const z of [-cz, cz]) lantern(c, cabinX0 - 0.3, SHIP_CABIN_H - 0.5, z, 0.25);
  }
  // mast + battened junk sail
  const mx = -0.1 * sx;
  const mh = 0.55 * sx;
  surf(c, SURF.woodV);
  b.cylAt(mx, 0, 0, 0.28, mh, ARCH.woodDark, 8);
  surf(c, SURF.plain);
  if (v !== 1) {
    const sw = sx * (v === 2 ? 0.22 : 0.34);
    const sh = mh * 0.62;
    const y0 = mh * 0.3;
    // weathered canvas in battened panels, each bellied (lit above, shaded below), the top one in the fleet's colour
    const canvas = v === 2 ? col('#a08a60') : col('#c9b48a');
    // the wind stands in it: every panel bellies between its battens, the leech is scalloped
    const NC = lowBuildDetail() ? 3 : 6;
    const NR = lowBuildDetail() ? 1 : 2;
    const belly = 0.085 * sw;
    const at = (f: number, u: number): THREE.Vector3 => {
      const l = -sw * (0.35 - 0.05 * f);
      const r = sw * (0.65 - 0.1 * f);
      const panel = (f * 7) % 1;
      const pocket = Math.sin(Math.PI * Math.min(1, Math.max(0, panel)));
      const x = l + (r - l) * u;
      return V(mx + x + pocket * 0.1 * (u > 0.5 ? -1 : 1) * Math.abs(2 * u - 1), y0 + f * sh, 0.35 + Math.sin(Math.PI * Math.min(1, u * 1.08)) * belly * (0.65 + 0.35 * Math.sin(Math.PI * f)) + pocket * 0.13 * Math.sin(Math.PI * u));
    };
    const cloth = packSurf(SURF.cloth);
    for (let k = 0; k < 7; k++) {
      const base = k === 6 || k === 0 ? mixCol(paint, canvas, 0.25) : canvas.clone().multiplyScalar(0.92 + 0.16 * wearNoise(k, 1.3, sw));
      for (let j = 0; j < NR; j++)
        for (let i = 0; i < NC; i++) {
          const f0 = (k + j / NR + (j ? 0 : 1e-4)) / 7;
          const f1 = (k + (j + 1) / NR - (j === NR - 1 ? 1e-4 : 0)) / 7;
          const [pa, pb, pc, pd] = [at(f0, i / NC), at(f0, (i + 1) / NC), at(f1, (i + 1) / NC), at(f1, i / NC)];
          // darker under each batten and toward the luff
          const tone = (f: number, u: number): THREE.Color => shade(base, 0.66 + 0.34 * Math.pow((f * 7) % 1, 0.7) - 0.1 * Math.abs(2 * u - 1) + 0.05 * wearNoise(k * 3 + i, 2.1, sx));
          c.cloth.extra = cloth;
          c.cloth.quadC(pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z, pd.x, pd.y, pd.z, tone(f0, i / NC), tone(f0, (i + 1) / NC), tone(f1, (i + 1) / NC), tone(f1, i / NC));
        }
    }
    c.cloth.extra = SURF.plain;
    surf(c, SURF.woodV);
    // the battens bend with it, the yards at head and foot are heavier; lashings hold them to the mast
    for (let k = 0; k <= 7; k++) {
      const f = Math.min(0.9999, Math.max(0.0001, k / 7));
      const r = k === 0 || k === 7 ? 0.075 : 0.038;
      for (let i = 0; i < NC; i++) {
        const p0 = at(f, i / NC);
        const p1 = at(f, (i + 1) / NC);
        b.rod(p0.setZ(p0.z + 0.05), p1.setZ(p1.z + 0.05), r, ARCH.woodDark, 5);
      }
      b.boxAt(mx, y0 + f * sh, 0.2, 0.62, 0.09, 0.42, ARCH.rope);
    }
    surf(c, SURF.plain);
    // sheets from the leech down to the rail
    for (const k of [1, 3, 5]) b.rod(at(k / 7, 1), V(mx + sw * 0.75, SHIP_BULWARK_H, 0.6), 0.016, ARCH.rope, 3);
    // a swallow-tailed pennant streams from the masthead
    const PN = lowBuildDetail() ? 3 : 7;
    const pen = (u: number, edge: number): THREE.Vector3 => V(mx + 0.2 + u * 2.7, mh - 0.42 + edge * (0.34 - 0.12 * u) - 0.16 * u * u, 0.2 * Math.sin(u * 5.2) * u);
    c.cloth.extra = cloth;
    for (let i = 0; i < PN; i++) {
      const u0 = i / PN;
      const u1 = (i + 1) / PN;
      const [p1, p2, p3, p4] = [pen(u0, -1), pen(u1, -1), pen(u1, 1), pen(u0, 1)];
      const m0 = p1.clone().lerp(p4, 0.5);
      const m1 = i === PN - 1 ? m0.clone().lerp(p2, 0.12) : p2.clone().lerp(p3, 0.5);
      const t = shade(col(paint), 0.95 + 0.2 * Math.sin(u0 * 5.2));
      c.cloth.quad(p1, p2, m1, m0, t, true);
      c.cloth.quad(m0, m1, p3, p4, t, true);
    }
    c.cloth.extra = SURF.plain;
  }
}

/** One hull plank section between two frames (upper edge yt, lower edge yb; z signed), top and bottom colours. */
function hullQuad(b: PropCtx['b'], ax: number, ex: number, yta: number, yte: number, zta: number, zte: number, yba: number, ybe: number, zba: number, zbe: number, top: THREE.Color, bot: THREE.Color, sgn: number): void {
  if (sgn > 0) b.quadC(ax, yba, zba, ex, ybe, zbe, ex, yte, zte, ax, yta, zta, bot, bot, top, top);
  else b.quadC(ex, ybe, zbe, ax, yba, zba, ax, yta, zta, ex, yte, zte, bot, bot, top, top);
}

export function buildStatue(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const plinth = 0.22 * sy;
  const stone = jitter(c, p.variant === 2 ? ARCH.bronzeGreen : ARCH.stone, 0.05);
  surf(c, SURF.paving);
  boxWalls(b, -sx / 2, -sz / 2, sx / 2, sz / 2, [-0.3, plinth], shade(ARCH.stoneDark, 0.9), 3, 0.08, ARCH.stone);
  boxMM(b, -sx / 2 - 0.1, plinth - 0.12, -sz / 2 - 0.1, sx / 2 + 0.1, plinth, sz / 2 + 0.1, ARCH.stone);
  surf(c, p.variant === 0 ? SURF.marble : p.variant === 1 ? SURF.stone : SURF.plain);
  const figH = sy - plinth;
  const r = 0.3 * Math.min(sx, sz);
  switch (p.variant) {
    case 1: {
      // 石狮 guardian lion (sitting)
      const s = figH / 1.6;
      b.push(trs(0, plinth, 0, 0, 0, 0, s, s, s));
      b.add(PRIM.sphere(8, 6), trs(0, 0.55, 0.15, 0, 0, 0, 0.42, 0.5, 0.5), stone);
      b.add(PRIM.sphere(8, 6), trs(0, 1.15, -0.1, 0, 0, 0, 0.42, 0.42, 0.4), shade(stone, 1.08));
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        b.add(PRIM.sphere(5, 4), trs(Math.cos(a) * 0.38, 1.15 + Math.sin(a) * 0.38, 0.05, 0, 0, 0, 0.12), shade(stone, 0.92));
      }
      b.add(PRIM.box(), trs(0, 1.05, -0.45, 0, 0, 0, 0.3, 0.2, 0.2), stone);
      for (const sgn of [-1, 1]) b.add(PRIM.box(), trs(sgn * 0.2, 0.3, -0.3, 0, 0, 0, 0.16, 0.6, 0.18), stone);
      b.add(PRIM.sphere(7, 5), trs(0.25, 0.15, -0.55, 0, 0, 0, 0.16), shade(stone, 1.1));
      b.pop();
      break;
    }
    case 2: {
      // bronze 鼎 (rim within the old bowl's outline)
      cauldron(c, 0, plinth, 0, (0.72 * figH) / 1.4, (1.17 * figH) / 1.4);
      break;
    }
    case 3: {
      // 南蛮 totem pole
      const cols = ['#b8322a', '#d9a42c', '#2a2a2a', '#3a7a5a'];
      const n = 4;
      for (let i = 0; i < n; i++) {
        const y = plinth + (i * figH) / n;
        const hh = figH / n;
        b.cylAt(0, y, 0, r * (1 - i * 0.08), hh, cols[i % cols.length], 8);
        b.boxAt(-r * 0.35, y + hh * 0.6, -r * 0.95, r * 0.3, hh * 0.15, 0.08, '#f0e8d0');
        b.boxAt(r * 0.35, y + hh * 0.6, -r * 0.95, r * 0.3, hh * 0.15, 0.08, '#f0e8d0');
        b.boxAt(0, y + hh * 0.25, -r * 0.95, r * 0.8, hh * 0.1, 0.08, '#1a1410');
      }
      for (const sgn of [-1, 1]) b.add(PRIM.box(), trs(sgn * r * 1.4, plinth + figH * 0.8, 0, 0, 0, sgn * 0.3, r * 1.6, 0.2, 0.1), '#d9a42c');
      break;
    }
    default: {
      // stone general: a humanoid figure in stone
      const s = figH / 1.85;
      b.addRaw(stoneGeneral(), trs(0, plinth, 0, 0, 0, 0, s, s, s));
      // a sword planted in front
      b.rod(V(0.15 * s, plinth, -0.45 * s), V(0.15 * s, plinth + 1.1 * s, -0.45 * s), 0.04 * s, '#9d978b', 4);
      break;
    }
  }
}

const stoneGenerals = new Map<boolean, THREE.BufferGeometry>();
/** The tomb guardian, carved once per detail level: the hero model's colours only shade it, one block, mossy at the feet. */
function stoneGeneral(): THREE.BufferGeometry {
  const low = lowBuildDetail();
  const have = stoneGenerals.get(low);
  if (have) return have;
  const { geometry } = buildCharacter({
    skin: '#a8a296',
    face: '#a8a296',
    hair: '#8f8a80',
    primary: '#9d978b',
    secondary: '#8a857a',
    accent: '#b3ada0',
    kingdom: '#9d978b',
    headgear: 'helmet',
    beard: 'long',
    body: 'heavy',
    extras: ['cape', 'shoulderPads'],
    female: false,
  });
  const c = (geometry.getAttribute('color') as THREE.BufferAttribute).array as Float32Array;
  const y = (geometry.getAttribute('position') as THREE.BufferAttribute).array as Float32Array;
  const block = col('#8f8a7c');
  const moss = col('#5c6648');
  for (let i = 0; i < c.length; i += 3) {
    const l = 0.3 * c[i] + 0.59 * c[i + 1] + 0.11 * c[i + 2];
    const m = Math.max(0, 0.45 - y[i + 1] * 0.6);
    const k = 0.35 + 0.95 * Math.min(1, Math.sqrt(l) * 1.2);
    c[i] = (block.r + (moss.r - block.r) * m) * k;
    c[i + 1] = (block.g + (moss.g - block.g) * m) * k;
    c[i + 2] = (block.b + (moss.b - block.b) * m) * k;
  }
  stoneGenerals.set(low, geometry);
  return geometry;
}

export function buildRuin(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sy, sz } = p;
  const stone = jitter(c, ARCH.stone, 0.06);
  surf(c, SURF.brick);
  const jag = (x0: number, x1: number, h: number): void => {
    const n = Math.max(2, Math.round((x1 - x0) / 0.7));
    for (let i = 0; i < n; i++) {
      const xa = x0 + (i * (x1 - x0)) / n;
      const xb = x0 + ((i + 1) * (x1 - x0)) / n;
      const hh = h * (0.75 + c.rand() * 0.25);
      const k = 0.88 + 0.2 * c.rand();
      boxWalls(b, xa, -sz / 2, xb, sz / 2, [-0.4, Math.min(0.6, hh * 0.4), hh], shade(mixCol(stone, '#5c6648', 0.3), k), 9, 0.08, shade(stone, k * 1.08));
      floorFace(b, xa, -sz / 2, xb, sz / 2, hh, shade(mixCol(stone, NATURE.grassLush, 0.25), 1.05), 9);
      if (c.rand() < 0.35) plainBox(c, () => b.boxAt((xa + xb) / 2, hh * c.rand(), -sz / 2 - 0.01, xb - xa, 0.4, 0.02, mixCol(stone, NATURE.grassLush, 0.5)));
    }
  };
  if (p.variant === 2) {
    jag(-sx / 2, -sx / 2 + 0.25 * sx, sy);
    jag(sx / 2 - 0.25 * sx, sx / 2, sy);
  } else {
    const m = p.variant === 1 ? -1 : 1;
    const a0 = m * -0.2 * sx - 0.3 * sx;
    jag(Math.min(a0, a0 + 0.6 * sx), Math.max(a0, a0 + 0.6 * sx), sy);
    const b0 = m * 0.3 * sx - 0.2 * sx;
    jag(Math.min(b0, b0 + 0.4 * sx), Math.max(b0, b0 + 0.4 * sx), 0.5 * sy);
  }
  // rubble
  for (let i = 0; i < 6; i++) {
    const x = (c.rand() - 0.5) * sx * 1.1;
    const z = (c.rand() < 0.5 ? -1 : 1) * (sz / 2 + 0.3 + c.rand() * 0.8);
    const s = 0.2 + c.rand() * 0.35;
    b.add(PRIM.box(), trs(x, s * 0.4, z, c.rand(), c.rand() * 3, c.rand(), s * 1.4, s, s), shade(stone, 0.9 + c.rand() * 0.2));
  }
}

export function buildFarmField(c: PropCtx): void {
  const { p, b } = c;
  const { sx, sz } = p;
  const hx = sx / 2;
  const hz = sz / 2;
  const cells = Math.max(1, Math.round(sx / 2));
  const gy = (x: number, z: number): number => c.groundAt(x, z) + 0.05;
  const rowStep = p.variant === 1 ? 2.2 : 0.9;
  const nRows = Math.max(1, Math.floor(sz / rowStep));
  const soil = mixCol(NATURE.dirt, '#5a4632', 0.4);
  for (let r = 0; r < nRows; r++) {
    const z0 = -hz + r * rowStep;
    const z1 = Math.min(hz, z0 + rowStep);
    for (let i = 0; i < cells; i++) {
      const x0 = -hx + (i * sx) / cells;
      const x1 = -hx + ((i + 1) * sx) / cells;
      if (p.variant === 1) {
        // paddy: water-green square + earth bund
        const water = mixCol('#6f9a86', '#a8c8b0', c.rand() * 0.3);
        face(b, V(x0, gy(x0, z0), z0 + 0.15), V(x1, gy(x1, z0), z0 + 0.15), V(x1, gy(x1, z1), z1), V(x0, gy(x0, z1), z1), water, V(0, 1, 0));
        face(b, V(x0, gy(x0, z0) + 0.12, z0), V(x1, gy(x1, z0) + 0.12, z0), V(x1, gy(x1, z0) + 0.12, z0 + 0.15), V(x0, gy(x0, z0) + 0.12, z0 + 0.15), NATURE.dirt, V(0, 1, 0));
      } else {
        // soil strip + crop ridge (wheat gold / vegetable green)
        const zm = (z0 + z1) / 2;
        face(b, V(x0, gy(x0, z0), z0), V(x1, gy(x1, z0), z0), V(x1, gy(x1, z1), z1), V(x0, gy(x0, z1), z1), soil, V(0, 1, 0));
        const crop = p.variant === 2 ? mixCol('#4f8a34', '#7ab050', c.rand() * 0.5) : mixCol('#c9a444', '#e0c060', c.rand() * 0.5);
        const hgt = p.variant === 2 ? 0.25 : 0.5;
        const w = rowStep * 0.28;
        face(b, V(x0, gy(x0, zm - w), zm - w), V(x1, gy(x1, zm - w), zm - w), V(x1, gy(x1, zm) + hgt, zm), V(x0, gy(x0, zm) + hgt, zm), crop, V(0, 1, -1));
        face(b, V(x0, gy(x0, zm + w), zm + w), V(x1, gy(x1, zm + w), zm + w), V(x1, gy(x1, zm) + hgt, zm), V(x0, gy(x0, zm) + hgt, zm), shade(crop, 0.85), V(0, 1, 1));
      }
    }
  }
}

export function buildStairs(c: PropCtx): void {
  const { p, b } = c;
  const timber = p.variant === 1;
  const steps = stairSteps(p);
  surf(c, timber ? SURF.planks : SURF.paving);
  const hx = p.sx / 2;
  const nose = timber ? col(ARCH.woodDark) : col(ARCH.stoneLight);
  steps.forEach((st, i) => {
    const colr = col(timber ? jitter(c, ARCH.woodLight, 0.08) : jitter(c, ARCH.stone, 0.07));
    const prevTop = i === 0 ? -0.3 : steps[i - 1].top;
    // tread (worn pale in the middle of the flight), riser (dark in the corner under the next nosing), cheeks
    const worn = shade(colr, 1.12);
    for (const [xa, xb, ca, cb] of [
      [-hx, 0, colr, worn],
      [0, hx, worn, colr],
    ] as const)
      b.quadC(xa, st.top, st.z1, xb, st.top, st.z1, xb, st.top, st.z0, xa, st.top, st.z0, ca, cb, cb, ca);
    wallFace(b, -hx, st.z1, hx, st.z1, [prevTop, st.top], shade(colr, 0.7), 9, 0.05, colr);
    const y0 = i === 0 ? -0.3 : 0;
    const lo = shade(colr, 0.8);
    b.quadC(-hx, y0, st.z0, -hx, y0, st.z1, -hx, st.top, st.z1, -hx, st.top, st.z0, lo, lo, colr, colr);
    b.quadC(hx, y0, st.z1, hx, y0, st.z0, hx, st.top, st.z0, hx, st.top, st.z1, lo, lo, colr, colr);
    // nosing line
    strip(b, -hx, st.top - 0.05, hx, st.top + 0.004, st.z1, 0.02, nose, 1);
  });
  const last = steps[steps.length - 1];
  if (last) wallFace(b, hx, last.z0, -hx, last.z0, [-0.3, last.top], timber ? ARCH.wood : ARCH.stone, 3);
  if (timber) {
    for (const sgn of [-1, 1]) {
      b.rod(V((sgn * p.sx) / 2, 0, p.sz / 2), V((sgn * p.sx) / 2, p.sy, -p.sz / 2), 0.08, ARCH.woodDark, 4);
    }
  }
}

export function buildBrazierStand(c: PropCtx): void {
  const { p, b } = c;
  const r = p.sx / 2;
  const h = p.sy;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.3;
    b.rod(V(Math.cos(a) * r * 0.9, 0, Math.sin(a) * r * 0.9), V(Math.cos(a) * r * 0.45, h - 0.25, Math.sin(a) * r * 0.45), 0.05, ARCH.bronze, 4);
  }
  b.add(PRIM.cyl(10, 1.6), trs(0, h - 0.18, 0, 0, 0, 0, r * 0.6, 0.36, r * 0.6), ARCH.bronze);
  b.add(PRIM.torus(0.12, 3, 12), trs(0, h, 0, Math.PI / 2, 0, 0, r * 0.95, r * 0.95, r * 0.95), ARCH.gold);
  c.glow.add(PRIM.sphere(8, 4), trs(0, h - 0.05, 0, 0, 0, 0, r * 0.8, 0.18, r * 0.8), '#ff7a2a');
}

export function buildBannerPole(c: PropCtx): void {
  const { p, b } = c;
  surf(c, SURF.woodV);
  b.cylAt(0, -0.3, 0, 0.09, p.sy + 0.3, ARCH.woodDark, 6);
  surf(c, SURF.plain);
  b.add(PRIM.cone(4), trs(0, p.sy + 0.25, 0, 0, 0, 0, 0.08, 0.5, 0.08), ARCH.gold);
  b.add(PRIM.cyl(5), trs(p.sx / 2, p.sy - 0.1, 0, 0, 0, Math.PI / 2, 0.035, p.sx + 0.2, 0.035), ARCH.woodDark);
  b.add(PRIM.cone(6), trs(0, p.sy - 0.35, 0, Math.PI, 0, 0, 0.16, 0.35, 0.16), '#c8322a'); // red tassel
}

export { pillar, col };
