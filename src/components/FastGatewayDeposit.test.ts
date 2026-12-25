// @vitest-environment happy-dom
// USDC from another chain into the Gateway balance on Arc: the one transaction the user signs (only Circle's contracts, the
// balance only for the user), its fee before it, the slow way when Circle gives no quote, and that a deposit is never sent
// twice or lost.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, parseAbi, parseAbiParameters, slice, size, type Hex } from "viem";
import { bell, ATTESTATION, FakeWallet, ME, MESSAGE, REJECTED, button, click, close, h32, hasButton, inputValue, json, open, saved, text, type, wait } from "../test/bridgeHarness";

const MESSENGER = "0x71f54F818671cD0D7ea140Da213e5C8b5C92a408", EXECUTOR = "0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7", HANDLER = "0x16529813203f77E036576666336554a1210dce4D", GATEWAY = "0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE";
const USDC: Record<number, string> = { 8453: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 1: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 42161: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", 480: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1" };
const ARC_USDC = "0x3600000000000000000000000000000000000000", DOMAIN: Record<string, number> = { "0": 1, "3": 42161, "6": 8453, "14": 480 };
const pad32 = (a: string) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
const TM = parseAbi(["function depositForBurnWithHookAndFees(uint256,uint32,bytes32,address,bytes32,bytes,(bytes signedQuote,address refundAddress)) payable", "function execute(bytes,bytes)"]);
const EV = parseAbi(["event Executed(bytes4 indexed transport,uint8 version,address indexed handler,address indexed token,uint256 amount,bytes32 nonce)"]);
const k = vi.hoisted(() => ({ client: null as null | ((id: number) => object), deposits: [] as Record<string, any>[] }));
vi.mock("viem", async (orig) => ({ ...(await orig<typeof import("viem")>()), createPublicClient: ({ chain }: { chain: { id: number } }) => new Proxy({}, { get: (_, p) => (k.client!(chain.id) as Record<PropertyKey, unknown>)[p] }) }));
vi.mock("../kitAdapter", () => ({ createKitAdapter: async (p: unknown) => ({ wallet: p }) }));
vi.mock("@circle-fin/unified-balance-kit", () => ({ UnifiedBalanceKit: class { async deposit(p: Record<string, any>) { k.deposits.push(p); return {}; } } }));
import GatewayMainnet from "./GatewayMainnet";

let w: { balance: bigint; allowance: bigint | null; approved: bigint; accepts: boolean; fee: bigint[]; chainFee: bigint | null; status: number; quotes: any[]; ttl: number; message: object | null; netDown: number; executed: boolean; simulate: Error | null; receipt: (h: Hex, o?: (r: object) => void) => object };
let wallet: FakeWallet; let mine: (chain: number) => string | undefined; // the code at the user's own address
const key = `flowfi-xgateway-${ME}`;
const log = () => ({ address: EXECUTOR, topics: encodeEventTopics({ abi: EV, eventName: "Executed", args: { transport: "0x00000001", handler: HANDLER, token: ARC_USDC } }), data: encodeAbiParameters(parseAbiParameters("uint8,uint256,bytes32"), [1, 1n, h32("1")]) });
const delivered = { status: "complete", forwardState: "COMPLETE", forwardTxHash: h32("f") };
const feeNow = () => w.fee[Math.min(w.quotes.length, w.fee.length) - 1];

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); wallet = new FakeWallet(); k.deposits = []; mine = () => undefined;
  w = { balance: 500_000000n, allowance: null, approved: 0n, accepts: true, fee: [30000n], chainFee: null, status: 200, quotes: [], ttl: 120, message: delivered, netDown: 0, executed: true, simulate: null, receipt: (h) => ({ status: "success", transactionHash: h }) };
  k.client = (id) => ({
    readContract: async ({ functionName, address }: { functionName: string; address: string }) => {
      if (functionName === "getFee") { expect(address).toBe(MESSENGER); return [w.chainFee ?? feeNow(), USDC[id]]; }
      if (functionName === "allowance") { const tx = wallet.sent.filter((t) => t.data.startsWith("0x095ea7b3")).at(-1); return w.allowance ?? (tx ? (decodeFunctionData({ abi: erc20Abi, data: tx.data }).args as [string, bigint])[1] : 0n); }
      return functionName === "usedNonces" ? 0n : w.balance;
    },
    getCode: async ({ address }: { address: string }) => (address === ME ? mine(id) : "0x60"),
    call: async (a: { account: string; to: string }) => { expect([id, a.account, a.to]).toEqual([5042, EXECUTOR, HANDLER]); if (!w.accepts) throw new Error("reverted"); return {}; },
    simulateContract: async (r: object) => { if (w.simulate) throw w.simulate; return { request: r }; },
    waitForTransactionReceipt: async ({ hash, onReplaced }: { hash: Hex; onReplaced?: (r: object) => void }) => ({ logs: w.executed ? [log()] : [], ...w.receipt(hash, onReplaced) }),
    getTransactionReceipt: async () => ({ status: "success", logs: w.executed ? [log()] : [] }),
  });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: { body: string }) => {
    if (u.endsWith("/v1/balances")) return json({ balances: [{ domain: 26, balance: "100" }] });
    const q = /\/quote\/burn\/usdc\/(\d+)\/26$/.exec(u);
    if (q) { if (w.status !== 200) return json({ error: "SERVICE_NOT_ENABLED" }, w.status); const b = JSON.parse(init!.body); w.quotes.push(b); return json({ burnAmount: b.amount, feeToken: USDC[DOMAIN[q[1]]], signedQuote: `0x12${w.quotes.length.toString(16).padStart(2, "0")}`, feeTotalAmount: String(feeNow()), expiry: { mode: "TIMESTAMP", expiresAt: Math.floor(Date.now() / 1000) + w.ttl } }); }
    if (w.netDown-- > 0) throw new TypeError("Failed to fetch");
    return json({ messages: w.message ? [w.message] : [] });
  }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const screen = () => open(GatewayMainnet, { browserAddress: ME, provider: wallet as never });
