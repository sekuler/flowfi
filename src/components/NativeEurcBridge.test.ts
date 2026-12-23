// @vitest-environment happy-dom
// EURC, cirBTC and WETH bridge: what is handed to Circle's Bridge Kit, and that a transfer is never sent twice or lost.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, parseAbi, type Hex } from "viem";
import { ATTESTATION, FakeWallet, ME, MESSAGE, NONCE, OTHER, REJECTED, click, close, h32, hasButton, inputValue, json, open, saved, text, type, wait } from "../test/bridgeHarness";

const TRANSMITTER = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64", MANAGER = "0x3333333333333333333333333333333333333333", TOKEN = "0x4444444444444444444444444444444444444444";
const IDS = { EURC: "0x6ca9e29fa53becc29becaf4a90b9ca7a995ad4d2234880da13ca38c657fb241c", cirBTC: "0x3d26699fb5d40190fc3fa0dcbc1cd24e558355043c1997572ff9fd6efbb3fdca", WETH: "0x5c2cf12eccf48ab63313169ce192dc00af7c37a58bbc546ba4becf54df4962ea" };
const k = vi.hoisted(() => ({ params: [] as Record<string, any>[], run: null as null | ((emit: (method: string, h?: string) => void) => Promise<object>), client: null as null | (() => object) }));
vi.mock("viem", async (orig) => ({ ...(await orig<typeof import("viem")>()), createPublicClient: () => k.client!() }));
vi.mock("../kitAdapter", () => ({ createKitAdapter: async (p: unknown) => ({ wallet: p }) }));
vi.mock("@circle-fin/bridge-kit", () => ({ BridgeKit: class {
  cb: (e: object) => void = () => {};
  on(_: string, f: (e: object) => void) { this.cb = f; }
  bridge(p: Record<string, any>) { k.params.push(p); return k.run!((method, h) => this.cb({ method, values: { transactionHash: h } })); }
} }));
import NativeEurcBridge from "./NativeEurcBridge";

const FEE = 10n ** 15n;
let w: { balance: bigint; gas: bigint; quote: "ok" | "down" | "standard only"; message: object | null; used: bigint[]; quotes: { url: string; body: any }[] };
let wallet: FakeWallet;
const mine = () => Object.values(saved()).filter((v) => v.includes(ME));
const pend = (address: string = ME, o: object = {}) => localStorage.setItem(`flowfi-eurc-pending-${address}`, JSON.stringify({ hash: h32("7"), srcIdx: 0, address, amount: "25", token: "eurc", ...o }));

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); wallet = new FakeWallet(); k.params = [];
  w = { balance: 10n ** 21n, gas: 10n ** 18n, quote: "ok", message: null, used: [], quotes: [] };
  k.run = async (emit) => { emit("approve"); emit("transfer", h32("a")); emit("forward", h32("b")); return { state: "success", steps: [] }; };
  k.client = () => ({
    readContract: async ({ functionName, args }: { functionName: string; args: string[] }) => {
      if (functionName === "resolveTokenAddress") return TOKEN; if (functionName === "resolveTokenManager") return MANAGER;
      if (functionName === "balanceOf") return w.balance;
      expect(functionName).toBe("usedNonces"); expect(args[0]).toBe(`0x${NONCE}`); return w.used.length > 1 ? w.used.shift() : w.used[0] ?? 0n;
    },
    getBalance: async () => w.gas,
    waitForTransactionReceipt: async ({ hash }: { hash: Hex }) => ({ status: "success", transactionHash: hash }),
  });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body: string }) => {
    if (url.includes("/quote/cctpx/")) {
      const body = JSON.parse(init!.body); w.quotes.push({ url, body });
      if (w.quote === "down" || (w.quote === "standard only" && body.requests.length > 1)) return json({ error: "no" }, 400);
      return json({ signedQuote: "0x1234", feeTotalAmount: String(FEE) });
    }
    return w.message ? json({ messages: [w.message] }) : json({}, 404);
  }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const screen = (address: string = ME) => open(NativeEurcBridge, { address, provider: wallet as never });

