// Keeps a link such as flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC until Home can open it, which may be after
// connecting a wallet. Small on purpose: it is loaded with the first page. What the link says is read in jobLink.ts.

export const JOB_PARAMS = ["do", "amount", "token", "buy", "from", "to", "place"] as const;
const KEY = "flowfi-job-link", MAX = 40; // no value that means something is longer

/** Reads the address the app was opened with, keeps the link and cleans the address bar. True when there was one. */
export function captureJobLink(): boolean {
  if (typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search);
  if (!q.has("do")) return false;
  const kept = new URLSearchParams();
  for (const n of JOB_PARAMS) { const v = q.get(n); if (v) kept.set(n, v.slice(0, MAX)); q.delete(n); }
  const rest = q.toString();
  window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : "") + window.location.hash);
  try { sessionStorage.setItem(KEY, kept.toString()); } catch { return false; }
  return true;
}
export function seeJobLink(): URLSearchParams | null {
  try { const s = sessionStorage.getItem(KEY); return s === null ? null : new URLSearchParams(s); } catch { return null; }
}
/** It is used once: Home drops it as soon as it is on screen. */
export function dropJobLink(): void { try { sessionStorage.removeItem(KEY); } catch { /* ignore */ } }