const ARC = /^Arc.*Under a minute/, stay = (n: string) => new RegExp(`^${n}.*About 20 min`);
const from = async (n = "Base") => { await screen(); await click(new RegExp(`^${n}`)); await click(ARC); }; // the user picks Arc: it is never picked for them
const go = async (amount = "100") => { await from(); await type(amount); await click(`Deposit ${amount} USDC`); };
const pend = (src = "base") => localStorage.setItem(key, JSON.stringify({ src, burnTx: h32("7"), amount: "25" }));
const burn = (i = -1) => decodeFunctionData({ abi: TM, data: wallet.sent.at(i)!.data }).args as unknown as [bigint, number, string, string, string, Hex, { signedQuote: string; refundAddress: string }];

describe("the transaction the user signs", () => {
  it.each([["Base", 8453, "0x2105"], ["Ethereum", 1, "0x1"], ["Arbitrum", 42161, "0xa4b1"], ["World Chain", 480, "0x1e0"]])("%s: an exact approval to Circle, then one burn that can only end in the user's own Gateway balance", async (name, id, chain) => {
    await from(name); await type("100"); expect(text()).toContain("0.03 USDC"); await click("Deposit 100 USDC");
    expect(wallet.sent.map((t) => [t.to, t.chain])).toEqual([[USDC[id], chain], [MESSENGER, chain]]);
    expect(decodeFunctionData({ abi: erc20Abi, data: wallet.sent[0].data }).args).toEqual([MESSENGER, 100_030000n]);
    const [amount, domain, recipient, token, caller, hook, claim] = burn();
    expect([amount, domain, recipient, token, caller]).toEqual([100_000000n, 26, pad32(EXECUTOR), USDC[id], pad32(EXECUTOR)]); expect(claim).toEqual({ signedQuote: "0x1201", refundAddress: ME });
    expect(w.quotes[0].requests).toEqual([{ type: "PRE_FINALITY" }, { type: "FORWARD", params: { destinationCaller: expect.stringMatching(new RegExp(pad32(EXECUTOR), "i")), hookData: hook } }]); // fast, and Circle signed the fee for exactly this
    const [version, recovery, handler, inner] = decodeAbiParameters(parseAbiParameters("uint8,bytes32,address,bytes"), slice(hook, 64)); expect([version, recovery, handler]).toEqual([1, pad32(ME), HANDLER]); expect(size(hook)).toBeLessThanOrEqual(1024);
    const [target, spender, call, at] = decodeAbiParameters(parseAbiParameters("address,address,bytes,uint256[]"), inner); expect([target, spender, at]).toEqual([GATEWAY, GATEWAY, [68n]]);
    expect(decodeFunctionData({ abi: parseAbi(["function depositFor(address,address,uint256)"]), data: call }).args).toEqual([ARC_USDC, ME, 0n]);
    expect(text()).toContain(`100 USDC from ${name} is now in your Gateway balance on Arc.`); expect(saved()).toEqual({}); expect(k.deposits).toEqual([]);
    await click("New deposit"); expect(inputValue()).toBe("");
  });
  it("MAX leaves room for Circle's fee and stays short", async () => {
    w.balance = 57_234567n; await from(); await click("MAX"); await wait(700); await wait(700); expect(inputValue()).toBe("57.19"); expect(hasButton(/^Deposit 57.19 USDC/)).toBe(true);
    w.balance = 20000n; await from(); await click("MAX"); await wait(700); await wait(700); expect(inputValue()).toBe("");
  });
  it("nothing can be sent without the fee on top", async () => { w.balance = 100_000000n; await from(); await type("100"); expect(text()).toContain("Not enough USDC on Base"); expect(hasButton(/^Deposit \d/)).toBe(false); });
});

