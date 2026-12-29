import { decodeFunctionData, decodeAbiParameters, decodeFunctionResult, encodeFunctionData, parseAbi, type PublicClient } from "viem";
import { SIMULATOR_CODE, SIM_ABI } from "./flowfiRouteCore";

// Checks on a swap transaction that an outside API built, before the user is asked to sign anything (Best price swap).
// Two questions, answered without trusting that API:
//  1. What does the transaction itself guarantee? Read back from its calldata: who receives the output, how much is
//     spent, and the minimum below which the router reverts. Anything that can't be read exactly is refused. Which
//     contracts a route goes through inside the router isn't compared with a list: agent-api/calldata.mjs says why.
//  2. What does it really do right now? The transaction is run on live state from the user's own address, and the
//     change in the user's balances is measured, instead of believing the amount a router reports.

export type STok = { address: string; decimals: number };
type Hex = `0x${string}`;
const same = (a: unknown, b: unknown) => String(a).toLowerCase() === String(b).toLowerCase();

export const ARC_USDC = "0x3600000000000000000000000000000000000000";
// On Arc USDC is also the native coin, with 18 decimals there: 1 unit of the token is 1e12 of the native amount.
export const usdcAsValue = (units: bigint) => units * 10n ** 12n;

// ---------- 1. what the calldata guarantees ----------

const KYBER_ABI = parseAbi([
  "struct Desc { address srcToken; address dstToken; address[] srcReceivers; uint256[] srcAmounts; address[] feeReceivers; uint256[] feeAmounts; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 flags; bytes permit; }",
  "struct Exec { address callTarget; address approveTarget; bytes targetData; Desc desc; bytes clientData; }",
  "function swap(Exec execution) payable returns (uint256, uint256)",
  "function swapSimpleMode(address caller, Desc desc, bytes executorData, bytes clientData) returns (uint256, uint256)",
]);
const PARTIAL_FILL = 1n; // with this flag the router lowers the minimum in proportion to what it spends
// LiFiDiamond GenericSwapFacetV3, ERC-20 to ERC-20
const LIFI_ABI = parseAbi([
  "struct SwapData { address callTo; address approveTo; address sendingAssetId; address receivingAssetId; uint256 fromAmount; bytes callData; bool requiresDeposit; }",
  "function swapTokensSingleV3ERC20ToERC20(bytes32 id, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData swapData)",
  "function swapTokensMultipleV3ERC20ToERC20(bytes32 id, string integrator, string referrer, address receiver, uint256 minAmountOut, SwapData[] swapData)",
]);

// Each reader returns the minimum output the transaction enforces for `me`, or null if it isn't exactly this swap.
export function kyberMinOut(data: Hex, from: STok, to: STok, amountIn: bigint, me: string): bigint | null {
  try {
    const { functionName, args } = decodeFunctionData({ abi: KYBER_ABI, data });
    const d = functionName === "swap" ? args[0].desc : args[1];
    if (!same(d.srcToken, from.address) || !same(d.dstToken, to.address) || !same(d.dstReceiver, me)) return null;
    if (d.amount !== amountIn || (d.flags & PARTIAL_FILL) !== 0n || d.permit !== "0x") return null;
    return d.minReturnAmount;
  } catch { return null; }
}

export function lifiMinOut(data: Hex, from: STok, to: STok, amountIn: bigint, me: string): bigint | null {
  try {
    const { args } = decodeFunctionData({ abi: LIFI_ABI, data });
    const [, , , receiver, minOut, s] = args;
    const steps = Array.isArray(s) ? s : [s];
    if (!steps.length || !same(receiver, me)) return null;
    if (!same(steps[0].sendingAssetId, from.address) || steps[0].fromAmount !== amountIn || !same(steps[steps.length - 1].receivingAssetId, to.address)) return null;
    return minOut;
  } catch { return null; }
}

