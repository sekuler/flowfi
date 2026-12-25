import { afterEach, describe, expect, it, vi } from "vitest";
import type { EIP1193Provider } from "viem";
import { amountIn, roomIn, shorten, type Funds } from "./copilotFunds";
import { endTurn, takeTurn, turnFree } from "./copilotTurn";

const usdc = (have: bigint, keep = 0n): Funds => ({ have, keep, decimals: 6, gas: true });

describe("amounts on the Copilot's cards", () => {
  it("cuts and never rounds up: 7.23 USDC, 0.001285 ETH", () => {
    expect(shorten(7_238_999n, "USDC", 6)).toBe(7_230_000n);
    expect(shorten(1_285_999_999_999_999n, "ETH", 18)).toBe(1_285_000_000_000_000n);
    expect(shorten(1_234n, "USDC", 6)).toBe(1_234n); // less than a cent stays as it is
  });
  it("leaves the network fee behind", () => {
    const f = usdc(10_004_321n, 50_000n);
    expect(roomIn(f)).toBe(9_954_321n);
    expect(amountIn({ part: 1 }, f, "USDC")).toBe(9_950_000n);
    expect(amountIn({ part: 0.5 }, f, "USDC")).toBe(5_000_000n);
    expect(roomIn(usdc(40_000n, 50_000n))).toBe(0n);
  });
  it("takes everything out of a vault to the last bit, and an exact amount as it was typed", () => {
    expect(amountIn({ part: 1 }, usdc(60_224_517n), "USDC", true)).toBe(60_224_517n);
    expect(amountIn({ exact: "12.345678" }, usdc(1n), "USDC")).toBe(12_345_678n);
    expect(amountIn({ exact: "12.3456789" }, usdc(1n), "USDC")).toBe("fine");
  });
});

describe("one thing at a time", () => {
  it("keeps other cards out while the wallet is asked", () => {
    expect(turnFree("a")).toBe(true);
    takeTurn("a"); takeTurn("b");
    expect([turnFree("a"), turnFree("b")]).toEqual([true, false]);
    endTurn("b");
    expect(turnFree("b")).toBe(false);
    endTurn("a");
    expect(turnFree("b")).toBe(true);
  });
});

describe("the label of what a card signs", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
  it("goes with that transaction only, whatever page is open", async () => {
    vi.useFakeTimers();
    const posted: { feature?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, o: { body: string }) => { posted.push(JSON.parse(o.body)); return new Response('{"status":"ok"}'); }));
    const { withFeature, withTxTracking } = await import("../txTracking");
    const seen: unknown[] = [];
    const wallet = { request: async (a: { method: string }) => { seen.push(a); return `0x${"a".repeat(64)}`; } } as unknown as EIP1193Provider;
    const page = withTxTracking(wallet), card = withFeature(page, "earn-borrow");
    const tx = { method: "eth_sendTransaction", params: [{ from: `0x${"1".repeat(40)}`, to: `0x${"2".repeat(40)}`, data: "0x", chainId: "0x13b2" }] };
    await card.request({ ...tx } as never);
    await page.request({ ...tx } as never);
    await vi.advanceTimersByTimeAsync(5000);
    expect(posted.map((p) => p.feature).filter(Boolean)).toEqual(["earn-borrow", "other"]);
    expect(Object.keys(seen[0] as object)).toEqual(["method", "params"]); // the wallet gets nothing extra
  });
});
