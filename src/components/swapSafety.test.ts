// Reading back what a swap transaction guarantees (swapSafety.ts). The Uniswap transactions in fixtures/ are real ones,
// built by Uniswap's API for Arc Mainnet on Dec 22, 2026 (never sent); the others are encoded here.
import { describe, expect, it } from "vitest";
import { encodeAbiParameters, encodeFunctionData, decodeFunctionData, encodeFunctionResult, parseAbi } from "viem";
import real from "./fixtures/uniswap-swaps.json";
import de1 from "./fixtures/de1-swap.json";
import { de1MinOut, DE1_ABI, kyberMinOut, lifiMinOut, measureSwap, priceImpact, uniswapMinOut } from "./swapSafety";
import { SIM_ABI } from "./flowfiRouteCore";
// The Agent API runs the same checks on the server; both must agree.
// @ts-expect-error plain JS module
import * as api from "../../agent-api/calldata.mjs";

type Hex = `0x${string}`;
const A: Record<string, { address: string; decimals: number }> = {
  USDC: { address: "0x3600000000000000000000000000000000000000", decimals: 6 }, EURC: { address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", decimals: 6 },
  cirBTC: { address: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0", decimals: 8 }, ARGUS: { address: "0xeCe5cA8bf9220718E5727754026757512212cb3c", decimals: 18 },
  AF: { address: "0x75d658f8101fBE6DC217FBba7E20a0312af5Fa2E", decimals: 18 }, COOL: { address: "0xEb64987643db71c76b2a2BE7E723DECC995E5b37", decimals: 18 },
  ASTOCK: { address: "0x4C9b47Dbd5933aa4574B2c27F82419E4DBBD0222", decimals: 18 }, TOLLY: { address: "0xBc43CE8DEc648EA298C4275559b81D6261c90b67", decimals: 18 },
};
const ME = "0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da", EVIL = "0x000000000000000000000000000000000000bad1";
const { USDC, EURC } = A;

describe("Uniswap", () => {
  const uni = (x: (typeof real)[number], o: { data?: string; value?: bigint; amount?: bigint; me?: string; to?: { address: string; decimals: number } } = {}) =>
    uniswapMinOut((o.data ?? x.data) as Hex, o.value ?? BigInt(x.value), A[x.f], o.to ?? A[x.t], o.amount ?? BigInt(x.a), o.me ?? x.me);
  it.each(real.map((x) => [`${x.f} -> ${x.t} ${x.a}`, x] as const))("reads the minimum of a real swap: %s", (_n, x) => {
    const r = uni(x)!, min = BigInt(x.min);
    expect(r).not.toBeNull(); expect(Number((r * 100000n) / min)).toBeGreaterThan(99900); expect(Number((r * 100000n) / min)).toBeLessThan(100100);
  });
  it.each(real.map((x) => [`${x.f} -> ${x.t} ${x.a}`, x] as const))("refuses it for another wallet, amount, token or value: %s", (_n, x) => {
    // every place that names the wallet, one at a time, pointed at somebody else
    const mine = x.me.slice(2).toLowerCase(), body = x.data.toLowerCase(); let at = body.indexOf(mine), n = 0;
    for (; at >= 0; at = body.indexOf(mine, at + 1), n++) expect(uni(x, { data: body.slice(0, at) + EVIL.slice(2).toLowerCase() + body.slice(at + 40) })).toBeNull();
    expect(n).toBeGreaterThan(0);
    expect(uni(x, { me: ME })).toBeNull(); expect(uni(x, { amount: BigInt(x.a) - 1n })).toBeNull(); expect(uni(x, { amount: BigInt(x.a) * 2n })).toBeNull();
    expect(uni(x, { to: x.t === "AF" ? EURC : A.AF })).toBeNull(); expect(uni(x, { value: BigInt(x.value) + 1n })).toBeNull();
    if (x.value === "0") expect(uni(x, { value: BigInt(x.a) * 10n ** 12n })).toBeNull();
  });
  // Commands put together here
  const ABI = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
  const run = (commands: Hex, inputs: Hex[]) => uniswapMinOut(encodeFunctionData({ abi: ABI, functionName: "execute", args: [commands, inputs, 9999999999n] }), 0n, EURC, USDC, 100n, ME);
  const v2 = (recipient: string, amount = 100n, min = 90n) => encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "bool" }, { type: "uint256[]" }], [recipient as Hex, amount, min, [EURC.address as Hex, USDC.address as Hex], true, []]);
  const three = (a: string, b: string, n: bigint) => encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], [a as Hex, b as Hex, n]);
  const SENDER = "0x0000000000000000000000000000000000000001", ROUTER = "0x0000000000000000000000000000000000000002";
  it("accepts a V2 swap straight to the wallet, or through the router with a sweep", () => {
    expect(run("0x08", [v2(ME)])).toBe(90n); expect(run("0x08", [v2(SENDER)])).toBe(90n);
    expect(run("0x0804", [v2(ROUTER, 100n, 0n), three(USDC.address, ME, 88n)])).toBe(88n);
    expect(run("0x0a08", ["0x", v2(ME)])).toBe(90n);
  });
  it("refuses output left in the router, swept away, or taken by a fee, a transfer or an unknown command", () => {
    expect(run("0x08", [v2(ROUTER)])).toBeNull(); expect(run("0x0804", [v2(ROUTER), three(USDC.address, EVIL, 88n)])).toBeNull();
    expect(run("0x0804", [v2(ROUTER), three(EURC.address, ME, 0n)])).toBeNull();
    for (const c of ["05", "06", "02", "0c", "21", "88"]) expect(run(`0x08${c}` as Hex, [v2(ME), three(USDC.address, EVIL, 50n)])).toBeNull();
    expect(run("0x080a", [v2(ME), "0x"])).toBeNull();
    expect(run("0x0808", [v2(ME, 60n, 60n), v2(ROUTER, 40n, 40n)])).toBeNull(); // half of it forgotten in the router
  });
  it("refuses spending more or less than the amount, and a minimum of nothing", () => {
    expect(run("0x0808", [v2(ME), v2(ME)])).toBeNull(); expect(run("0x08", [v2(ME, 40n)])).toBeNull(); expect(run("0x0808", [v2(ME, 40n, 30n), v2(ME, 60n, 50n)])).toBe(80n);
    expect(run("0x08", [v2(ME, 100n, 0n)])).toBeNull(); expect(run("0x08", [v2(ME, 1n << 255n)])).toBeNull();
  });
  it("refuses anything else", () => { for (const d of ["0x", "0x1234", "0x3593564c", real[0].data.slice(0, 200)]) expect(uniswapMinOut(d as Hex, 0n, USDC, EURC, 1n, ME)).toBeNull(); });
});

