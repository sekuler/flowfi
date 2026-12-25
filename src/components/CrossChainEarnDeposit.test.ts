// @vitest-environment happy-dom
// Earn from another chain: the one transaction the user signs (only Circle's contracts, shares only to the user), the
// checks before it, and that a deposit is never sent twice or lost.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeAbiParameters, decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, parseAbi, parseAbiParameters, slice, size, type Hex } from "viem";
import { bell, ATTESTATION, FakeWallet, ME, MESSAGE, NONCE, REJECTED, click, close, h32, hasButton, json, open, saved, text, type, wait } from "../test/bridgeHarness";

const MESSENGER = "0x71f54F818671cD0D7ea140Da213e5C8b5C92a408", EXECUTOR = "0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7", HANDLER = "0x16529813203f77E036576666336554a1210dce4D";
const BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", VAULT = "0x6666666666666666666666666666666666666666";
const pad32 = (a: string) => `0x${"0".repeat(24)}${a.slice(2).toLowerCase()}`;
const TM = parseAbi(["function depositForBurnWithHookAndFees(uint256,uint32,bytes32,address,bytes32,bytes,(bytes signedQuote,address refundAddress)) payable", "function execute(bytes,bytes)"]);
const EV = parseAbi(["event Executed(bytes4 indexed transport,uint8 version,address indexed handler,address indexed token,uint256 amount,bytes32 nonce)"]);
const k = vi.hoisted(() => ({ client: null as null | ((id: number) => object) }));
vi.mock("viem", async (orig) => ({ ...(await orig<typeof import("viem")>()), createPublicClient: ({ chain }: { chain: { id: number } }) => new Proxy({}, { get: (_, p) => (k.client!(chain.id) as Record<PropertyKey, unknown>)[p] }) }));
import CrossChainEarnDeposit from "./CrossChainEarnDeposit";
import { arriveActivity } from "../activity";

const FEE = 200000n;
let w: { balance: bigint; allowance: bigint; accepts: boolean; onchainFee: bigint; quoteOver: object; quotes: any[]; ttl: number; message: object | null; netDown: number; executed: boolean; used: bigint; simulate: Error | null; receipt: (h: Hex, o?: (r: object) => void) => object };
let wallet: FakeWallet; const onDone = vi.fn(); let mine: (chain: number) => string | undefined;
const key = `flowfi-xearn-${ME}`;
const log = () => ({ address: EXECUTOR, topics: encodeEventTopics({ abi: EV, eventName: "Executed", args: { transport: "0x00000001", handler: HANDLER, token: BASE_USDC } }), data: encodeAbiParameters(parseAbiParameters("uint8,uint256,bytes32"), [1, 1n, h32("1")]), blockNumber: 1n, logIndex: 0, transactionHash: h32("f"), transactionIndex: 0, blockHash: h32("0"), removed: false });
const delivered = { forwardState: "COMPLETE", forwardTxHash: h32("f") };

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); wallet = new FakeWallet(); onDone.mockClear(); mine = () => undefined;
  w = { balance: 500_000000n, allowance: 0n, accepts: true, onchainFee: FEE, quoteOver: {}, quotes: [], ttl: 300, message: delivered, netDown: 0, executed: true, used: 0n, simulate: null, receipt: (h) => ({ status: "success", transactionHash: h }) };
  k.client = (id) => ({
    readContract: async ({ functionName, address, args }: { functionName: string; address: string; args: string[] }) => {
      if (functionName === "usedNonces") { expect(args[0]).toBe(`0x${NONCE}`); return w.used; }
      if (functionName === "getFee") { expect(address).toBe(MESSENGER); return [w.onchainFee, BASE_USDC]; }
      return functionName === "allowance" ? w.allowance : w.balance;
    },
    getCode: async ({ address }: { address: string }) => (address === ME ? mine(id) : "0x60"),
    call: async (a: { account: string; to: string }) => { expect(id).toBe(5042); expect(a.account).toBe(EXECUTOR); expect(a.to).toBe(HANDLER); if (!w.accepts) throw new Error("reverted"); return {}; },
    simulateContract: async (r: object) => { if (w.simulate) throw w.simulate; return { request: r }; },
    waitForTransactionReceipt: async ({ hash, onReplaced }: { hash: Hex; onReplaced?: (r: object) => void }) => ({ logs: w.executed ? [log()] : [], ...w.receipt(hash, onReplaced) }),
    getTransactionReceipt: async () => ({ status: "success", logs: w.executed ? [log()] : [] }),
  });
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: { body: string }) => {
    if (u.includes("/quote/burn/usdc/6/26")) { const b = JSON.parse(init!.body); w.quotes.push(b); return json({ burnAmount: b.amount, feeToken: BASE_USDC, signedQuote: `0x12${w.quotes.length.toString(16).padStart(2, "0")}`, feeTotalAmount: String(FEE), expiry: { mode: "TIMESTAMP", expiresAt: Math.floor(Date.now() / 1000) + w.ttl }, ...w.quoteOver }); }
    if (w.netDown-- > 0) throw new TypeError("Failed to fetch");
    return json({ messages: w.message ? [w.message] : [] });
  }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const screen = (vault = VAULT) => open(CrossChainEarnDeposit, { owner: ME, provider: wallet as never, vault: vault as `0x${string}`, vaultName: "Test Vault", onDone });
