import {
  createPublicClient, http, encodeAbiParameters, encodeFunctionData, parseAbiParameters, parseAbi, parseEventLogs, concat, pad, size, stringToHex, numberToHex,
  type Hex, type Log, type PublicClient,
} from "viem";
import type { SourceChain } from "./components/cctpSourceChains";

// Deposit into an Arc Earn vault straight from another chain, in one signature on that chain.
//
// Circle CCTP post-mint actions, using only Circle's own contracts: the burn on the source chain carries hook
// data telling Circle's GenericExecutor on Arc what to do with the minted USDC. Circle's Forwarding Service
// submits the Arc transaction (its fee is paid upfront in USDC on the source chain). The executor mints the USDC,
// hands it to Circle's DepositForHandler, and the handler calls the vault's ERC-4626 deposit(amount, user), so the
// vault shares go straight to the user. Mint and deposit happen in one transaction: if the deposit reverts, the
// mint reverts too and the transfer waits, signed by Circle, until it is completed (see finishOnArc in the UI).
// That is why the UI checks the vault accepts the deposit before the user signs.
//
// Wire format, checked against Circle's App Kit 1.24 (buildDepositForGenericExecutorPayload,
// buildForwardingHookDataWithPayload) and Circle's HookDataLib, and simulated against the real Arc vaults:
//   hookData = cctp-forward frame (version 1, length 0) ‖ circle-generic-executor frame (version 1, length n) ‖ payload
//   payload  = abi.encode(uint8 1, bytes32 recoveryAddress, address handler, bytes handlerData)
//   handlerData (DepositForHandler) = abi.encode(address target, address spender, bytes calldata, uint256[] amountIndices)
//   calldata = vault.deposit(0, user); the handler writes the minted amount at byte offset 4.
// Addresses: Circle "CCTP contract addresses" (mainnet).

export const ARC_DOMAIN = 26;
export const IRIS_API = "https://iris-api.circle.com";
export const TOKEN_MESSENGER_WITH_FEES = "0x71f54F818671cD0D7ea140Da213e5C8b5C92a408" as const;
export const GENERIC_EXECUTOR = "0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7" as const;
export const DEPOSIT_FOR_HANDLER = "0x16529813203f77E036576666336554a1210dce4D" as const;
const MESSAGE_TRANSMITTER = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64" as const;
const USED_NONCES_ABI = parseAbi(["function usedNonces(bytes32 nonce) view returns (uint256)"]);
// Set to false to hide "From another chain" in Earn.
const ENABLED = true;
export const crossChainEarnReady = () => ENABLED;

export const TMWF_ABI = parseAbi([
  "function depositForBurnWithHookAndFees(uint256 amount,uint32 destinationDomain,bytes32 mintRecipient,address burnToken,bytes32 destinationCaller,bytes hookData,(bytes signedQuote,address refundAddress) claim) payable",
  "function getFee(bytes signedQuote) pure returns (uint256 totalFee,address feeToken)",
]);
export const EXECUTOR_ABI = parseAbi(["function execute(bytes message, bytes attestation)"]);
const EXECUTOR_EVENTS = parseAbi(["event Executed(bytes4 indexed transport,uint8 version,address indexed handler,address indexed token,uint256 amount,bytes32 nonce)"]);
const VAULT_ABI = parseAbi(["function deposit(uint256 assets, address receiver) returns (uint256)"]);
const ARC_USDC = "0x3600000000000000000000000000000000000000" as const;

const frame = (name: string, version: number, length: number) =>
  concat([pad(stringToHex(name), { size: 24, dir: "right" }), numberToHex(version, { size: 4 }), numberToHex(length, { size: 4 })]);

