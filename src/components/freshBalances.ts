import { formatUnits } from "viem";
import { ARC_MAINNET_CHAIN_ID } from "../chains";
import { readActivities, touchedLately, type Touched } from "../activity";
import type { FreeToken, OtherChain, OtherChains } from "./otherChains";

// Balances on the other networks come from Zerion, which hears of a transfer later than the user does: for a minute or two
// after a move the old amount came back, and the total counted it twice or not at all. So for a while after every move made
// in FlowFi, the coins it touched are read from the network itself and put in the place of Zerion's figure.
// A read that failed changes nothing. It is never taken for a zero.

const WAIT_MS = 4000;
const PICK_MIN_USD = 0.1, DUST_USD = 0.01; // the same limits as in api/_lib/zerionPositions.js
const NATIVE = "0x0000000000000000000000000000000000000000";

export interface Read { coin: Touched; amount: bigint }
const sameCoin = (a: string | null, b: string | null) => (a && b ? a.toLowerCase() === b.toLowerCase() : a === b);
const priceOf = (t?: FreeToken) => (t && Number(t.amount) > 0 && t.value > 0 ? t.value / Number(t.amount) : null);
const plainItem = (symbol: string) => (i: OtherChain["items"][number]) => i.symbol === symbol && !i.app && i.type === "wallet";

/** Zerion's answer with the amounts that were read put in. What was read stands; everything else stays as it was. */
export function putIn(d: OtherChains, reads: Read[]): OtherChains {
  const chains = d.chains.map((c) => ({ ...c, items: [...c.items], tokens: [...(c.tokens ?? [])] }));
  const all = d.chains.flatMap((c) => c.tokens ?? []);
  let changed = false;
  for (const { coin, amount } of reads) {
    let c = chains.find((x) => x.chainId === coin.chainId);
    const had = c?.tokens.find((t) => sameCoin(t.address, coin.address));
    const exact = formatUnits(amount, coin.decimals);
    if (c && coin.address === null && c.gas !== amount > 0n) { c.gas = amount > 0n; changed = true; }
    if (had && Number(had.amount) === Number(exact)) continue; // Zerion knows already
    const price = priceOf(had) ?? coin.price ?? priceOf(all.find((t) => t.symbol === coin.symbol));
    if (amount > 0n && price === null) continue; // no value to show for it: left to Zerion
    const value = amount > 0n ? Number(exact) * price! : 0;
    if (!c) {
      if (value < DUST_USD) continue;
      c = { chain: String(coin.chainId), chainId: coin.chainId, name: coin.name ?? null, icon: coin.icon ?? null, value: 0, items: [], tokens: [], gas: false };
      chains.push(c);
    }
    changed = true;
    const at = c.items.findIndex(plainItem(had?.symbol ?? coin.symbol));
    const old = had?.value ?? (at >= 0 ? c.items[at].value : 0);
    c.value += value - old;
    if (at >= 0) { const v = c.items[at].value + value - old; if (v >= DUST_USD) c.items[at] = { ...c.items[at], value: v }; else c.items.splice(at, 1); }
    else if (value >= DUST_USD) c.items.push({ symbol: coin.symbol, app: null, type: "wallet", value });
    c.tokens = c.tokens.filter((t) => t !== had);
    if (value >= PICK_MIN_USD) c.tokens.push({ symbol: had?.symbol ?? coin.symbol, address: had ? had.address : coin.address, amount: exact, value, icon: had?.icon ?? null });
    c.items.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
    c.tokens.sort((a, b) => b.value - a.value);
  }
  if (!changed) return d;
  const left = chains.filter((c) => Math.abs(c.value) >= DUST_USD).sort((a, b) => b.value - a.value);
  return { ...d, other: left.reduce((s, c) => s + c.value, 0), chains: left };
}

async function readAll(address: string, coins: Touched[]): Promise<Read[]> {
  const { knownBalances } = await import("./lifiRead"); // only loaded when something has moved
  const perChain = await Promise.all([...new Set(coins.map((c) => c.chainId))].map(async (id) => {
    const here = coins.filter((c) => c.chainId === id);
    // One network that doesn't answer doesn't take the others with it.
    const got = await knownBalances(address, here.map((c) => ({ address: c.address ?? NATIVE, chainId: id, decimals: c.decimals, symbol: c.symbol }))).catch(() => ({}) as Record<string, bigint>);
    return here.flatMap((coin) => { const amount = got[(coin.address ?? NATIVE).toLowerCase()]; return amount === undefined ? [] : [{ coin, amount }]; });
  }));
  return perChain.flat();
}

/** `d`, with what FlowFi moved lately read from the network. Gives `d` back when nothing moved or nothing answers in time. */
export async function freshen(address: string, d: OtherChains, read: typeof readAll = readAll): Promise<OtherChains> {
  const coins = touchedLately(readActivities(address)).filter((c) => c.chainId !== ARC_MAINNET_CHAIN_ID);
  if (!coins.length) return d;
  // The transfer also cost some of the network's own coin.
  for (const id of new Set(coins.map((c) => c.chainId))) {
    const own = d.chains.find((c) => c.chainId === id)?.tokens?.find((t) => t.address === null);
    if (own && !coins.some((c) => c.chainId === id && c.address === null)) coins.push({ chainId: id, address: null, symbol: own.symbol, decimals: 18 });
  }
  let t: ReturnType<typeof setTimeout> | undefined;
  try {
    const reads = await Promise.race([read(address, coins), new Promise<Read[]>((ok) => { t = setTimeout(() => ok([]), WAIT_MS); })]);
    return reads.length ? putIn(d, reads) : d;
  } catch { return d; } finally { clearTimeout(t); }
}
