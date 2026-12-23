// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AAVE_MAIN_SPOKE, CIRBTC, EURC, MORPHO_BLUE, USDC, VAULTS } from "./morpho";
import { emptyPositions, FOREX_SPOKE, GATEWAY_SOURCES, loadPositions, MORE_TOKENS, loadWalletAmounts, resetPositionsCache, type Reader } from "./positions";
import { partsOf, valueOf } from "./usePortfolio";

// The number people trust most: what FlowFi says they have. A read that fails must never look like money that is gone.
const ME = "0x7fb73fd28af2f41f337c8870b34c6381c6afbe0a" as const;
const PRICES = { btc: 50_000, eur: 1.1, usyc: 1.12, eth: 1500, tokens: { ARGUS: 0.002 } };
const NO_PRICES = { btc: null, eur: null, usyc: null, eth: null, tokens: {} };
type Args = { address: string; functionName: string; args?: readonly unknown[] };
type Answer = (a: Args) => unknown;

/** A chain where this wallet has nothing, except what `over` says. Throwing in `over` makes that read fail. */
function chain(over: Answer = () => undefined): Reader {
  return {
    async readContract(a) {
      const v = over(a as Args);
      if (v !== undefined) return v;
      const spoke = a.address === FOREX_SPOKE ? [USDC, EURC] : [USDC, EURC, CIRBTC, "0x128cC466B61f542da60c70e3aA11c10e19B84EDB"];
      switch (a.functionName) {
        case "getReserveCount": return BigInt(spoke.length);
        case "getReserve": return { underlying: spoke[Number(a.args![0])] };
        case "position": return [0n, 0n, 0n];
        default: return 0n;
      }
    },
  };
}
const gateway = (held: Record<string, { domain: number; balance: string }[]> = {}) => vi.fn(async (_url: unknown, init?: RequestInit) => {
  const { token } = JSON.parse(String(init?.body)) as { token: string };
  return new Response(JSON.stringify({ balances: held[token] ?? [] }));
}) as unknown as typeof fetch;

beforeEach(resetPositionsCache);