describe("KyberSwap and LI.FI", () => {
  const Z = "0x0000000000000000000000000000000000000000" as Hex;
  const kyber = (o: Record<string, unknown> = {}) => encodeFunctionData({ abi: api.KYBER_ABI, functionName: "swap", args: [{ callTarget: Z, approveTarget: Z, targetData: "0x", clientData: "0x",
    desc: { srcToken: USDC.address, dstToken: EURC.address, srcReceivers: [], srcAmounts: [], feeReceivers: [], feeAmounts: [], dstReceiver: ME, amount: 100n, minReturnAmount: 92n, flags: 512n, permit: "0x", ...o } }] } as never) as Hex;
  const leg = (o = {}) => ({ callTo: Z, approveTo: Z, sendingAssetId: USDC.address, receivingAssetId: EURC.address, fromAmount: 100n, callData: "0x", requiresDeposit: true, ...o });
  const lifi = (receiver = ME, legs = [leg()], many = true) => encodeFunctionData({ abi: api.LIFI_ABI, functionName: many ? "swapTokensMultipleV3ERC20ToERC20" : "swapTokensSingleV3ERC20ToERC20", args: [`0x${"00".repeat(32)}`, "flowfi", "", receiver, 91n, many ? legs : legs[0]] } as never) as Hex;
  const both = (name: "kyberMinOut" | "lifiMinOut", data: Hex) => { const mine = (name === "kyberMinOut" ? kyberMinOut : lifiMinOut)(data, USDC, EURC, 100n, ME); expect(api[name](data, USDC, EURC, 100n, ME)).toEqual(mine); return mine; };
  it("reads the minimum", () => { expect(both("kyberMinOut", kyber())).toBe(92n); expect(both("lifiMinOut", lifi())).toBe(91n); expect(both("lifiMinOut", lifi(ME, [leg()], false))).toBe(91n); });
  it("refuses another receiver, token, amount, a partial fill or a permit", () => {
    for (const o of [{ dstReceiver: EVIL }, { dstToken: USDC.address }, { srcToken: EURC.address }, { amount: 101n }, { flags: 513n }, { permit: "0x01" }]) expect(both("kyberMinOut", kyber(o))).toBeNull();
    for (const d of [lifi(EVIL), lifi(ME, [leg({ fromAmount: 101n })]), lifi(ME, [leg({ sendingAssetId: EURC.address })]), lifi(ME, [leg({ receivingAssetId: USDC.address })]), "0x12345678" as Hex]) expect(both("lifiMinOut", d)).toBeNull();
  });
});