const go = async (amount = "100") => { await screen(); await type(amount); await click("Deposit from Base"); };
const pend = () => localStorage.setItem(key, JSON.stringify({ src: "base", burnTx: h32("7"), amount: "25", vault: VAULT, vaultName: "Test Vault" }));

describe("the transaction the user signs", () => {
  it("exact approval to Circle, then one burn that can only end as vault shares for the user", async () => {
    await go(); expect(wallet.sent.map((t) => [t.to, t.chain])).toEqual([[BASE_USDC, "0x2105"], [MESSENGER, "0x2105"]]);
    expect(decodeFunctionData({ abi: erc20Abi, data: wallet.sent[0].data }).args).toEqual([MESSENGER, 100_000000n + FEE]);
    const [amount, domain, recipient, token, caller, hook, claim] = decodeFunctionData({ abi: TM, data: wallet.sent[1].data }).args as unknown as [bigint, number, string, string, string, Hex, { signedQuote: string; refundAddress: string }];
    expect([amount, domain, recipient, token, caller]).toEqual([100_000000n, 26, pad32(EXECUTOR), BASE_USDC, pad32(EXECUTOR)]); expect(claim).toEqual({ signedQuote: "0x1201", refundAddress: ME });
    expect(hook).toBe(w.quotes[0].requests.at(-1).params.hookData); // Circle signed the fee for exactly this
    const [version, recovery, handler, inner] = decodeAbiParameters(parseAbiParameters("uint8,bytes32,address,bytes"), slice(hook, 64)); expect([version, recovery, handler]).toEqual([1, pad32(ME), HANDLER]); expect(size(hook)).toBeLessThanOrEqual(1024);
    const [target, spender, call, at] = decodeAbiParameters(parseAbiParameters("address,address,bytes,uint256[]"), inner); expect([target, spender, at]).toEqual([VAULT, VAULT, [4n]]);
    expect(decodeFunctionData({ abi: parseAbi(["function deposit(uint256,address)"]), data: call }).args).toEqual([0n, ME]);
    expect(text()).toContain("Deposited 100 USDC from Base into Test Vault."); expect(saved()).toEqual({}); expect(onDone).toHaveBeenCalledTimes(1);
  });
  it("no approval when one covers it", async () => { w.allowance = 10n ** 12n; await go(); expect(wallet.sent.map((t) => t.to)).toEqual([MESSENGER]); });
  it("an old quote is renewed before signing", async () => { w.ttl = 30; await screen(); await type("100"); w.ttl = 300; await click("Deposit from Base"); expect(w.quotes).toHaveLength(2); expect((decodeFunctionData({ abi: TM, data: wallet.sent[1].data }).args![6] as { signedQuote: string }).signedQuote).toBe("0x1202"); });
});

