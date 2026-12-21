// HUD one-shot animations (Web Animations API). The reduced-motion media query in styles/base.ts
// only reaches CSS animations: here the system setting keeps every fade and drops the movement.
const canAnimate = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';

let query: MediaQueryList | null | undefined;

/** The system asks for reduced motion (false where it cannot be asked). */
export function reducedMotion(): boolean {
  if (query === undefined) query = typeof globalThis.matchMedia === 'function' ? globalThis.matchMedia('(prefers-reduced-motion: reduce)') : null;
  return query?.matches ?? false;
}

/** The same fade without the scaling / sliding: every frame holds the middle frame's transform (where the element rests). */
export function calmFrames(frames: readonly Keyframe[]): Keyframe[] {
  const rest = frames[Math.floor(frames.length / 2)]?.transform;
  return frames.map((f) => (f.transform === undefined || rest === undefined ? { ...f } : { ...f, transform: rest }));
}

export function play(el: Element, frames: Keyframe[], opts: KeyframeAnimationOptions): void {
  if (canAnimate) el.animate(reducedMotion() ? calmFrames(frames) : frames, opts);
}
