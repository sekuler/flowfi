import { SOURCE_CHAINS } from "../cctpSourceChains";
import { VAULTS } from "../morpho";
import type { Holding } from "../usePortfolio";
import type { OtherChains } from "../otherChains";
import { RH_COINS, type Place, type Plan } from "./mapModel";

// The made-up wallet of the map on the front page (SampleMap.tsx). Moves only change these numbers.

interface SampleToken { symbol: string; address: string | null; amount: number }
interface SampleNet { key: string; chainId: number; name: string; tokens: SampleToken[] }
export interface Sample { nets: SampleNet[]; arc: Record<string, number>; earn: Record<string, number> }

// Round prices, only so that the sample adds up. Coins that aren't in here count as a dollar.
const PRICE: Record<string, number> = { ETH: 1500, EURC: 1.1, cirBTC: 48_000, NVDA: 140 };
export const samplePrice = (symbol: string) => PRICE[symbol] ?? 1;

const net = (key: string, tokens: [string, number, string?][]): SampleNet => {
  const s = SOURCE_CHAINS.find((c) => c.key === key)!;
  return { key, chainId: s.chain.id, name: s.name, tokens: tokens.map(([symbol, amount, address]) => ({ symbol, amount, address: symbol === "USDC" ? s.usdc : address ?? null })) };
};
const rh = (symbol: string, amount: number): SampleToken => ({ symbol, amount, address: RH_COINS.find((c) => c.symbol === symbol)!.address });

export const SAMPLE: Sample = {
  nets: [
    net("ethereum", [["USDC", 1200], ["ETH", 0.25]]),
    net("base", [["USDC", 850], ["EURC", 200, "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42"], ["ETH", 0.05]]),
    { key: "robinhood", chainId: 4663, name: "Robinhood Chain", tokens: [rh("USDG", 300), rh("NVDA", 1.5), rh("ETH", 0.02)] },
    net("arbitrum", [["USDC", 420], ["ETH", 0.03]]),
    net("polygon", [["USDC", 95], ["POL", 20]]),
  ],
  arc: { USDC: 640, EURC: 150 },
  earn: { "aave-usdc": 1000 },
};

const round = (n: number) => Math.round(n * 1e8) / 1e8;
const worth = (symbol: string, n: number) => round(n * samplePrice(symbol));
const sum = (n: number[]) => round(n.reduce((a, b) => a + b, 0));

/** The sample in the shape the map gets a real wallet in. */
export const sampleChains = (s: Sample): OtherChains => ({
  other: sum(s.nets.flatMap((n) => n.tokens.map((t) => worth(t.symbol, t.amount)))),
  chains: s.nets.map((n) => ({
    chain: n.key, chainId: n.chainId, name: n.name, icon: null, items: [], gas: n.tokens.some((t) => !t.address),
    value: sum(n.tokens.map((t) => worth(t.symbol, t.amount))),
    tokens: n.tokens.filter((t) => worth(t.symbol, t.amount) >= 0.1).map((t) => ({ ...t, amount: String(t.amount), value: worth(t.symbol, t.amount), icon: null })),
  })),
});
export const sampleHoldings = (s: Sample): Holding[] => [
  ...Object.entries(s.arc).map(([label, n]) => ({ label, n, amount: String(n), value: worth(label, n), color: "" })),
  ...(sampleEarn(s) > 0 ? [{ label: "USDC", note: "In Earn", n: sampleEarn(s), amount: String(sampleEarn(s)), value: sampleEarn(s), color: "" }] : []),
];
export const sampleArc = (s: Sample) => sum(Object.entries(s.arc).map(([k, n]) => worth(k, n)));
/** In dollars: the vaults take USDC or EURC. */
export const sampleEarn = (s: Sample) => sum(Object.entries(s.earn).map(([k, n]) => worth(VAULTS.find((v) => v.key === k)!.asset, n)));

/** What arrives, at the sample's own prices. */
export const sampleGets = (plan: Pick<Plan, "symbol" | "amount" | "gets">) => round((Number(plan.amount) * samplePrice(plan.symbol)) / samplePrice(plan.gets));

/** The sample after a move (only the first half of one that takes two steps). `place`: the network it goes to. */
export function moved(s: Sample, plan: Plan, place?: Place): Sample {
  const amount = Number(plan.amount), got = sampleGets(plan);
  const out: Sample = { nets: s.nets.map((n) => ({ ...n, tokens: n.tokens.map((t) => ({ ...t })) })), arc: { ...s.arc }, earn: { ...s.earn } };
  const add = (list: Record<string, number>, key: string, n: number) => { list[key] = Math.max(0, round((list[key] ?? 0) + n)); };

  if (plan.from === "arc") add(out.arc, plan.symbol, -amount);
  else if (plan.from === "earn") add(out.earn, plan.vault!.key, -amount);
  else {
    const t = out.nets.find((n) => n.key === plan.from)?.tokens.find((x) => x.symbol === plan.symbol);
    if (t) t.amount = Math.max(0, round(t.amount - amount));
  }

  if (!plan.next && plan.to === "earn") add(out.earn, plan.vault!.key, got);
  else if (!plan.next && place) {
    let n = out.nets.find((x) => x.key === place.key);
    if (!n) { n = { key: place.key, chainId: place.chainId, name: place.name, tokens: [] }; out.nets.push(n); }
    const t = n.tokens.find((x) => x.symbol === plan.gets);
    if (t) t.amount = round(t.amount + got);
    else n.tokens.push({ symbol: plan.gets, amount: got, address: plan.gets === place.gasCoin ? null : (place.coins.find((c) => c.symbol === plan.gets) ?? place.dollar)?.address ?? null });
  } else add(out.arc, plan.gets, got);
  return out;
}
