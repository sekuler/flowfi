// Background refreshes that only run while someone is looking. A tab left open for hours used to keep asking for balances
// and prices that nobody saw.

export const IDLE_AFTER_MS = 5 * 60_000; // no mouse, touch, scroll or key for this long: the page is just standing open
export const IDLE_EVERY_MS = 5 * 60_000;
const SLACK_MS = 1000; // a timer that fires slightly early must not skip a whole turn
const TOUCH = ["pointermove", "pointerdown", "keydown", "scroll"] as const;

/**
 * Calls `run` every `ms` while the tab is visible and in use, every 5 minutes when nobody has touched it for a while, and
 * never while it is hidden. Coming back refreshes at once if the last run is older than `ms`. The caller does the first
 * run itself. Returns the function that stops it.
 */
export function everyWhileUsed(run: () => void, ms: number): () => void {
  let last = Date.now(), touched = Date.now();
  const go = () => {
    const now = Date.now();
    if (document.hidden || now - last < (now - touched > IDLE_AFTER_MS ? Math.max(ms, IDLE_EVERY_MS) : ms) - SLACK_MS) return;
    last = now;
    run();
  };
  const back = () => { if (!document.hidden) { touched = Date.now(); go(); } };
  const id = setInterval(go, ms);
  document.addEventListener("visibilitychange", back);
  for (const e of TOUCH) window.addEventListener(e, back, { passive: true });
  return () => {
    clearInterval(id);
    document.removeEventListener("visibilitychange", back);
    for (const e of TOUCH) window.removeEventListener(e, back);
  };
}

/** Calls `run` once after `ms`; if the tab is hidden by then, when it is shown again. Returns the function that cancels it. */
export function afterWhileVisible(run: () => void, ms: number): () => void {
  let due = false;
  const go = () => { if (due && !document.hidden) { stop(); run(); } };
  const id = setTimeout(() => { due = true; go(); }, ms);
  document.addEventListener("visibilitychange", go);
  const stop = () => { clearTimeout(id); document.removeEventListener("visibilitychange", go); };
  return stop;
}
