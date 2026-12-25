// Relay from and to Solana and Bitcoin: which quotes are let through, and how they are sent. The quotes are real answers
// of Relay's API (25 December 2026), each one then changed in a single place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as ecc from "@bitcoinerlab/secp256k1";
import { getTransactionDecoder, getCompiledTransactionMessageDecoder, getBase58Decoder } from "@solana/kit";
import { initEccLib, opcodes, payments, Psbt, script, Transaction } from "bitcoinjs-lib";
import fixtures from "../test/fixtures/relayQuotes.json";
import { BITCOIN, SOLANA, type RelayDeposit, type SolanaInstruction } from "./relaySafety";
import type { ExecUpdate, RelayQuote } from "./bridgeExec";

const wallets = vi.hoisted(() => ({ sol: null as unknown, btc: null as unknown }));
vi.mock("@lifi/sdk", () => ({ createClient: vi.fn(), executeRoute: vi.fn() }));
vi.mock("@lifi/sdk-provider-ethereum", () => ({ EthereumProvider: vi.fn() }));
vi.mock("@lifi/sdk-provider-solana", () => ({ SolanaProvider: vi.fn() }));
vi.mock("@lifi/sdk-provider-bitcoin", () => ({ BitcoinProvider: vi.fn() }));
vi.mock("./multiWallets", () => ({ getSolanaWallet: () => wallets.sol, bitcoinWalletClient: async () => wallets.btc }));
vi.mock("../txTracking", () => ({ trackLifiRoute: vi.fn() }));

