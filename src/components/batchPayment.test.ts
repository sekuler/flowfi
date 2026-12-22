// Batch payment: reading the list, and sending it once.
import { beforeEach, describe, expect, it } from "vitest";
import { decodeFunctionData, erc20Abi, type PublicClient } from "viem";
import { MULTISEND, TOKENS, hasAmounts, parse, parseAmount, parseEqual, runBatch, setBatchClient } from "./batchPayment";
import { TxOutcomeUnknown } from "./UnconfirmedTx";

const ME = "0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da" as const, A = "0x1111111111111111111111111111111111111111", B = "0x2222222222222222222222222222222222222222";
const [USDC, , BTC] = TOKENS;

describe("the list", () => {
  it("custom amounts: comma, semicolon, tab and spaces, and 8 decimals for cirBTC", () => {
    expect(parse(`${A}, 25\n${B};10.5\n\n${A}\t3`, USDC, ME).map((r) => r.amount)).toEqual([25_000000n, 10_500000n, 3_000000n]);
    expect(parse(`${A} 0.00000001`, BTC, ME)[0].amount).toBe(1n);
  });
  it("a line that can be read two ways is refused, not guessed", () => { for (const t of [`${A}, 1,000`, `${A}`, `${A} 5 USDC`, `5, ${A}`, `${A}, -5`, `${A}, 0`, `${A}, abc`, `${A}, 1e6`]) { const r = parse(t, USDC, ME); expect(r).toHaveLength(1); expect(r[0].error, t).toBeTruthy(); expect(r[0].amount, t).toBeUndefined(); } });
  it("own address, token contracts and broken addresses are refused", () => { for (const a of [ME, USDC.address, BTC.address, A.slice(0, 41), "vitalik.eth", ME.replace("77D4", "77d4")]) { expect(parse(`${a}, 5`, USDC, ME)[0].error, a).toBeTruthy(); expect(parseEqual(a, 5n, ME)[0].error, a).toBeTruthy(); } });
  it("same amount for everyone", () => { expect(parseEqual(`${A} ${B},${A}`, 5n, ME).map((r) => r.amount)).toEqual([5n, 5n, 5n]); expect(parseEqual(A, 0n, ME)[0].amount).toBeUndefined(); expect(hasAmounts(`${A}, 5`)).toBe(true); expect(hasAmounts(`${A}\n${B}`)).toBe(false); expect(parseAmount("1,5", 6)).toBe(1_500000n); });
});

describe("sending", () => {
  let allowance: bigint, result: string | Error, calls: { to: string; data: `0x${string}` }[], sim: boolean;
  beforeEach(() => {
    allowance = 0n; result = "success"; calls = []; sim = true;
    setBatchClient({ readContract: async () => allowance, simulateContract: async (a: object) => { if (!sim) throw new Error("reverted: blacklisted"); return { request: a }; },
      waitForTransactionReceipt: async () => { if (calls.at(-1)!.to.toLowerCase() !== MULTISEND.toLowerCase()) return { status: "success" }; if (result instanceof Error) throw result; return { status: result }; } } as unknown as PublicClient);
  });
  const provider = { request: async (c: { method: string; params?: { to: string; data: `0x${string}` }[] }) => { if (c.method === "eth_chainId") return "0x13b2"; if (c.method === "eth_sendTransaction") { calls.push(c.params![0]); return `0x${"c3".repeat(32)}`; } return null; } } as never;
  const rows = [{ address: A, amount: 5n }, { address: B, amount: 7n }] as { address: `0x${string}`; amount: bigint }[];
  const go = (r = rows) => runBatch({ provider, me: ME, token: USDC, rows: r, onStep: () => {}, onSent: () => {} });
  it("approves exactly the total to FlowFiMultiSend, then sends once", async () => { await go(); expect(calls).toHaveLength(2); const d = decodeFunctionData({ abi: erc20Abi, data: calls[0].data }); expect(d.args).toEqual([MULTISEND, 12n]); expect(calls[1].to.toLowerCase()).toBe(MULTISEND.toLowerCase()); });
  it("no approval when one covers it", async () => { allowance = 12n; await go(); expect(calls).toHaveLength(1); });
  it("a batch that would fail is never sent", async () => { allowance = 12n; sim = false; await expect(go()).rejects.toThrow(/blacklisted/); expect(calls).toHaveLength(0); });
  it("sent, but the result can't be read: the screen gets the hash, not a failure that invites a second payment", async () => { result = new Error("timeout"); const e = await go().catch((x) => x); expect(e).toBeInstanceOf(TxOutcomeUnknown); expect(e.hash).toBe(`0x${"c3".repeat(32)}`); });
  it("a revert is an error; an empty or oversized batch goes nowhere", async () => { result = "reverted"; await expect(go()).rejects.toThrow(/reverted/); calls = []; await expect(go([])).rejects.toThrow(); await expect(go(Array(201).fill(rows[0]))).rejects.toThrow(); expect(calls).toHaveLength(0); });
});
