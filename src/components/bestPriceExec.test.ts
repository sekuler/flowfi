// The whole way of a Best price swap: quote -> transaction -> checks -> approval -> sending -> result, with every source,
// the chain and the wallet faked. What matters is what reaches the wallet: nothing may be approved or sent unless the
// transaction is exactly the swap that was shown.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionData, encodeFunctionResult, erc20Abi, parseAbi, type PublicClient } from "viem";
// @ts-expect-error plain JS module
import { KYBER_ABI, LIFI_ABI } from "../../agent-api/calldata.mjs";
import { runBestPriceSwap, setExecClient, PriceChanged, SourceDropped, fairOut, kyberQuote, type Quote, type Source, type SwapTok } from "./bestPriceExec";
import { setFlowfiEnv, SIM_ABI, FLOWFI_ROUTER } from "./flowfiRouteCore";
import { DE1_ABI } from "./swapSafety";
import { TxOutcomeUnknown } from "./UnconfirmedTx";
import { forgetKyberRest } from "./kyberApi";

type Hex = `0x${string}`;
const ME = "0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da" as Hex, EVIL = "0x000000000000000000000000000000000000bad1" as Hex, Z = `0x${"00".repeat(20)}` as Hex;
const USDC: SwapTok = { symbol: "USDC", address: "0x3600000000000000000000000000000000000000", decimals: 6 }, EURC: SwapTok = { symbol: "EURC", address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", decimals: 6 };
const KYBER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5", DE1 = "0x6352a56caadc4f1e25cd6c75970fa768a3304e64", UNI = "0x8702463e73f74d0b6765abceb314ef07acb92650", PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3", DIAMOND = "0xa4072583658fae592a3506a42431cb6316a8d40b";
const IN = 100_000000n, OUT = 93_000000n, MIN = 92_535000n; // 100 USDC -> 93 EURC, 0.5% less at worst
const T1 = `0x${"a1".repeat(32)}` as Hex, T2 = `0x${"b2".repeat(32)}` as Hex;

type World = {
  tx: Record<string, unknown>; out: bigint; min: bigint; receiver: Hex; got: bigint; spent: bigint; simOk: boolean; dryRun: boolean; allowance: bigint;
  approveStatus: string; swapStatus: string | Error; reject: string | null; chain: string; permit: Record<string, unknown> | null; uniValue: bigint; gotAfterApproval?: bigint;
};
let w: World; let wallet: { method: string; params?: unknown }[]; let status: string[];
const start = (o: Partial<World> = {}) => { w = { tx: {}, out: OUT, min: MIN, receiver: ME, got: OUT, spent: IN, simOk: true, dryRun: true, allowance: 0n, approveStatus: "success", swapStatus: "success", reject: null, chain: "0x13b2", permit: null, uniValue: 0n, ...o }; wallet = []; status = []; };
const asked = (method: string) => wallet.filter((c) => c.method === method);
const sent = () => asked("eth_sendTransaction").map((c) => (c.params as { to: Hex; data: Hex; value?: Hex }[])[0]);

let tokenIn = USDC, tokenOut = EURC;
const kyberData = () => encodeFunctionData({ abi: KYBER_ABI, functionName: "swap", args: [{ callTarget: Z, approveTarget: Z, targetData: "0x", clientData: "0x", desc: { srcToken: tokenIn.address, dstToken: tokenOut.address, srcReceivers: [], srcAmounts: [], feeReceivers: [], feeAmounts: [], dstReceiver: w.receiver, amount: IN, minReturnAmount: w.min, flags: 512n, permit: "0x" } }] } as never);
const de1Data = () => encodeFunctionData({ abi: DE1_ABI, functionName: "swap", args: [Z, { srcToken: tokenIn.address, dstToken: tokenOut.address, srcReceiver: Z, dstReceiver: w.receiver, amount: IN, minReturnAmount: w.min, guaranteedAmount: w.out, flags: 2n, referrer: Z, permit: "0x" }, []] } as never);
const lifiData = () => encodeFunctionData({ abi: LIFI_ABI, functionName: "swapTokensMultipleV3ERC20ToERC20", args: [`0x${"00".repeat(32)}`, "flowfi", "", w.receiver, w.min, [{ callTo: Z, approveTo: Z, sendingAssetId: tokenIn.address, receivingAssetId: tokenOut.address, fromAmount: IN, callData: "0x", requiresDeposit: true }]] } as never);
const uniData = () => encodeFunctionData({ abi: parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]), functionName: "execute", args: ["0x08", [encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "bool" }, { type: "uint256[]" }], [w.receiver, IN, w.min, [tokenIn.address, tokenOut.address], true, []])], 9999999999n] });
const host = (u: string) => new URL(u, "http://localhost").hostname; // the app also asks its own server with a relative address
const reply = (o: unknown, ok = true) => ({ ok, status: ok ? 200 : 500, json: async () => o });

