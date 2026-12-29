// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { createRequire } from "node:module";
import { encodeAbiParameters, pad, type EIP1193Provider } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { txFingerprint, withTxTracking } from "./txTracking";

// The private volume counter (api/_lib/flowStats.js, statsProof.js): what is counted, and what a stranger can't add to it.
const require = createRequire(import.meta.url);
declare const process: { env: Record<string, string | undefined> };
type Loose = any;
const HOUR = 3600, DAY = 86400, NOW = 1_798_200_000;
const ME = "0x7fb73fd28af2f41f337c8870b34c6381c6afbe0a", SHOP = "0x1111111111111111111111111111111111111111", USDC = "0x3600000000000000000000000000000000000000";
const SOL = "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9", SOLANA = 1151111081099710;
const hash = (n: number) => pad(`0x${n.toString(16)}`, { size: 32 });
const word = (a: string) => pad(a as `0x${string}`, { size: 32 });

type Tx = { from: string; to: string; value: bigint; input: string; t: number; usd: number; logs?: object[] };
let txs: Record<string, Tx>, lifi: (path: string) => Loose, relay: (path: string) => Loose, asked: string[];
let stats: Loose, proof: Loose;
const send = (n: number, usd: number, o: Partial<Tx> = {}) => (txs[hash(n)] = { from: ME, to: USDC, value: 0n, input: `0xa9059cbb${word(SHOP).slice(2)}${n.toString(16).padStart(64, "0")}`, t: Date.now() / 1000, usd, ...o });
const print = (n: number, chainId = 5042) => txFingerprint({ chainId, from: txs[hash(n)].from, to: txs[hash(n)].to, value: txs[hash(n)].value, data: txs[hash(n)].input });
const announce = (n: number, chainId = 5042) => stats.track({ fingerprint: print(n, chainId) });
const report = (n: number, o: object = {}) => stats.track({ hash: hash(n), chainId: 5042, from: ME, source: "wallet", feature: "send", ...o });
const total = async () => { const s = await stats.summary({ days: 1 }); return [s.totals?.transactions ?? s.transactions, s.totals?.volumeUsd ?? s.volumeUsd]; };
const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW * 1000, toFake: ["Date"] });
  process.env.STATS_PROOF = "1";
  for (const f of ["flowStats", "statsProof", "statsBackfill", "statsView"]) delete require.cache[require.resolve(`../api/_lib/${f}.js`)];
  stats = require("../api/_lib/flowStats.js"); proof = require("../api/_lib/statsProof.js");
  txs = {}; asked = []; lifi = () => ({ ok: false, status: 404, json: null }); relay = () => ({ status: "pending" });
  vi.stubGlobal("fetch", vi.fn(async () => ({ json: async () => ({ "euro-coin": { usd: 1.1 }, bitcoin: { usd: 50000 } }) })));
  stats.__setClientFactory(() => {
    const get = (h: string) => { const t = txs[h]; if (!t) throw new Error("not found"); return t; };
    return {
      getTransactionReceipt: async ({ hash: h }: { hash: string }) => { const t = get(h); return { status: "success", from: t.from, blockNumber: BigInt(Math.floor(t.t)), logs: t.logs ?? [{ address: USDC, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(t.from), word(SHOP)], data: pad(`0x${Math.round(t.usd * 1e6).toString(16)}`) }] }; },
      getTransaction: async ({ hash: h }: { hash: string }) => get(h),
      getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: blockNumber }),
    };
  });
  stats.__setLifiFetch(async (path: string) => { asked.push(path); return lifi(path); });
  stats.__setRelayFetch(async (path: string) => { asked.push(path); return relay(path); });
  // The day after this version went live, when every open tab has it.
  await stats.store.setNx("stats:proof:since", String(NOW - 2 * DAY), DAY * 100);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete process.env.STATS_PROOF; });