describe("what a wallet has on FlowFi", () => {
  it("counts Aave Forex: EURC collateral, and the USDC loan against it", async () => {
    const p = await loadPositions(ME, chain((a) => {
      if (a.address !== FOREX_SPOKE) return undefined;
      if (a.functionName === "getUserSuppliedAssets") return a.args![0] === 1n ? 41_068_748_467n : 0n;
      if (a.functionName === "getUserTotalDebt") return a.args![0] === 0n ? 34_387_662_640n : 0n;
    }), gateway());
    expect(p).toMatchObject({ collEur: 41_068.748467, debtUsd: 34_387.66264, earnUsd: 0, unknown: [] });
    const v = valueOf({ usdc: "2.94", eurc: "0", usyc: "0", cirbtc: "0" }, p, PRICES);
    expect(v.total).toBeCloseTo(2.94 + 41_068.748467 * 1.1 - 34_387.66264, 6);
  });

  it("counts Aave's main market, with cirBTC in its own decimals", async () => {
    const p = await loadPositions(ME, chain((a) => {
      if (a.address !== AAVE_MAIN_SPOKE) return undefined;
      if (a.functionName === "getUserSuppliedAssets") return [500_000_000n, 0n, 116_161_700n][Number(a.args![0])];
      if (a.functionName === "getUserTotalDebt") return a.args![0] === 0n ? 100_000_000n : 0n;
    }), gateway());
    expect(p).toMatchObject({ earnUsd: 500, collBtc: 1.161617, debtUsd: 100 });
  });

  it("follows the token, not its place in Aave's list", async () => {
    const p = await loadPositions(ME, chain((a) => {
      if (a.address !== FOREX_SPOKE) return undefined;
      if (a.functionName === "getReserve") return { underlying: [EURC, USDC][Number(a.args![0])] };
      if (a.functionName === "getUserSuppliedAssets") return a.args![0] === 0n ? 7_000_000n : 0n;
    }), gateway());
    expect(p).toMatchObject({ collEur: 7, earnUsd: 0 });
  });

  it("counts every Gateway token on every chain the Gateway screen supports", async () => {
    const get = gateway({ USDC: [{ domain: 26, balance: "10" }, { domain: 1, balance: "5" }, { domain: 14, balance: "1.5" }], EURC: [{ domain: 6, balance: "4" }], cirBTC: [{ domain: 26, balance: "0.01" }] });
    const p = await loadPositions(ME, chain(), get);
    expect(p.gateway).toEqual({ USDC: 16.5, EURC: 4, cirBTC: 0.01 });

    // Same chains as the screen itself: a chain added there without adding it here would go missing from the total.
    const screen = readFileSync("src/components/GatewayMainnet.tsx", "utf8") as string;
    const onScreen: Record<string, number[]> = { USDC: [], EURC: [], cirBTC: [] };
    for (const m of screen.matchAll(/domain: (\d+), chain: [^\n]*\n\s*tokens: \{([^}]*)\}/g)) for (const t of Object.keys(onScreen)) if (m[2].includes(`${t}:`)) onScreen[t].push(Number(m[1]));
    for (const t of ["USDC", "EURC", "cirBTC"] as const) expect([...GATEWAY_SOURCES[t]].sort()).toEqual(onScreen[t].sort());
    expect(onScreen.USDC.length).toBeGreaterThan(3);
  });

  it("counts the other tokens FlowFi trades on Arc, and names one that has no price", async () => {
    const [weth, argus, af] = MORE_TOKENS;
    const p = await loadPositions(ME, chain((a) => (a.functionName !== "balanceOf" ? undefined : a.address === weth.address ? 10n ** 15n : a.address === argus.address ? 500n * 10n ** 18n : a.address === af.address ? 10n ** 18n : undefined)), gateway());
    expect(p.tokens).toEqual({ WETH: 0.001, ARGUS: 500, AF: 1 });
    const v = valueOf({ usdc: "0", eurc: "0", usyc: "0", cirbtc: "0" }, p, PRICES);
    expect(v.total).toBeCloseTo(1.5 + 1, 9);
    expect(v.unknown).toEqual(["the AF price"]);

    // The same tokens as the Swap page, so nothing bought there goes missing from the total.
    const swap = readFileSync("src/components/BestPriceSwap.tsx", "utf8") as string;
    const onSwap = [...swap.matchAll(/symbol: "([^"]+)", address: "(0x[0-9a-fA-F]{40})", decimals: 18/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(MORE_TOKENS.filter((t) => t.symbol !== "WETH").map((t) => `${t.symbol} ${t.address}`)).toEqual(onSwap);
  });

  it("splits the total into parts that add up to it", async () => {
    const p = { ...emptyPositions(), earnUsd: 122, collEur: 100, debtUsd: 40, gateway: { USDC: 5.97, EURC: 1.01, cirBTC: 0 } };
    const v = valueOf({ usdc: "12.07", eurc: "0.94", usyc: "0", cirbtc: "0" }, p, PRICES);
    const parts = partsOf(v, 80.22);
    expect(parts.map((x) => x.label)).toEqual(["Wallet on Arc", "Earn", "Collateral", "Gateway", "Other chains", "Borrowed"]);
    expect(parts.reduce((t, x) => t + x.value, 0)).toBeCloseTo(v.total + 80.22, 9);
    expect(partsOf(v, null).some((x) => x.key === "other")).toBe(false);
  });

  it("names what it couldn't read, and keeps the rest", async () => {
    const p = await loadPositions(ME, chain((a) => {
      if (a.address === FOREX_SPOKE) throw new Error("no answer");
      if (a.address === VAULTS[0].address) return a.functionName === "balanceOf" ? 5n : 250_000_000n;
      if (a.address === MORPHO_BLUE) throw new Error("no answer");
    }), vi.fn(async () => new Response("nope", { status: 500 })) as unknown as typeof fetch);
    expect(p.earnUsd).toBe(250);
    expect(p.unknown.sort()).toEqual(["Aave Forex", "Gateway", "Morpho loans"]);
  });

  it("asks again after a failed read instead of remembering the failure", async () => {
    let down = true;
    const pc = chain((a) => { if (down && a.functionName === "getReserveCount") throw new Error("no answer"); return undefined; });
    expect((await loadPositions(ME, pc, gateway())).unknown.sort()).toEqual(["Aave", "Aave Forex"]);
    down = false;
    expect((await loadPositions(ME, pc, gateway())).unknown).toEqual([]);
  });

  it("does not add half of a position when the second half can't be read", async () => {
    const p = await loadPositions(ME, chain((a) => {
      if (a.address !== FOREX_SPOKE) return undefined;
      if (a.functionName === "getUserSuppliedAssets") return 9_000_000n;
      if (a.functionName === "getUserTotalDebt") throw new Error("no answer"); // collateral without its loan would read as profit
    }), gateway());
    expect(p).toMatchObject({ collEur: 0, earnUsd: 0, unknown: ["Aave Forex"] });
  });
});

describe("wallet balances", () => {
  it("gives null, not 0, for a balance that didn't come", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const got = await loadWalletAmounts(ME, chain((a) => { if (a.address === EURC) throw new Error("no answer"); return a.address === USDC ? 5n : undefined; }));
    expect(got).toEqual({ usdc: 5n, eurc: null, usyc: 0n, cirbtc: 0n });
  });

  it("says a value is missing when a balance or a price is, and only then", () => {
    const none = emptyPositions();
    expect(valueOf({ usdc: "1", eurc: "0", usyc: "0", cirbtc: "0" }, none, NO_PRICES).unknown).toEqual([]);
    expect(valueOf({ usdc: "1", eurc: "2", usyc: "0", cirbtc: "0" }, none, NO_PRICES)).toMatchObject({ total: 1, unknown: ["the EURC price"] });
    expect(valueOf({ usdc: null, eurc: "0", usyc: "0", cirbtc: "0", failed: true }, none, PRICES).unknown).toEqual(["USDC"]);
    expect(valueOf({ usdc: null, eurc: null, usyc: null, cirbtc: null }, none, PRICES).unknown).toEqual([]); // still loading
  });
});
