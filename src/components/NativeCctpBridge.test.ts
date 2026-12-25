// @vitest-environment happy-dom
// Native USDC bridge: what is handed to Circle's Bridge Kit, what reaches the wallet on the manual path, and that a
// transfer is never sent twice or lost when the answer doesn't come, the page is closed or the account is switched.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, erc20Abi, parseAbi, type Hex } from "viem";
import { ATTESTATION, FakeWallet, ME, MESSAGE, NONCE, OTHER, REJECTED, bell, button, click, close, h32, hasButton, json, open, saved, text, type, wait } from "../test/bridgeHarness";

const MESSENGER = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d", TRANSMITTER = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64", PLUME_USDC = "0x222365EF19F7947e5484218551B56bb3965Aa7aF";
const ARC = "0x13b2", PLUME = 16, BASE = 4;
const CCTP = parseAbi([
  "function depositForBurn(uint256,uint32,bytes32,address,bytes32,uint256,uint32) returns (uint64)",
  "function depositForBurnWithHook(uint256,uint32,bytes32,address,bytes32,uint256,uint32,bytes)",
  "function receiveMessage(bytes,bytes) returns (bool)",
]);
const k = vi.hoisted(() => ({
  params: [] as Record<string, any>[], run: null as null | ((emit: (e: string, v: object) => void) => Promise<object>),
  client: null as null | ((c: { id: number }) => object),
}));
vi.mock("viem", async (orig) => ({ ...(await orig<typeof import("viem")>()), createPublicClient: ({ chain }: { chain: { id: number } }) => k.client!(chain) }));
vi.mock("../kitAdapter", () => ({ createKitAdapter: async (p: unknown) => ({ wallet: p }) }));
vi.mock("@circle-fin/bridge-kit", () => ({ BridgeKit: class {
  on: Record<string, any> = Object.assign((e: string, f: any) => { (this.on as any)[e] = f; }, {});
  bridge(p: Record<string, any>) { k.params.push(p); return k.run!((e, values) => (this.on as any)[e]?.({ values })); }
} }));
import NativeCctpBridge from "./NativeCctpBridge";
import { arriveActivity } from "../activity";

const FEES = [{ finalityThreshold: 1000, minimumFee: 1, forwardFee: { med: 60000, high: 80000 } }, { finalityThreshold: 2000, minimumFee: 0, forwardFee: { med: 60000, high: 80000 } }];
let w: { balance: bigint; fees: unknown; message: object | null; netDown: number; used: bigint[]; receipt: (h: Hex, o?: (r: object) => void) => object };
let wallet: FakeWallet;
const key = (a: string) => `flowfi-cctp-pending-${a}`;
const pend = (o: object = {}) => localStorage.setItem(key(ME), JSON.stringify({ hash: h32("7"), sourceIdx: BASE, address: ME, amount: "25", forwarded: false, ...o }));

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); wallet = new FakeWallet(); k.params = [];
  w = { balance: 1000_000000n, fees: FEES, message: null, netDown: 0, used: [], receipt: (h) => ({ status: "success", transactionHash: h }) };
  k.run = async (emit) => { emit("approve", { state: "success" }); emit("burn", { state: "success", txHash: h32("a") }); return { state: "success", steps: [{ name: "Burn", state: "success", txHash: h32("a") }, { name: "Mint", state: "success", txHash: h32("b") }] }; };
  k.client = () => ({
    readContract: async ({ functionName, args }: { functionName: string; args: string[] }) => {
      if (functionName === "balanceOf") return w.balance;
      expect(args[0]).toBe(`0x${NONCE}`); return w.used.length > 1 ? w.used.shift() : w.used[0] ?? 0n;
    },
    waitForTransactionReceipt: async ({ hash, onReplaced }: { hash: Hex; onReplaced?: (r: object) => void }) => w.receipt(hash, onReplaced),
  });
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    if (u.includes("/fees/")) { if (w.fees === "down") throw new TypeError("Failed to fetch"); return json(w.fees); }
    if (w.netDown-- > 0) throw new TypeError("Failed to fetch");
    return w.message ? json({ messages: [w.message] }) : json({}, 404);
  }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const screen = (address: string = ME) => open(NativeCctpBridge, { address, provider: wallet as never });