describe("USDC from Sui that Circle delivers on Arc", () => {
  const RELAYER = "0x9cAAb037703dF3bED894ec339567d5CacfdB63c4", TRANSMITTER = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64", SUI = 9270000000000000;
  const w32 = (n: bigint) => n.toString(16).padStart(64, "0");
  const received = (to: string, amount: bigint, domain = 8, address = TRANSMITTER) => ({ address, topics: ["0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c", word(RELAYER), hash(77), hash(2000)],
    data: encodeAbiParameters([{ type: "uint32" }, { type: "bytes32" }, { type: "bytes" }], [domain, hash(5), `0x00000001${w32(1n)}${word(to).slice(2)}${w32(amount)}${w32(9n)}${w32(17532n)}${w32(17532n)}${w32(0n)}636374702d666f7277617264`]) });
  const deliver = (n: number, logs: object[], o: Partial<Tx> = {}) => send(n, 0, { from: RELAYER, to: TRANSMITTER, input: "0x57ecfd28", t: NOW + 20, logs, ...o } as Partial<Tx>);
  const say = (amount: bigint, to = ME) => stats.track({ fingerprint: txFingerprint({ chainId: SUI, from: to, to, value: amount }) });
  const tell = (n: number) => report(n, { feature: "native-sui" });

  it("counts for the wallet it paid, with what left Sui, once", async () => {
    deliver(1, [received(ME, 12_500000n)]); await say(12_500000n); later(25);
    expect(await tell(1)).toEqual({ status: "recorded", volumeUsd: 12.5 }); expect(await tell(1)).toEqual({ status: "duplicate" });
    expect((await stats.exportLog(1))[0]).toMatchObject({ f: ME, k: "native-sui", v: 12.5 });
  });
  it("is put aside when it wasn't sent from FlowFi, or another amount was", async () => {
    deliver(1, [received(ME, 12_500000n)]); await say(13_000000n); later(25); expect(await tell(1)).toEqual({ status: "held" }); expect(await total()).toEqual([0, 0]);
  });
  it("isn't counted for a stranger, from another chain, or from another contract", async () => {
    deliver(1, [received(SHOP, 5_000000n)]); deliver(2, [received(ME, 5_000000n, 6)]); deliver(3, [received(ME, 5_000000n, 8, SHOP)]); await say(5_000000n); later(25);
    for (const n of [1, 2, 3]) expect(await tell(n)).toMatchObject({ status: "rejected", reason: "sender mismatch" });
  });
  it("can be added by the owner", async () => {
    deliver(1, [received(ME, 7_000000n)]); expect(await stats.addManual({ hash: hash(1), chainId: 5042, feature: "native-sui" })).toEqual({ status: "recorded", volumeUsd: 7 }); expect((await stats.exportLog(1))[0].f).toBe(ME);
  });
});

