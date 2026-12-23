import type { Hex } from "viem";

// Shared by the Circle bridge screens: the recovery record of a transfer that isn't finished, and what really
// happened to a transaction after the wallet sent it.

type PendingRecord = { address?: string };

/** One recovery record per wallet, under `<name>-<address>`. Older versions kept one record for all wallets under
 *  `<name>`; it is still read, for the wallet it belongs to. */
export function pendingStore<T extends PendingRecord>(name: string, address: string) {
  const key = `${name}-${address.toLowerCase()}`;
  const mine = (k: string): T | null => {
    try {
      const p = JSON.parse(localStorage.getItem(k) ?? "null") as T | null;
      return p?.address?.toLowerCase() === address.toLowerCase() ? p : null;
    } catch { return null; }
  };
  return {
    read: () => mine(key) ?? mine(name),
    save: (p: T) => { try { localStorage.setItem(key, JSON.stringify(p)); } catch { /* ignore */ } },
    clear: () => {
      try {
        localStorage.removeItem(key);
        if (mine(name)) localStorage.removeItem(name);
      } catch { /* ignore */ }
    },
  };
}

export const UNFINISHED_ELSEWHERE = "You already have an unfinished transfer. Refresh this page and finish it first.";

/** The user cancelled or replaced the transaction in their wallet after sending it. */
export class TxReplaced extends Error {
  constructor() { super("The transaction was cancelled in your wallet. Nothing was sent."); }
}

type Receipt = { status: string; transactionHash: Hex };
type ReceiptClient<R extends Receipt> = {
  waitForTransactionReceipt: (args: { hash: Hex; onReplaced?: (r: { reason: "cancelled" | "replaced" | "repriced" }) => void }) => Promise<R>;
};

/** Waits for a transaction and returns its receipt. If the wallet sped it up, the receipt carries the new hash,
 *  the only one Circle knows. If it was cancelled or replaced, the receipt says "success" for a transaction that
 *  isn't ours, so this throws TxReplaced instead. */
export async function minedTx<R extends Receipt>(client: ReceiptClient<R>, hash: Hex): Promise<R> {
  let reason: string | null = null;
  const receipt = await client.waitForTransactionReceipt({ hash, onReplaced: (r) => { reason = r.reason; } });
  if (reason === "cancelled" || reason === "replaced") throw new TxReplaced();
  return receipt;
}