describe("the balance stays on the chain the user deposits from", () => {
  it.each([["Base", "0x2105"], ["Ethereum", "0x1"], ["Arbitrum", "0xa4b1"], ["World Chain", "0x1e0"]])("%s: deposited there, Arc only when it is picked", async (name, chain) => {
    await screen(); await click(new RegExp(`^${name}`)); expect(button(stay(name)).getAttribute("aria-checked")).toBe("true"); expect(button(ARC).getAttribute("aria-checked")).toBe("false");
    await type("2.5"); await click("Deposit 2.5 USDC"); expect(k.deposits[0]).toMatchObject({ from: { chain: name.replace(" ", "_") }, amount: "2.5", token: "USDC" }); expect(wallet.chain).toBe(chain); expect(w.quotes).toEqual([]); expect(wallet.sent).toEqual([]);
  });
  it("picking Arc once doesn't carry over to the next chain", async () => { await from(); await click(/^Ethereum/); expect(button(stay("Ethereum")).getAttribute("aria-checked")).toBe("true"); await click(/^Base/); expect(button(stay("Base")).getAttribute("aria-checked")).toBe("true"); });
  it("the choice is only there where there is one", async () => { await screen(); for (const c of ["Arc", "Avalanche"]) { await click(new RegExp(`^${c}`)); expect(hasButton(ARC)).toBe(false); } await click(/^EURC/); await click(/^Base/); expect(hasButton(ARC)).toBe(false); });
});

describe("the other deposits stay as they were", () => {
  it.each([["USDC", "Arc"], ["USDC", "Avalanche"], ["EURC", "Base"], ["cirBTC", "Ethereum"]])("%s on %s goes through Circle's kit", async (token, name) => {
    await screen(); if (token !== "USDC") await click(new RegExp(`^${token}`)); await click(new RegExp(`^${name}`)); await type("2.5"); await click(`Deposit 2.5 ${token}`);
    expect(k.deposits).toHaveLength(1); expect(k.deposits[0]).toMatchObject({ amount: "2.5", token }); expect(wallet.sent).toEqual([]); expect(w.quotes).toEqual([]);
  });
  it("Circle gives no quote: keeping it on Base is offered, and says how long it takes", async () => {
    w.status = 503; await from(); await type("100"); expect(hasButton(/^Deposit \d/)).toBe(false); expect(text()).toContain("isn't taking these deposits from Base right now");
    await click(/^Keep it on Base instead/); expect(text()).toContain("20 minutes"); await type("100"); await click("Deposit 100 USDC");
    expect(k.deposits[0]).toMatchObject({ from: { chain: "Base" }, amount: "100", token: "USDC" }); expect(text()).toContain("Deposit sent.");
    w.status = 200; await click(ARC); await type("100"); expect(hasButton(/^Deposit 100/)).toBe(true); // Circle is asked again when Arc is picked again
  });
});