describe("a transaction signed in the app", () => {
  it("counts when its fingerprint came before it was mined, once", async () => {
    send(1, 25, { t: NOW + 8 });
    expect(await announce(1)).toEqual({ status: "noted" });
    later(10);
    expect(await report(1)).toEqual({ status: "recorded", volumeUsd: 25 });
    expect(await report(1)).toEqual({ status: "duplicate" });
    expect(await total()).toEqual([1, 25]);
  });
  it("is put aside when it was made somewhere else, and nothing is added", async () => {
    send(1, 25); expect(await report(1)).toEqual({ status: "held" });
    expect(await total()).toEqual([0, 0]);
    expect(await stats.held()).toEqual([expect.objectContaining({ h: hash(1), v: 25, why: "origin" })]);
  });
  it("doesn't count when somebody sends the fingerprint after seeing the transaction", async () => {
    send(1, 25); later(20); await announce(1); expect(await report(1)).toEqual({ status: "held" });
  });
  it("doesn't count with the fingerprint of another chain, amount, recipient or sender", async () => {
    send(1, 25, { t: NOW + 8 }); await announce(1, 8453);
    for (const o of [{ value: 1n }, { to: SHOP }, { from: SHOP }, { data: "0x" }]) await stats.track({ fingerprint: txFingerprint({ chainId: 5042, from: ME, to: USDC, value: 0n, data: txs[hash(1)].input, ...o }) });
    later(10); expect(await report(1)).toEqual({ status: "held" });
  });
  it("counts a second identical transfer too", async () => {
    send(1, 25, { t: NOW + 8 }); await announce(1); later(10); await report(1);
    txs[hash(2)] = { ...txs[hash(1)], t: NOW + 60 }; later(50);
    expect(await announce(2)).toEqual({ status: "noted" }); later(10);
    expect(await report(2)).toEqual({ status: "recorded", volumeUsd: 25 });
  });
  it("waits for the owner above 100,000 dollars, who adds it with one click", async () => {
    send(1, 250_000, { t: NOW + 8 }); await announce(1); later(10);
    expect(await report(1)).toEqual({ status: "held" }); expect(await report(1)).toEqual({ status: "held" });
    expect((await stats.held()).map((r: Loose) => r.why)).toEqual(["size"]);
    expect(await stats.addManual({ hash: hash(1), chainId: 5042 })).toEqual({ status: "recorded", volumeUsd: 250_000 });
    expect(await stats.held()).toEqual([]); expect(await total()).toEqual([1, 250_000]);
    expect(await stats.addManual({ hash: hash(1), chainId: 5042 })).toEqual({ status: "duplicate" });
  });
  it("counts without a fingerprint only on the first day, for tabs that were already open", async () => {
    await stats.store.set("stats:proof:since", String(NOW), DAY * 100);
    send(1, 25); expect((await report(1)).status).toBe("recorded");
    later(DAY + HOUR); send(2, 25); expect((await report(2)).status).toBe("held");
  });
  it("keeps the list short, and the large ones on it", async () => {
    send(9999, 250_000); await report(9999);
    for (let n = 1; n <= 205; n++) { later(1); send(n, 1); await report(n); }
    const list = await stats.held();
    expect(list).toHaveLength(200); expect(list[0].h).toBe(hash(9999)); expect(list[1].h).toBe(hash(205));
  });
  it("still refuses old ones, other senders and nonsense", async () => {
    send(1, 5, { t: NOW - HOUR }); expect(await report(1)).toMatchObject({ status: "rejected", reason: "too old" });
    send(2, 5); expect(await report(2, { from: SHOP })).toMatchObject({ status: "rejected", reason: "sender mismatch" });
    for (const fingerprint of ["", "0x12", {}, null, `${hash(1)}0`]) expect(await stats.track({ fingerprint })).toMatchObject({ status: "rejected" });
  });
  it("counts bridges from every chain of the USDC bridge", async () => {
    const used = (await import("./components/cctpSourceChains")).SOURCE_CHAINS;
    for (const c of used) expect([c.name, stats.CHAINS[c.chain.id]?.tokens.some((t: Loose) => t.symbol === "USDC" && t.address === c.usdc.toLowerCase())]).toEqual([c.name, true]);
    expect(stats.HISTORY_CHAIN_IDS).toEqual([1, 480, 5042, 8453, 42161, 43114, 57073]); // the scan of the past stays as it was
  });
});

describe("the app's side", () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));
  it("sends the fingerprint before the wallet is asked, and never waits for it", async () => {
    const order: string[] = [];
    vi.stubGlobal("fetch", vi.fn((_u: string, init: { body: string }) => { order.push(Object.keys(JSON.parse(init.body))[0]); return new Promise(() => {}); }));
    let body: Loose;
    const wallet = { request: async ({ method }: { method: string }) => { if (method === "eth_chainId") return "0x13b2"; order.push("wallet"); await flush(); body = JSON.parse((vi.mocked(fetch).mock.calls[0][1] as { body: string }).body); return hash(5); } };
    const p = withTxTracking(wallet as unknown as EIP1193Provider);
    expect(await p.request({ method: "eth_sendTransaction", params: [{ from: ME, to: SHOP, value: "0x5", data: "0xAB" }] } as never)).toBe(hash(5));
    expect(order).toEqual(expect.arrayContaining(["wallet", "fingerprint"]));
    expect(body).toEqual({ fingerprint: stats.fingerprint(5042, { from: ME.toUpperCase().replace("0X", "0x"), to: SHOP, value: 5n, input: "0xab" }) });
    expect(JSON.stringify(body)).not.toContain(ME.slice(2));
  });
  it("sends the transaction as before when the counter or the chain question fails", async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("offline"); }));
    const p = withTxTracking({ request: async ({ method }: { method: string }) => { if (method === "eth_chainId") throw new Error("no"); return hash(6); } } as unknown as EIP1193Provider);
    expect(await p.request({ method: "eth_sendTransaction", params: [{ from: ME, to: SHOP }] } as never)).toBe(hash(6));
    await flush();
  });
  it("makes the same fingerprint as the server for a contract creation and an empty call", () => {
    expect(txFingerprint({ chainId: 1, from: ME, to: null, value: "0x0", data: "0x60" })).toBe(stats.fingerprint(1, { from: ME, to: null, value: 0n, input: "0x60" }));
    expect(txFingerprint({ chainId: 1, from: ME, to: SHOP, value: 7n })).toBe(stats.fingerprint(1, { from: ME, to: SHOP, value: 7n, input: "0x" }));
  });
});

