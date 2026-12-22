// Tries every transfer direction and every swap pair without spending anything:
//   node ops/check-routes.mjs            all of them
//   node ops/check-routes.mjs arbitrum   only the routes that touch one chain
// Each one is built by the code the API runs, for a real wallet that holds the token right now, and dry-run on the live
// chain. Nothing is signed or sent: this has no key. Then it looks up what happened to recent transfers that others made
// through the same Circle contracts, to see that they arrive.
import { createPublicClient, http, erc20Abi, getAddress, parseAbiItem, parseUnits } from "viem";
import { ASSETS, CHAINS, TOKEN_MESSENGER, buildBridge, parseBridge, bridgeStatus } from "../bridge.mjs";
import { buildSwap, usdcValue } from "../swap.mjs";

const only = process.argv[2];
const TOKENS = Object.fromEntries(Object.entries(ASSETS).map(([k, a]) => [k, { address: a.on.arc, decimals: a.decimals }]));
const SYMBOL = Object.fromEntries(Object.entries(ASSETS).map(([k, a]) => [k, a.symbol]));
const AMOUNT = { USDC: "20", EURC: "20", CIRBTC: "0.0005" };
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const BLOCKS = { arc: [2000n, 60], base: [500n, 40], ethereum: [2000n, 30], arbitrum: [5000n, 40] }; // window, windows to go back
const BUSY = { base: [10n, 60], ethereum: [20n, 40], arbitrum: [100n, 60] }; // USDC moves so often there that nodes refuse wide searches
const clients = {}; const client = (c) => (clients[c] ??= createPublicClient({ transport: http(CHAINS[c].rpc, { timeout: 15000, retryCount: 2 }) }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Normal wallets (no code) that recently received the token, still hold enough of it, and have gas.
async function holders(chain, key, want = 3) {
  const pc = client(chain), token = ASSETS[key].on[chain], amount = parseUnits(AMOUNT[key], ASSETS[key].decimals), seen = new Set(), found = [];
  let head = await pc.getBlockNumber(); const [size, windows] = (key === "USDC" && BUSY[chain]) || BLOCKS[chain];
  for (let i = 0; i < windows && found.length < want; i++, head -= size) {
    const logs = await pc.getLogs({ address: token, event: TRANSFER, fromBlock: head - size + 1n, toBlock: head }).catch(() => []);
    for (const l of logs.reverse()) {
      const a = l.args?.to; if (!a || seen.has(a) || BigInt(a) < 1000n) continue; seen.add(a);
      if (l.args.value < amount / 2n || seen.size > 400) continue;
      const [code, bal, gas] = await Promise.all([pc.getCode({ address: a }), pc.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [a] }), pc.getBalance({ address: a })]).catch(() => ["x"]);
      if (!code && bal >= amount * 2n && gas >= (chain === "arc" ? 3n * 10n ** 18n : chain === "ethereum" ? 4n * 10n ** 15n : 10n ** 15n)) found.push(getAddress(a));
      if (found.length >= want) break;
    }
  }
  return found;
}

let bad = 0, skipped = 0;
const unread = (t) => /Could not read|HTTP request failed|took too long|fetch failed/.test(t); // the chain, not the route
const line = (ok, name, text) => { if (ok === false) bad++; if (ok === null) skipped++; console.log(`${ok ? "OK  " : ok === null ? "?   " : "HATA"} ${name.padEnd(28)} ${text}`); };
const cache = {};
for (const [key, asset] of Object.entries(ASSETS)) for (const from of Object.keys(asset.on)) for (const to of Object.keys(asset.on)) {
  if (from === to || (from !== "arc" && to !== "arc") || (only && from !== only && to !== only)) continue;
  const name = `${asset.symbol} ${from} -> ${to}`;
  try {
    const who = (cache[`${from}${key}`] ??= await holders(from, key));
    if (!who.length) { line(null, name, "deneyecek cuzdan bulunamadi"); continue; }
    let r;
    for (const w of who) { r = await buildBridge(parseBridge(new URL(`http://x/?token=${key}&from=${from}&to=${to}&amount=${AMOUNT[key]}&maxFeeBps=5000`), w), (t, v) => usdcValue(t, v, TOKENS)); if (r.ok) break; await wait(500); }
    line(r.ok || (unread(r.error) ? null : false), name, r.ok ? `${AMOUNT[key]} gider, ${r.result.receiveAtLeast} varir, ucret ${Number(r.result.fee.amount).toPrecision(3)} ${r.result.fee.token}` : r.error);
  } catch (e) { line(unread(String(e?.shortMessage || e?.message)) ? null : false, name, String(e?.shortMessage || e?.message).slice(0, 120)); }
}
if (!only || only === "arc") for (const f of Object.keys(ASSETS)) for (const t of Object.keys(ASSETS)) {
  if (f === t) continue;
  const name = `swap ${SYMBOL[f]} -> ${SYMBOL[t]}`;
  try {
    const who = (cache[`arc${f}`] ??= await holders("arc", f));
    if (!who.length) { line(null, name, "deneyecek cuzdan bulunamadi"); continue; }
    const r = await buildSwap({ f, t, a: AMOUNT[f], amt: parseUnits(AMOUNT[f], ASSETS[f].decimals) }, who[0], TOKENS, SYMBOL, 300);
    line(r.ok, name, r.ok ? `${AMOUNT[f]} -> ${r.result.expectedOut} (${r.result.source})` : r.error); await wait(1500);
  } catch (e) { line(unread(String(e?.shortMessage || e?.message)) ? null : false, name, String(e?.shortMessage || e?.message).slice(0, 120)); }
}

// ---------- real transfers of others ----------
const BURN = parseAbiItem("event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)");
console.log("\nBaskalarinin ayni Circle kontratlariyla yaptigi gercek transferler:");
for (const [from, to] of [["arc", "base"], ["arc", "ethereum"], ["arc", "arbitrum"], ["base", "arc"], ["ethereum", "arc"], ["arbitrum", "arc"]]) {
  if (only && from !== only && to !== only) continue;
  const pc = client(from), txs = new Map();
  try {
    let head = (await pc.getBlockNumber()) - (from === "arc" ? 600n : from === "ethereum" ? 100n : from === "base" ? 900n : 5000n); const [size, windows] = BLOCKS[from];
    for (let i = 0; i < windows * 4 && txs.size < 3; i++, head -= size) {
      const logs = await pc.getLogs({ address: TOKEN_MESSENGER, event: BURN, fromBlock: head - size + 1n, toBlock: head }).catch(async () => { await wait(400); return []; });
      for (const l of logs) if (l.args.destinationDomain === CHAINS[to].domain && /^0x636374702d666f7277617264/.test(l.args.hookData) && txs.size < 3) txs.set(l.transactionHash, `0x${l.args.mintRecipient.slice(26)}`);
    }
    const states = []; for (const [tx, wallet] of txs) { states.push((await bridgeStatus({ from, tx, wallet }).catch(() => null))?.state ?? "okunamadi"); await wait(300); }
    line(states.length ? states.every((s) => s === "delivered") || ((await client(to).getBlockNumber().catch(() => null)) === null ? null : false) : null, `USDC ${from} -> ${to}`, states.length ? `${states.join(", ")}` : "yakin zamanda transfer yok");
  } catch (e) { line(null, `USDC ${from} -> ${to}`, String(e?.shortMessage || e?.message).slice(0, 100)); }
}
if (skipped) console.log(`\n${skipped} satir (?) bakilamadi, hata degil.`);
console.log(bad ? `\n${bad} HATA var.` : "\nTAMAM: hata yok.");
process.exit(bad ? 1 : 0);