/** Hook data for one deposit: the vault shares go to the user's own address on Arc. */
export function buildEarnHook(user: `0x${string}`, vault: `0x${string}`): Hex {
  const depositCall = encodeFunctionData({ abi: VAULT_ABI, functionName: "deposit", args: [0n, user] });
  const handlerData = encodeAbiParameters(parseAbiParameters("address,address,bytes,uint256[]"), [vault, vault, depositCall, [4n]]);
  const payload = encodeAbiParameters(parseAbiParameters("uint8,bytes32,address,bytes"), [1, pad(user), DEPOSIT_FOR_HANDLER, handlerData]);
  const hook = concat([frame("cctp-forward", 1, 0), frame("circle-generic-executor", 1, size(payload)), payload]);
  if (size(hook) > 1024) throw new Error("Hook data too large.");
  return hook;
}

const HANDLER_ABI = parseAbi([
  "struct ExecutionContext { uint32 sourceDomain; bytes sender; bytes32 nonce; bytes32 recoveryAddress; bytes32 tokenId; address token; uint256 amount; }",
  "function handle(ExecutionContext ctx, bytes data)",
]);

/** Dry run of the exact Arc step: Circle's handler, called as the executor, deposits `amount` into the vault for
 *  the user (eth_call, USDC given to the handler by a balance override). False means the Arc side would revert now,
 *  so the user isn't asked to sign. Morpho V2 vaults report maxDeposit = 0, so it can't be used for this check. */
export async function vaultAccepts(arc: PublicClient, vault: `0x${string}`, user: `0x${string}`, amount: bigint): Promise<boolean> {
  const depositCall = encodeFunctionData({ abi: VAULT_ABI, functionName: "deposit", args: [0n, user] });
  const handlerData = encodeAbiParameters(parseAbiParameters("address,address,bytes,uint256[]"), [vault, vault, depositCall, [4n]]);
  const data = encodeFunctionData({
    abi: HANDLER_ABI, functionName: "handle",
    args: [{ sourceDomain: 0, sender: "0x", nonce: `0x${"00".repeat(32)}`, recoveryAddress: pad(user), tokenId: `0x${"00".repeat(32)}`, token: ARC_USDC, amount }, handlerData],
  });
  try {
    // Arc USDC is the native balance (18 decimals) seen through a 6-decimal ERC-20.
    await arc.call({ account: GENERIC_EXECUTOR, to: DEPOSIT_FOR_HANDLER, data, stateOverride: [{ address: DEPOSIT_FOR_HANDLER, balance: amount * 10n ** 12n + 10n ** 18n }] });
    return true;
  } catch {
    return false;
  }
}

export interface EarnQuote {
  signedQuote: Hex;
  fee: bigint;
  expiresAt: number | null; // unix seconds; null when the quote expires by block number
  hook: Hex;
  amount: bigint;
  fast: boolean;
}

/** Circle's signed fee quote. It binds the forwarding to this exact hook data. */
export async function fetchEarnQuote(src: SourceChain, amount: bigint, hook: Hex, signal?: AbortSignal): Promise<EarnQuote> {
  const requests: object[] = [{ type: "FORWARD", params: { destinationCaller: pad(GENERIC_EXECUTOR), hookData: hook } }];
  if (src.fastTransfer) requests.unshift({ type: "PRE_FINALITY" });
  const res = await fetch(`${IRIS_API}/v2/quote/burn/usdc/${src.domain}/${ARC_DOMAIN}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ amount: amount.toString(), feeToken: src.usdc, requests }),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j) {
    const code = String(j?.code ?? j?.error ?? j?.message ?? "");
    if (/SERVICE_NOT_ENABLED/i.test(code) || res.status === 503) throw new Error(`Deposits from ${src.name} aren't available yet.`);
    throw new Error("Couldn't get a fee quote from Circle. Please try again.");
  }
  if (String(j.burnAmount) !== amount.toString()) throw new Error("Circle quoted a different amount. Please try again.");
  if (String(j.feeToken).toLowerCase() !== src.usdc.toLowerCase()) throw new Error("Circle quoted a different fee token. Please try again.");
  if (typeof j.signedQuote !== "string" || !/^0x[0-9a-fA-F]+$/.test(j.signedQuote)) throw new Error("Circle returned an invalid quote.");
  return {
    signedQuote: j.signedQuote as Hex,
    fee: BigInt(j.feeTotalAmount),
    expiresAt: j?.expiry?.mode === "TIMESTAMP" ? Number(j.expiry.expiresAt) : null,
    hook, amount, fast: src.fastTransfer,
  };
}