describe("sending", () => {
  it.each([["EURC", "Base", "Base", "0x2105", "12.5", "EURC", 12_500000n, 6], ["EURC", "Ink", "Ink", "0xdef1", "3", "EURC", 3_000000n, 21], ["cirBTC", "Ethereum", "Ethereum", "0x1", "0.01", "cirBTC", 1_000000n, 0], ["WETH", "Ethereum", "Ethereum", "0x1", "0.5", "wETH", 5n * 10n ** 17n, 0]] as const)(
    "%s from %s: the right token, amount and chain, to the user's own wallet", async (sym, chain, kitChain, id, amount, kitToken, raw, domain) => {
      await screen(); await click(sym); await click(chain); await type(amount); await click(`Send ${sym} to Arc`);
      expect(k.params).toHaveLength(1);
      expect(k.params[0]).toMatchObject({ from: { chain: kitChain }, to: { chain: "Arc" }, amount, token: kitToken, config: { transferSpeed: "FAST" } });
      expect(k.params[0].from.adapter.wallet).toBe(wallet); expect(k.params[0].to.adapter.wallet).toBe(wallet); expect(k.params[0].to.recipientAddress).toBeUndefined();
      expect(wallet.chain).toBe(id);
      const q = w.quotes.at(-1)!; expect(q.url).toContain(`/${IDS[sym]}/${domain}/26`); expect(q.body.amount).toBe(String(raw)); expect(q.body.requests.at(-1).params.destinationAddress).toBe(ME);
      expect(text()).toContain(`Your ${sym} is now on Arc.`); expect(saved()).toEqual({});
    });
  it("no fast quote: goes at standard speed", async () => {
    w.quote = "standard only"; await screen(); await type("5"); await click("Send EURC to Arc"); expect(k.params[0].config.transferSpeed).toBe("SLOW");
  });
  it("no quote, or not enough gas for Circle's fee: nothing is sent", async () => {
    w.quote = "down"; await screen(); await type("5"); await click("Send EURC to Arc"); expect(k.params).toEqual([]); expect(wallet.sent).toEqual([]);
    w.quote = "ok"; w.gas = FEE; await screen(); await type("5"); expect(hasButton(/^Send/)).toBe(false); expect(text()).toContain("Not enough ETH for Circle's fee");
    w.gas = 10n ** 18n; await screen(); await type("5"); w.gas = FEE; await click("Send EURC to Arc"); // the gas was spent meanwhile
    expect(k.params).toEqual([]); expect(text()).toContain("Nothing was sent.");
  });
  it("more than the balance, or more decimals than the token has, can't be sent", async () => {
    w.balance = 5_000000n; await screen(); await type("5.1"); expect(hasButton(/^Send/)).toBe(false);
    await type("1.1234567"); expect(hasButton(/^Send/) && inputValue().length > 8).toBe(false);
  });
});

describe("when the answer doesn't come", () => {
  const go = async () => { await screen(); await type("5"); await click("Send EURC to Arc"); };
  it("sent but not delivered yet: saved, and only Resume is offered", async () => {
    k.run = async (emit) => { emit("transfer", h32("a")); return { state: "error", steps: [{ name: "Forward", state: "error" }] }; }; await go();
    expect(mine()[0]).toContain(h32("a")); expect(hasButton(/^Resume/)).toBe(true); expect(hasButton(/^(Send|Try)|again/i)).toBe(false);
  });
  it("the connection breaks: the user checks the wallet first", async () => {
    k.run = async () => { throw new Error("socket hang up"); }; await go(); expect(hasButton(/^I checked my wallet/)).toBe(true); expect(text()).toContain("couldn't confirm");
    k.run = async () => ({ state: "error", steps: [{ name: "Transfer", state: "error", errorMessage: "timeout" }] }); await go(); expect(hasButton(/^I checked my wallet/)).toBe(true);
  });
  it("cancelled in the wallet, or a failed approval: trying again is fine", async () => {
    k.run = async () => { throw REJECTED; }; await go(); expect(text()).toContain("Transaction cancelled."); expect(hasButton(/^Try again/)).toBe(true);
    k.run = async () => ({ state: "error", steps: [{ name: "Approve", state: "error" }] }); await go(); expect(text()).toContain("Nothing was sent."); expect(hasButton(/^Try again/)).toBe(true);
  });
});