async function review(chain: string, amount: string) {
  await click(/^FROM/); await click(new RegExp(`^${chain}`));
  await type(amount); await click(/^Review/);
}
const send = async (chain: string, amount: string) => { await screen(); await review(chain, amount); await click("Confirm and send"); };

describe("through Circle's Bridge Kit", () => {
  it("sends the typed amount from the picked chain to the user's own address, delivered by Circle", async () => {
    await send("Base", "12.5");
    expect(k.params).toHaveLength(1);
    expect(k.params[0]).toMatchObject({ from: { chain: "Base" }, to: { chain: "Arc", useForwarder: true, recipientAddress: ME }, amount: "12.5", config: { transferSpeed: "FAST" } });
    expect(k.params[0].from.adapter.wallet).toBe(wallet); expect(wallet.chain).toBe("0x2105");
    expect(text()).toContain("Your USDC is now on Arc."); expect(saved()).toEqual({});
  });
  it("without a delivery quote the user's own wallet receives on Arc", async () => {
    w.fees = [{ finalityThreshold: 2000, minimumFee: 0 }];
    await send("Base", "10");
    expect(k.params[0].to.useForwarder).toBeUndefined(); expect(k.params[0].to.adapter.wallet).toBe(wallet); expect(k.params[0].config.transferSpeed).toBe("SLOW");
  });
  it("sent but not delivered yet: saved, and only Resume is offered", async () => {
    k.run = async (emit) => { emit("burn", { state: "success", txHash: h32("a") }); return { state: "error", steps: [{ name: "Burn", state: "success", txHash: h32("a") }, { name: "Mint", state: "error" }] }; };
    await send("Base", "10");
    expect(JSON.parse(saved()[key(ME)])).toMatchObject({ hash: h32("a"), sourceIdx: BASE, amount: "10", address: ME });
    expect(hasButton(/^Resume/)).toBe(true); expect(hasButton(/send|again/i)).toBe(false);
  });
  it("sent, then the connection breaks: still saved, still only Resume", async () => {
    k.run = async (emit) => { emit("burn", { state: "success", txHash: h32("a") }); throw new Error("Failed to fetch"); };
    await send("Base", "10");
    expect(saved()[key(ME)]).toContain(h32("a")); expect(hasButton(/^Resume/)).toBe(true); expect(hasButton(/again/i)).toBe(false);
  });
  it("no answer about the transfer: the user is told to check the wallet first", async () => {
    k.run = async () => { throw new Error("socket hang up"); };
    await send("Base", "10");
    expect(text()).toContain("couldn't confirm whether your transfer went through"); expect(hasButton(/^I checked my wallet/)).toBe(true);
  });
  it("cancelled in the wallet, or a failed approval: nothing was sent, trying again is fine", async () => {
    k.run = async () => { throw REJECTED; };
    await send("Base", "10"); expect(text()).toContain("Transaction cancelled."); expect(hasButton(/^Try again/)).toBe(true);
    k.run = async () => ({ state: "error", steps: [{ name: "Approve", state: "error", errorMessage: "out of gas" }] });
    await send("Base", "10"); expect(text()).toContain("Nothing was burned."); expect(hasButton(/^Try again/)).toBe(true); expect(saved()).toEqual({});
  });
  it("more than the balance, or too little for the fee, can't be sent", async () => {
    await screen(); await type("1001"); expect(hasButton(/^(Review|Confirm)/)).toBe(false);
    await type("0.05"); expect(hasButton(/^(Review|Confirm)/)).toBe(false);
    await type("1.1234567"); expect(hasButton(/^Review/)).toBe(false); // USDC has 6 decimals
  });
});