describe("LI.FI routes", () => {
  const transfer = (o: object = {}, sending: object = {}) => ({ status: "DONE", fromAddress: SOL, metadata: { integrator: "flowfi" }, sending: { txHash: "5".repeat(88), chainId: SOLANA, timestamp: NOW, amountUSD: "40", token: { symbol: "SOL" }, ...sending }, receiving: { chainId: 5042, token: { symbol: "USDC" } }, ...o });
  const answer = (address: string, chainId: number, ready = true) => JSON.stringify({ action: { fromAddress: address, fromChainId: chainId }, ...(ready ? { transactionRequest: { data: "00" } } : {}) });
  const redis = { set: (k: string, v: string, o: { ex: number }) => stats.store.set(k, v, o.ex) };
  const list = (...data: object[]) => { lifi = (p) => (p.startsWith("/v2/analytics") ? { ok: true, status: 200, json: { data } } : { ok: false, status: 404, json: null }); };

  it("counts a transfer that FlowFi's proxy prepared, also when the tab was closed", async () => {
    await proof.noteLifi(redis, answer(SOL, SOLANA)); list(transfer());
    expect(await stats.sync({ force: true })).toMatchObject({ ok: true, added: 1 });
    expect(await total()).toEqual([1, 40]);
  });
  it("puts aside one that only carries FlowFi's name", async () => {
    list(transfer()); expect(await stats.sync({ force: true })).toMatchObject({ ok: true, added: 0 });
    expect(await total()).toEqual([0, 0]); expect(await stats.held()).toHaveLength(1);
    await stats.sync({ force: true }); expect(await stats.held()).toHaveLength(1);
  });
  it("needs the same address and chain, and a transaction that was really prepared", async () => {
    await proof.noteLifi(redis, answer(SOL.toLowerCase(), SOLANA)); await proof.noteLifi(redis, answer(SOL, 5042)); await proof.noteLifi(redis, answer(SOL, SOLANA, false)); await proof.noteLifi(redis, "not json");
    list(transfer()); expect(await stats.sync({ force: true })).toMatchObject({ added: 0 });
  });
  it("counts an EVM route by its fingerprint as well", async () => {
    send(3, 40, { t: NOW + 8 }); await announce(3); later(10);
    list(transfer({ fromAddress: ME }, { txHash: hash(3), chainId: 5042, timestamp: NOW + 8 }));
    expect(await stats.sync({ force: true })).toMatchObject({ added: 1 });
  });
  it("keeps what was made before this version", async () => {
    list(transfer({}, { timestamp: NOW - 5 * DAY })); expect(await stats.sync({ force: true })).toMatchObject({ added: 1 });
  });
  it("never delays the proxy for long when storage doesn't answer", async () => {
    vi.useRealTimers(); const t = Date.now();
    await proof.noteLifi({ set: () => new Promise(() => {}) }, answer(SOL, SOLANA));
    await proof.noteLifi({ set: async () => { throw new Error("down"); } }, answer(SOL, SOLANA));
    expect(Date.now() - t).toBeLessThan(1500);
  });
});

