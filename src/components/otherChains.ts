// What the wallet has on chains other than Arc (tokens and DeFi positions, from Zerion through /api/zerion).
// Arc itself and Circle Gateway are not in here: FlowFi reads those on its own (positions.ts).

export interface OtherItem { symbol: string; app: string | null; type: string | null; value: number }
/** A token lying free in the wallet (not staked or deposited anywhere). address null = the chain's own coin. */
export interface FreeToken { symbol: string; address: string | null; amount: string; value: number; icon: string | null }
export interface OtherChain { chain: string; value: number; items: OtherItem[]; chainId?: number | null; name?: string | null; icon?: string | null; tokens?: FreeToken[]; /** Holds some of the coin the network's fees are paid in. */ gas?: boolean }
export interface OtherChains { other: number; chains: OtherChain[]; /** Set when Zerion didn't answer and this is the last answer it gave: when that was. */ asOf?: number }

const KEEP_MS = 5 * 60_000; // Home and Dashboard share one answer instead of asking twice
const kept = new Map<string, { at: number; value: Promise<OtherChains> }>();

// The last answer is also kept in this browser. When Zerion doesn't answer, it is shown with its time instead of an empty
// map; every transfer screen reads the balance again before anything is signed. After a day it is too old to be useful.
const LAST_KNOWN_MS = 24 * 3600_000;
const AGAIN_MS = 1500;
const lastKey = (address: string) => `flowfi-other-chains-${address}`;
function saveLast(key: string, d: OtherChains) {
  try { localStorage.setItem(lastKey(key), JSON.stringify({ at: Date.now(), other: d.other, chains: d.chains })); } catch { /* storage full or off: only the fallback is lost */ }
}
function readLast(key: string): OtherChains | null {
  try {
    const d = JSON.parse(localStorage.getItem(lastKey(key)) ?? "null") as (Partial<OtherChains> & { at?: number }) | null;
    if (!d || typeof d.at !== "number" || d.at > Date.now() || Date.now() - d.at > LAST_KNOWN_MS) return null;
    return typeof d.other === "number" && Number.isFinite(d.other) && Array.isArray(d.chains) ? { other: d.other, chains: d.chains, asOf: d.at } : null;
  } catch { return null; }
}

// The server keeps an answer for a minute or so. After a transfer, or when the user asks again, that is too old.
const NEW_ENOUGH_S = 10;
async function ask(key: string, again: boolean): Promise<OtherChains> {
  const r = await fetch(`/api/zerion?address=${key}${again ? `&maxage=${NEW_ENOUGH_S}` : ""}`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = (await r.json()) as Partial<OtherChains> | null;
  if (!d || typeof d.other !== "number" || !Number.isFinite(d.other) || !Array.isArray(d.chains)) throw new Error("Unexpected answer");
  return { other: d.other, chains: d.chains };
}

export function loadOtherChains(address: string, again = false): Promise<OtherChains> {
  const key = address.toLowerCase();
  const hit = kept.get(key);
  if (hit && !again && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = (async () => {
    try {
      // Most failures are a single missed beat, so it is asked once more before falling back.
      const d = await ask(key, again).catch(async () => { await new Promise((r) => setTimeout(r, AGAIN_MS)); return ask(key, again); });
      saveLast(key, d);
      return d;
    } catch (e) {
      const last = readLast(key);
      if (!last) throw e;
      return last;
    }
  })();
  kept.set(key, { at: Date.now(), value });
  const forget = () => { if (kept.get(key)?.value === value) kept.delete(key); };
  value.then((d) => { if (d.asOf) forget(); }, forget); // a failure isn't remembered, and neither is an old answer
  return value;
}

const NAMES: Record<string, string> = { "binance-smart-chain": "BNB Chain", xdai: "Gnosis", "zksync-era": "zkSync Era", hyperevm: "HyperEVM", opbnb: "opBNB", world: "World Chain", xdc: "XDC" };
/** Zerion's chain id in words. */
export const otherChainName = (id: string) => NAMES[id] ?? id.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
