import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { arriveActivity, lastMoveAt, movesLately, noteActivity, readActivities, touchedLately, type Touched } from "../activity";
import { freshen, putIn, type Read } from "./freshBalances";
import type { OtherChains } from "./otherChains";

// 2026-12-28: 50 USDG had arrived on Robinhood Chain, and Home went on showing the 9.86 from before until the page was reloaded.
const ME = "0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da";
const USDG: Touched = { chainId: 4663, address: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168", symbol: "USDG", decimals: 6, price: 1, name: "Robinhood Chain" };
const BASE_USDC: Touched = { chainId: 8453, address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", decimals: 6, price: 1, name: "Base" };
const free = (symbol: string, address: string | null, amount: string, value: number) => ({ symbol, address, amount, value, icon: null });
const item = (symbol: string, value: number, app: string | null = null) => ({ symbol, app, type: app ? "deposit" : "wallet", value });
const before = (): OtherChains => ({
  other: 19.94,
  chains: [
    { chain: "robinhood", chainId: 4663, name: "Robinhood Chain", icon: null, value: 11.15, gas: true, items: [item("USDG", 9.93), item("ETH", 0.91), item("NVDA", 0.31)],
      tokens: [free("USDG", USDG.address!.toLowerCase(), "9.93", 9.93), free("ETH", null, "0.000592", 0.91), free("NVDA", "0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC", "0.002215", 0.31)] },
    { chain: "base", chainId: 8453, name: "Base", icon: null, value: 8.79, gas: true, items: [item("USDC", 4.2), item("ETH", 2.59), item("USDC", 2, "Morpho")], tokens: [free("USDC", BASE_USDC.address, "4.2", 4.2), free("ETH", null, "0.0017", 2.59)] },
  ],
});
const read = (coin: Touched, amount: bigint): Read => ({ coin, amount });
const chain = (d: OtherChains, id: number) => d.chains.find((c) => c.chainId === id);
const sound = (d: OtherChains) => {
  expect(d.other).toBeCloseTo(d.chains.reduce((s, c) => s + c.value, 0), 9);
  for (const c of d.chains) expect(c.items.reduce((s, i) => s + i.value, 0)).toBeCloseTo(c.value, 6);
};

describe("putting in what the network says", () => {
  it("50 USDG arrived on Robinhood Chain", () => {
    const d = putIn(before(), [read(USDG, 59_861_100n)]);
    expect(chain(d, 4663)).toMatchObject({ value: expect.closeTo(61.0811, 4) });
    expect(chain(d, 4663)!.tokens![0]).toMatchObject({ symbol: "USDG", amount: "59.8611" });
    expect(d.other).toBeCloseTo(69.8711, 4);
    sound(d);
  });
  it("sent away from Base: less there, and the deposit in a vault stays", () => {
    const d = putIn(before(), [read(BASE_USDC, 1_200_000n)]);
    expect(chain(d, 8453)!.value).toBeCloseTo(5.79, 6);
    expect(chain(d, 8453)!.items).toContainEqual(item("USDC", 2, "Morpho"));
    sound(d);
  });
  it("everything sent away: the coin is gone, and a network with nothing left too", () => {
    const d = putIn(before(), [read(BASE_USDC, 0n)]);
    expect(chain(d, 8453)!.tokens!.map((t) => t.symbol)).toEqual(["ETH"]);
    const only: OtherChains = { other: 5, chains: [{ chain: "ink", chainId: 57073, value: 5, items: [item("USDC", 5)], tokens: [free("USDC", BASE_USDC.address, "5", 5)] }] };
    expect(putIn(only, [read({ ...BASE_USDC, chainId: 57073 }, 0n)])).toEqual({ other: 0, chains: [] });
    sound(d);
  });
  it("the first coin ever on a network", () => {
    const d = putIn(before(), [read({ ...BASE_USDC, chainId: 10, name: "Optimism", icon: "https://x/op.png" }, 7_000_000n)]);
    expect(chain(d, 10)).toMatchObject({ name: "Optimism", icon: "https://x/op.png", value: 7, tokens: [{ symbol: "USDC", amount: "7" }] });
    sound(d);
  });
  it("Zerion already knows: nothing changes, however often it is put in", () => {
    expect(putIn(before(), [read(USDG, 9_930_000n)])).toEqual(before());
    const once = putIn(before(), [read(USDG, 59_861_100n)]);
    expect(putIn(once, [read(USDG, 59_861_100n)])).toEqual(once);
  });
  it("no price for it: left as it was, never a made-up value", () => {
    expect(putIn(before(), [read({ chainId: 8453, address: "0x1111111111111111111111111111111111111111", symbol: "XYZ", decimals: 18 }, 5n * 10n ** 18n)])).toEqual(before());
  });
  it("the price comes from the same coin elsewhere when it is new there", () => {
    const d = putIn(before(), [read({ chainId: 10, address: null, symbol: "ETH", decimals: 18 }, 10n ** 15n)]);
    expect(chain(d, 10)!.value).toBeCloseTo((0.91 / 0.000592) * 0.001, 6);
  });
});

describe("after a move", () => {
  beforeEach(() => { const m = new Map<string, string>(); vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }); vi.useFakeTimers({ now: 1_000_000 }); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const send = (id: string, touched: Touched[]) => noteActivity(ME, { id, kind: "transfer", title: "50 USDC", symbol: "USDC", from: "Arc", to: "Robinhood Chain", touched });

  it("reads what was touched and the coin the fees were paid in, on that network only", async () => {
    send("0x1", [{ chainId: 5042, address: "0x3600000000000000000000000000000000000000", symbol: "USDC", decimals: 6 }, USDG]);
    const ask = vi.fn(async (_a: string, coins: Touched[]) => coins.map((c) => read(c, c.address ? 59_861_100n : 592_000_000_000_000n)));
    const d = await freshen(ME, before(), ask);
    expect(ask.mock.calls[0][1].map((c) => [c.chainId, c.symbol])).toEqual([[4663, "USDG"], [4663, "ETH"]]);
    expect(chain(d, 4663)!.value).toBeCloseTo(61.0811, 4);
  });
  it("nothing moved lately: the network isn't asked at all", async () => {
    const ask = vi.fn(async () => []);
    const d = before();
    expect(await freshen(ME, d, ask)).toBe(d);
    send("0x1", [USDG]);
    vi.setSystemTime(Date.now() + 16 * 60_000);
    expect(await freshen(ME, d, ask)).toBe(d);
    expect(ask).not.toHaveBeenCalled();
  });
  it("a slow transfer counts from its arrival, not from when it was sent", () => {
    send("0x1", [USDG]);
    vi.setSystemTime(Date.now() + 3 * 3600_000);
    expect(touchedLately(readActivities(ME))).toEqual([]);
    arriveActivity(ME, "0x1");
    expect(touchedLately(readActivities(ME))).toEqual([USDG]);
  });
  it("a network that fails or doesn't answer leaves the known balance, never a zero", async () => {
    send("0x1", [USDG]);
    const d = before();
    expect(await freshen(ME, d, async () => { throw new Error("down"); })).toBe(d);
    expect(await freshen(ME, d, async () => [])).toBe(d);
    let got: unknown = null;
    void freshen(ME, d, () => new Promise(() => {})).then((x) => (got = x));
    await vi.advanceTimersByTimeAsync(4100);
    expect(got).toBe(d);
  });
  it("says that something changed when it is sent and when it arrives", () => {
    const at = () => movesLately(readActivities(ME));
    expect(at()).toBe("");
    send("0x1", [USDG]);
    const sent = at();
    expect(sent).not.toBe("");
    expect(lastMoveAt()).toBe(Date.now());
    arriveActivity(ME, "0x1");
    expect(at()).not.toBe(sent);
  });
  it("ignores a record it can't use", () => {
    send("0x1", [{ chainId: "x", address: "javascript:1", symbol: 5, decimals: -1 } as unknown as Touched, USDG, { ...USDG }]);
    expect(touchedLately(readActivities(ME))).toEqual([USDG]);
  });
});