beforeEach(() => {
  start(); tokenIn = USDC; tokenOut = EURC;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/route/build")) return reply({ data: { routerAddress: KYBER, data: kyberData(), amountOut: String(w.out), transactionValue: "0", ...w.tx } });
    if (host(url) === "aggregator-api.kyberswap.com") return reply({ data: { routerAddress: KYBER, routeSummary: { amountOut: String((BigInt(new URL(url).searchParams.get("amountIn")!) * 93n) / 100n) } } });
    if (host(url) === "open-api.de1.exchange") return reply({ code: 200, data: { to: DE1, data: de1Data(), outAmount: String(w.out), value: "0", ...w.tx } });
    if (url.includes("/api/lifi-proxy")) return reply({ estimate: { toAmount: String(w.out), toAmountMin: String((w.out * 995n) / 1000n), approvalAddress: DIAMOND, ...(w.tx.estimate as object) }, transactionRequest: { to: DIAMOND, data: lifiData(), value: "0x0", ...w.tx } });
    if (url === "/api/uniswap/quote") return reply({ routing: "CLASSIC", quote: { output: { amount: String(w.out) } }, permitData: w.permit });
    if (url === "/api/uniswap/swap") return reply({ swap: { to: UNI, data: uniData(), value: `0x${w.uniValue.toString(16)}`, ...w.tx } });
    throw new Error(`unexpected ${url}`);
  }));
  setExecClient({
    getGasPrice: async () => 1n,
    readContract: async () => w.allowance,
    call: async (a: { to: string; data: Hex }) => {
      if (a.to === UNI) { if (!w.dryRun) throw new Error("reverted"); return { data: "0x" }; }
      const approved = asked("eth_sendTransaction").length > 0, got = approved ? w.gotAfterApproval ?? w.got : w.got;
      expect(a.to).toBe(ME); return { data: encodeFunctionResult({ abi: SIM_ABI, functionName: "run", result: [w.simOk, encodeAbiParameters([{ type: "uint256" }], [OUT * 9n]), IN * 5n, IN * 5n - w.spent, 5n, 5n + got, 0n, 0n, 0n, 0n] }) };
    },
    waitForTransactionReceipt: async ({ hash }: { hash: Hex }) => { const s = hash === T1 && asked("eth_sendTransaction").length === 1 && w.allowance < IN && w.uniValue === 0n ? w.approveStatus : w.swapStatus; if (s instanceof Error) throw s; return { status: s }; },
  } as unknown as PublicClient);
});
afterEach(() => vi.unstubAllGlobals());

const provider = { request: async (c: { method: string; params?: unknown }) => {
  wallet.push(c);
  if (c.method === "eth_chainId") return w.chain;
  if (c.method === "wallet_switchEthereumChain") { w.chain = "0x13b2"; return null; }
  if (w.reject === c.method) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
  if (c.method === "eth_sendTransaction") return asked("eth_sendTransaction").length === 1 ? T1 : T2;
  if (c.method === "eth_signTypedData_v4") return `0x${"5".repeat(130)}`;
  return null;
} } as never;
const go = (source: Source, o: Partial<Quote> = {}) => runBestPriceSwap({ sel: { source, out: OUT, raw: {}, ...o }, from: tokenIn, to: tokenOut, amountIn: IN, me: ME, provider, onStatus: (t) => status.push(t) });
const nothingAsked = () => expect(wallet.filter((c) => !/chain/i.test(c.method))).toEqual([]);

const ROUTER: Record<string, string> = { KyberSwap: KYBER, "De¹": DE1, "LI.FI": DIAMOND };
const outside = ["KyberSwap", "De¹", "LI.FI"] as const;