/** The fee the source-chain contract will actually charge for this quote must match what we showed. */
export async function checkQuoteOnchain(src: SourceChain, q: EarnQuote): Promise<void> {
  const spc = createPublicClient({ chain: src.chain, transport: http() });
  const code = await spc.getCode({ address: TOKEN_MESSENGER_WITH_FEES });
  if (!code || code === "0x") throw new Error(`Deposits from ${src.name} aren't available yet.`);
  const [fee, token] = await spc.readContract({ address: TOKEN_MESSENGER_WITH_FEES, abi: TMWF_ABI, functionName: "getFee", args: [q.signedQuote] });
  if (token.toLowerCase() !== src.usdc.toLowerCase() || fee !== q.fee) throw new Error("Circle's fee changed. Please review it again.");
}

export const quoteFresh = (q: EarnQuote, marginSec = 40) => q.expiresAt === null || q.expiresAt - Date.now() / 1000 > marginSec;

export type ForwardStatus =
  | { state: "pending" }
  | { state: "complete"; arcTx: Hex }
  | { state: "failed"; message?: Hex; attestation?: Hex };

/** Where Circle is with the delivery on Arc, from Iris. */
export async function forwardStatus(src: SourceChain, burnTx: Hex): Promise<ForwardStatus> {
  const res = await fetch(`${IRIS_API}/v2/messages/${src.domain}?transactionHash=${burnTx}`);
  if (!res.ok) return { state: "pending" };
  const j = await res.json().catch(() => null);
  const m = j?.messages?.[0];
  if (!m) return { state: "pending" };
  const fwd = String(m.forwardState ?? "").toUpperCase();
  const tx = typeof m.forwardTxHash === "string" && /^0x[0-9a-fA-F]{64}$/.test(m.forwardTxHash) ? (m.forwardTxHash as Hex) : null;
  if (fwd === "COMPLETE" && tx) return { state: "complete", arcTx: tx };
  if (fwd === "FAILED") {
    const ok = (v: unknown) => typeof v === "string" && /^0x[0-9a-fA-F]+$/.test(v) && v.length > 2;
    return { state: "failed", message: ok(m.message) ? (m.message as Hex) : undefined, attestation: ok(m.attestation) ? (m.attestation as Hex) : undefined };
  }
  return { state: "pending" };
}

/** True when the Arc transaction ran Circle's deposit handler for this transfer. */
export async function depositConfirmed(arc: PublicClient, arcTx: Hex): Promise<boolean> {
  const rc = await arc.getTransactionReceipt({ hash: arcTx });
  if (rc.status !== "success") return false;
  return ranDeposit(rc.logs);
}

/** True when these logs show Circle's executor running its deposit handler. */
export function ranDeposit(all: Log[]): boolean {
  const logs = parseEventLogs({ abi: EXECUTOR_EVENTS, logs: all.filter((l) => l.address.toLowerCase() === GENERIC_EXECUTOR.toLowerCase()) });
  return logs.some((l) => l.args.handler.toLowerCase() === DEPOSIT_FOR_HANDLER.toLowerCase());
}

/** True when Arc has already received this CCTP message. */
export async function messageUsed(arc: PublicClient, message: Hex): Promise<boolean> {
  const used = await arc.readContract({ address: MESSAGE_TRANSMITTER, abi: USED_NONCES_ABI, functionName: "usedNonces", args: [`0x${message.slice(26, 90)}`] });
  return used > 0n;
}