describe("direct Relay routes", () => {
  const ID = hash(77), SIG = "4".repeat(87);
  const quote = (o: object = {}) => JSON.stringify({ requestId: ID, details: { sender: SOL, currencyIn: { amountUsd: "62.327471", currency: { chainId: 792703809, symbol: "SOL" } }, currencyOut: { currency: { chainId: 5042, symbol: "USDC" } }, ...o } });
  const redis = { set: (k: string, v: string, o: { ex: number }) => stats.store.set(k, v, o.ex) };
  const tell = (o: object = {}) => stats.track({ hash: SIG, chainId: SOLANA, from: SOL, source: "relay", requestId: ID, ...o });

  it("counts one that Relay delivered, with the quote's amount", async () => {
    await proof.noteRelay(redis, quote()); relay = () => ({ status: "success", inTxHashes: [SIG] });
    expect(await tell()).toEqual({ status: "recorded", volumeUsd: 62.33 }); expect(await tell()).toEqual({ status: "duplicate" });
    expect((await stats.exportLog(1))[0]).toMatchObject({ h: SIG, c: SOLANA, tc: 5042, f: SOL, k: "any-bridge", a: "SOL", b: "USDC", v: 62.33, s: "relay" });
  });
  it("counts it later when it is still on its way, without another report", async () => {
    await proof.noteRelay(redis, quote()); expect(await tell()).toEqual({ status: "queued" }); expect(await total()).toEqual([0, 0]);
    relay = () => ({ status: "success", inTxHashes: [SIG] }); lifi = () => ({ ok: true, status: 200, json: { data: [] } });
    await stats.sync({ force: true }); expect(await total()).toEqual([1, 62.33]);
    asked = []; await stats.sync({ force: true }); expect(asked.some((p) => p.includes("/intents/"))).toBe(false);
  });
  it("counts nothing for a refund or a quote FlowFi didn't send", async () => {
    relay = () => ({ status: "success", inTxHashes: [SIG] }); expect(await tell()).toMatchObject({ status: "rejected", reason: "unknown request" });
    await proof.noteRelay(redis, quote()); relay = () => ({ status: "refund" }); expect(await tell()).toMatchObject({ status: "rejected" });
    lifi = () => ({ ok: true, status: 200, json: { data: [] } }); relay = () => ({ status: "success", inTxHashes: [SIG] });
    await stats.sync({ force: true }); expect(await total()).toEqual([0, 0]);
  });
  it("counts an EVM one a single time, also when both reports come", async () => {
    send(4, 20, { t: NOW + 8 }); await announce(4); later(10);
    await proof.noteRelay(redis, quote({ sender: ME, currencyIn: { amountUsd: "20", currency: { chainId: 5042, symbol: "USDC" } }, currencyOut: { currency: { chainId: 792703809, symbol: "USDC" } } }));
    relay = () => ({ status: "success", inTxHashes: [hash(4)] });
    const r = [await report(4, { feature: "any-bridge" }), await tell({ hash: hash(4), chainId: 5042, from: ME })].map((x) => x.status);
    expect(r).toEqual(["recorded", "duplicate"]); expect(await total()).toEqual([1, 20]);
  });
  it("refuses nonsense", async () => { for (const o of [{ requestId: "x" }, { requestId: undefined }, { hash: "<b>" }]) expect(await tell(o)).toMatchObject({ status: "rejected", reason: "bad input" }); });
});

it("shows the ones that weren't counted on the private page, safely", async () => {
  const { render } = require("../api/_lib/statsView.js");
  send(1, 250_000); await report(1);
  const page = render({ summary: await stats.summary({ days: 1 }), rows: [], held: [...(await stats.held()), { c: SOLANA, h: "abc", f: "<script>x</script>", v: 1, t: NOW, k: "send", a: "<b>", why: "origin" }], wallets: [], lifiSynced: true }) as string;
  expect(page).toContain("Sayılmayan işlemler (2)"); expect(page).toContain(`add=${hash(1)}&chain=5042`); expect(page).toContain("onayını bekliyor");
  expect(page).not.toContain("<script>x"); expect(page).not.toContain("<b> ");
  expect(render({ summary: await stats.summary({ days: 1 }), rows: [], wallets: [], lifiSynced: true })).not.toContain("Sayılmayan");
});
