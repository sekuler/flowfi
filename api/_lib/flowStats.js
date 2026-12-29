// FlowFi's own activity counter (used by api/stats.js).
//
// LI.FI's partner portal only sees volume that went through LI.FI. Swaps routed to KyberSwap/De1,
// native CCTP bridges, Gateway, Earn & Borrow, Send and Batch payment never show up there. This
// counter records every transaction a user signs through FlowFi and verifies each one onchain
// before counting it, so the totals can be shown to partners and backed by real tx hashes.
//
// What is counted for a tx hash:
//   - it exists on a supported chain, succeeded, and was sent by the address the app reported;
//   - it was mined in the last MAX_AGE_SECONDS (stops anyone from backfilling old or foreign txs);
//   - plain ERC-20 approvals are skipped (they move no funds);
//   - volume = the larger of what the sender paid out and what they received, in known Circle
//     tokens (USDC, EURC, cirBTC), read from the token Transfer logs; on Arc, native USDC sent
//     as value counts too. EURC and cirBTC are priced in USD at the moment they are recorded.
//   - any other token the sender paid or received (e.g. ETH sent with Send) is priced with LI.FI's
//     token price for that chain; a token LI.FI has no price for adds 0.
//   - each hash is counted once;
//   - it was made in FlowFi (statsProof.js). One that wasn't, or that is unusually large, is put aside on the stats
//     page ("held") until the owner adds it.
//
// LI.FI routes (Any swap / Any bridge) are measured differently, because they can start on any
// chain (Solana, Sui, Bitcoin, Robinhood Chain, ...) and in any token:
//   - the USD amount comes from LI.FI's own records for that tx (status DONE, integrator = ours);
//   - besides what the app reports, sync() pulls every transfer of our integrator from LI.FI's
//     analytics API, so a route still counts when the user closes the tab before it finishes.
// Direct Relay routes can start on any chain too: the amount is the one in the quote FlowFi sent, and Relay's own status
// says whether it was delivered. One that is still on its way is looked at again on every read.
// Per-wallet totals (volume + tx count) are kept too, for points/leaderboards.
const { Redis } = require('@upstash/redis');
const { createPublicClient, decodeEventLog, http, getAddress, isHash, isAddress, keccak256, parseAbi, size, slice, stringToHex, toFunctionSelector } = require('viem');
const chains = require('viem/chains');
const clientIp = require('./clientIp');
const { ID, PRINT_KEEP, norm, lifiKey, relayKey, printKey } = require('./statsProof');

const MAX_AGE_SECONDS = Number(process.env.STATS_MAX_AGE_SECONDS) || 30 * 60;
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const APPROVE_SELECTOR = '0x095ea7b3';
// CCTP mint on the destination chain. For an EVM -> Arc bridge the burn on the source chain is what
// counts, so a mint the user signs by hand is skipped (it would double the volume). Sui -> Arc is the
// exception: the burn happens on Sui, so the Arc mint is the only tx we can verify. Circle usually submits that mint
// (Forwarding Service); then the transfer belongs to the wallet it pays, and is read from Circle's message.
const RECEIVE_MESSAGE_SELECTOR = toFunctionSelector('receiveMessage(bytes,bytes)');
const LOG_KEEP = 20000; // recent verified txs kept for export

// ---------- LI.FI ----------
const LIFI_API = 'https://li.quest';
const LIFI_INTEGRATOR = process.env.LIFI_INTEGRATOR || 'flowfi'; // same id the widget is configured with
const LIFI_FROM = Number(process.env.STATS_LIFI_FROM) || Date.UTC(2026, 8, 16) / 1000; // Arc mainnet launch
const LIFI_WINDOW = 30 * 86400;  // analytics are read in 30-day windows
const LIFI_OVERLAP = 86400;      // re-read the last day, to catch transfers that finished late
const LIFI_PAGE = 50;
let lifiFetch = async (path) => {
  const key = process.env.LIFI_API_KEY;
  const r = await fetch(LIFI_API + path, { headers: key ? { 'x-lifi-api-key': key } : {}, signal: AbortSignal.timeout(6000) });
  let json = null;
  try { json = await r.json(); } catch { /* empty or non-JSON body */ }
  return { ok: r.ok, status: r.status, json };
};

