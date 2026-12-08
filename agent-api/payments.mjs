// Payment checks done by FlowFi itself, before any work and before Circle is asked to settle:
//  - the authorization is really signed by the payer, still in its time window, unused onchain, and funded
//  - one payment buys one answer: used payments are remembered on disk, across restarts
//  - a payment whose settlement outcome is unknown may only be retried for the very same request
import { appendFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createPublicClient, http, erc20Abi, getAddress, isAddress, verifyTypedData } from "viem";

const RPC = {
  5042: process.env.ARC_RPC_URL || "https://rpc.mainnet.arc.io",
  5042002: process.env.ARC_TESTNET_RPC_URL || "https://rpc.testnet.arc.io",
  8453: process.env.BASE_RPC_URL || "https://mainnet.base.org",
};
const clients = new Map();
function client(chainId) {
  if (!clients.has(chainId)) clients.set(chainId, createPublicClient({ transport: http(RPC[chainId], { timeout: 8000 }) }));
  return clients.get(chainId);
}

const AUTH_STATE_ABI = [{ type: "function", name: "authorizationState", stateMutability: "view",
  inputs: [{ name: "authorizer", type: "address" }, { name: "nonce", type: "bytes32" }], outputs: [{ name: "", type: "bool" }] }];
const TYPES = { TransferWithAuthorization: [
  { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
  { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" } ] };

// Shape check only. Returns { key, auth, signature } or { error }.
export function readPayment(payload, network) {
  const auth = payload?.payload?.authorization || {};
  const signature = payload?.payload?.signature;
  const num = (v) => /^\d{1,20}$/.test(String(v));
  if (!isAddress(String(auth.from || ""), { strict: false }) || !isAddress(String(auth.to || ""), { strict: false })) return { error: "authorization addresses are invalid" };
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(auth.nonce || ""))) return { error: "authorization nonce must be 32 bytes" };
  if (!num(auth.validAfter) || !num(auth.validBefore) || !num(auth.value)) return { error: "authorization numbers are invalid" };
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{2,20000}$/.test(signature)) return { error: "signature is missing or invalid" };
  const key = `${network}:${String(auth.from).toLowerCase()}:${String(auth.nonce).toLowerCase()}`;
  return { key, auth, signature };
}

// Returns null if the payment can be settled, { error } if it can't, { unavailable } if it couldn't be checked.
export async function verifyPayment({ auth, signature }, net) {
  const now = Math.floor(Date.now() / 1000);
  if (Number(auth.validAfter) > now) return { error: "authorization is not valid yet" };
  if (Number(auth.validBefore) <= now + 10) return { error: "authorization has expired or expires too soon" };
  const from = getAddress(String(auth.from).toLowerCase());
  const pc = client(net.chainId);
  try {
    const [used, balance] = await Promise.all([
      pc.readContract({ address: net.asset, abi: AUTH_STATE_ABI, functionName: "authorizationState", args: [from, auth.nonce] }),
      pc.readContract({ address: net.asset, abi: erc20Abi, functionName: "balanceOf", args: [from] }),
    ]);
    if (used) return { error: "this payment was already used" };
    if (balance < BigInt(auth.value)) return { error: "not enough USDC for this payment" };
    const typed = {
      address: from, signature, types: TYPES, primaryType: "TransferWithAuthorization",
      domain: { name: net.extra.name, version: net.extra.version, chainId: net.chainId, verifyingContract: net.asset },
      message: { from, to: getAddress(String(auth.to).toLowerCase()), value: BigInt(auth.value),
        validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore), nonce: auth.nonce },
    };
    // Normal wallets are checked locally; smart-contract wallets (e.g. agent wallets) need the chain.
    let valid = false;
    try { valid = await verifyTypedData(typed); } catch { /* not a plain wallet signature */ }
    if (!valid) valid = await pc.verifyTypedData(typed);
    return valid ? null : { error: "signature does not match the payer" };
  } catch (e) {
    console.error("payment check failed:", e?.shortMessage || e?.message);
    return { unavailable: true };
  }
}

export const requestHash = (header, pathAndQuery) => createHash("sha256").update(`${header}\n${pathAndQuery}`).digest("hex");

// Ledger lines: "P <key> <requestHash>" (settling), "U <key>" (used), "C <key>" (settlement refused, free again).
export function openLedger(file) {
  appendFileSync(file, ""); // fail at startup, not after taking money, if the file can't be written
  const used = new Set(), pending = new Map();
  const apply = (type, key, hash) => {
    if (type === "P") pending.set(key, hash);
    if (type === "U") { used.add(key); pending.delete(key); }
    if (type === "C") pending.delete(key);
  };
  for (const line of readFileSync(file, "utf8").split("\n")) { const [type, key, hash] = line.split(" "); if (key) apply(type, key, hash); }
  const write = (type, key, hash) => {
    apply(type, key, hash);
    try { appendFileSync(file, `${type} ${key}${hash ? ` ${hash}` : ""}\n`); } catch (e) { console.error("ledger write failed:", e.message); }
  };
  return {
    isUsed: (key) => used.has(key),
    pendingHash: (key) => pending.get(key),
    markPending: (key, hash) => write("P", key, hash),
    markUsed: (key) => write("U", key),
    clear: (key) => write("C", key),
  };
}