describe("nothing is signed when", () => {
  it.each([["a quote is for another amount", { burnAmount: "1" }], ["a quote is in another token", { feeToken: VAULT }], ["a quote isn't signed", { signedQuote: "" }]])("%s", async (_, over) => { w.quoteOver = over; await screen(); await type("100"); expect(hasButton(/^Deposit/)).toBe(false); });
  it("the vault doesn't take the deposit, before or after the quote", async () => {
    w.accepts = false; await screen(); await type("100"); expect(hasButton(/^Deposit/)).toBe(false); expect(text()).toContain("isn't taking this deposit");
    w.accepts = true; await screen(); await type("100"); w.accepts = false; await click("Deposit from Base"); expect(wallet.sent).toEqual([]);
  });
  it("Circle's contract would charge another fee than shown", async () => { w.onchainFee = FEE + 1n; await go(); expect(wallet.sent).toEqual([]); expect(text()).toContain("fee changed"); });
  it("the balance doesn't cover amount and fee", async () => { w.balance = 100_000000n; await screen(); await type("100"); expect(hasButton(/^Deposit/)).toBe(false); });
  it("the burn would fail", async () => { w.allowance = 10n ** 12n; w.simulate = new Error("execution reverted"); await go(); expect(wallet.sent).toEqual([]); expect(saved()).toEqual({}); });
  it("another tab has an unfinished deposit: its record stays", async () => { await screen(); await type("100"); pend(); const before = saved(); await click("Deposit from Base"); expect(wallet.sent).toEqual([]); expect(saved()).toEqual(before); expect(text()).toContain("already have an unfinished deposit"); });
});

describe("after signing", () => {
  const burnIs = (reason: string) => { w.receipt = (h, on) => { if (h === h32("2")) { on?.({ reason }); return { status: "success", transactionHash: h32("d") }; } return { status: "success", transactionHash: h }; }; };
  it("connection errors while Circle delivers are survived", async () => { w.netDown = 3; await go(); await wait(13_000); expect(text()).toContain("Deposited 100 USDC"); });
  it("sped up in the wallet: Circle is asked for the transaction that really landed", async () => {
    burnIs("repriced"); w.message = null; await go(); expect(JSON.parse(saved()[key]).burnTx).toBe(h32("d")); expect(vi.mocked(fetch).mock.calls.at(-1)![0]).toContain(h32("d"));
  });
  it("cancelled in the wallet after sending: nothing was sent, nothing to track", async () => { burnIs("cancelled"); await go(); expect(saved()).toEqual({}); expect(text()).not.toContain("Circle is delivering"); expect(hasButton(/^Check again/)).toBe(false); });
  it("reverted: nothing was sent", async () => { w.receipt = (h) => ({ status: h === h32("2") ? "reverted" : "success", transactionHash: h }); await go(); expect(text()).toContain("Nothing was sent."); expect(saved()).toEqual({}); });
  it("rejected in the wallet: back to the form", async () => { wallet.answers = [h32("1"), REJECTED]; await go(); expect(saved()).toEqual({}); expect(hasButton(/^Deposit from Base/)).toBe(true); });
  it("no answer from the wallet: the user checks it first, and the amount is cleared", async () => { wallet.answers = [h32("1"), new Error("socket hang up")]; await go(); expect(text()).toContain("couldn't confirm whether your deposit went through"); expect(hasButton(/^Deposit from/)).toBe(false); });
  it("the page was closed: it picks the deposit up again, without a new one", async () => { pend(); await screen(); expect(text()).toContain("Deposited 25 USDC from Base"); expect(wallet.sent).toEqual([]); expect(saved()).toEqual({}); });
  it("45 minutes without news: saved, only checking again is offered", async () => { w.message = null; await go(); await wait(46 * 60_000); expect(hasButton(/^Check again/)).toBe(true); expect(hasButton(/^Deposit from/)).toBe(false); expect(saved()[key]).toBeTruthy(); });
  it("Circle's transaction ran something else: not shown as deposited", async () => { w.executed = false; await go(); expect(text()).not.toContain("Deposited"); expect(saved()[key]).toBeTruthy(); });
});