describe("a normal swap", () => {
  it.each(outside)("%s: exact approval to its router, then the swap", async (src) => {
    expect(await go(src)).toBe(T2);
    const [a, s] = sent(); const d = decodeFunctionData({ abi: erc20Abi, data: a.data });
    expect(a.to.toLowerCase()).toBe(USDC.address); expect(d.functionName).toBe("approve"); expect(String(d.args![0]).toLowerCase()).toBe(ROUTER[src]); expect(d.args![1]).toBe(IN);
    expect(s.to.toLowerCase()).toBe(ROUTER[src]); expect(BigInt(s.value ?? 0)).toBe(0n); expect(sent()).toHaveLength(2);
  });
  it.each(outside)("%s: no approval when there already is one", async (src) => { start({ allowance: IN }); expect(await go(src)).toBe(T1); expect(sent()).toHaveLength(1); });
  it("switches the wallet to Arc first", async () => { start({ chain: "0x1", allowance: IN }); await go("KyberSwap"); expect(wallet.map((c) => c.method).indexOf("wallet_switchEthereumChain")).toBeLessThan(wallet.map((c) => c.method).indexOf("eth_sendTransaction")); });
  it("FlowFi: goes to FlowFi's router only", async () => {
    setFlowfiEnv({ client: { getGasPrice: async () => 1n, readContract: async (a: { functionName: string }) => a.functionName !== "paused" } as never, uniswapQuote: async () => ({ ok: false, json: null }), lifiQuote: async () => ({ ok: false, json: null }), lifiDiamond: async () => DIAMOND });
    start({ allowance: IN }); await go("FlowFi", { raw: { out: OUT, legs: [{ src: "KyberSwap", amount: IN, out: OUT, raw: {} }] } }); expect(sent()[0].to.toLowerCase()).toBe(FLOWFI_ROUTER.toLowerCase());
  });
});

