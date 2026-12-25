import {
  address, appendTransactionMessageInstructions, compileTransaction, createTransactionMessage, getBase58Decoder, getTransactionDecoder, getTransactionEncoder,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash, AccountRole, type Blockhash,
} from "@solana/kit";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import type { SolanaInstruction } from "./relaySafety";

// Sends the one deposit that relaySafety.ts let through, from the user's Solana wallet. Loaded only for that.

type Sent = { signature: string; /** False once the network can't include it any more. */ alive: () => Promise<boolean>; /** null: not seen yet. */ result: () => Promise<"ok" | "failed" | null> };
type SignInput = { account: WalletAccount; chain: string; transaction: Uint8Array };
type SendFeature = { signAndSendTransaction: (i: SignInput) => Promise<readonly { signature: Uint8Array }[]> };
type SignFeature = { signTransaction: (i: SignInput) => Promise<readonly { signedTransaction: Uint8Array }[]> };

/** Asks each RPC in turn until one answers. */
async function rpc<T>(urls: string[], method: string, params: unknown[]): Promise<T> {
  let last: unknown;
  for (const url of urls) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(12_000) });
      const d = (await r.json()) as { result?: T; error?: { message?: string } };
      if (d?.result !== undefined) return d.result;
      last = new Error(d?.error?.message ?? `HTTP ${r.status}`);
    } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error("Solana didn't answer.");
}

const role = (k: { isSigner: boolean; isWritable: boolean }) =>
  k.isSigner ? (k.isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER) : k.isWritable ? AccountRole.WRITABLE : AccountRole.READONLY;
const bytes = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

/** The unsigned transaction: these instructions, paid by the user, without lookup tables, so the wallet shows every address. */
export function buildSolanaTransaction(list: SolanaInstruction[], user: string, life: { blockhash: string; lastValidBlockHeight: bigint }): Uint8Array {
  const empty = setTransactionMessageLifetimeUsingBlockhash({ blockhash: life.blockhash as Blockhash, lastValidBlockHeight: life.lastValidBlockHeight }, setTransactionMessageFeePayer(address(user), createTransactionMessage({ version: 0 })));
  const message = appendTransactionMessageInstructions(list.map((i) => ({ programAddress: address(i.programId), accounts: i.keys.map((k) => ({ address: address(k.pubkey), role: role(k) })), data: bytes(i.data) })), empty);
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

export async function sendSolana(list: SolanaInstruction[], user: string, wallet: Wallet, urls: string[]): Promise<Sent> {
  const account = wallet.accounts.find((a) => a.address === user);
  if (!account) throw new Error("Your Solana wallet switched accounts. Connect it again. Nothing was sent.");
  if (!urls.length) throw new Error("Solana can't be reached right now. Nothing was sent.");
  const { value: life } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(urls, "getLatestBlockhash", [{ commitment: "confirmed" }])
    .catch((e: unknown) => { throw new Error("Solana can't be reached right now. Nothing was sent. Please try again.", { cause: e }); });
  const transaction = buildSolanaTransaction(list, user, { blockhash: life.blockhash, lastValidBlockHeight: BigInt(life.lastValidBlockHeight) });
  const input: SignInput = { account, chain: "solana:mainnet", transaction };
  const send = wallet.features["solana:signAndSendTransaction"] as SendFeature | undefined, sign = wallet.features["solana:signTransaction"] as SignFeature | undefined;

  let raw: Uint8Array;
  if (send) [{ signature: raw }] = await send.signAndSendTransaction(input);
  else if (sign) {
    const [{ signedTransaction }] = await sign.signTransaction(input);
    const own = getTransactionDecoder().decode(signedTransaction).signatures[address(user)];
    if (!own) throw new Error("The wallet didn't sign the transaction. Nothing was sent.");
    raw = new Uint8Array(own);
    let wire = ""; for (const b of signedTransaction) wire += String.fromCharCode(b);
    await rpc(urls, "sendTransaction", [btoa(wire), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 5 }]);
  } else throw new Error("This Solana wallet can't sign this transfer. Please pick another route.");

  const signature = getBase58Decoder().decode(raw);
  return {
    signature,
    alive: async () => (await rpc<{ value: boolean }>(urls, "isBlockhashValid", [life.blockhash, { commitment: "processed" }])).value,
    result: async () => {
      const { value: [st] } = await rpc<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>(urls, "getSignatureStatuses", [[signature], { searchTransactionHistory: true }]);
      if (!st) return null;
      return st.err ? "failed" : st.confirmationStatus === "processed" ? null : "ok";
    },
  };
}
