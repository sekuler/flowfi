// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadOtherChains, otherChainName } from "./otherChains";

const { summarize } = createRequire(import.meta.url)("../../api/_lib/zerionPositions.js") as { summarize(d: unknown): { other: number; chains: { chain: string; value: number; items: { symbol: string; app: string | null }[] }[] } };
const row = (chain: string, symbol: string, value: number, app: string | null = null, more: object = {}) =>
  ({ attributes: { value, position_type: app ? "deposit" : "wallet", fungible_info: { symbol }, ...(app ? { application_metadata: { name: app } } : {}), ...more }, relationships: { chain: { data: { id: chain } } } });

describe("other chains", () => {
  // FlowFi reads the whole Gateway balance from Circle. Zerion lists the same deposit under its chain.
  it("never counts a Gateway deposit a second time", () => {
    const d = summarize([
      row("ethereum", "USDC", 5, "Circle Gateway"), row("base", "EURC", 1.07, "Circle Gateway"), row("base", "USDC", 0.08, "Circle Gateway"), row("world", "USDC", 3, "Circle Gateway"),
      row("base", "USDC", 7.43), row("ethereum", "USDC", 54.15, "Hotstuff"),
    ]);
    expect(d.other).toBeCloseTo(7.43 + 54.15, 9);
    expect(d.chains.flatMap((c) => c.items.map((i) => i.app))).toEqual(["Hotstuff", null]);
  });
  it("keeps Gateway deposits FlowFi has no screen for", () => {
    expect(summarize([row("polygon", "USDC", 4, "Circle Gateway"), row("arbitrum", "EURC", 2, "Circle Gateway")]).other).toBe(6);
  });
  it("subtracts loans and leaves out Arc, spam and dust", () => {
    const d = summarize([
      row("linea", "WETH", 10, "Mendi"), row("linea", "USDC", 4, "Mendi", { position_type: "loan" }), row("arc", "USDC", 100), row("base", "USDC", 0.001),
      row("base", "SCAM", 9, null, { flags: { is_trash: true } }), row("base", "aUSDC", 9, null, { flags: { displayable: false } }), null, {},
    ]);
    expect(d).toMatchObject({ other: 6, chains: [{ chain: "linea", value: 6 }] });
    expect(summarize(undefined)).toEqual({ other: 0, chains: [] });
  });
});

describe("tokens the map can pick up", () => {
  type Out = { chains: { chain: string; chainId: number | null; gas: boolean; tokens: { symbol: string; address: string | null; amount: string }[]; items: unknown[] }[] };
  const A = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  const free = (symbol: string, value: number, numeric: string, address: string | null, more: object = {}, app: string | null = null) =>
    row("base", symbol, value, app, { quantity: { numeric }, fungible_info: { symbol, flags: { verified: true }, implementations: [{ chain_id: "ethereum", address: "0x1" }, { chain_id: "base", address }] }, ...more });
  const run = (rows: object[], info?: object) => (summarize as unknown as (d: unknown, i?: object) => Out)(rows, info).chains[0];
  it("sends the exact amount and address of what lies free in the wallet", () => {
    const c = run([free("USDC", 40.25, "40.2500", A), free("ETH", 30, "0.02", null)], { base: { chainId: 8453, name: "Base", icon: "javascript:x" } });
    expect(c).toMatchObject({ chain: "base", chainId: 8453, name: "Base", icon: null, gas: true });
    expect(c.tokens.map((t) => [t.symbol, t.address, t.amount])).toEqual([["USDC", A, "40.25"], ["ETH", null, "0.02"]]);
  });
  it("shows small balances, and Robinhood Chain's USDG and NVDA even when Zerion hasn't verified them", () => {
    const at = (symbol: string, value: number, address: string) => { const r = free(symbol, value, "0.002215", address); (r.attributes.fungible_info as { flags?: object }).flags = { verified: false }; return r; };
    const c = run([free("ETH", 0.9, "0.000594", null), at("NVDA", 0.31, "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC"), at("NVDA", 900, "0x7d578ac588917519f339c70bdd991bf3aa9c0620")]);
    expect(c.tokens.map((t) => [t.symbol, t.amount])).toEqual([["ETH", "0.000594"], ["NVDA", "0.002215"]]);
  });
  it("leaves out deposits, unverified tokens, dust and amounts it can't read, but still counts their value", () => {
    const c = run([
      free("USDC", 54, "54", A, {}, "Hotstuff"), free("FAKE", 900, "900", A, { fungible_info: { symbol: "FAKE", flags: {}, implementations: [{ chain_id: "base", address: A }] } }),
      free("USDC", 0.09, "0.09", A), free("USDC", 9, "9e3", A), free("USDC", 9, "9", "0xbad"), row("base", "OLD", 5),
    ]);
    expect(c.tokens).toEqual([]);
    expect(c.items.length).toBe(6);
  });
  it("sees the coin for network fees even when there's almost none, and says when there's none at all", () => {
    expect(run([free("USDC", 5, "5", A), free("ETH", 0.001, "0.0000006", null)])).toMatchObject({ gas: true, chainId: null });
    expect(run([free("USDC", 5, "5", A)]).gas).toBe(false);
  });
});

describe("loading them", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const ok = (other: number) => new Response(JSON.stringify({ other, chains: [] }));
  it("asks once for Home and Dashboard together, and again when told to", async () => {
    const get = vi.spyOn(globalThis, "fetch").mockImplementation(async () => ok(5));
    await Promise.all([loadOtherChains("0xA1"), loadOtherChains("0xa1")]);
    await loadOtherChains("0xa1");
    expect(get).toHaveBeenCalledTimes(1);
    await loadOtherChains("0xa1", true);
    expect(get).toHaveBeenCalledTimes(2);
  });
  it("doesn't remember a failure or accept a strange answer", async () => {
    const get = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("no", { status: 503 })).mockResolvedValueOnce(new Response("{}")).mockResolvedValueOnce(ok(1));
    await expect(loadOtherChains("0xb2")).rejects.toThrow();
    await expect(loadOtherChains("0xb2")).rejects.toThrow();
    await expect(loadOtherChains("0xb2")).resolves.toMatchObject({ other: 1 });
    expect(get).toHaveBeenCalledTimes(3);
  });
});

it("writes chain names the way people know them", () => {
  expect(["base", "binance-smart-chain", "world", "ink"].map(otherChainName)).toEqual(["Base", "BNB Chain", "World Chain", "Ink"]);
});