describe("an answer that isn't the swap that was shown: nothing is approved, signed or sent", () => {
  it.each(outside)("%s: another contract", async (src) => { start({ tx: src === "KyberSwap" ? { routerAddress: EVIL } : { to: EVIL } }); await expect(go(src)).rejects.toThrow(/Unexpected .* router/); nothingAsked(); });
  it("LI.FI: another approval address", async () => { start({ tx: { estimate: { approvalAddress: EVIL } } }); await expect(go("LI.FI")).rejects.toThrow(/Unexpected LI.FI router/); nothingAsked(); });
  it.each(outside)("%s: native value on top", async (src) => { start({ tx: src === "KyberSwap" ? { transactionValue: "5" } : { value: "0x5" } }); await expect(go(src)).rejects.toBeInstanceOf(SourceDropped); nothingAsked(); });
  it.each(outside)("%s: output to somebody else", async (src) => { start({ receiver: EVIL }); await expect(go(src)).rejects.toBeInstanceOf(SourceDropped); nothingAsked(); });
  it.each(outside)("%s: a minimum far below the shown price", async (src) => { start({ min: (OUT * 95n) / 100n }); await expect(go(src)).rejects.toBeInstanceOf(SourceDropped); nothingAsked(); });
  it.each(outside)("%s: pays less than its router claims", async (src) => { start({ got: (OUT * 99n) / 100n }); await expect(go(src)).rejects.toThrow(/would really give 92\.07 EURC/); nothingAsked(); });
  it.each(outside)("%s: pays nothing to the wallet", async (src) => { start({ got: 0n }); await expect(go(src)).rejects.toMatchObject({ source: src }); nothingAsked(); });
  it.each(outside)("%s: takes more than the amount", async (src) => { start({ spent: IN + 1n }); await expect(go(src)).rejects.toBeInstanceOf(SourceDropped); nothingAsked(); });
  it.each(outside)("%s: reverts", async (src) => { start({ simOk: false }); await expect(go(src)).rejects.toThrow(/couldn't be verified/); nothingAsked(); });
  it.each(outside)("%s: the price fell more than 0.5% since it was shown", async (src) => { start({ out: (OUT * 99n) / 100n }); await expect(go(src)).rejects.toBeInstanceOf(PriceChanged); nothingAsked(); });
  it("a price that falls while the user approves stops the swap", async () => { start({ gotAfterApproval: (OUT * 98n) / 100n }); await expect(go("KyberSwap")).rejects.toBeInstanceOf(SourceDropped); expect(sent()).toHaveLength(1); });
});

describe("Uniswap", () => {
  const NOW = Math.floor(Date.now() / 1000), DETAILS = { token: EURC.address, amount: String(IN), expiration: String(NOW + 30 * 86400), nonce: "0" };
  const permit = (o: Record<string, unknown> = {}, d: Record<string, unknown> = {}, details: Record<string, unknown> = {}) => ({ domain: { name: "Permit2", chainId: 5042, verifyingContract: PERMIT2, ...d }, types: { PermitSingle: [], PermitDetails: [] }, values: { details: { ...DETAILS, ...details }, spender: UNI, sigDeadline: String(NOW + 1800), ...o } });
  const sellEurc = (o: Partial<World> = {}) => { tokenIn = EURC; tokenOut = USDC; start({ permit: permit(), ...o }); };
  it("USDC goes along as native value: no approval, no permit", async () => { start({ uniValue: IN * 10n ** 12n }); expect(await go("Uniswap")).toBe(T1); expect(sent()).toHaveLength(1); expect(BigInt(sent()[0].value!)).toBe(IN * 10n ** 12n); expect(asked("eth_signTypedData_v4")).toHaveLength(0); });
  it("more native value than the amount is refused", async () => { start({ uniValue: IN * 10n ** 12n + 1n }); await expect(go("Uniswap")).rejects.toBeInstanceOf(SourceDropped); nothingAsked(); });
  it("other tokens: permit, exact approval to Permit2, swap", async () => { sellEurc(); await go("Uniswap"); expect(asked("eth_signTypedData_v4")).toHaveLength(1); const signed = JSON.parse((asked("eth_signTypedData_v4")[0].params as string[])[1]);
    expect(signed).toMatchObject({ primaryType: "PermitSingle", domain: { name: "Permit2", chainId: 5042, verifyingContract: PERMIT2 }, message: { details: { ...DETAILS, amount: String(IN) }, spender: UNI } }); expect(Object.keys(signed.types)).toEqual(["EIP712Domain", "PermitSingle", "PermitDetails"]);
    const d = decodeFunctionData({ abi: erc20Abi, data: sent()[0].data }); expect([String(d.args![0]).toLowerCase(), d.args![1]]).toEqual([PERMIT2, IN]); expect(sent()[1].to.toLowerCase()).toBe(UNI); });
  it.each([["spender", permit({ spender: EVIL })], ["token", permit({}, {}, { token: USDC.address })], ["contract", permit({}, { verifyingContract: EVIL })], ["chain", permit({}, { chainId: 1 })], ["kind", { ...permit(), types: { PermitBatch: [], PermitDetails: [] } }],
    // Audit of Dec 28, 2026: #1. The first one is what Uniswap's API answers when it isn't asked for the exact amount.
    ["amount: unlimited", permit({}, {}, { amount: String(2n ** 160n - 1n) })], ["amount: one unit more", permit({}, {}, { amount: String(IN + 1n) })], ["amount: none", permit({}, {}, { amount: undefined })],
    ["time: a year", permit({}, {}, { expiration: String(NOW + 365 * 86400) })], ["time: no end", permit({}, {}, { expiration: String(2n ** 48n - 1n) })], ["time: a signature that stays good for years", permit({ sigDeadline: String(2n ** 256n - 1n) })],
    ["nonce", permit({}, {}, { nonce: "x" })], ["name", permit({}, { name: "USD Coin" })], ["domain: with a version", permit({}, { version: "1" })], ["domain: with a salt", permit({}, { salt: `0x${"0".repeat(64)}` })]] as [string, ReturnType<typeof permit>][])("a permit for another %s is never signed", async (_n, p) => { sellEurc({ permit: p }); await expect(go("Uniswap")).rejects.toThrow(/Nothing was signed/); nothingAsked(); });
  it("output to somebody else, or a route that fails, is never sent", async () => { sellEurc({ receiver: EVIL }); await expect(go("Uniswap")).rejects.toBeInstanceOf(SourceDropped); expect(sent()).toHaveLength(0); sellEurc({ dryRun: false, allowance: IN }); await expect(go("Uniswap")).rejects.toBeInstanceOf(SourceDropped); expect(sent()).toHaveLength(0); });
  it("another contract", async () => { start({ tx: { to: EVIL } }); await expect(go("Uniswap")).rejects.toThrow(/Unexpected Uniswap router/); nothingAsked(); });
});

describe("after the wallet", () => {
  it("the user says no to the approval or the swap", async () => { start({ reject: "eth_sendTransaction" }); await expect(go("KyberSwap")).rejects.toThrow(/rejected/i); expect(sent()).toHaveLength(1); });
  it("a reverted approval stops the swap", async () => { start({ approveStatus: "reverted" }); await expect(go("KyberSwap")).rejects.toThrow(/approval reverted/); expect(sent()).toHaveLength(1); });
  it("a reverted swap is an error", async () => { start({ allowance: IN, swapStatus: "reverted" }); await expect(go("KyberSwap")).rejects.toThrow(/Nothing was swapped/); });
  it("sent, but the result can't be read: not a failure, and the hash is kept", async () => { start({ allowance: IN, swapStatus: new Error("timeout") }); const e = await go("KyberSwap").catch((x) => x); expect(e).toBeInstanceOf(TxOutcomeUnknown); expect(e.hash).toBe(T1); });
});

describe("KyberSwap's limit is used up", () => {
  const overLimit = (server: (u: string) => unknown) => { forgetKyberRest(); const f = globalThis.fetch as (u: string, i?: unknown) => unknown; vi.stubGlobal("fetch", async (u: string, i?: unknown) => { if (host(u) === "aggregator-api.kyberswap.com") throw new TypeError("Failed to fetch"); return u.startsWith("/api/kyber") ? server(u) : f(u, i); }); };
  afterEach(forgetKyberRest);
  it("the swap is prepared through FlowFi's server, with the same checks", async () => {
    const build = (o: object = {}) => overLimit(() => reply({ data: { routerAddress: KYBER, data: kyberData(), amountOut: String(w.out), transactionValue: "0", ...o } }));
    start({ allowance: IN }); build(); expect(await go("KyberSwap")).toBe(T1); expect(sent()[0].to.toLowerCase()).toBe(KYBER);
    start(); build({ routerAddress: EVIL }); await expect(go("KyberSwap")).rejects.toThrow(/Unexpected KyberSwap router/); nothingAsked();
    start({ receiver: EVIL }); build(); await expect(go("KyberSwap")).rejects.toBeInstanceOf(SourceDropped); nothingAsked();
  });
  it("no answer there either: a clear message, and nothing is asked of the wallet", async () => {
    overLimit(() => { throw new TypeError("Failed to fetch"); }); await expect(go("KyberSwap")).rejects.toThrow("KyberSwap couldn't build this route. Please try again."); nothingAsked();
  });
  it.each(["De¹", "Uniswap"] as const)("%s doesn't answer while preparing: said in plain words", async (src) => {
    const f = globalThis.fetch as (u: string, i?: unknown) => unknown; vi.stubGlobal("fetch", async (u: string, i?: unknown) => { if (/\/swap/.test(u)) throw new TypeError("Failed to fetch"); return f(u, i); });
    await expect(go(src)).rejects.toThrow(`${src} didn't answer just now. Nothing was sent. Please try again.`); nothingAsked();
  });
});

describe("quotes", () => {
  it("a quote for another router isn't shown", async () => { vi.stubGlobal("fetch", async () => reply({ data: { routerAddress: EVIL, routeSummary: { amountOut: "5" } } })); expect(await kyberQuote(USDC, EURC, IN)).toBeNull(); });
  it("the price without impact comes from an ordinary swap of about $10", async () => {
    expect(await fairOut(USDC, EURC, IN)).toEqual({ out: OUT }); expect(await fairOut(USDC, EURC, 10_000000n)).toBe("small");
    const thin: SwapTok = { symbol: "AF", address: EVIL, decimals: 18 }, urls: string[] = []; const f = globalThis.fetch; vi.stubGlobal("fetch", (u: string) => { urls.push(u); return f(u); });
    expect(await fairOut(thin, USDC, 10n ** 24n)).toBeNull(); expect(urls).toHaveLength(0); // no price known: nothing is claimed
    await fairOut(thin, USDC, 10n ** 24n, 0.001); expect(new URL(urls[0]).searchParams.get("amountIn")).toBe(String(10n ** 22n));
  });
  it("the loss warning keeps its yardstick when KyberSwap is down, then when Uniswap is too", async () => {
    const down = new Set(["kyberswap"]), asked: string[] = [];
    vi.stubGlobal("fetch", async (u: string, init?: { body?: string }) => {
      const src = host(u) === "aggregator-api.kyberswap.com" ? "kyberswap" : u.includes("/api/uniswap") ? "uniswap" : "lifi"; asked.push(src);
      if (down.has(src)) return { ok: false, json: async () => ({}) };
      if (src === "uniswap") { expect(JSON.parse(init!.body!).amount).toBe("10000000"); return reply({ routing: "CLASSIC", quote: { output: { amount: "9300000" } } }); }
      return reply({ estimate: { toAmount: "9200000" }, transactionRequest: {} });
    });
    expect(await fairOut(USDC, EURC, IN)).toEqual({ out: OUT }); expect(asked).toEqual(["kyberswap", "uniswap"]);
    down.add("uniswap"); expect(await fairOut(USDC, EURC, IN)).toEqual({ out: 92_000000n });
    down.add("lifi"); expect(await fairOut(USDC, EURC, IN)).toBeNull();
  });
});