describe("nothing is signed when", () => {
  it("Gateway wouldn't take it, before or after the quote", async () => {
    w.accepts = false; await from(); await type("100"); expect(hasButton(/^Deposit \d/)).toBe(false); expect(text()).toContain("isn't taking this deposit");
    w.accepts = true; await from(); await type("100"); w.accepts = false; await click("Deposit 100 USDC"); expect(wallet.sent).toEqual([]); expect(text()).toContain("Nothing was sent");
  });
  it("Circle's contract would charge another fee than shown", async () => { w.chainFee = 30001n; await go(); expect(wallet.sent).toEqual([]); expect(text()).toContain("fee changed"); });
  it("the fee went up a lot since it was shown", async () => {
    w.fee = [30000n, 90000n]; w.ttl = 60; await from(); await type("100"); await wait(30_000); await click("Deposit 100 USDC");
    expect(wallet.sent).toEqual([]); expect(text()).toContain("Circle's fee went up. Nothing was sent."); expect(text()).toContain("0.09 USDC");
    w.ttl = 120; w.chainFee = null; await click("Deposit 100 USDC"); // the new fee is on the screen now
    expect(burn()[6].signedQuote).toBe("0x1202"); expect(text()).toContain("is now in your Gateway balance");
  });
  it("the burn would fail", async () => { w.allowance = 10n ** 12n; w.simulate = new Error("execution reverted"); await go(); expect(wallet.sent).toEqual([]); expect(saved()).toEqual({}); });
  it("another tab has an unfinished deposit: its record stays", async () => { await from(); await type("100"); pend(); const before = saved(); await click("Deposit 100 USDC"); expect(wallet.sent).toEqual([]); expect(saved()).toEqual(before); expect(text()).toContain("already have an unfinished deposit"); });
});

describe("the address on Arc is the user's", () => {
  it.each([["a contract wallet that isn't on Arc", (c: number) => (c === 8453 ? "0x6001" : undefined)], ["another contract at the same address on Arc", (c: number) => (c === 8453 ? "0x6001" : "0x6002")]])("%s: refused, with Base instead", async (_n, code) => {
    mine = code; await from(); await type("100"); expect(text()).toContain("Your wallet is a smart contract on Base"); expect(hasButton(/^Deposit \d/)).toBe(false); expect(hasButton(/^Keep it on Base instead/)).toBe(true); expect(w.quotes).toEqual([]);
  });
  it.each([["a contract wallet that is on Arc too", () => "0x6001"], ["a normal wallet with EIP-7702", (c: number) => (c === 8453 ? `0xef0100${"1".repeat(40)}` : undefined)]])("%s: goes on", async (_n, code) => { mine = code; await go(); expect(text()).toContain("is now in your Gateway balance"); });
  it("couldn't be read: nothing can be signed", async () => { mine = () => { throw new Error("rpc"); }; await from(); await type("100"); expect(text()).toContain("Couldn't check your wallet on Base"); expect(hasButton(/^Deposit \d/)).toBe(false); });
});

describe("the fee moves while the approval is waiting", () => {
  // Every approval takes 100 seconds, and a quote lasts 120.
  const slow = () => { w.receipt = (h) => { vi.setSystemTime(Date.now() + 100_000); return { status: "success", transactionHash: h }; }; };
  it("a little more: the missing part is approved too, and the newest quote is used", async () => {
    w.fee = [30000n, 31000n, 31000n]; slow(); await from(); await type("100"); w.receipt = ((n) => (h: Hex) => { if (n++ < 1) vi.setSystemTime(Date.now() + 100_000); return { status: "success", transactionHash: h }; })(0); await click("Deposit 100 USDC");
    expect(wallet.sent.map((t) => t.to)).toEqual([USDC[8453], USDC[8453], MESSENGER]);
    expect(decodeFunctionData({ abi: erc20Abi, data: wallet.sent[1].data }).args).toEqual([MESSENGER, 100_031000n]); expect(burn()[6].signedQuote).toBe("0x1202");
  });
  it("never ends in a loop of approvals", async () => { w.fee = [30000n, 31000n, 32000n, 33000n]; slow(); await go(); expect(wallet.sent.every((t) => t.to === USDC[8453])).toBe(true); expect(wallet.sent.length).toBeLessThanOrEqual(3); expect(text()).toContain("Nothing was sent"); expect(saved()).toEqual({}); });
});

