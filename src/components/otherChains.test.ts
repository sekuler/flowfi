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
