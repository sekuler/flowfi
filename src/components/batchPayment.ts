import { createPublicClient, createWalletClient, custom, http, erc20Abi, parseUnits, isAddress, getAddress, type EIP1193Provider, type PublicClient } from "viem";
import { arcMainnet, ARC_MAINNET_CHAIN_ID_HEX } from "../chains";
import { receiptOrUnknown } from "./UnconfirmedTx";

// Batch payment on Arc Mainnet: reading the recipient list and sending it through FlowFiMultiSend
// (contracts/mainnet/FlowFiMultiSend.sol). The screen is BatchSendOnArc.tsx; tests are in batchPayment.test.ts.

export const MULTISEND = "0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761" as const;
export const MAX_RECIPIENTS = 200;

export type Tok = { symbol: "USDC" | "EURC" | "cirBTC"; address: `0x${string}`; decimals: number };
export const TOKENS: Tok[] = [
  { symbol: "USDC", address: "0x3600000000000000000000000000000000000000", decimals: 6 },
  { symbol: "EURC", address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", decimals: 6 },
  { symbol: "cirBTC", address: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0", decimals: 8 },
];

const multiSendAbi = [
  {
    type: "function", name: "multiSend", stateMutability: "nonpayable",
    inputs: [{ name: "token", type: "address" }, { name: "recipients", type: "address[]" }, { name: "amounts", type: "uint256[]" }],
    outputs: [],
  },
] as const;

async function switchToArc(provider: EIP1193Provider) {
  const cur = (await provider.request({ method: "eth_chainId" })) as string;
  if (cur.toLowerCase() === ARC_MAINNET_CHAIN_ID_HEX.toLowerCase()) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: ARC_MAINNET_CHAIN_ID_HEX }] });
  } catch (e: unknown) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: ARC_MAINNET_CHAIN_ID_HEX, chainName: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.arc.io"], blockExplorerUrls: ["https://arc.etherscan.io"] }],
    });
  }
}

export type Row = { line: number; address?: `0x${string}`; amount?: bigint; error?: string };

export function parseAmount(v: string, decimals: number): bigint | null {
  const t = v.trim().replace(",", ".");
  if (!t) return null;
  try { return parseUnits(t, decimals); } catch { return null; }
}

function checkAddr(a: string, self: string): { addr?: `0x${string}`; error?: string } {
  if (!isAddress(a)) return { error: "Not a valid address" };
  const addr = getAddress(a);
  if (addr.toLowerCase() === self.toLowerCase()) return { error: "This is your own address" };
  if (TOKENS.some((t) => t.address.toLowerCase() === addr.toLowerCase())) return { error: "This is a token contract, not a wallet" };
  return { addr };
}

// Same amount for everyone: paste addresses in any layout (one per line, or separated by commas/spaces).
export function parseEqual(text: string, amount: bigint | null, self: string): Row[] {
  const rows: Row[] = [];
  text.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean).forEach((a, i) => {
    const row: Row = { line: i + 1 };
    const { addr, error } = checkAddr(a, self);
    if (error) { row.error = `"${a.length > 14 ? a.slice(0, 12) + "…" : a}": ${error}`; rows.push(row); return; }
    row.address = addr;
    if (amount !== null && amount > 0n) row.amount = amount;
    rows.push(row);
  });
  return rows;
}

// True when the list looks like "address, amount" lines (e.g. a CSV), so it belongs in Custom amounts.
export function hasAmounts(text: string): boolean {
  return text.split(/\r?\n/).some((raw) => {
    const parts = raw.trim().split(/[\s,;]+/).filter(Boolean);
    return parts.length === 2 && isAddress(parts[0]) && /^\d+([.,]\d+)?$/.test(parts[1]);
  });
}

// Custom amounts: one recipient per line, "address, amount". Comma, semicolon, tab or spaces all work.
export function parse(text: string, token: Tok, self: string): Row[] {
  const rows: Row[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const parts = line.split(/[\s,;]+/).filter(Boolean);
    const row: Row = { line: i + 1 };
    if (parts.length !== 2) { row.error = "Use the format: address, amount"; rows.push(row); return; }
    const [a, amt] = parts;
    const { addr, error } = checkAddr(a, self);
    if (error || !addr) { row.error = error; rows.push(row); return; }
    let v: bigint;
    try { v = parseUnits(amt.replace(",", "."), token.decimals); } catch { row.error = "Not a valid amount"; rows.push(row); return; }
    if (v <= 0n) { row.error = "Amount must be more than 0"; rows.push(row); return; }
    row.address = addr; row.amount = v;
    rows.push(row);
  });
  return rows;
}

let pc: PublicClient | null = null;
const client = () => (pc ??= createPublicClient({ chain: arcMainnet, transport: http() }) as PublicClient);
export function setBatchClient(c: PublicClient) { pc = c; } // tests

// Approves exactly the batch total (only if needed), dry-runs the batch, then sends it. Resolves with the hash once it
// is confirmed. Throws TxOutcomeUnknown if it was sent but its result can't be read yet: sending again could then pay
// everybody twice, so the screen must keep checking instead.
export async function runBatch({ provider, me, token, rows, onStep, onSent }: {
  provider: EIP1193Provider; me: `0x${string}`; token: Tok; rows: { address: `0x${string}`; amount: bigint }[];
  onStep: (step: "approving" | "sending") => void; onSent: (hash: `0x${string}`) => void;
}): Promise<`0x${string}`> {
  if (!rows.length || rows.length > MAX_RECIPIENTS) throw new Error("Nothing was sent.");
  const total = rows.reduce((s, r) => s + r.amount, 0n);
  await switchToArc(provider);
  const wc = createWalletClient({ account: me, chain: arcMainnet, transport: custom(provider) });
  const allowance = await client().readContract({ address: token.address, abi: erc20Abi, functionName: "allowance", args: [me, MULTISEND] });
  if (allowance < total) {
    onStep("approving");
    const a = await wc.writeContract({ address: token.address, abi: erc20Abi, functionName: "approve", args: [MULTISEND, total] });
    if ((await client().waitForTransactionReceipt({ hash: a })).status === "reverted") throw new Error("The approval failed. Nothing was sent.");
  }
  onStep("sending");
  const { request } = await client().simulateContract({ account: me, address: MULTISEND, abi: multiSendAbi, functionName: "multiSend", args: [token.address, rows.map((r) => r.address), rows.map((r) => r.amount)] });
  const hash = await wc.writeContract(request);
  onSent(hash);
  if ((await receiptOrUnknown(client(), hash)).status === "reverted") throw new Error("The batch reverted onchain. Nothing was sent.");
  return hash;
}
