/**
 * Keeps browser shortcuts from ending a match.
 *
 * Ctrl is crouch, so walking while crouched is Ctrl+W: close the tab. No page may
 * stop that one, or Ctrl+T and Ctrl+N, except in full screen, where Chrome and Edge
 * hand the keys over on request. Elsewhere the browser at least asks before leaving.
 */

/** Alt+Tab and the Windows key stay the player's. Escape is ours, so it opens the menu; held down, it still leaves full screen. */
const OURS = [
  'Escape', 'ControlLeft', 'ControlRight',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((k) => `Key${k}`),
  ...'0123456789'.split('').map((k) => `Digit${k}`),
];

/** Call from a click, and after asking for the mouse: this uses the click up. */
export function takeKeys(): void {
  const { keyboard } = navigator as Navigator & { keyboard?: { lock?: (codes: string[]) => Promise<void> } };
  const lock = (): void => {
    // Not in Firefox or Safari, nor inside another site's frame.
    void keyboard?.lock?.(OURS).catch(() => undefined);
  };
  if (document.fullscreenElement) {
    lock();
    return;
  }
  void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(lock, () => undefined);
}

/** While a match runs, closing the tab asks first. Returns how to stop that. */
export function askBeforeLeaving(): () => void {
  const ask = (e: BeforeUnloadEvent): void => e.preventDefault();
  window.addEventListener('beforeunload', ask);
  return () => window.removeEventListener('beforeunload', ask);
}