// Token addresses below are the same ones FlowFi already uses in its bridge/Gateway/Send code.
const T = (address, symbol, decimals) => ({ address: address.toLowerCase(), symbol, decimals });
const CHAINS = {
  5042: { chain: chains.arc, rpcEnv: 'ARC_MAINNET_RPC_URL', tokens: [
    T('0x3600000000000000000000000000000000000000', 'USDC', 6),
    T('0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1', 'EURC', 6),
    T('0x171A4217b86A807A64eB94757Db6849fb4bDbAA0', 'cirBTC', 8),
  ], nativeIsUsdc: true,
    // Arc logs every USDC movement twice: once from the USDC token (6 decimals) and once from this
    // system address (the same amount with 18 decimals). Only the USDC token's log is counted.
    ignore: ['0xfffffffffffffffffffffffffffffffffffffffe'] },
  1: { chain: chains.mainnet, rpcEnv: 'ETHEREUM_RPC_URL', tokens: [
    T('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 'USDC', 6),
    T('0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c', 'EURC', 6),
  ] },
  8453: { chain: chains.base, rpcEnv: 'BASE_RPC_URL', tokens: [
    T('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'USDC', 6),
    T('0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42', 'EURC', 6),
  ] },
  42161: { chain: chains.arbitrum, rpcEnv: 'ARBITRUM_RPC_URL', tokens: [
    T('0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 'USDC', 6),
  ] },
  43114: { chain: chains.avalanche, rpcEnv: 'AVALANCHE_RPC_URL', tokens: [
    T('0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 'USDC', 6),
    T('0xC891EB4cbdEFf6e073e859e987815Ed1505c2ACD', 'EURC', 6),
  ] },
  480: { chain: chains.worldchain, rpcEnv: 'WORLDCHAIN_RPC_URL', tokens: [
    T('0x79A02482A880bCE3F13e09Da970dC34db4CD24d1', 'USDC', 6),
  ] },
  57073: { chain: chains.ink, rpcEnv: 'INK_RPC_URL', tokens: [
    T('0x2D270e6886d130D724215A266106e6832161EAEd', 'USDC', 6),
  ] },
};
const HISTORY_CHAIN_IDS = Object.keys(CHAINS).map(Number); // the ones statsBackfill.js scans
// The other chains of the native USDC bridge (src/components/cctpSourceChains.ts) and Robinhood Chain.
for (const [chain, usdc] of [
  [chains.optimism, '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85'], [chains.polygon, '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359'],
  [chains.unichain, '0x078D782b760474a361dDA0AF3839290b0EF57AD6'], [chains.linea, '0x176211869cA2b568f2A7D4EE941E073a821EE1ff'],
  [chains.codex, '0xd996633a415985DBd7D6D12f4A4343E31f5037cf'], [chains.sonic, '0x29219dd400f2Bf60E5a23d13Be72B486D4038894'],
  [chains.monad, '0x754704Bc059F8C67012fEd69BC8A327a5aafb603'], [chains.sei, '0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392'],
  [chains.xdc, '0xfA2958CB79b0491CC627c1557F441eF849Ca8eb1'], [chains.hyperEvm, '0xb88339CB7199b77E23DB6E890353E22632Ba630f'],
  [chains.plumeMainnet, '0x222365EF19F7947e5484218551B56bb3965Aa7aF'], [chains.morph, '0xCfb1186F4e93D60E60a8bDd997427D1F33bc372B'],
  [chains.robinhood, null],
]) if (chain && !CHAINS[chain.id]) CHAINS[chain.id] = { chain, rpcEnv: '', tokens: usdc ? [T(usdc, 'USDC', 6)] : [] };

const clients = new Map();
let makeClient = (c, url) => createPublicClient({ chain: c.chain, transport: http(url, { timeout: 8000 }) });
function clientFor(chainId) {
  if (!clients.has(chainId)) {
    const c = CHAINS[chainId];
    const url = process.env[c.rpcEnv] || c.chain.rpcUrls.default.http[0];
    clients.set(chainId, makeClient(c, url));
  }
  return clients.get(chainId);
}

// ---------- storage: Upstash Redis in production, in-memory for local `npm run dev` ----------
const redis = (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
  ? new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN })
  : null;
const isProd = process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production';

const mem = { kv: new Map(), hashes: new Map(), sets: new Map(), lists: new Map() };
const memGet = (key) => {
  const e = mem.kv.get(key);
  if (!e) return null;
  if (e.exp && e.exp < Date.now()) { mem.kv.delete(key); return null; }
  return e.val;
};
const memSet = (key, val, ttl) => mem.kv.set(key, { val, exp: ttl ? Date.now() + ttl * 1000 : 0 });
const store = {
  available: () => !!redis || !isProd,
  async setNx(key, val, ttl) {
    if (redis) return (await redis.set(key, val, { nx: true, ex: ttl })) === 'OK';
    if (memGet(key) !== null) return false; memSet(key, val, ttl); return true;
  },
  async get(key) { return redis ? redis.get(key) : memGet(key); },
  async set(key, val, ttl) { if (redis) return redis.set(key, val, { ex: ttl }); memSet(key, val, ttl); },
  async hincr(key, field, by) {
    if (redis) return redis.hincrby(key, field, by);
    const h = mem.hashes.get(key) ?? {}; h[field] = (h[field] ?? 0) + by; mem.hashes.set(key, h);
  },
  async hset(key, field, val) {
    if (redis) return redis.hset(key, { [field]: val });
    const h = mem.hashes.get(key) ?? {}; h[field] = val; mem.hashes.set(key, h);
  },
  async hdel(key, field) {
    if (redis) return redis.hdel(key, field);
    const h = mem.hashes.get(key); if (h) delete h[field];
  },
  async hlen(key) { return redis ? redis.hlen(key) : Object.keys(mem.hashes.get(key) ?? {}).length; },
  async hgetall(key) { return redis ? ((await redis.hgetall(key)) ?? {}) : (mem.hashes.get(key) ?? {}); },
  async sadd(key, v) {
    if (redis) return redis.sadd(key, v);
    const s = mem.sets.get(key) ?? new Set(); s.add(v); mem.sets.set(key, s);
  },
  async smembers(key) { return redis ? ((await redis.smembers(key)) ?? []) : [...(mem.sets.get(key) ?? [])]; },
  async scard(key) { return redis ? redis.scard(key) : (mem.sets.get(key)?.size ?? 0); },
  async lpush(key, v, keep) {
    if (redis) { await redis.lpush(key, v); await redis.ltrim(key, 0, keep - 1); return; }
    const l = mem.lists.get(key) ?? []; l.unshift(v); mem.lists.set(key, l.slice(0, keep));
  },
  async lrange(key, a, b) { return redis ? redis.lrange(key, a, b) : (mem.lists.get(key) ?? []).slice(a, b + 1); },
};

// ---------- prices (EURC, cirBTC) ----------
async function prices() {
  const cached = await store.get('stats:prices');
  if (cached) return typeof cached === 'string' ? JSON.parse(cached) : cached;
  try {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=euro-coin,bitcoin&vs_currencies=usd', { signal: AbortSignal.timeout(5000) });
    const d = await r.json();
    const p = { EURC: Number(d?.['euro-coin']?.usd) || null, cirBTC: Number(d?.bitcoin?.usd) || null };
    if (p.EURC || p.cirBTC) await store.set('stats:prices', JSON.stringify(p), 600);
    return p;
  } catch {
    return { EURC: null, cirBTC: null };
  }
}

// USD price + decimals of any other token, from LI.FI's token list (cached 10 minutes; a token
// LI.FI doesn't know is cached as unknown so it isn't asked again on every tx).
const NATIVE = '0x0000000000000000000000000000000000000000';
const MAX_OTHER_TOKENS = 6; // per tx
async function lifiTokenPrice(chainId, address) {
  const key = `stats:px:${chainId}:${address}`;
  const cached = await store.get(key);
  if (cached) { const c = typeof cached === 'string' ? JSON.parse(cached) : cached; return c.p ? c : null; }
  let r;
  try { r = await lifiFetch(`/v1/token?chain=${encodeURIComponent(chainId)}&token=${encodeURIComponent(address)}`); }
  catch { return null; }
  if (r.status === 404) { await store.set(key, JSON.stringify({ p: 0 }), 600); return null; }
  if (!r.ok || !r.json) return null;
  const t = Array.isArray(r.json) ? r.json[0] : r.json;
  const p = Number(t?.priceUSD);
  const d = Number(t?.decimals);
  const found = Number.isFinite(p) && p > 0 && Number.isInteger(d) && d >= 0 && d <= 36;
  const sym = typeof t?.symbol === 'string' ? t.symbol.slice(0, 16) : null;
  await store.set(key, JSON.stringify(found ? { p, d, s: sym } : { p: 0 }), 600);
  return found ? { p, d, s: sym } : null;
}

// ---------- verification ----------
const MESSAGE_TRANSMITTER = '0x81d40f21f12a8f0e3252bccb954d722d4c464b64';
const MESSAGE_RECEIVED = parseAbi(['event MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)']);
const SUI = 9270000000000000; // LI.FI's number for it
/** USDC from Sui that Circle delivered on Arc in this transaction: who it paid (only `to`, when given) and how much was sent. */
function suiDelivery(chainId, receipt, to) {
  if (chainId !== 5042) return null;
  for (const log of receipt.logs) {
    if (log.address?.toLowerCase() !== MESSAGE_TRANSMITTER) continue;
    let a;
    try { a = decodeEventLog({ abi: MESSAGE_RECEIVED, data: log.data, topics: log.topics }).args; } catch { continue; }
    if (a.sourceDomain !== 8 || size(a.messageBody) < 228) continue;
    const paid = getAddress(slice(a.messageBody, 48, 68));
    if (!to || paid === getAddress(to)) return { to: paid, amount: BigInt(slice(a.messageBody, 68, 100)) };
  }
  return null;
}
// FlowFi's own contracts and plain transfers, used to label a tx that is added by hand.
const MULTISEND = '0xe1aec7af5da3b981a8e627ffadc9b980c499b761';
const TRANSFER_SELECTOR = '0xa9059cbb';

// manual: added by the owner from the stats page (any age, sender taken from the chain).
async function verify({ hash, chainId, from, feature = 'other', manual = false }) {
  const cfg = CHAINS[chainId];
  if (!cfg) return { status: 'rejected', reason: 'unsupported chain' };
  const client = clientFor(chainId);

  let receipt;
  try { receipt = await client.getTransactionReceipt({ hash }); }
  catch { return { status: 'pending' }; } // not mined yet (or RPC hiccup): the client retries

  if (receipt.status !== 'success') return { status: 'rejected', reason: 'reverted' };
  // Signed on Arc by the user, or delivered to them there by Circle.
  const sui = feature === 'native-sui' && (manual || getAddress(receipt.from) !== getAddress(from)) ? suiDelivery(chainId, receipt, from) : null;
  const sender = sui ? sui.to : getAddress(receipt.from);
  if (!manual && sender !== getAddress(from)) return { status: 'rejected', reason: 'sender mismatch' };

  const [tx, block] = await Promise.all([
    client.getTransaction({ hash }),
    client.getBlock({ blockNumber: receipt.blockNumber }),
  ]);
  const age = Math.floor(Date.now() / 1000) - Number(block.timestamp);
  if (!manual && age > MAX_AGE_SECONDS) return { status: 'rejected', reason: 'too old' };
  const selector = (tx.input || '').slice(0, 10).toLowerCase();
  if (selector === APPROVE_SELECTOR) return { status: 'rejected', reason: 'approval' };
  if (manual && feature === 'other') {
    if ((tx.to || '').toLowerCase() === MULTISEND) feature = 'batch-send';
    else if (selector === TRANSFER_SELECTOR || (cfg.nativeIsUsdc && tx.value > 0n && (tx.input || '0x') === '0x')) feature = 'send';
  }
  if (selector === RECEIVE_MESSAGE_SELECTOR && feature !== 'native-sui') return { status: 'rejected', reason: 'mint leg (the burn is what counts)' };

  const px = await prices();
  const me = sender.toLowerCase();
  let out = 0, inn = 0;
  // Biggest token paid / received, for the "what moved" column of the stats.
  const top = { out: [-1, null], inn: [-1, null] };
  let unpriced = false;
  const seeTop = (side, usd, sym) => { if (sym && usd > top[side][0]) top[side] = [usd, sym]; };
  const other = new Map(); // token address -> { out, inn } raw amounts, for tokens priced via LI.FI
  for (const log of receipt.logs) {
    // ERC-20 Transfer only: 3 topics + a 32-byte amount (an NFT transfer has 4 topics).
    if (log.topics?.[0] !== TRANSFER_TOPIC || log.topics.length !== 3 || !/^0x[0-9a-fA-F]{64}$/.test(log.data || '')) continue;
    const src = '0x' + log.topics[1].slice(26);
    const dst = '0x' + log.topics[2].slice(26);
    if (src !== me && dst !== me) continue;
    const addr = log.address.toLowerCase();
    if (cfg.ignore?.includes(addr)) continue;
    const raw = BigInt(log.data);
    const tok = cfg.tokens.find((t) => t.address === addr);
    if (!tok) {
      const o = other.get(addr) ?? { out: 0n, inn: 0n };
      if (src === me) o.out += raw;
      if (dst === me) o.inn += raw;
      other.set(addr, o);
      continue;
    }
    // EURC / cirBTC need a price: CoinGecko first, LI.FI's token price as a backup. With neither,
    // the tx is not recorded as $0; it stays "pending" and the app reports it again shortly.
    let price = tok.symbol === 'USDC' ? 1 : px[tok.symbol];
    if (!price) price = (await lifiTokenPrice(chainId, addr))?.p;
    if (!price) { unpriced = true; continue; }
    const usd = (Number(raw) / 10 ** tok.decimals) * price;
    if (src === me) { out += usd; seeTop('out', usd, tok.symbol); }
    if (dst === me) { inn += usd; seeTop('inn', usd, tok.symbol); }
  }
  if (cfg.nativeIsUsdc && tx.value > 0n) { const v = Number(tx.value) / 1e18; out = Math.max(out, v); seeTop('out', v, 'USDC'); }
  else if (tx.value > 0n) other.set(NATIVE, { out: tx.value, inn: 0n }); // native coin sent (ETH, AVAX, ...)
  for (const [addr, o] of [...other].slice(0, MAX_OTHER_TOKENS)) {
    const t = await lifiTokenPrice(chainId, addr);
    if (!t) continue;
    const o$ = (Number(o.out) / 10 ** t.d) * t.p;
    const i$ = (Number(o.inn) / 10 ** t.d) * t.p;
    out += o$; inn += i$;
    seeTop('out', o$, t.s); seeTop('inn', i$, t.s);
  }
  if (unpriced) return { status: 'pending' };
  if (sui) out = Number(sui.amount) / 1e6; // what left Sui; Circle's delivery fee came out of it
  // Both native bridge tabs report "native"; the token that was burned tells which one it was.
  const sym = (top.out[1] || top.inn[1] || 'USDC').toLowerCase();
  const k = feature === 'native' ? (['usdc', 'eurc', 'cirbtc'].includes(sym) ? `native-${sym}` : 'native-usdc') : feature;

  return {
    status: 'ok',
    print: sui ? fingerprint(SUI, { from: sui.to, to: sui.to, value: sui.amount }) : fingerprint(chainId, tx),
    record: {
      h: hash, c: chainId, f: me,
      to: tx.to ? tx.to.toLowerCase() : null,
      v: Math.round(Math.max(out, inn) * 100) / 100,
      t: Number(block.timestamp),
      k, a: top.out[1], b: top.inn[1],
    },
  };
}

async function save(r, source) {
  const day = new Date(r.t * 1000).toISOString().slice(0, 10);
  const cents = Math.round(r.v * 100);
  await Promise.all([
    store.hincr('stats:totals', 'txs', 1),
    store.hincr('stats:totals', 'volumeCents', cents),
    store.hincr('stats:chains', String(r.c), 1),
    store.hincr('stats:sources', source, 1),
    store.hincr(`stats:day:${day}`, 'txs', 1),
    store.hincr(`stats:day:${day}`, 'volumeCents', cents),
    store.sadd('stats:wallets', r.f),
    store.sadd(`stats:daywallets:${day}`, r.f),
    store.hincr('stats:featvol', r.k || 'other', cents),
    store.hincr('stats:feattx', r.k || 'other', 1),
    store.hincr('stats:walletvol', r.f, cents),
    store.hincr('stats:wallettx', r.f, 1),
    store.lpush('stats:log', JSON.stringify({ ...r, s: source, w: 1 }), LOG_KEEP), // w: already in the per-wallet totals
  ]);
  const first = await store.get('stats:since');
  if (!first || r.t < Number(first)) await store.set('stats:since', String(r.t), 60 * 60 * 24 * 3650);
}

// ---------- was it made in FlowFi? ----------
const NEED_PROOF = isProd || process.env.STATS_PROOF === '1'; // not in local `npm run dev`, where the proxies above aren't used
const REVIEW_USD = Number(process.env.STATS_REVIEW_USD) || 100000; // one transaction above this waits for the owner
const HELD_MAX = 200;
const GRACE = 86400; // tabs opened before this version don't send fingerprints: the first day counts as before
const PRINT_SLACK = 3; // seconds; the request that brings a fingerprint can be a little slower than a fast chain

// The same as txFingerprint() in src/txTracking.ts.
const fingerprint = (chainId, tx) => keccak256(stringToHex([chainId, tx.from, tx.to ?? '', BigInt(tx.value || 0), tx.input || '0x'].join('|').toLowerCase()));

async function inGrace(t) {
  const now = Math.floor(Date.now() / 1000);
  await store.setNx('stats:proof:since', String(now), 60 * 60 * 24 * 3650);
  return t < Number(await store.get('stats:proof:since')) + GRACE;
}
/** t: when the transaction was mined, in seconds. */
async function printKnown(print, t) {
  const at = Number(await store.get(printKey(print)));
  return at > 0 && at <= t + PRINT_SLACK;
}

// Counts a verified transaction, or puts it aside for the owner. `proven` is a function so that nothing is asked when it isn't needed.
async function countOrHold(record, source, proven) {
  if (await store.get(seenKeyFor(record.c, record.h))) return { status: 'duplicate' };
  let why = null;
  if (NEED_PROOF) {
    if (record.v > REVIEW_USD) why = 'size';
    else if (!(await proven()) && !(await inGrace(record.t))) why = 'origin';
  }
  if (!why) return claimAndSave(record, source);
  if ((await store.hlen('stats:held')) >= HELD_MAX) { // the oldest unproven one makes room; large ones stay longest
    const rows = await held(), old = rows.filter((r) => r.why === 'origin').at(-1) ?? rows.at(-1);
    await store.hdel('stats:held', heldField(old));
  }
  await store.hset('stats:held', heldField(record), JSON.stringify({ ...record, s: source, why }));
  return { status: 'held' };
}
const heldField = (r) => `${r.c}:${r.h}`;
/** Newest first, the large ones on top. */
async function held() {
  return Object.values(await store.hgetall('stats:held')).map((r) => (typeof r === 'string' ? JSON.parse(r) : r)).sort((a, b) => (b.why === 'size') - (a.why === 'size') || b.t - a.t);
}

// ---------- LI.FI verification ----------
// Sepolia, Base Sepolia, Arbitrum Sepolia, OP Sepolia, Polygon Amoy
const TESTNET_CHAINS = new Set([11155111, 84532, 421614, 11155420, 80002]);
const seenKeyFor = (chainId, hash) => `stats:seen:${chainId}:${norm(hash)}`;

function lifiUsd(side) {
  const direct = Number(side?.amountUSD);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const px = Number(side?.token?.priceUSD);
  const dec = Number(side?.token?.decimals);
  if (!side?.amount || !Number.isFinite(px) || !Number.isInteger(dec)) return 0;
  return (Number(side.amount) / 10 ** dec) * px;
}

// Turns one LI.FI transfer (from /v1/status or /v2/analytics/transfers) into a record, or null if
// it isn't a finished transfer of ours.
function lifiRecord(t) {
  if (t?.status !== 'DONE' || t.substatus === 'REFUNDED') return null;
  if (t.metadata?.integrator !== LIFI_INTEGRATOR) return null;
  const s = t.sending;
  if (!s?.txHash || !Number.isInteger(Number(s.chainId)) || !t.fromAddress) return null;
  if (TESTNET_CHAINS.has(Number(s.chainId)) || TESTNET_CHAINS.has(Number(t.receiving?.chainId))) return null; // testnets never count
  let ts = Number(s.timestamp) || Math.floor(Date.now() / 1000);
  if (ts > 1e12) ts = Math.floor(ts / 1000); // milliseconds
  const usd = lifiUsd(s) || lifiUsd(t.receiving);
  const rc = Number(t.receiving?.chainId);
  const sym = (x) => (typeof x?.token?.symbol === 'string' ? x.token.symbol.slice(0, 16) : null);
  const link = typeof t.lifiExplorerLink === 'string' && /^https:\/\//.test(t.lifiExplorerLink) ? t.lifiExplorerLink.slice(0, 300) : null;
  return {
    h: norm(String(s.txHash)), c: Number(s.chainId), f: norm(String(t.fromAddress)),
    to: null, v: Math.round(usd * 100) / 100, t: ts, tool: t.tool || null,
    // Same chain on both sides = a swap; different chains = a bridge.
    k: Number.isInteger(rc) && rc === Number(s.chainId) ? 'swap-any' : 'any-bridge',
    a: sym(s), b: sym(t.receiving), tc: Number.isInteger(rc) ? rc : null, x: link,
  };
}

// { state: 'done', record } | 'pending' | 'failed' | 'none' (LI.FI doesn't know it / not ours) | 'error'
async function lifiStatus(hash, chainId) {
  let r;
  try { r = await lifiFetch(`/v1/status?txHash=${encodeURIComponent(hash)}&fromChain=${encodeURIComponent(chainId)}`); }
  catch { return { state: 'error' }; }
  if (r.status === 404) return { state: 'none' };
  if (!r.ok || !r.json) return { state: 'error' };
  const st = r.json.status;
  if (st === 'PENDING') return { state: 'pending' };
  if (st === 'FAILED') return { state: 'failed' };
  if (st !== 'DONE') return { state: 'none' };
  if (r.json.substatus === 'REFUNDED') return { state: 'failed' };
  const record = lifiRecord(r.json);
  return record ? { state: 'done', record } : { state: 'none' };
}

/** LI.FI prepared it for FlowFi's proxy, or it is an EVM transaction whose fingerprint is known. */
async function lifiProven(record) {
  if (await store.get(lifiKey(record.c, record.f))) return true;
  if (!CHAINS[record.c] || !isHash(record.h)) return false;
  try { return await printKnown(fingerprint(record.c, await clientFor(record.c).getTransaction({ hash: record.h })), record.t); } catch { return false; }
}

// ---------- Relay verification ----------
const RELAY_WAIT = 'stats:relay:wait'; // request -> its quote and hash, until Relay says how it ended
let relayFetch = async (path) => {
  const key = process.env.RELAY_API_KEY;
  const r = await fetch(`https://api.relay.link${path}`, { headers: key ? { 'x-api-key': key } : {}, signal: AbortSignal.timeout(6000) });
  return r.ok ? r.json() : null;
};
async function trackRelay(id, hash) {
  const raw = await store.get(relayKey(id));
  const quote = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!quote) return { status: 'rejected', reason: 'unknown request' };
  await store.hset(RELAY_WAIT, id, JSON.stringify({ ...quote, h: hash }));
  const done = await settleRelay(id, { ...quote, h: hash });
  return done ?? { status: 'queued' }; // sync() looks again
}
async function settleRelay(id, w) {
  let s;
  try { s = await relayFetch(`/intents/status/v3?requestId=${encodeURIComponent(id)}`); } catch { return null; }
  if (s?.status === 'refund' || Date.now() / 1000 - w.t > 30 * 86400) { await store.hdel(RELAY_WAIT, id); return { status: 'rejected', reason: 'refunded or never sent' }; }
  if (s?.status !== 'success') return null;
  const h = norm(String(s.inTxHashes?.[0] || w.h));
  const res = await countOrHold({ h, c: w.c, f: norm(w.f), to: null, v: w.v, t: w.t, tool: 'relay', k: w.tc === w.c ? 'swap-any' : 'any-bridge', a: w.a, b: w.b, tc: w.tc, x: `https://relay.link/transaction/${id}` }, 'relay', async () => true);
  await store.hdel(RELAY_WAIT, id);
  return res;
}
async function settleWaiting(deadline) {
  for (const [id, raw] of Object.entries(await store.hgetall(RELAY_WAIT))) {
    if (Date.now() > deadline) return;
    await settleRelay(id, typeof raw === 'string' ? JSON.parse(raw) : raw);
  }
}

async function claimAndSave(record, source) {
  if (!(await store.setNx(seenKeyFor(record.c, record.h), '1', 60 * 60 * 24 * 400))) return { status: 'duplicate' };
  await Promise.all([save(record, source), store.hdel('stats:held', heldField(record))]);
  return { status: 'recorded', volumeUsd: record.v };
}

async function track(body) {
  // Right before the wallet is asked: only a hash, and only the first time it comes counts.
  if (body?.fingerprint !== undefined) {
    if (!ID.test(String(body.fingerprint))) return { status: 'rejected', reason: 'bad input' };
    await store.setNx(printKey(body.fingerprint), String(Math.floor(Date.now() / 1000)), PRINT_KEEP);
    return { status: 'noted' };
  }
  const hash = String(body?.hash ?? '');
  const chainId = Number(body?.chainId);
  const from = String(body?.from ?? '');
  const source = ['wallet', 'lifi'].includes(body?.source) ? body.source : 'wallet';
  const feature = /^[a-z0-9-]{1,24}$/.test(String(body?.feature ?? '')) ? String(body.feature) : 'other';
  if (body?.source === 'relay') {
    if (!ID.test(String(body.requestId)) || !/^[0-9a-zA-Z]{32,128}$/.test(hash)) return { status: 'rejected', reason: 'bad input' };
    return trackRelay(String(body.requestId).toLowerCase(), hash);
  }
  const evm = isHash(hash) && isAddress(from);
  // LI.FI routes may start on Solana, Sui or Bitcoin, where hashes and addresses look different.
  const lifiShape = /^[0-9a-zA-Z]{32,128}$/.test(hash) && /^[0-9a-zA-Z]{25,128}$/.test(from);
  if (!Number.isInteger(chainId) || chainId <= 0 || !(source === 'lifi' ? lifiShape : evm)) return { status: 'rejected', reason: 'bad input' };

  if (await store.get(seenKeyFor(chainId, hash))) return { status: 'duplicate' };

  if (source === 'lifi') {
    const ls = await lifiStatus(hash, chainId);
    if (ls.state === 'done') {
      if (ls.record.f !== norm(from)) return { status: 'rejected', reason: 'sender mismatch' };
      return countOrHold(ls.record, 'lifi', () => lifiProven(ls.record));
    }
    if (ls.state === 'pending') return { status: 'pending' };
    if (ls.state === 'failed') return { status: 'rejected', reason: 'failed or refunded' };
    // LI.FI doesn't know the tx (yet) or couldn't be reached: verify onchain where we can,
    // otherwise leave it to sync(), which reads LI.FI's own list of our transfers.
    if (!evm || !CHAINS[chainId]) return { status: 'pending' };
  }

  const result = await verify({ hash, chainId, from, feature });
  if (result.status !== 'ok') return result;

  // Signed inside the LI.FI widget, or nothing we could price moved for the sender: if LI.FI knows
  // this tx as one of our routes, use LI.FI's record (USD amount, both tokens, both chains).
  if (result.record.v === 0 || feature === 'any-bridge' || feature === 'swap-any') {
    const ls = await lifiStatus(hash, chainId);
    if (ls.state === 'done' && ls.record.f === result.record.f) return countOrHold(ls.record, 'lifi', async () => (await printKnown(result.print, result.record.t)) || lifiProven(ls.record));
    if (ls.state === 'pending') return { status: 'pending' };
    if (ls.state === 'failed') return { status: 'rejected', reason: 'failed or refunded' };
  }

  // Claim the hash only after it verified, so a "pending" attempt can be retried.
  return countOrHold(result.record, source, () => printKnown(result.print, result.record.t));
}

// Owner only: one lump figure for the time before the counter existed. It is typed in by hand, so it
// is kept apart from the verified totals and always shown as a manual entry.
async function setOpening({ volumeUsd, transactions }) {
  const v = Math.round(Number(String(volumeUsd ?? '').replace(',', '.')) * 100);
  const n = Math.round(Number(transactions) || 0);
  if (!Number.isFinite(v) || v < 0 || v > 1e13 || n < 0 || n > 1e9) return { status: 'rejected', reason: 'bad amount' };
  await store.set('stats:opening', JSON.stringify({ cents: v, txs: n, at: Math.floor(Date.now() / 1000) }), 60 * 60 * 24 * 3650);
  return { status: 'saved', volumeUsd: v / 100, transactions: n };
}
async function getOpening() {
  const raw = await store.get('stats:opening');
  const o = (typeof raw === 'string' ? JSON.parse(raw) : raw) || null;
  return { volumeUsd: Number(o?.cents ?? 0) / 100, transactions: Number(o?.txs ?? 0) };
}

// Owner only (the stats page): adds a tx the counter missed, e.g. one made before the counter
// existed. It is verified exactly like any other tx, except that its age doesn't matter.
async function addManual({ hash, chainId, feature }) {
  hash = String(hash ?? '').trim();
  chainId = Number(chainId) || 5042;
  feature = /^[a-z0-9-]{1,24}$/.test(String(feature ?? '')) ? String(feature) : 'other';
  if (!/^[0-9a-zA-Z]{32,128}$/.test(hash)) return { status: 'rejected', reason: 'bad hash' };
  if (await store.get(seenKeyFor(chainId, hash))) return { status: 'duplicate' };
  // One that was put aside has been verified already.
  const aside = (await held()).find((r) => r.c === chainId && r.h === norm(hash));
  if (aside) {
    const { s, why: _why, ...record } = aside;
    return claimAndSave(record, s);
  }
  const ls = await lifiStatus(hash, chainId);
  if (ls.state === 'done') return claimAndSave(ls.record, 'lifi');
  if (ls.state === 'pending') return { status: 'pending' };
  if (ls.state === 'failed') return { status: 'rejected', reason: 'failed or refunded' };
  if (!isHash(hash) || !CHAINS[chainId]) return { status: 'rejected', reason: 'not found at LI.FI, and this chain cannot be checked onchain' };
  const result = await verify({ hash, chainId, feature, manual: true });
  if (result.status === 'pending') return { status: 'rejected', reason: 'tx not found on this chain' };
  if (result.status !== 'ok') return result;
  return claimAndSave(result.record, 'manual');
}

// Pulls every finished transfer of our integrator from LI.FI's analytics API and counts the ones
// not counted yet. Resumable (window + cursor are stored), so one call never has to do it all.
async function sync({ budgetMs = 6000, force = false } = {}) {
  if (!force && !(await store.setNx('stats:lifi:throttle', '1', 60))) return { ok: true, skipped: true, added: 0 };
  const started = Date.now();
  await settleWaiting(started + 3000).catch(() => {});
  const raw = await store.get('stats:lifi:sync');
  let state = (typeof raw === 'string' ? JSON.parse(raw) : raw) || { from: LIFI_FROM, to: null, next: null };
  let added = 0;
  let ok = true;
  let caughtUp = false;
  while (Date.now() - started < budgetMs) {
    const now = Math.floor(Date.now() / 1000);
    if (!state.to) state.to = Math.min(state.from + LIFI_WINDOW, now);
    const q = new URLSearchParams({
      integrator: LIFI_INTEGRATOR, status: 'DONE',
      fromTimestamp: String(state.from), toTimestamp: String(state.to), limit: String(LIFI_PAGE),
    });
    if (state.next) q.set('next', state.next);
    let r;
    try { r = await lifiFetch(`/v2/analytics/transfers?${q}`); } catch { ok = false; break; }
    if (!r.ok || !Array.isArray(r.json?.data)) { ok = false; break; }
    for (const t of r.json.data) {
      const record = lifiRecord(t);
      if (!record) continue;
      if ((await countOrHold(record, 'lifi', () => lifiProven(record))).status === 'recorded') added++;
    }
    if (r.json.hasNext && r.json.next) {
      state.next = r.json.next;
    } else {
      caughtUp = state.to >= now - 60;
      state = { from: Math.max(LIFI_FROM, state.to - LIFI_OVERLAP), to: null, next: null };
    }
    await store.set('stats:lifi:sync', JSON.stringify(state), 60 * 60 * 24 * 3650);
    if (caughtUp) break;
  }
  // The history scan (statsBackfill.js) starts once LI.FI's full list has been read at least once.
  if (caughtUp) await store.set('stats:lifi:caught', '1', 60 * 60 * 24 * 3650);
  return { ok, added, caughtUp };
}

// ---------- per-wallet totals ----------
// Txs recorded before per-wallet totals existed are replayed once from the log.
async function ensureWalletTotals() {
  if (!(await store.setNx('stats:walletvol:built', '1', 60 * 60 * 24 * 3650))) return;
  const rows = await exportLog(LOG_KEEP);
  const vol = new Map(); const txs = new Map();
  for (const r of rows) {
    if (r.w || !r.f) continue;
    vol.set(r.f, (vol.get(r.f) ?? 0) + Math.round((Number(r.v) || 0) * 100));
    txs.set(r.f, (txs.get(r.f) ?? 0) + 1);
  }
  for (const [f, cents] of vol) {
    await Promise.all([store.hincr('stats:walletvol', f, cents), store.hincr('stats:wallettx', f, txs.get(f))]);
  }
}

async function wallets({ wallet } = {}) {
  await ensureWalletTotals();
  const [vol, txs] = await Promise.all([store.hgetall('stats:walletvol'), store.hgetall('stats:wallettx')]);
  const list = Object.entries(vol ?? {})
    .map(([w, cents]) => ({ wallet: w, volumeUsd: Number(cents) / 100, transactions: Number(txs?.[w] ?? 0) }))
    .sort((a, b) => b.volumeUsd - a.volumeUsd);
  if (wallet) {
    const w = norm(String(wallet));
    return list.find((x) => x.wallet === w) ?? { wallet: w, volumeUsd: 0, transactions: 0 };
  }
  return { count: list.length, wallets: list };
}

const FEATURE_LABELS = {
  'any-bridge': 'Any bridge',
  'native-usdc': 'Native bridge USDC',
  'native-eurc': 'Native bridge EURC',
  'native-cirbtc': 'Native bridge cirBTC',
  'native-sui': 'Native bridge USDC (Sui)',
  'swap-best': 'Swap (Best price)',
  'swap-any': 'Swap (Any)',
  'earn-borrow': 'Earn & Borrow',
  gateway: 'Gateway',
  send: 'Send',
  'batch-send': 'Batch send',
  other: 'Other',
  unlabeled: 'Earlier (not labelled)',
};

function lastDays(n) {
  const out = [];
  const now = Date.now();
  for (let i = n - 1; i >= 0; i--) out.push(new Date(now - i * 86400000).toISOString().slice(0, 10));
  return out;
}

async function summary({ days = 30 } = {}) {
  const [totals, byChain, bySource, wallets, since] = await Promise.all([
    store.hgetall('stats:totals'), store.hgetall('stats:chains'), store.hgetall('stats:sources'),
    store.scard('stats:wallets'), store.get('stats:since'),
  ]);
  const daily = await Promise.all(lastDays(days).map(async (d) => {
    const [h, w] = await Promise.all([store.hgetall(`stats:day:${d}`), store.scard(`stats:daywallets:${d}`)]);
    return { date: d, txs: Number(h?.txs ?? 0), volumeUsd: Number(h?.volumeCents ?? 0) / 100, wallets: Number(w ?? 0) };
  }));
  const num = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, Number(v)]));
  const opening = await getOpening();
  const [featVol, featTx] = await Promise.all([store.hgetall('stats:featvol'), store.hgetall('stats:feattx')]);
  const byFeature = Object.keys({ ...(featVol ?? {}), ...(featTx ?? {}) })
    .map((k) => ({ feature: k, label: FEATURE_LABELS[k] || k, transactions: Number(featTx?.[k] ?? 0), volumeUsd: Number(featVol?.[k] ?? 0) / 100 }))
    .sort((a, b) => b.volumeUsd - a.volumeUsd);
  // Txs counted before features were labelled.
  const restTx = Number(totals?.txs ?? 0) - byFeature.reduce((n, f) => n + f.transactions, 0);
  const restCents = Number(totals?.volumeCents ?? 0) - byFeature.reduce((n, f) => n + Math.round(f.volumeUsd * 100), 0);
  if (restTx > 0 || restCents > 0) byFeature.push({ feature: 'unlabeled', label: FEATURE_LABELS.unlabeled, transactions: Math.max(0, restTx), volumeUsd: Math.max(0, restCents) / 100 });
  return {
    since: since ? new Date(Number(since) * 1000).toISOString() : null,
    transactions: Number(totals?.txs ?? 0),
    volumeUsd: Number(totals?.volumeCents ?? 0) / 100,
    uniqueWallets: Number(wallets ?? 0),
    // Typed in by hand for the time before the counter; not part of the verified totals above.
    opening,
    totalWithOpeningUsd: Math.round((Number(totals?.volumeCents ?? 0) / 100 + opening.volumeUsd) * 100) / 100,
    byFeature,
    byChain: num(byChain),
    bySource: num(bySource),
    daily,
    note: 'Every transaction is verified onchain, or against LI.FI\'s or Relay\'s records for their routes, before it is counted, and was made in FlowFi. Approvals are excluded.',
  };
}

async function exportLog(limit) {
  const rows = await store.lrange('stats:log', 0, Math.max(0, Math.min(limit, LOG_KEEP) - 1));
  return rows.map((r) => (typeof r === 'string' ? JSON.parse(r) : r));
}

// Test hook only: swap the RPC client for a stub.
function __setClientFactory(f) { makeClient = f; clients.clear(); }

// Test hook only: swap the LI.FI HTTP call for a stub.
function __setLifiFetch(f) { lifiFetch = f; }
function __setRelayFetch(f) { relayFetch = f; }

module.exports = { __setClientFactory, __setLifiFetch, __setRelayFetch, HISTORY_CHAIN_IDS, fingerprint, held, FEATURE_LABELS, CHAINS, LIFI_FROM, verify, claimAndSave, addManual, setOpening, track, sync, wallets, summary, exportLog, store, redis, isProd, clientIp, SUPPORTED_CHAIN_IDS: Object.keys(CHAINS).map(Number) };
