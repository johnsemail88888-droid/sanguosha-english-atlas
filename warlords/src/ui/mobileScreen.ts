// A phone match fills the glass: on the first touch in a match the page goes full screen and holds
// landscape, where the browser can (Android). An iPhone's Safari cannot (the page added to the home
// screen opens without the bars). Asked once per match: a player who leaves full screen stays out.

type LockableOrientation = ScreenOrientation & { lock?(o: 'landscape'): Promise<void> };

/** Ask for full screen + landscape on the next touch inside `el`; returns the undo (match over). */
export function fillScreenOnTouch(el: HTMLElement): () => void {
  const root = document.documentElement;
  if (typeof root.requestFullscreen !== 'function') return () => undefined;
  let entered = false;
  const go = (ev: PointerEvent): void => {
    // (touch controls on a desktop: the mouse asks for nothing)
    if (ev.pointerType === 'mouse') return;
    el.removeEventListener('pointerup', go, true);
    if (document.fullscreenElement) return;
    void root
      .requestFullscreen({ navigationUI: 'hide' })
      .then(() => {
        entered = true;
        return (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape');
      })
      .catch(() => undefined);
  };
  // (pointerup: a press alone is no "user activation" on touch)
  el.addEventListener('pointerup', go, true);
  return () => {
    el.removeEventListener('pointerup', go, true);
    if (entered && document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  };
}
