import * as ecc from "@bitcoinerlab/secp256k1";
import { AddressType, getAddressInfo, hexToUnit8Array, signPsbt } from "@bigmi/core";
import { address, initEccLib, networks, payments, Psbt } from "bitcoinjs-lib";
import type { RelayChainInfo, RelayDeposit } from "./relaySafety";

// A Relay deposit from a Bitcoin wallet: what is checked before the wallet is asked, the signature, and sending it.
// Loaded only for that. The signing details (Taproot key, P2SH script) are the ones LI.FI's own Bitcoin provider adds.

const net = networks.bitcoin;
const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const scriptOf = (a: string) => { try { initEccLib(ecc); return address.toOutputScript(a, net); } catch { return null; } };
const equal = (a: Uint8Array, b: Uint8Array | null) => !!b && a.length === b.length && a.every((x, i) => x === b[i]);

/** The network fee may be a little more than the quote says, and is never above 0.002 BTC. */
const maxFee = (quoted: bigint) => { const most = quoted + quoted / 5n + 500n; return most < 200_000n ? most : 200_000n; };

/** `quotedFee`: the network fee in the quote, in sats. True when the transaction only takes the user's coins, pays Relay's depository exactly the amount, marked with the order, and gives the rest back. */
export function bitcoinDepositOk(data: unknown, orderId: string, d: RelayDeposit, info: RelayChainInfo | undefined, quotedFee: bigint): boolean {
  const hex = (data as { psbt?: unknown } | null)?.psbt;
  if (!info?.depository || typeof hex !== "string") return false;
  const user = scriptOf(d.user), relay = scriptOf(info.depository);
  if (!user || !relay) return false;
  try {
    const psbt = Psbt.fromHex(hex, { network: net });
    let taken = 0n, given = 0n, paid = 0, marked = 0;
    for (const i of psbt.data.inputs) {
      if (!i.witnessUtxo || !equal(i.witnessUtxo.script, user)) return false;
      taken += BigInt(i.witnessUtxo.value);
    }
    for (const o of psbt.txOutputs) {
      const value = BigInt(o.value);
      given += value;
      if (equal(o.script, relay)) { if (value !== d.amountIn) return false; paid += 1; }
      else if (o.script[0] === 0x6a) { if (value !== 0n || !text(o.script).toLowerCase().includes(orderId.slice(2))) return false; marked += 1; }
      else if (!equal(o.script, user)) return false;
    }
    const fee = taken - given;
    return paid === 1 && marked === 1 && fee > 0n && fee <= maxFee(quotedFee);
  } catch { return false; }
}

type BtcClient = Parameters<typeof signPsbt>[0] & { account?: { address: string; publicKey?: string } };

/** Asks the wallet to sign, and returns the finished transaction. */
export async function signBitcoin(psbtHex: string, user: string, client: BtcClient): Promise<{ hex: string; txid: string }> {
  initEccLib(ecc);
  if (client.account?.address !== user) throw new Error("Your Bitcoin wallet switched accounts. Connect it again. Nothing was sent.");
  const psbt = Psbt.fromHex(psbtHex, { network: net }), type = getAddressInfo(user).type, key = client.account.publicKey;
  psbt.data.inputs.forEach((input, n) => {
    if (type === AddressType.p2tr) {
      if (!input.tapInternalKey && key) { const k = hexToUnit8Array(key); psbt.updateInput(n, { tapInternalKey: k.length === 32 ? k : k.subarray(1, 33) }); }
      if (!input.sighashType) psbt.updateInput(n, { sighashType: 1 });
    }
    if (type === AddressType.p2sh && !input.redeemScript && key) psbt.updateInput(n, { redeemScript: payments.p2wpkh({ pubkey: hexToUnit8Array(key), network: net }).output });
  });
  const signed = await signPsbt(client, { psbt: psbt.toHex(), inputsToSign: [{ address: user, sigHash: 1, signingIndexes: psbt.data.inputs.map((_, n) => n) }], finalize: false });
  const done = Psbt.fromHex(signed, { network: net });
  done.data.inputs.forEach((i, n) => { if (!i.finalScriptSig && !i.finalScriptWitness) done.finalizeInput(n); });
  const tx = done.extractTransaction();
  return { hex: tx.toHex(), txid: tx.getId() };
}

/** Sends it through one service after the other. True once one has it; false when none said so, which doesn't prove that nobody has it. */
export async function broadcastBitcoin(hex: string, txid: string, urls: string[]): Promise<boolean> {
  const known = (t: string) => t.toLowerCase().includes(txid) || /already (in block chain|known|in mempool)|txn-already/i.test(t);
  const ways: (() => Promise<Response>)[] = [
    ...["https://mempool.space/api/tx", "https://blockstream.info/api/tx"].map((u) => () => fetch(u, { method: "POST", body: hex, signal: AbortSignal.timeout(15_000) })),
    ...urls.map((u) => () => fetch(u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendrawtransaction", params: [hex] }), signal: AbortSignal.timeout(15_000) })),
  ];
  for (const way of ways) {
    try { if (known(await (await way()).text())) return true; } catch { /* the next one */ }
  }
  return false;
}