describe("De¹", () => { // a real swap on Arc: 1 USDC for at least 0.899352 EURC (its own min and guaranteed amounts are 3% apart)
  const read = (data = de1.data, o: { from?: typeof USDC; to?: typeof USDC; amount?: bigint; me?: string } = {}) => de1MinOut(data as Hex, o.from ?? USDC, o.to ?? EURC, o.amount ?? 1_000000n, o.me ?? de1.me);
  const change = (o: object) => { const { args } = decodeFunctionData({ abi: DE1_ABI, data: de1.data as Hex }); return encodeFunctionData({ abi: DE1_ABI, functionName: "swap", args: [args[0], { ...args[1], ...o }, args[2]] }); };
  it("reads the minimum of a real swap", () => { expect(read()).toBe(899352n); expect(change({})).toBe(de1.data); });
  it("refuses it for another wallet, token or amount, with a partial fill or a permit, and anything it can't read", () => {
    expect(read(de1.data, { me: ME })).toBeNull(); expect(read(de1.data, { amount: 1_000001n })).toBeNull(); expect(read(de1.data, { to: A.AF })).toBeNull(); expect(read(de1.data, { from: EURC, to: USDC })).toBeNull();
    for (const o of [{ dstReceiver: EVIL }, { dstToken: USDC.address }, { amount: 2_000000n }, { flags: 3n }, { permit: "0x01" }]) expect(read(change(o))).toBeNull();
    for (const d of ["0x", "0xde10", de1.data.slice(0, 300)]) expect(read(d)).toBeNull();
  });
});

describe("measuring", () => {
  const client = (r: unknown) => ({ call: async (a: { to: string; data: Hex; stateOverride: { address: string }[] }) => {
    if (r instanceof Error) throw r;
    expect(a.to).toBe(ME); expect(a.stateOverride[0].address).toBe(ME); expect(decodeFunctionData({ abi: SIM_ABI, data: a.data }).args[3]).toBe(100n);
    return { data: encodeFunctionResult({ abi: SIM_ABI, functionName: "run", result: r as never }) };
  } }) as never;
  it("reports the wallet's own balance change, not what the router returns", async () => {
    const lie = encodeAbiParameters([{ type: "uint256" }], [999n]);
    expect(await measureSwap(client([true, lie, 500n, 400n, 7n, 97n, 0n, 0n, 0n, 0n]), ME, EVIL, USDC, EURC, 100n, "0x")).toEqual({ spent: 100n, got: 90n });
  });
  it("a failing swap or connection gives nothing", async () => {
    expect(await measureSwap(client([false, "0x", 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n]), ME, EVIL, USDC, EURC, 100n, "0x")).toBeNull();
    expect(await measureSwap(client(new Error("down")), ME, EVIL, USDC, EURC, 100n, "0x")).toBeNull();
  });
});

it("price impact", () => { expect(priceImpact(97n, 100n)).toBe(3); expect(priceImpact(101n, 100n)).toBe(0); expect(priceImpact(7n, 100n)).toBe(93); expect(priceImpact(5n, null)).toBeNull(); expect(priceImpact(5n, 0n)).toBeNull(); });
