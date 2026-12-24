// What the wallet has on chains other than Arc (tokens and DeFi positions, from Zerion through /api/zerion).
// Arc itself and Circle Gateway are not in here: FlowFi reads those on its own (positions.ts).

export interface OtherItem { symbol: string; app: string | null; type: string | null; value: number }
/** A token lying free in the wallet (not staked or deposited anywhere). address null = the chain's own coin. */
export interface FreeToken { symbol: string; address: string | null; amount: string; value: number; icon: string | null }
export interface OtherChain { chain: string; value: number; items: OtherItem[]; chainId?: number | null; name?: string | null; icon?: string | null; tokens?: FreeToken[]; /** Holds some of the coin the network's fees are paid in. */ gas?: boolean }
export interface OtherChains { other: number; chains: OtherChain[] }

const KEEP_MS = 5 * 60_000; // Home and Dashboard share one answer instead of asking twice
const kept = new Map<string, { at: number; value: Promise<OtherChains> }>();

export function loadOtherChains(address: string, again = false): Promise<OtherChains> {
  const key = address.toLowerCase();
  const hit = kept.get(key);
  if (hit && !again && Date.now() - hit.at < KEEP_MS) return hit.value;
  const value = (async () => {
    const r = await fetch(`/api/zerion?address=${key}`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = (await r.json()) as Partial<OtherChains> | null;
    if (!d || typeof d.other !== "number" || !Number.isFinite(d.other) || !Array.isArray(d.chains)) throw new Error("Unexpected answer");
    return { other: d.other, chains: d.chains };
  })();
  kept.set(key, { at: Date.now(), value });
  value.catch(() => { if (kept.get(key)?.value === value) kept.delete(key); }); // a failure isn't remembered
  return value;
}

const NAMES: Record<string, string> = { "binance-smart-chain": "BNB Chain", xdai: "Gnosis", "zksync-era": "zkSync Era", hyperevm: "HyperEVM", opbnb: "opBNB", world: "World Chain", xdc: "XDC" };
/** Zerion's chain id in words. */
export const otherChainName = (id: string) => NAMES[id] ?? id.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
