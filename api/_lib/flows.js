// Data for the FlowFi Live map: native USDC entering and leaving Arc over Circle CCTP V2, read from Arc itself.
// Read-only: two Circle contracts' event logs, no keys, no wallet addresses in the answer.
//
// The work is bounded by time, not by visitors. However many requests arrive, one warm instance asks the RPC for
// new blocks at most once every LIVE_MS and rebuilds the 24-hour view at most once every DAY_MS; everything in
// between is answered from memory (and usually by Vercel's CDN before it gets here). That is also why there is no
// per-IP limit: extra requests add no upstream calls.
const MESSAGE_TRANSMITTER = '0x81d40f21f12a8f0e3252bccb954d722d4c464b64';
const TOKEN_MESSENGER = '0x28b5a0e9c621a5badaa536219b3a228c8168cf5d';
const USDC_TOPIC = '0x' + '3600000000000000000000000000000000000000'.padStart(64, '0');
// MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)
const RECEIVED = '0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c';
// MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)
const MINTED = '0x50c55e915134d457debfa58eb6f4342956f8b0616d51a89a3659360178e1ab63';
// DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, ...)
const BURNED = '0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5';

const DAY = 86400;
const CHUNK = 9000; // blocks per eth_getLogs call; Arc's public RPC refuses more than 10,000
const LIVE_WINDOW = 1800; // seconds of recent transfers in the live answer
const LIVE_MAX = 60;
const LIVE_MS = 14000;
const DAY_MS = 5 * 60 * 1000;
const DAY_BUDGET_MS = 6500; // a cold start may not finish all chunks in one request; the next one continues
const MAX_CHUNKS = 40;
const TX_FROM = 10000; // the 24-hour view carries a transaction hash only for transfers of this size and up

const word = (data, i) => data.slice(2 + 64 * i, 66 + 64 * i);
const usd = (hex) => Math.round(Number(BigInt('0x' + hex)) / 1e4) / 100;
const hex = (n) => '0x' + n.toString(16);

// Logs -> transfers { t, out, d, usd, tx }, oldest first. An arrival is a USDC mint paired with the message that
// carried it: the mint names the token and amount, the message names the source chain, and the mint is always
// emitted just before its message in the same transaction. Messages without a USDC mint (EURC, cirBTC, WETH...)
// are left out.
function decode(logs) {
  const byTx = new Map();
  for (const l of logs) {
    if (l.removed) continue;
    if (!byTx.has(l.transactionHash)) byTx.set(l.transactionHash, []);
    byTx.get(l.transactionHash).push(l);
  }
  const events = [];
  for (const [tx, list] of byTx) {
    list.sort((a, b) => parseInt(a.logIndex, 16) - parseInt(b.logIndex, 16));
    let mint = null;
    for (const l of list) {
      const from = l.address.toLowerCase();
      const topic = l.topics[0];
      const t = parseInt(l.blockTimestamp, 16);
      if (from === TOKEN_MESSENGER && topic === MINTED) {
        mint = l.topics[2] === USDC_TOPIC ? l : null;
      } else if (from === MESSAGE_TRANSMITTER && topic === RECEIVED) {
        if (mint) events.push({ t, out: false, d: parseInt(word(l.data, 0), 16), usd: usd(word(mint.data, 0)), tx });
        mint = null;
      } else if (from === TOKEN_MESSENGER && topic === BURNED && l.topics[1] === USDC_TOPIC) {
        events.push({ t, out: true, d: parseInt(word(l.data, 2), 16), usd: usd(word(l.data, 0)), tx });
      }
    }
  }
  return events.filter((e) => Number.isFinite(e.t) && e.usd > 0).sort((a, b) => a.t - b.t);
}