describe("one transfer at a time, one record per wallet", () => {
  it("another tab has an unfinished transfer: nothing is sent and its record stays", async () => {
    await screen(); await review("Base", "10"); pend(); const before = saved();
    await click("Confirm and send");
    expect(k.params).toEqual([]); expect(text()).toContain("already have an unfinished transfer"); expect(saved()).toEqual(before);
  });
  it("another wallet's unfinished transfer isn't shown, and survives a transfer from this one", async () => {
    localStorage.setItem(key(OTHER), JSON.stringify({ hash: h32("9"), sourceIdx: BASE, address: OTHER, amount: "5" })); const before = saved();
    await send("Base", "10");
    expect(k.params).toHaveLength(1); expect(saved()).toEqual(before);
  });
});

describe("finishing an earlier transfer", () => {
  const resume = async (o: object = {}) => { pend(o); await screen(); await click(/^Resume/); };
  it("already delivered by Circle: done, nothing to sign", async () => {
    w.message = { forwardTxHash: h32("f") }; await resume({ forwarded: true });
    expect(wallet.sent).toEqual([]); expect(text()).toContain("Your USDC is now on Arc."); expect(saved()).toEqual({});
  });
  it("not delivered: the user signs exactly Circle's message on Arc, and it counts once the chain says so", async () => {
    w.message = { status: "complete", message: MESSAGE, attestation: ATTESTATION }; w.used = [0n, 1n]; await resume();
    expect(wallet.sent).toHaveLength(1); const [tx] = wallet.sent;
    expect(tx.chain.toLowerCase()).toBe(ARC); expect(tx.to).toBe(TRANSMITTER); expect(decodeFunctionData({ abi: CCTP, data: tx.data })).toEqual({ functionName: "receiveMessage", args: [MESSAGE, ATTESTATION] });
    expect(text()).toContain("Your USDC is now on Arc."); expect(saved()).toEqual({});
  });
  it("already received on Arc: no second transaction", async () => {
    w.message = { status: "complete", message: MESSAGE, attestation: ATTESTATION }; w.used = [1n]; await resume();
    expect(wallet.sent).toEqual([]); expect(saved()).toEqual({});
  });
  it("the wallet's transaction went through but the message is still open: the record is kept", async () => {
    w.message = { status: "complete", message: MESSAGE, attestation: ATTESTATION }; w.used = [0n]; await resume();
    expect(text()).toContain("couldn't confirm the mint"); expect(saved()[key(ME)]).toBeTruthy(); expect(hasButton(/^Resume/)).toBe(true);
  });
  it("connection errors while waiting are survived", async () => {
    w.message = { status: "complete", message: MESSAGE, attestation: ATTESTATION }; w.used = [1n]; w.netDown = 3; await resume(); await wait(20_000);
    expect(text()).toContain("Your USDC is now on Arc.");
  });
});

describe("the manual path (chains the kit doesn't cover, here Plume)", () => {
  const burn = () => decodeFunctionData({ abi: CCTP, data: wallet.sent[1].data });
  const fees = (n: number) => { w.fees = FEES.slice(n); };
  it("exact approval to Circle, then a burn only the user can receive, with the fee capped", async () => {
    w.message = { forwardTxHash: h32("f") };
    await send("Plume", "100");
    const [a] = wallet.sent; expect(a.to).toBe(PLUME_USDC); expect(decodeFunctionData({ abi: erc20Abi, data: a.data }).args).toEqual([MESSENGER, 100_000000n]);
    expect(wallet.sent).toHaveLength(2); expect(wallet.sent[1].to).toBe(MESSENGER);
    const { functionName, args } = burn(); expect(functionName).toBe("depositForBurnWithHook");
    expect(args).toEqual([100_000000n, 26, `0x${"0".repeat(24)}${ME.slice(2)}`, PLUME_USDC, h32("0"), 92000n, 1000, "0x636374702d666f72776172640000000000000000000000000000000000000000"]);
    expect(text()).toContain("Your USDC is now on Arc.");
  });
  it("the delivery quote is gone when it's time to send: nothing is signed", async () => {
    await screen(); await review("Plume", "100"); w.fees = "down"; await click("Confirm and send");
    expect(wallet.sent).toEqual([]); expect(text()).toContain("nothing was sent");
  });
  it("sped up in the wallet: Circle is asked for the transaction that really landed", async () => {
    fees(0); w.receipt = (h, on) => { if (h === h32("2")) { on?.({ reason: "repriced" }); return { status: "success", transactionHash: h32("d") }; } return { status: "success", transactionHash: h }; };
    await send("Plume", "100");
    expect(JSON.parse(saved()[key(ME)]).hash).toBe(h32("d")); expect(JSON.parse(saved()[key(ME)]).sourceIdx).toBe(PLUME);
  });
  it.each(["cancelled", "replaced"])("%s in the wallet: nothing was sent, and nothing is left to resume", async (reason) => {
    w.receipt = (h, on) => { if (h === h32("2")) { on?.({ reason }); return { status: "success", transactionHash: h32("d") }; } return { status: "success", transactionHash: h }; };
    await send("Plume", "100");
    expect(text()).toContain("Transaction cancelled."); expect(saved()).toEqual({}); expect(hasButton(/^Resume/)).toBe(false);
  });
  it("a reverted burn leaves nothing to resume", async () => {
    w.receipt = (h) => ({ status: h === h32("2") ? "reverted" : "success", transactionHash: h });
    await send("Plume", "100"); expect(text()).toContain("No USDC was burned."); expect(saved()).toEqual({}); expect(button(/^Try again/)).toBeTruthy();
  });
});

