// The touch buttons' own line icons (24 × 24, drawn for this game — no other game's artwork).
// Plain strokes in the button's colour, so they stay readable at 20 px over a bright map.

export type TouchIcon = 'fire' | 'ads' | 'jump' | 'dodge' | 'reload' | 'eye' | 'view' | 'run' | 'cancel' | 'use' | 'blade';

const PATHS: Readonly<Record<TouchIcon, string>> = {
  // three rounds side by side
  fire: '<path d="M5 20v-8c0-2.4 1-4.2 2-5.6 1 1.4 2 3.2 2 5.6v8z"/><path d="M10 20v-10.5c0-2.8 1-4.8 2-6.5 1 1.7 2 3.7 2 6.5v10.5z"/><path d="M15 20v-8c0-2.4 1-4.2 2-5.6 1 1.4 2 3.2 2 5.6v8z"/><path d="M5 17h4M10 17h4M15 17h4"/>',
  // a ring sight: four posts and the dot
  ads: '<circle cx="12" cy="12" r="7.5"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/><circle cx="12" cy="12" r="0.9" fill="currentColor"/>',
  // off the ground
  jump: '<path d="M12 17V4M6.5 9.5 12 4l5.5 5.5"/><path d="M5 21h14"/>',
  // a roll: the turn and where it ends
  dodge: '<path d="M4 13a7 7 0 1 1 3.2 5.9"/><path d="M11 20.5 7 19l1.5-4"/><path d="M12 10.5v3l2 1.5"/>',
  // a magazine going in
  reload: '<path d="M8 11h7l1.5 10h-7z"/><path d="M9.3 15h6.3M9.9 18h6.3"/><path d="M11.5 8V2.5M8.5 5.2l3-2.9 3 2.9"/>',
  eye: '<path d="M2 12c2.7-4.3 6-6.5 10-6.5s7.3 2.2 10 6.5c-2.7 4.3-6 6.5-10 6.5S4.7 16.3 2 12z"/><circle cx="12" cy="12" r="3.2"/>',
  // one figure near, one far
  view: '<circle cx="8.5" cy="7" r="3"/><path d="M3 20c0-4.5 2.2-7 5.5-7s5.5 2.5 5.5 7"/><path d="M17 5.5v8M14.5 11l2.5 2.5 2.5-2.5"/>',
  // chevrons: keep running
  run: '<path d="M6 13l6-6 6 6M6 19l6-6 6 6"/>',
  cancel: '<path d="M6 6l12 12M18 6 6 18"/>',
  // one stroke, and the edge that made it
  blade: '<path d="M4 19C11 18 17 12 20 4c1 8-4 15-16 15z"/><path d="M3.5 14.5 8 21"/>',
  // an open palm over a card
  use: '<path d="M7 12V6.5a1.5 1.5 0 0 1 3 0V11 4.5a1.5 1.5 0 0 1 3 0V11 5.5a1.5 1.5 0 0 1 3 0V13c0 4.5-1.8 7.5-5 7.5-2.7 0-4-1.6-5.2-4L4.3 13.5a1.4 1.4 0 0 1 2.3-1.6z"/>',
};

export function touchIcon(name: TouchIcon): SVGSVGElement {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'ti');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = PATHS[name];
  return s;
}