// Compact rows for the 24-hour view and the shared cache: [time, chain, cents-rounded USD, 1 if leaving, tx if large].
const pack = (e) => {
  const row = [e.t, e.d, e.usd, e.out ? 1 : 0];
  if (e.usd >= TX_FROM) row.push(e.tx);
  return row;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createFlows({ rpcUrls, redis = null, fetchImpl = fetch, now = Date.now, wait = sleep, log = console.error }) {
  async function rpc(method, params, deadline) {
    let error;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const r = await fetchImpl(rpcUrls[attempt % rpcUrls.length], {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: AbortSignal.timeout(6000),
        });
        const body = await r.json();
        if (body && body.result !== undefined && body.result !== null) return body.result;
        error = new Error(body?.error?.message || `HTTP ${r.status}`);
      } catch (e) { error = e; }
      const pause = 250 * (attempt + 1);
      if (deadline && now() + pause > deadline) break;
      await wait(pause);
    }
    throw error;
  }
  const getEvents = async (from, to, deadline) => decode(await rpc('eth_getLogs', [{
    address: [MESSAGE_TRANSMITTER, TOKEN_MESSENGER], fromBlock: hex(from), toBlock: hex(to),
  }], deadline));
  const headBlock = async (deadline) => parseInt(await rpc('eth_blockNumber', [], deadline), 16);
  const blockTime = async (n, deadline) => parseInt((await rpc('eth_getBlockByNumber', [hex(n), false], deadline)).timestamp, 16);

  // Runs `load` at most once per `ttl`, and once at a time. If a refresh fails, the last good answer is kept.
  function cached(ttl, load) {
    let value = null, at = -Infinity, running = null;
    return () => {
      if (value && now() - at < ttl) return Promise.resolve(value);
      running ||= load()
        .then((v) => {
          if (v.ready === false) return value || v; // still collecting: next request continues
          value = v; at = now();
          return v;
        })
        .catch((e) => {
          log('flows:', e?.message ?? e);
          if (!value) throw e;
          at = now() - ttl + Math.min(ttl, 15000); // try again shortly, but don't hammer a struggling RPC
          return value;
        })
        .finally(() => { running = null; });
      return running;
    };
  }

  let recent = [];
  let lastBlock = null;
  const live = cached(LIVE_MS, async () => {
    const deadline = now() + DAY_BUDGET_MS;
    const head = await headBlock(deadline);
    // First call, or a warm instance that slept longer than one call can cover: start again from the live window.
    const from = lastBlock === null || head - lastBlock > CHUNK ? Math.max(0, head - 2 * LIVE_WINDOW) : lastBlock + 1;
    if (from <= head) {
      const fresh = await getEvents(from, head, deadline);
      recent = (lastBlock !== null && from === lastBlock + 1 ? recent : []).concat(fresh);
      lastBlock = head;
    }
    const at = Math.floor(now() / 1000);
    recent = recent.filter((e) => e.t > at - LIVE_WINDOW).slice(-LIVE_MAX);
    return { at, block: lastBlock, events: recent };
  });

  // The 24-hour view is built from fixed block chunks. A finished chunk never changes, so it is read from the chain
  // once and then kept in memory and in Redis; only the newest, still-growing chunk is read again.
  const chunks = new Map();
  const chunkKey = (c) => `flows:v1:${c}`;
  const day = cached(DAY_MS, async () => {
    const deadline = now() + DAY_BUDGET_MS;
    const head = await headBlock(deadline);
    const headTime = await blockTime(head, deadline);
    const back = Math.min(head, 100000);
    const perBlock = Math.max(0.05, (headTime - await blockTime(head - back, deadline)) / Math.max(1, back));
    const since = headTime - DAY;
    const lastChunk = Math.floor(head / CHUNK);
    const span = Math.min(MAX_CHUNKS, Math.ceil(DAY / perBlock / CHUNK) + 2);
    const firstChunk = Math.max(0, lastChunk - span + 1);

    for (const c of chunks.keys()) if (c < firstChunk) chunks.delete(c);
    const missing = [];
    for (let c = lastChunk - 1; c >= firstChunk; c--) if (!chunks.has(c)) missing.push(c);
    if (redis && missing.length) {
      try {
        const saved = await redis.mget(...missing.map(chunkKey));
        missing.forEach((c, i) => { if (Array.isArray(saved?.[i])) chunks.set(c, saved[i]); });
      } catch (e) { log('flows cache read:', e?.message ?? e); }
    }
    for (const c of missing) {
      if (chunks.has(c)) continue;
      if (now() > deadline) return { ready: false };
      try {
        const rows = (await getEvents(c * CHUNK, (c + 1) * CHUNK - 1, deadline)).map(pack);
        chunks.set(c, rows);
        if (redis) await redis.set(chunkKey(c), rows, { ex: 26 * 3600 }).catch((e) => log('flows cache write:', e?.message ?? e));
      } catch (e) {
        if (now() > deadline - 500) return { ready: false };
        throw e;
      }
    }
    const newest = (await getEvents(lastChunk * CHUNK, head, now() + 3000)).map(pack);
    const rows = [];
    for (let c = firstChunk; c < lastChunk; c++) rows.push(...(chunks.get(c) || []));
    rows.push(...newest);
    return { ready: true, from: since, to: headTime, events: rows.filter((r) => r[0] > since) };
  });

  return { live, day };
}

let shared = null;
async function handleFlows(req, res, redis) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  const range = req.query?.range;
  if (range !== undefined && range !== 'day') return res.status(400).json({ error: 'Unknown range.' });
  // Arc's free public RPC first, so the map never spends a paid provider's quota; the configured one is the backup.
  const publicRpc = 'https://rpc.mainnet.arc.io';
  shared ||= createFlows({ rpcUrls: [...new Set([publicRpc, process.env.ARC_MAINNET_RPC_URL || publicRpc])], redis });
  try {
    const body = range === 'day' ? await shared.day() : await shared.live();
    res.setHeader('Cache-Control', body.ready === false ? 'no-store'
      : range === 'day' ? 'public, s-maxage=300, stale-while-revalidate=900'
      : 'public, s-maxage=15, stale-while-revalidate=30');
    return res.status(200).json(body);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({ error: "Arc can't be read right now." });
  }
}

module.exports = { handleFlows, createFlows, decode, pack };