describe("Circle couldn't deliver", () => {
  beforeEach(() => { w.message = { forwardState: "FAILED", message: MESSAGE, attestation: ATTESTATION }; });
  it("the user finishes on Arc with exactly Circle's message", async () => {
    await go(); await click("Finish on Arc"); const tx = wallet.sent.at(-1)!; expect(tx.to).toBe(EXECUTOR); expect(tx.chain.toLowerCase()).toBe("0x13b2"); expect(decodeFunctionData({ abi: TM, data: tx.data }).args).toEqual([MESSAGE, ATTESTATION]);
    expect(text()).toContain("Deposited 100 USDC"); expect(saved()).toEqual({});
  });
  it("already finished on an earlier visit: shown as deposited, nothing to sign, and new deposits work again", async () => {
    pend(); w.used = 1n; await screen(); expect(text()).toContain("Deposited 25 USDC"); expect(wallet.sent).toEqual([]); expect(saved()).toEqual({});
  });
  it("that transaction didn't run the deposit: not shown as deposited, the record is kept", async () => {
    await go(); w.executed = false; await click("Finish on Arc"); expect(text()).not.toContain("Deposited 100"); expect(saved()[key]).toBeTruthy();
  });
  it("that transaction was cancelled in the wallet: not shown as deposited, the record is kept", async () => {
    await go(); w.receipt = (_, on) => { on?.({ reason: "cancelled" }); return { status: "success", transactionHash: h32("e") }; }; w.executed = false;
    await click("Finish on Arc"); expect(text()).not.toContain("Deposited 100"); expect(saved()[key]).toBeTruthy(); expect(hasButton(/^Finish on Arc/)).toBe(true);
  });
});

it("a contract wallet that doesn't exist on Arc can't deposit there: its shares couldn't be moved", async () => {
  mine = (c) => (c === 8453 ? "0x6001" : undefined); await screen(); await type("100"); expect(text()).toContain("Your wallet is a smart contract on Base"); expect(w.quotes).toEqual([]); expect(wallet.sent).toEqual([]);
});

describe("behind the bell", () => {
  it("follows the deposit into its vault", async () => {
    w.message = null; await go();
    expect(bell()).toMatchObject([{ id: h32("2"), kind: "earn", title: "100 USDC", from: "Base", to: "Test Vault", stage: "sent", follow: { by: "circle", domain: 6, tx: h32("2") }, open: { tab: "morphomainnet", part: VAULT } }]);
    w.message = delivered; await wait(5000); expect(bell()).toMatchObject([{ stage: "arrived", dst: `https://arc.etherscan.io/tx/${h32("f")}` }]);
  });
  it("nothing was sent: nothing is listed", async () => { w.receipt = (h) => ({ status: h === h32("2") ? "reverted" : "success", transactionHash: h }); await go(); expect(bell()).toEqual([]); });
  it("the bell sees it arrive while the page says it couldn't be delivered", async () => {
    w.message = { forwardState: "FAILED", message: MESSAGE, attestation: ATTESTATION }; await go(); expect(hasButton(/^Finish on Arc/)).toBe(true);
    arriveActivity(ME, h32("2")); await wait(0); expect(text()).toContain("Deposited 100 USDC"); expect(saved()).toEqual({}); expect(wallet.sent).toHaveLength(2);
  });
});