// De¹'s router has the layout of an OpenOcean exchange. Read from its own swaps on Arc and tried there (Dec 29, 2026): the
// same swap with a higher minimum reverts with "Return amount is not enough".
export const DE1_ABI = parseAbi([
  "struct Desc { address srcToken; address dstToken; address srcReceiver; address dstReceiver; uint256 amount; uint256 minReturnAmount; uint256 guaranteedAmount; uint256 flags; address referrer; bytes permit; }",
  "struct Call { uint256 target; uint256 gasLimit; uint256 value; bytes data; }",
  "function swap(address caller, Desc desc, Call[] calls) payable returns (uint256)",
]);
export function de1MinOut(data: Hex, from: STok, to: STok, amountIn: bigint, me: string): bigint | null {
  try {
    const { args: [, d] } = decodeFunctionData({ abi: DE1_ABI, data });
    if (!same(d.srcToken, from.address) || !same(d.dstToken, to.address) || !same(d.dstReceiver, me)) return null;
    if (d.amount !== amountIn || (d.flags & PARTIAL_FILL) !== 0n || d.permit !== "0x") return null;
    return d.minReturnAmount;
  } catch { return null; }
}

// Uniswap's Universal Router runs a list of commands. Command and action ids: Uniswap/universal-router Commands.sol,
// Uniswap/v4-periphery Actions.sol and ActionConstants.sol. Only plain exact-input swaps, their Permit2 permit and the
// closing sweep are accepted; every other command (transfers, fee portions, calls into other contracts) is refused.
const UNI_ABI = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable", "function execute(bytes commands, bytes[] inputs) payable"]);
const V3_IN = [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "bytes" }, { type: "bool" }] as const;
const V2_IN = [{ type: "address" }, { type: "uint256" }, { type: "uint256" }, { type: "address[]" }, { type: "bool" }] as const;
const SWEEP = [{ type: "address" }, { type: "address" }, { type: "uint256" }] as const;
const V4 = [{ type: "bytes" }, { type: "bytes[]" }] as const;
const V4_SWAP = [{ type: "tuple", components: [
  { name: "currencyIn", type: "address" },
  { name: "path", type: "tuple[]", components: [{ name: "intermediateCurrency", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }, { name: "hookData", type: "bytes" }] },
  { name: "minHopPriceX36", type: "uint256[]" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" }] }] as const;
const V4_SETTLE = [{ type: "address" }, { type: "uint256" }, { type: "bool" }] as const; // currency, amount, payerIsUser
const V4_TAKE = [{ type: "address" }, { type: "address" }, { type: "uint256" }] as const; // currency, recipient, amount
const MSG_SENDER = "0x0000000000000000000000000000000000000001", ROUTER_ITSELF = "0x0000000000000000000000000000000000000002", NATIVE = "0x0000000000000000000000000000000000000000";
const split = (hex: Hex) => hex.slice(2).match(/../g) ?? [];

export function uniswapMinOut(data: Hex, value: bigint, from: STok, to: STok, amountIn: bigint, me: string): bigint | null {
  try {
    const { args } = decodeFunctionData({ abi: UNI_ABI, data });
    const [commands, inputs] = args;
    const cmds = split(commands);
    if (!cmds.length || cmds.length !== inputs.length) return null;
    // USDC can travel as the transaction's own value; then nothing is pulled from the wallet's token balance.
    const paysNative = value !== 0n;
    if (paysNative && (!same(from.address, ARC_USDC) || value !== usdcAsValue(amountIn))) return null;
    const isIn = (c: string) => same(c, from.address) || (same(c, NATIVE) && same(from.address, ARC_USDC));
    const isOut = (c: string) => same(c, to.address) || (same(c, NATIVE) && same(to.address, ARC_USDC));
    const mine = (a: string) => same(a, me) || same(a, MSG_SENDER);
    let spent = 0n;      // input used by the swaps
    let direct = 0n;     // guaranteed to go straight to the wallet
    let held = 0n;       // guaranteed to reach the router, to be swept to the wallet
    let swept: bigint | null = null;

    // One swap: its input must be ours, its output the token asked for, and it goes to the wallet or waits in the router.
    const add = (recipient: string, tin: string, tout: string, amtIn: bigint, min: bigint) => {
      if (!isIn(tin) || !isOut(tout) || amtIn <= 0n || amtIn > amountIn || swept !== null) return false;
      if (mine(recipient)) direct += min; else if (same(recipient, ROUTER_ITSELF)) held += min; else return false;
      spent += amtIn;
      return true;
    };

    for (let i = 0; i < cmds.length; i++) {
      const input = inputs[i];
      if (cmds[i] === "0a") { // PERMIT2_PERMIT: only the user's own signed permit makes it do anything
        if (i !== 0) return null;
      } else if (cmds[i] === "00") {
        const [recipient, amtIn, min, path] = decodeAbiParameters(V3_IN, input);
        if (path.length < 2 + 43 * 2 || (path.length - 2 - 40) % 46 !== 0) return null; // token, then (fee, token) per hop
        if (!add(recipient, `0x${path.slice(2, 42)}`, `0x${path.slice(-40)}`, amtIn, min)) return null;
      } else if (cmds[i] === "08") {
        const [recipient, amtIn, min, path] = decodeAbiParameters(V2_IN, input);
        if (path.length < 2 || !add(recipient, path[0], path[path.length - 1], amtIn, min)) return null;
      } else if (cmds[i] === "10") {
        const [actions, params] = decodeAbiParameters(V4, input);
        const acts = split(actions);
        if (acts.length !== 3 || params.length !== 3 || [...acts].sort().join() !== "07,0b,0e") return null; // one swap, one settle, one take
        const [s] = decodeAbiParameters(V4_SWAP, params[acts.indexOf("07")]);
        const [payCurrency, payAmount] = decodeAbiParameters(V4_SETTLE, params[acts.indexOf("0b")]);
        const [takeCurrency, recipient, takeAmount] = decodeAbiParameters(V4_TAKE, params[acts.indexOf("0e")]);
        const last = s.path[s.path.length - 1]?.intermediateCurrency;
        if (!last || !isIn(payCurrency) || !isOut(takeCurrency) || takeAmount !== 0n) return null; // 0: everything the swap made
        // In the native coin the amounts have 18 decimals; both sides are brought back to token units.
        const inNative = same(s.currencyIn, NATIVE), outNative = same(last, NATIVE);
        const unit = 10n ** 12n;
        if (inNative && s.amountIn % unit !== 0n && s.amountIn !== 0n) return null;
        // An amount of 0 means "what was just settled": then the settled amount is the input.
        const raw = s.amountIn === 0n ? payAmount : s.amountIn;
        if (payAmount !== 0n && payAmount !== raw) return null;
        if (!add(recipient, s.currencyIn, last, inNative ? raw / unit : raw, outNative ? s.amountOutMinimum / unit : s.amountOutMinimum)) return null;
      } else if (cmds[i] === "04") {
        const [currency, recipient, min] = decodeAbiParameters(SWEEP, input);
        if (!mine(recipient)) return null;
        if (isOut(currency)) swept = (swept ?? 0n) + (same(currency, NATIVE) ? min / 10n ** 12n : min);
      } else return null;
    }
    if (spent !== amountIn) return null;
    if (held > 0n && swept === null) return null; // the output would stay in the router
    const waiting = swept === null ? 0n : swept > held ? swept : held;
    const total = direct + waiting;
    return total > 0n ? total : null;
  } catch { return null; }
}

// ---------- 2. what it really does ----------

export type SwapEffect = { spent: bigint; got: bigint };

// Runs approve + swap from the user's own address on live state and measures the user's balances, or null if the swap
// fails or can't be run. Works before any approval, and needs only eth_call: the RouteSimulator code
// (contracts/tools/RouteSimulator.sol, never deployed) stands in for the user's account inside the call.
export async function measureSwap(client: PublicClient, me: string, target: string, from: STok, to: STok, amountIn: bigint, data: Hex): Promise<SwapEffect | null> {
  try {
    const r = await client.call({
      account: "0x000000000000000000000000000000000000f10f", to: me as Hex, gas: 15_000_000n, stateOverride: [{ address: me as Hex, code: SIMULATOR_CODE }],
      data: encodeFunctionData({ abi: SIM_ABI, functionName: "run", args: [target as Hex, from.address as Hex, to.address as Hex, amountIn, data] }),
    });
    if (!r.data) return null;
    const [ok, , inBefore, inAfter, outBefore, outAfter] = decodeFunctionResult({ abi: SIM_ABI, functionName: "run", data: r.data });
    return ok ? { spent: inBefore - inAfter, got: outAfter - outBefore } : null;
  } catch { return null; }
}

// ---------- price impact ----------

export const IMPACT_WARN = 3, IMPACT_STOP = 10; // percent
// How much less than a small swap of the same pair this one pays, in percent (0 or more). null when that isn't known.
export function priceImpact(out: bigint, fair: bigint | null): number | null {
  if (fair === null || fair <= 0n) return null;
  return out >= fair ? 0 : Number(((fair - out) * 10000n) / fair) / 100;
}