const EVM = "0x000077d4cad5a94a505caea8d5a5c4c4eff969da", SOL = "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9", BTC = "bc1q4vxn43l44h30nkluqfxd9eckf45vr2awz38lwa";
const STRANGER = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const ARC = 5042, ARC_USDC = "0x3600000000000000000000000000000000000000", SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", NATIVE_SOL = "11111111111111111111111111111111";
type Name = keyof typeof fixtures.quotes;
type Loose = any;
const quote = (n: Name): Loose => structuredClone(fixtures.quotes[n]);
const amount = (n: Name) => BigInt(fixtures.quotes[n].details.currencyIn.amount);
const from = (n: Name, d: Partial<RelayDeposit>): RelayDeposit => ({ user: SOL, recipient: EVM, fromChainId: SOLANA, toChainId: ARC, fromToken: SOL_USDC, toToken: ARC_USDC, amountIn: amount(n), ...d });
const ASKS: Record<Name, RelayDeposit> = {
  "sol-usdc": from("sol-usdc", {}),
  "sol-sol": from("sol-sol", { fromToken: NATIVE_SOL }),
  "s-usdt": from("s-usdt", { fromToken: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB" }),
  "bonk-usdc": from("bonk-usdc", { fromToken: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" }),
  "btc-usdc": from("btc-usdc", { user: BTC, fromChainId: BITCOIN, fromToken: "bitcoin" }),
  "b-p2tr": from("b-p2tr", { user: fixtures.quotes["b-p2tr"].details.sender, fromChainId: BITCOIN, fromToken: "bitcoin" }),
  "b-sol": from("b-sol", { user: BTC, recipient: SOL, fromChainId: BITCOIN, fromToken: "bitcoin", toChainId: SOLANA, toToken: NATIVE_SOL }),
  "arc-sol": from("arc-sol", { user: EVM, recipient: SOL, fromChainId: ARC, fromToken: ARC_USDC, toChainId: SOLANA, toToken: SOL_USDC }),
  "arc-btc": from("arc-btc", { user: EVM, recipient: BTC, fromChainId: ARC, fromToken: ARC_USDC, toChainId: BITCOIN, toToken: "bitcoin" }),
};

let status: () => string, answer: (url: string, body: Loose) => Loose, asked: { url: string; body: Loose }[];
beforeEach(() => {
  asked = []; status = () => "success"; answer = () => undefined;
  vi.stubGlobal("window", { location: { origin: "https://www.flowfi.finance" } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
    let body: Loose = init?.body; try { body = JSON.parse(body); } catch { /* a raw Bitcoin transaction */ }
    asked.push({ url, body });
    const d = url.startsWith("/api/relay/chains") ? fixtures.chains : url.startsWith("/api/relay/intents/status") ? { status: status() } : answer(url, body);
    if (d === undefined) throw new Error("network down");
    return { ok: true, status: 200, json: async () => d, text: async () => (typeof d === "string" ? d : JSON.stringify(d)) };
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
async function load() { vi.resetModules(); return import("./bridgeExec"); }
const allowed = async (n: Name, change: (q: Loose, d: RelayDeposit) => void = () => {}) => {
  const q = quote(n), d = { ...ASKS[n] }; change(q, d);
  return (await load()).relayMixedAllowed(q as RelayQuote, d);
};
const instructions = (q: Loose) => q.steps[0].data.instructions as SolanaInstruction[];
const deposit = (q: Loose) => instructions(q).find((i) => i.programId === "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2")!;

describe("what Relay is asked", () => {
  it("uses Relay's own chain and coin names, and has refunds go to the sender", async () => {
    const { relayBody } = await load();
    expect(relayBody(ASKS["btc-usdc"])).toEqual({ user: BTC, recipient: EVM, refundTo: BTC, originChainId: 8253038, destinationChainId: ARC, originCurrency: "bc1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqmql8k8", destinationCurrency: ARC_USDC, amount: "500000", tradeType: "EXACT_INPUT" });
    expect(relayBody(ASKS["arc-sol"])).toMatchObject({ user: EVM, recipient: SOL, originChainId: ARC, destinationChainId: 792703809 });
  });
  it("asks the same as before between two EVM chains", async () => {
    const { relayBody } = await load();
    expect(relayBody({ user: EVM, recipient: EVM, fromChainId: 1, toChainId: ARC, fromToken: "0xa", toToken: "0xb", amountIn: 5n })).toEqual({ user: EVM, originChainId: 1, destinationChainId: ARC, originCurrency: "0xa", destinationCurrency: "0xb", amount: "5", tradeType: "EXACT_INPUT" });
  });
  it("adds the public key only for a 3... Bitcoin address", async () => {
    const { relayBody } = await load(), d = { ...ASKS["btc-usdc"], user: "3EktnHQD7RiAE6uzMj2ZifT9YgRrkSgzQX" };
    expect(relayBody(d, "02ab").additionalData).toEqual({ userPublicKey: "02ab" });
    expect(relayBody(ASKS["btc-usdc"], "02ab").additionalData).toBeUndefined();
  });
});

describe("quotes that are listed", () => {
  it.each(["sol-usdc", "sol-sol", "s-usdt", "btc-usdc", "b-p2tr", "b-sol", "arc-sol", "arc-btc"] as Name[])("lets Relay's real %s through", async (n) => { expect(await allowed(n)).toBe(true); });
  it("leaves Solana tokens that would be swapped on the way to LI.FI", async () => { expect(await allowed("bonk-usdc")).toBe(false); });

  const both: [string, (q: Loose, d: RelayDeposit) => void][] = [
    ["the order pays somebody else", (q) => { q.protocol.v2.orderData.output.payments[0].recipient = "0x000000000000000000000000000000000000bad1"; }],
    ["the order pays two addresses", (q) => { q.protocol.v2.orderData.output.payments.push(q.protocol.v2.orderData.output.payments[0]); }],
    ["the order pays another token", (q) => { q.protocol.v2.orderData.output.payments[0].currency = "0x000000000000000000000000000000000000bad1"; }],
    ["the order promises less than the screen", (q) => { q.protocol.v2.orderData.output.payments[0].minimumAmount = "1"; }],
    ["the order does something else on arrival", (q) => { q.protocol.v2.orderData.output.calls = ["0x00"]; }],
    ["the order takes another amount", (q) => { q.protocol.v2.orderData.inputs[0].payment.amount = "1"; }],
    ["a refund would go to somebody else", (q) => { q.protocol.v2.orderData.inputs[0].refunds[0].recipient = STRANGER; }],
    ["there is no order", (q) => { delete q.protocol; }],
    ["another amount was typed", (_q, d) => { d.amountIn += 1n; }],
    ["another address is connected", (_q, d) => { d.recipient = "0x000000000000000000000000000000000000bad1"; }],
    ["there is a second step", (q) => { q.steps.push(q.steps[0]); }],
    ["a signature is asked for", (q) => { q.steps[0].kind = "signature"; }],
    ["the status address is somewhere else", (q) => { q.steps[0].check.endpoint = "/intents/status/v3?requestId=1&x=//evil"; }],
  ];
  it.each(both)("not from Solana when %s", async (_n, change) => { expect(await allowed("sol-usdc", change)).toBe(false); });
  it.each(both)("not from Bitcoin when %s", async (_n, change) => { expect(await allowed("btc-usdc", change)).toBe(false); });
  it.each(both.filter(([n]) => /pays|promises|arrival|refund|no order|address is connected/.test(n)))("not from Arc to Solana when %s", async (_n, change) => { expect(await allowed("arc-sol", change)).toBe(false); });

  it.each<[string, (q: Loose, d: RelayDeposit) => void]>([
    ["goes to another program", (q) => { deposit(q).programId = STRANGER; }],
    ["goes to another vault", (q) => { deposit(q).keys[3].pubkey = STRANGER; }],
    ["is credited to somebody else", (q) => { deposit(q).keys[2].pubkey = STRANGER; }],
    ["takes another token", (q) => { deposit(q).keys[4].pubkey = STRANGER; }],
    ["needs another signature", (q) => { deposit(q).keys[3].isSigner = true; }],
    ["takes another amount", (q) => { const i = deposit(q); i.data = `${i.data.slice(0, 16)}ff${i.data.slice(18)}`; }],
    ["is marked with another order", (q) => { const i = deposit(q); i.data = `${i.data.slice(0, -2)}${i.data.endsWith("00") ? "01" : "00"}`; }],
    ["calls something else in the program", (q) => { const i = deposit(q); i.data = `00${i.data.slice(2)}`; }],
    ["comes twice", (q) => { instructions(q).push(deposit(q)); }],
    ["is missing", (q) => { q.steps[0].data.instructions = instructions(q).filter((i) => i !== deposit(q)); }],
    ["comes with a plain transfer", (q) => { instructions(q).push({ programId: NATIVE_SOL, keys: [{ pubkey: SOL, isSigner: true, isWritable: true }, { pubkey: STRANGER, isSigner: false, isWritable: true }], data: "020000000100000000000000" }); }],
    ["comes with a huge priority fee", (q) => { instructions(q).push({ programId: "ComputeBudget111111111111111111111111111111", keys: [], data: "0300ca9a3b00000000" }, { programId: "ComputeBudget111111111111111111111111111111", keys: [], data: "02c05c1500" }); }],
  ])("not when the Solana deposit %s", async (_n, change) => { expect(await allowed("sol-usdc", change)).toBe(false); });

  const psbt = (q: Loose, change: (p: Psbt) => void) => { const p = Psbt.fromHex(q.steps[0].data.psbt); change(p); q.steps[0].data.psbt = p.toHex(); };
  const outputs = (p: Psbt) => (p.data.globalMap.unsignedTx as unknown as { tx: Transaction }).tx.outs;
  it.each<[string, (q: Loose) => void]>([
    ["sends more to Relay than was typed", (q) => psbt(q, (p) => { outputs(p)[0].value += 1n; })],
    ["pays another address", (q) => psbt(q, (p) => { p.addOutput({ address: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", value: 600n }); })],
    ["sends the change to somebody else", (q) => psbt(q, (p) => { outputs(p)[1].script = Uint8Array.from([0, 20, ...new Uint8Array(20).fill(7)]); })],
    ["leaves the change to the miners", (q) => psbt(q, (p) => { outputs(p)[1].value -= 100_000n; })],
    ["is marked with another order", (q) => psbt(q, (p) => { outputs(p)[2].script = script.compile([opcodes.OP_RETURN, new Uint8Array(66).fill(48)]); })],
    ["isn't marked", (q) => psbt(q, (p) => { outputs(p).pop(); (p.data.outputs as unknown[]).pop(); })],
    ["isn't a transaction at all", (q) => { q.steps[0].data.psbt = "00"; }],
  ])("not when the Bitcoin transaction %s", async (_n, change) => { expect(await allowed("btc-usdc", change)).toBe(false); });
  it("not when the coins are somebody else's", async () => {
    expect(await allowed("btc-usdc", (q, d) => { d.user = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"; for (const r of q.protocol.v2.orderData.inputs[0].refunds) r.recipient = r.recipient.startsWith("bc1") ? d.user : r.recipient; })).toBe(false);
  });
  it("not when Relay's chain list can't be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("network down"); }));
    expect(await allowed("sol-usdc")).toBe(false); expect(await allowed("btc-usdc")).toBe(false);
  });
});

/** Runs a send with the clock turned forward. */
async function run(n: Name, change: (q: Loose) => void = () => {}) {
  const q = quote(n), seen: ExecUpdate[] = []; change(q);
  const { runRelayFrom, NothingSent } = await load();
  await Promise.all([import("./relaySolana"), import("./relayBitcoin")]); // loaded lazily, and the clock below won't wait for it
  vi.useFakeTimers({ now: 1_798_200_000_000 });
  let end: { ok?: boolean; error?: Error } | null = null;
  void runRelayFrom(q as RelayQuote, ASKS[n], [{ id: ASKS[n].fromChainId, name: "x", metamask: { rpcUrls: ["https://rpc.test"], blockExplorerUrls: ["https://scan.test"] } } as Loose], (u) => seen.push(u)).then((ok) => { end = { ok }; }, (error) => { end = { error }; });
  for (let i = 0; i < 400 && !end; i++) await vi.advanceTimersByTimeAsync(4000);
  vi.useRealTimers();
  return { end: end as unknown as { ok?: boolean; error?: Error }, seen, NothingSent };
}

describe("sending from Solana", () => {
  const HASH = "EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N", SIG = new Uint8Array(64).fill(7);
  let signed: Uint8Array | null, seen: Loose;
  const rpc = (over: Record<string, Loose> = {}) => { answer = (_u, b) => ({ result: { getLatestBlockhash: { value: { blockhash: HASH, lastValidBlockHeight: 300 } }, getSignatureStatuses: { value: [seen] }, isBlockhashValid: { value: false }, sendTransaction: "sig", ...over }[b.method as string] }); };
  const wallet = (feature: "solana:signAndSendTransaction" | "solana:signTransaction", address = SOL) => ({
    accounts: [{ address }],
    features: feature === "solana:signAndSendTransaction"
      ? { [feature]: { signAndSendTransaction: async (i: { transaction: Uint8Array }) => { signed = i.transaction; return [{ signature: SIG }]; } } }
      : { [feature]: { signTransaction: async (i: { transaction: Uint8Array }) => { signed = i.transaction; const t = i.transaction.slice(); t.set(SIG, 1); return [{ signedTransaction: t }]; } } },
  });
  beforeEach(() => { signed = null; seen = { err: null, confirmationStatus: "confirmed" }; rpc(); wallets.sol = wallet("solana:signAndSendTransaction"); });

  it("asks the wallet for exactly the checked instructions, and follows the transfer", async () => {
    const { end, seen: updates } = await run("sol-usdc");
    expect(end).toEqual({ ok: true });
    const message = getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(signed!).messageBytes) as Loose;
    const want = instructions(quote("sol-usdc")), keys = message.staticAccounts as string[];
    expect(keys[0]).toBe(SOL); expect(message.header.numSignerAccounts).toBe(1); expect(message.addressTableLookups ?? []).toEqual([]);
    expect(message.instructions.map((i: Loose) => ({ programId: keys[i.programAddressIndex], data: Buffer.from(i.data).toString("hex"), at: (i.accountIndices ?? []).map((k: number) => keys[k]) })))
      .toEqual(want.map((i) => ({ programId: i.programId, data: i.data, at: i.keys.map((k) => k.pubkey) })));
    const hash = getBase58Decoder().decode(SIG), sent = updates.filter((u) => u.sent);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ hash, follow: { by: "relay", path: fixtures.quotes["sol-usdc"].steps[0].check!.endpoint } });
    expect(sent[0].explorer).toContain(hash);
  });
  it("sends it itself when the wallet can only sign", async () => {
    wallets.sol = wallet("solana:signTransaction");
    const { end } = await run("sol-sol");
    expect(end).toEqual({ ok: true });
    expect(asked.filter((a) => a.body?.method === "sendTransaction")).toHaveLength(1);
  });
  it("asks nothing when the wallet switched accounts, or Solana can't be reached", async () => {
    wallets.sol = wallet("solana:signAndSendTransaction", STRANGER);
    expect((await run("sol-usdc")).end.error?.message).toMatch(/switched accounts/);
    wallets.sol = wallet("solana:signAndSendTransaction"); answer = () => undefined;
    expect((await run("sol-usdc")).end.error?.message).toMatch(/can't be reached/);
    expect(signed).toBeNull();
  });
  it("asks nothing when the quote was changed", async () => {
    const { end, seen: updates } = await run("sol-usdc", (q) => { deposit(q).keys[3].pubkey = STRANGER; });
    expect(end.error?.message).toMatch(/isn't available/); expect(signed).toBeNull(); expect(updates).toEqual([]);
  });
  it("says so when Solana failed it, or never included it", async () => {
    status = () => "waiting"; seen = { err: { InstructionError: [0, "x"] }, confirmationStatus: "confirmed" };
    let r = await run("sol-usdc");
    expect(r.end.error).toBeInstanceOf(r.NothingSent); expect(r.end.error?.message).toMatch(/failed on Solana/);
    seen = null; r = await run("sol-usdc");
    expect(r.end.error).toBeInstanceOf(r.NothingSent); expect(r.end.error?.message).toMatch(/didn't include/);
  });
  it("keeps waiting while Solana may still include it, then says it's on its way", async () => {
    status = () => "waiting"; seen = null; rpc({ isBlockhashValid: { value: true } });
    expect((await run("sol-usdc")).end).toEqual({ ok: false });
  });
  it("says when Relay refunds", async () => { status = () => "refund"; expect((await run("sol-usdc")).end.error?.message).toMatch(/refunded/); });
});

describe("sending from Bitcoin", () => {
  // A wallet with a key of our own, and Relay's real quote rebuilt around its address.
  const secret = new Uint8Array(32).fill(1), publicKey = ecc.pointFromScalar(secret, true)!;
  initEccLib(ecc);
  const own = payments.p2wpkh({ pubkey: publicKey }), user = own.address!;
  const mine = (q: Loose) => {
    const real = Psbt.fromHex(q.steps[0].data.psbt), p = new Psbt();
    p.addInput({ hash: new Uint8Array(32).fill(9), index: 0, witnessUtxo: { script: own.output!, value: 1_000_000n } });
    p.addOutput({ script: real.txOutputs[0].script, value: 500_000n }); p.addOutput({ script: own.output!, value: 499_050n }); p.addOutput({ script: real.txOutputs[2].script, value: 0n });
    q.steps[0].data.psbt = p.toHex();
    for (const r of q.protocol.v2.orderData.inputs[0].refunds) if (r.recipient === BTC) r.recipient = user;
  };
  const wallet = (address = user) => ({
    account: { address, publicKey: Buffer.from(publicKey).toString("hex") }, asked: 0,
    async request({ params }: { params: { psbt: string } }) {
      this.asked += 1;
      const p = Psbt.fromHex(params.psbt);
      p.signAllInputs({ publicKey, sign: (h: Uint8Array) => ecc.sign(h, secret) });
      return p.toHex();
    },
  });
  beforeEach(() => { ASKS["btc-usdc"].user = user; wallets.btc = wallet(); });
  afterEach(() => { ASKS["btc-usdc"].user = BTC; });

  it("has the wallet sign the checked transaction and sends it", async () => {
    let raw = "";
    answer = (url, b) => { if (url.includes("mempool.space")) { raw = String(b); return Transaction.fromHex(raw).getId(); } return undefined; };
    const { end, seen } = await run("btc-usdc", mine);
    expect(end).toEqual({ ok: true });
    const tx = Transaction.fromHex(raw);
    expect(tx.outs[0].value).toBe(500_000n); expect(tx.ins[0].witness).toHaveLength(2);
    expect(seen.filter((u) => u.sent)).toEqual([expect.objectContaining({ hash: tx.getId(), follow: { by: "relay", path: fixtures.quotes["btc-usdc"].steps[0].check!.endpoint } })]);
  });
  it("tries the next service, and knows a transaction that is already there", async () => {
    answer = (url) => (url.includes("blockstream") ? 'sendrawtransaction RPC error: {"code":-27,"message":"Transaction already in block chain"}' : url.includes("mempool.space") ? "Too Many Requests" : undefined);
    expect((await run("btc-usdc", mine)).end).toEqual({ ok: true });
    expect(asked.filter((a) => /mempool\.space|blockstream/.test(a.url))).toHaveLength(2);
  });
  it("doesn't claim it was sent, or not sent, when nobody answers", async () => {
    const { end, seen, NothingSent } = await run("btc-usdc", mine);
    expect(end.error?.message).toMatch(/Check your Bitcoin wallet's activity/); expect(end.error).not.toBeInstanceOf(NothingSent);
    expect(seen.some((u) => u.sent)).toBe(false);
  });
  it("asks nothing when the wallet switched accounts or the quote was changed", async () => {
    const other = wallet(BTC); wallets.btc = other;
    expect((await run("btc-usdc", mine)).end.error?.message).toMatch(/switched accounts/);
    const w = wallet(); wallets.btc = w;
    expect((await run("btc-usdc")).end.error?.message).toMatch(/isn't available/); // the coins in it aren't this wallet's
    expect(other.asked + w.asked).toBe(0);
  });
});