describe("behind the bell", () => {
  it("lists the transfer the moment it is sent, and says when it arrived", async () => {
    let during: unknown; const run = k.run!;
    k.run = async (emit) => { const r = await run(emit); during = bell(); return r; };
    await send("Base", "12.5");
    expect(during).toMatchObject([{ id: h32("a"), title: "12.5 USDC", from: "Base", to: "Arc", stage: "sent", src: `https://basescan.org/tx/${h32("a")}`, follow: { by: "circle", domain: 6, tx: h32("a") }, open: { tab: "mainnetbridge", part: "cctp" } }]);
    expect((during as { follow: object }[])[0].follow).not.toHaveProperty("sign");
    expect(bell()).toMatchObject([{ id: h32("a"), stage: "arrived" }]);
  });
  it("knows when the last signature is the user's own", async () => {
    w.fees = [{ finalityThreshold: 2000, minimumFee: 0 }];
    await send("Base", "10"); expect(bell()[0].follow).toMatchObject({ by: "circle", sign: true });
  });
  it("an unfinished transfer from before is listed too, and Dismiss takes it off", async () => {
    pend({ forwarded: true }); await screen(); expect(bell()).toMatchObject([{ id: h32("7"), title: "25 USDC", stage: "sent" }]);
    await click(/^Already finished/); expect(bell()).toEqual([]); expect(saved()).toEqual({});
  });
  it("sped up: one line, under the hash that landed. Cancelled or reverted: none", async () => {
    w.receipt = (h, on) => { if (h === h32("2")) { on?.({ reason: "repriced" }); return { status: "success", transactionHash: h32("d") }; } return { status: "success", transactionHash: h }; };
    await send("Plume", "100"); expect(bell().map((a) => a.id)).toEqual([h32("d")]);
    await close(); localStorage.clear(); wallet = new FakeWallet();
    w.receipt = (h) => ({ status: h === h32("2") ? "reverted" : "success", transactionHash: h });
    await send("Plume", "100"); expect(bell()).toEqual([]);
  });
  it("the bell sees it arrive while the page says unfinished: the page is done and its record gone", async () => {
    pend({ forwarded: true }); await screen(); expect(hasButton(/^Resume/)).toBe(true);
    arriveActivity(ME, h32("7")); await wait(0);
    expect(text()).toContain("Your USDC is now on Arc."); expect(saved()).toEqual({}); expect(wallet.sent).toEqual([]);
  });
  it("arrived while the page was closed: it opens empty, ready for the next one", async () => {
    pend({ forwarded: true }); await screen(); await close(); arriveActivity(ME, h32("7"));
    await screen(); expect(saved()).toEqual({}); expect(text()).not.toContain("unfinished"); await type("5"); expect(hasButton(/^Review/)).toBe(true);
  });
});