describe("after signing", () => {
  const burnIs = (reason: string) => { w.receipt = (h, on) => { if (h === h32("2")) { on?.({ reason }); return { status: "success", transactionHash: h32("d") }; } return { status: "success", transactionHash: h }; }; };
  it("on its way: shown on Arc, kept, followed by the bell, and nothing else can be sent", async () => {
    w.message = null; await go(); expect(text()).toContain("+100.00 arriving"); expect(text()).toContain("into your Gateway balance on Arc"); expect(hasButton(/^Deposit \d/)).toBe(false);
    expect(JSON.parse(saved()[key])).toEqual({ src: "base", burnTx: h32("2"), amount: "100" });
    expect(bell()).toMatchObject([{ id: h32("2"), kind: "gateway-in", title: "100 USDC", from: "Base", to: "your Gateway balance", stage: "sent", follow: { by: "circle", domain: 6, tx: h32("2") }, open: { tab: "gatewaymainnet" } }]);
    w.message = delivered; await wait(5000); expect(text()).toContain("is now in your Gateway balance"); expect(text()).not.toContain("arriving"); expect(bell()).toMatchObject([{ stage: "arrived", dst: `https://arc.etherscan.io/tx/${h32("f")}` }]);
  });
  it("connection errors while Circle delivers are survived", async () => { w.netDown = 3; await go(); await wait(13_000); expect(text()).toContain("is now in your Gateway balance"); });
  it("sped up in the wallet: Circle is asked for the transaction that really landed", async () => { burnIs("repriced"); w.message = null; await go(); expect(JSON.parse(saved()[key]).burnTx).toBe(h32("d")); });
  it("cancelled in the wallet after sending: nothing was sent, nothing to track", async () => { burnIs("cancelled"); await go(); expect(saved()).toEqual({}); expect(bell()).toEqual([]); expect(hasButton(/^Check again/)).toBe(false); });
  it("reverted: nothing was sent", async () => { w.receipt = (h) => ({ status: h === h32("2") ? "reverted" : "success", transactionHash: h }); await go(); expect(text()).toContain("Nothing was sent."); expect(saved()).toEqual({}); });
  it("rejected in the wallet: back to the form with the amount", async () => { wallet.answers = [h32("1"), REJECTED]; await go(); expect(saved()).toEqual({}); expect(inputValue()).toBe("100"); expect(hasButton(/^Deposit 100/)).toBe(true); });
  it("no answer from the wallet: the user checks it first, and the amount is cleared", async () => { wallet.answers = [h32("1"), new Error("socket hang up")]; await go(); expect(text()).toContain("couldn't confirm whether your deposit went through"); expect(inputValue()).toBe(""); expect(hasButton(/^Deposit \d/)).toBe(false); });
  it("the page was closed: opened again on the same deposit, without a new one", async () => {
    pend("arbitrum"); w.message = null; await screen(); expect(text()).toContain("Circle is delivering"); expect(text()).toContain("+25.00 arriving"); expect(button(/^On its way/).disabled).toBe(true);
    w.message = delivered; await wait(5000); expect(text()).toContain("25 USDC from Arbitrum is now in your Gateway balance"); expect(wallet.sent).toEqual([]); expect(saved()).toEqual({});
  });
  it("another chain can be looked at meanwhile: Base comes back to the unfinished one, the others still take a deposit", async () => {
    w.message = null; await go(); await click(/^Arc/); expect(inputValue()).toBe(""); expect(hasButton(/^Deposit \d/)).toBe(false); await type("5"); expect(hasButton(/^Deposit 5 USDC/)).toBe(true);
    await click(/^Base/); expect(text()).toContain("Circle is delivering"); expect(wallet.sent).toHaveLength(2);
  });
  it("while the wallet is asked, no other tab, token or chain can be picked", async () => {
    let answer: (h: Hex) => void = () => {}; const real = wallet.request;
    wallet.request = async (c) => (c.method === "eth_sendTransaction" ? new Promise<Hex>((r) => { answer = r; }) : real(c)) as never;
    await go(); for (const b of ["Send", "Withdraw"]) expect(button(b).disabled).toBe(true); expect(button(/^EURC/).disabled).toBe(true); expect(button(/^Arc/).disabled).toBe(true); answer(h32("1")); await wait(0);
  });
  it("45 minutes without news: saved, only checking again is offered", async () => { w.message = null; await go(); await wait(46 * 60_000); expect(hasButton(/^Check again/)).toBe(true); expect(hasButton(/^Deposit \d/)).toBe(false); expect(saved()[key]).toBeTruthy(); });
  it("Circle's transaction ran something else: not shown as arrived", async () => { w.executed = false; await go(); expect(text()).not.toContain("is now in your Gateway balance"); expect(saved()[key]).toBeTruthy(); });
});

it("Circle couldn't deliver: the user finishes on Arc with exactly Circle's message", async () => {
  w.message = { forwardState: "FAILED", message: MESSAGE, attestation: ATTESTATION }; await go(); await click("Finish on Arc");
  const tx = wallet.sent.at(-1)!; expect([tx.to, tx.chain.toLowerCase()]).toEqual([EXECUTOR, "0x13b2"]); expect(decodeFunctionData({ abi: TM, data: tx.data }).args).toEqual([MESSAGE, ATTESTATION]);
  expect(text()).toContain("is now in your Gateway balance"); expect(saved()).toEqual({});
});
