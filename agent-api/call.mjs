// The same swap in two forms: raw calldata (viem, ethers) and "function + arguments", which is what wallets such as the
// Circle CLI (`circle wallet execute`) take. The calldata is rebuilt from the arguments, so both forms are byte for
// byte the same transaction, and it is this transaction that gets dry-run.
import { decodeFunctionData, encodeFunctionData, parseAbi, toFunctionSignature } from "viem";
import { KYBER_ABI, LIFI_ABI } from "./calldata.mjs";

const FLOWFI_ABI = parseAbi([
  "struct Leg { address target; address spender; uint256 amountIn; bytes data; uint8 mode; }",
  "function swap(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, Leg[] legs, address recipient, uint256 deadline) returns (uint256)",
]);
const ABIS = { FlowFi: FLOWFI_ABI, KyberSwap: KYBER_ABI, "LI.FI": LIFI_ABI };

// Struct -> array in the ABI's field order; numbers become decimal strings so none loses precision in JSON.
function plain(param, value) {
  if (param.type.endsWith("]")) return value.map((v) => plain({ ...param, type: param.type.replace(/\[\d*\]$/, "") }, v));
  if (param.type === "tuple") return param.components.map((c) => plain(c, value[c.name]));
  if (typeof value === "bigint" || typeof value === "number") return value.toString();
  if (typeof value === "boolean") return value;
  // Text comes from an outside API and ends up in front of an AI agent, or in a shell command. Only plain identifiers pass.
  if (param.type === "string") { if (!/^[A-Za-z0-9._-]{0,64}$/.test(value)) throw new Error("unexpected text in calldata"); return value; }
  if (!/^0x[0-9a-fA-F]*$/.test(value)) throw new Error("unexpected value in calldata");
  return value;
}

// The "function" and "args" fields for a call built here.
export function plainArgs(abi, functionName, args) {
  const fn = abi.find((x) => x.type === "function" && x.name === functionName);
  return { function: toFunctionSignature(fn), args: fn.inputs.map((p, i) => plain(p, args[i])) };
}

// Returns { data, function, args } or null if the calldata isn't a known call.
export function toCall(source, data) {
  try {
    const abi = ABIS[source];
    const { functionName, args } = decodeFunctionData({ abi, data });
    const fn = abi.find((x) => x.type === "function" && x.name === functionName);
    return { data: encodeFunctionData({ abi, functionName, args }), function: toFunctionSignature(fn), args: fn.inputs.map((p, i) => plain(p, args[i])) };
  } catch { return null; }
}

// `circle wallet execute` commands. Every argument is quoted, and none can contain a quote (see plain()).
// --address is the taker: a transaction built for somebody else's address can't be sent from the agent's wallet.
const quoted = (a) => `'${typeof a === "string" ? a : JSON.stringify(a)}'`;
// value: native coin sent along, in whole units ("0.05"), or null.
export const circleCommand = (contract, fn, args, taker, chain = "ARC", value = null) =>
  `circle wallet execute ${[fn, ...args].map(quoted).join(" ")} --contract ${contract} --address ${taker} --chain ${chain}${value ? ` --amount ${value}` : ""}`;