describe("one transfer at a time, one record per wallet", () => {
  it("another wallet's unfinished transfer isn't shown, and survives a transfer from this one", async () => {
    k.run = async (emit) => { emit("transfer", h32("9")); return { state: "error", steps: [] }; };
    await screen(OTHER); await type("7"); await click("Send EURC to Arc"); // the other wallet's transfer is still on its way
    k.run = async (emit) => { emit("transfer", h32("a")); return { state: "success", steps: [] }; };
    await screen(ME); expect(hasButton(/^Resume/)).toBe(false); await type("5"); await click("Send EURC to Arc"); expect(text()).toContain("now on Arc");
    await screen(OTHER); expect(hasButton(/^Resume/)).toBe(true); expect(inputValue()).toBe("7");
  });
  it("another tab has an unfinished transfer: nothing is sent and its record stays", async () => {
    await screen(); await type("5"); pend(); const before = saved(); await click("Send EURC to Arc");
    expect(k.params).toEqual([]); expect(text()).toContain("already have an unfinished transfer"); expect(saved()).toEqual(before);
  });
  it("a record saved by the older version still opens", async () => {
    localStorage.setItem("flowfi-eurc-pending", JSON.stringify({ hash: h32("7"), srcIdx: 0, address: ME, amount: "25", token: "eurc" }));
    w.message = { status: "complete", message: MESSAGE }; w.used = [1n]; await screen(); await click("Resume"); expect(text()).toContain("now on Arc"); expect(saved()).toEqual({});
  });
});

describe("finishing an earlier transfer", () => {
  const resume = async () => { pend(); await screen(); await click("Resume"); };
  it("delivered by Circle: done, nothing to sign", async () => {
    w.message = { status: "complete", message: MESSAGE, attestation: ATTESTATION, forwardTxHash: h32("f") }; w.used = [1n]; await resume();
    expect(wallet.sent).toEqual([]); expect(text()).toContain("now on Arc"); expect(saved()).toEqual({});
  });
  it("not delivered after a minute: the user signs exactly Circle's message on Arc", async () => {
    w.message = { status: "complete", message: MESSAGE, attestation: ATTESTATION }; w.used = [...Array(12).fill(0n), 1n]; await resume(); await wait(61_000);
    expect(wallet.sent).toHaveLength(1); expect(wallet.sent[0].chain.toLowerCase()).toBe("0x13b2"); expect(wallet.sent[0].to).toBe(TRANSMITTER);
    expect(decodeFunctionData({ abi: parseAbi(["function receiveMessage(bytes,bytes) returns (bool)"]), data: wallet.sent[0].data }).args).toEqual([MESSAGE, ATTESTATION]);
    expect(text()).toContain("now on Arc"); expect(saved()).toEqual({});
  });
  it("that signature was cancelled in the wallet after sending: the record is kept", async () => {
    w.message = { status: "complete", message: MESSAGE, attestation: ATTESTATION }; w.used = [0n]; await resume(); await wait(61_000);
    expect(wallet.sent).toHaveLength(1); expect(text()).not.toContain("now on Arc"); expect(mine()).toHaveLength(1); expect(hasButton(/^Resume/)).toBe(true);
  });
  it("Circle hasn't confirmed it yet: the record is kept", async () => {
    await resume(); await wait(61_000); expect(wallet.sent).toEqual([]); expect(text()).toContain("still confirming"); expect(mine()).toHaveLength(1); expect(hasButton(/^Resume/)).toBe(true);
  });
});
