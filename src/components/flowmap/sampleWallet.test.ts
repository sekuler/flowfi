import { describe, expect, it } from "vitest";
import { allNetworks, arcTokensOf, placesOf, planFor, type MapToken, type Target } from "./mapModel";
import { SAMPLE, moved, sampleArc, sampleChains, sampleEarn, sampleHoldings, type Sample } from "./sampleWallet";
import { VAULT_ROWS } from "./vaultList";

const places = (s: Sample) => allNetworks(placesOf(sampleChains(s)));
const place = (s: Sample, key: string) => places(s).find((p) => p.key === key)!;
const total = (s: Sample) => sampleArc(s) + sampleEarn(s) + sampleChains(s).other;
const vault = (key: string) => VAULT_ROWS.find((v) => v.key === key)!;
/** The whole move, both halves, the way SampleMap.tsx runs it. */
function run(s: Sample, from: string, symbol: string, amount: string, to: Target): Sample {
  const source = from === "arc" ? "arc" as const : from === "earn" ? { vault: vault("aave-usdc") } : { place: place(s, from) };
  const list: MapToken[] = from === "arc" ? arcTokensOf(sampleHoldings(s)) : from === "earn" ? [{ symbol, amount, value: null, address: null, icon: null }] : place(s, from).tokens;
  const first = planFor(source, { ...list.find((t) => t.symbol === symbol)!, amount }, to);
  const half = moved(s, first, places(s).find((p) => p.key === first.to));
  if (!first.next) return half;
  const second = planFor("arc", { symbol: first.gets, amount: String(first.symbol === first.gets ? amount : 0), value: null, address: null, icon: null }, first.next.to);
  return moved(half, second, places(half).find((p) => p.key === second.to));
}

describe("the sample wallet of the front page", () => {
  it("looks like a real wallet to the map", () => {
    expect(places(SAMPLE).slice(0, 5).map((p) => [p.key, p.value, p.gas])).toEqual([["ethereum", 1575, true], ["base", 1145, true], ["robinhood", 540, true], ["arbitrum", 465, true], ["polygon", 115, true]]);
    expect(place(SAMPLE, "robinhood").tokens.map((t) => t.symbol)).toEqual(["USDG", "NVDA", "ETH"]);
    expect(planFor({ place: place(SAMPLE, "base") }, place(SAMPLE, "base").tokens[0], "arc").alt).toBeDefined(); // known as Circle's own USDC
    expect(total(SAMPLE)).toBe(5645);
  });
  it("moves assets without making or losing any", () => {
    const steps: [string, string, string, Target][] = [
      ["base", "USDC", "250", "arc"], ["base", "ETH", "0.05", "arc"], ["ethereum", "USDC", "100", "cirBTC"], ["base", "USDC", "100", { vault: vault("keyrock") }],
      ["base", "EURC", "50", { vault: vault("steakhouse-eurc") }], ["arc", "USDC", "140", { place: place(SAMPLE, "robinhood"), as: place(SAMPLE, "robinhood").coins.find((c) => c.symbol === "NVDA") }],
      ["arc", "USDC", "20", { place: place(SAMPLE, "linea") }], ["earn", "USDC", "1000", "arc"], ["earn", "USDC", "100", { place: place(SAMPLE, "base") }], ["arc", "EURC", "10", "USDC"],
    ];
    let s = SAMPLE;
    for (const [from, symbol, amount, to] of steps) expect(total(run(SAMPLE, from, symbol, amount, to))).toBeCloseTo(total(SAMPLE), 2);
    s = run(s, "base", "USDC", "250", "arc");
    expect([s.arc.USDC, place(s, "base").tokens[0].amount]).toEqual([890, "600"]);
    s = run(s, "arc", "USDC", "140", { place: place(s, "robinhood"), as: place(s, "robinhood").coins.find((c) => c.symbol === "NVDA") });
    expect(place(s, "robinhood").tokens.find((t) => t.symbol === "NVDA")?.amount).toBe("2.5");
    expect(run(SAMPLE, "arc", "USDC", "20", { place: place(SAMPLE, "linea") }).nets.find((n) => n.key === "linea")?.tokens).toMatchObject([{ symbol: "USDC", amount: 20 }]);
    expect(run(SAMPLE, "base", "EURC", "50", { vault: vault("steakhouse-eurc") }).earn).toEqual({ "aave-usdc": 1000, "steakhouse-eurc": 50 });
    expect(SAMPLE.arc.USDC).toBe(640); // the sample itself is never changed
  });
});
