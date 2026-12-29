// Proxies LI.FI's API (li.quest/v1) so FlowFi's LI.FI API key stays server-side.
// The key used to ship in the browser bundle as VITE_LIFI_API_KEY, where anyone
// could copy it and use up its rate limit, which would then break swap and bridge
// quotes for every FlowFi user. Now the widget (sdkConfig.apiUrl) and Best price
// swap call /api/lifi-proxy/<path>, vercel.json rewrites that to ?path=<path>,
// and this function adds the key before forwarding to li.quest.
//
// Only the endpoints the LI.FI widget and SDK actually use are reachable, and
// requests are rate-limited per IP, so this can't become an open relay that
// spends the key's quota on anything else.
const { Ratelimit } = require('@upstash/ratelimit');
const { allow } = require('./_lib/allow');
const clientIp = require('./_lib/clientIp');
const { handleFlows } = require('./_lib/flows');
const { summarize } = require('./_lib/zerionPositions');
const { noteLifi, noteRelay } = require('./_lib/statsProof');
const { Redis } = require('@upstash/redis');

const LIFI_ORIGIN = 'https://li.quest/v1';

// [method, path]. A trailing "/" means "this prefix plus one more segment" (e.g. /gas/suggestion/5042).
// /advanced/stepTransaction is asked by LI.FI's SDK (executeRoute) for every transaction it is about to have signed.
const ALLOWED = [
  ['GET', '/chains'], ['GET', '/tokens'], ['GET', '/token'], ['GET', '/tools'],
  ['GET', '/connections'], ['GET', '/quote'], ['GET', '/quote/toAmount'], ['GET', '/status'],
  ['GET', '/gas/suggestion/'], ['GET', '/relayer/quote'], ['GET', '/relayer/status/'],
  ['GET', '/analytics/transfers'],
  ['POST', '/advanced/routes'], ['POST', '/advanced/stepTransaction'], ['POST', '/quote/contractCalls'],
  ['POST', '/advanced/relay'], ['POST', '/relayer/relay'], ['POST', '/patcher'],
];
const SEGMENT = /^[A-Za-z0-9_-]{1,100}$/;
function isAllowed(method, path) {
  return ALLOWED.some(([m, p]) => {
    if (m !== method) return false;
    if (!p.endsWith('/')) return path === p;
    return path.startsWith(p) && SEGMENT.test(path.slice(p.length));
  });
}

// Headers the SDK sends that LI.FI uses; everything else (cookies, the caller's own
// x-lifi-api-key, etc.) is dropped.
const FORWARD_HEADERS = ['content-type', 'x-lifi-integrator', 'x-lifi-sdk', 'x-lifi-widget', 'x-lifi-userid'];
const MAX_BODY_BYTES = 256 * 1024;

const redis = (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
  ? new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN })
  : null;
// Generous: the widget loads chains/tokens/tools at once and polls quotes and transfer status.
const ratelimit = redis
  ? new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(300, '60 s'), prefix: 'ratelimit:lifi-proxy' })
  : null;
// Zerion has its own, much smaller limits: the 30-min cache only protects repeat lookups of the same
// wallet, so lookups of many different addresses could otherwise use up the whole Zerion quota.
const ZERION_DAILY = Number(process.env.ZERION_DAILY_LIMIT);
const zerionIpLimit = redis
  ? new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(20, '60 s'), prefix: 'ratelimit:zerion-ip' })
  : null;
const zerionGlobalLimit = redis
  ? new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(Number.isFinite(ZERION_DAILY) && ZERION_DAILY > 0 ? Math.floor(ZERION_DAILY) : 1000, '86400 s'), prefix: 'ratelimit:zerion-global' })
  : null;

// Zerion's per-second limit is small (one page load used to send 3-4 calls at once and get 429). So within a
// warm instance: calls go out one at a time with a short gap, a per-second 429 is retried once after the wait
// Zerion asks for, and each wallet's result is kept for 60 s and shared by requests that arrive together
// (Home, Dashboard and History all ask on the same page load). Only successful results are kept.
let zerionGate = Promise.resolve();
const ZERION_GAP_MS = 550;
function zerionGet(url, auth) {
  const run = zerionGate.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(url, { headers: auth, signal: AbortSignal.timeout(15000) });
      if (r.status !== 429 || attempt > 0) return r;
      const dayLeft = r.headers.get('ratelimit-org-day-remaining');
      if (dayLeft === '0') return r; // daily quota gone: retrying won't help
      const wait = Number(r.headers.get('ratelimit-org-second-reset') || r.headers.get('retry-after') || 1);
      if (!(wait >= 0 && wait <= 3)) return r;
      await r.text().catch(() => {});
      await new Promise((ok) => setTimeout(ok, Math.max(wait, 1) * 1000));
    }
  });
  zerionGate = run.catch(() => {}).then(() => new Promise((ok) => setTimeout(ok, ZERION_GAP_MS)));
  return run;
}
const zerionCache = new Map(); // key -> { at, value } (successes only)
const zerionInflight = new Map(); // key -> Promise
async function zerionCached(key, ttlMs, load) {
  const hit = zerionCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  if (zerionInflight.has(key)) return zerionInflight.get(key);
  const p = load()
    .then((value) => {
      zerionCache.set(key, { at: Date.now(), value });
      if (zerionCache.size > 500) zerionCache.delete(zerionCache.keys().next().value);
      return value;
    })
    .finally(() => zerionInflight.delete(key));
  zerionInflight.set(key, p);
  return p;
}
class ZerionError extends Error {
  constructor(status, body) { super(`zerion ${status}`); this.status = status; this.body = body; }
}
async function zerionJson(url, auth) {
  const r = await zerionGet(url, auth);
  if (!r.ok) throw new ZerionError(r.status, (await r.text().catch(() => '')).slice(0, 200));
  return r.json();
}

// Zerion's chain list (name, icon, explorer link format), used to label other-chain transactions. It
// rarely changes, so it is kept in memory for 6 hours per warm function instance. If it can't be read,
// the transactions still go out (without explorer links) and the list is not asked for again for 10 min.
let zerionChainCache = null;
let zerionChainLoad = null;
function zerionChains(auth) {
  if (zerionChainCache && Date.now() - zerionChainCache.at < zerionChainCache.ttl) return Promise.resolve(zerionChainCache.map);
  zerionChainLoad ||= loadZerionChains(auth).finally(() => { zerionChainLoad = null; });
  return zerionChainLoad;
}
/** Zerion gives EVM chain ids as hex ("0x2105"); other networks have their own names there. */
const evmChainId = (v) => { const n = /^0x[0-9a-fA-F]{1,12}$/.test(v ?? '') ? Number(v) : NaN; return Number.isSafeInteger(n) && n > 0 ? n : null; };
async function loadZerionChains(auth) {
  try {
    const d = await zerionJson('https://api.zerion.io/v1/chains/', auth);
    const map = {};
    for (const c of Array.isArray(d?.data) ? d.data : []) {
      const at = c?.attributes || {};
      if (typeof c?.id === 'string') map[c.id] = { chainId: evmChainId(at.external_id), name: at.name || null, icon: at.icon?.url || null, tx: at.explorer?.tx_url_format || null, home: at.explorer?.home_url || null };
    }
    zerionChainCache = { at: Date.now(), ttl: 6 * 3600 * 1000, map };
    return map;
  } catch {
    const map = zerionChainCache?.map || {};
    zerionChainCache = { at: Date.now(), ttl: 10 * 60 * 1000, map };
    return map;
  }
}

// Uniswap Trading API (Best price swap's 4th source). Lives in this function because the Vercel Hobby plan
// caps a deployment at 12 functions. vercel.json rewrites /api/uniswap/<path> to ?provider=uniswap&path=<path>.
// Only quote + swap (POST) are reachable, and UNISWAP_API_KEY stays server-side.
const UNISWAP_ORIGIN = 'https://trade-api.gateway.uniswap.org/v1';
const UNISWAP_ALLOWED = ['/quote', '/swap'];

// Relay API (Bridge route list). Same reason as Uniswap: the 12-function cap.
// vercel.json rewrites /api/relay/<path> to ?provider=relay&path=<path>.
// Only quote (POST), the chain list and transfer status (GET) are reachable, and RELAY_API_KEY stays server-side.
const RELAY_ORIGIN = 'https://api.relay.link';
const RELAY_ALLOWED = [['POST', '/quote/v3'], ['GET', '/chains'], ['GET', '/intents/status/v3']];

// Eco Routes API v1 (Bridge route list), same pattern: /api/eco/<path> -> ?provider=eco&path=<path>.
// Only quote (POST), chains, tokens and intent status (GET); ECO_API_KEY stays server-side.
const ECO_ORIGIN = 'https://api.eco.com';
const ECO_ALLOWED = [['POST', '/v1/quotes'], ['GET', '/v1/chains'], ['GET', '/v1/tokens'], ['GET', '/v1/intents/status']];

// KyberSwap Aggregator API (Best price and the FlowFi route). The browser asks KyberSwap itself; this is its second way
// when KyberSwap's limit per visitor is used up (src/components/kyberApi.ts). vercel.json rewrites /api/kyber/<path> to
// ?provider=kyber&path=<path>. Public API, no key. Arc only, and only these two endpoints and these query fields.
const KYBER_ORIGIN = 'https://aggregator-api.kyberswap.com/arc/api/v1';
const KYBER_ALLOWED = [['GET', '/routes'], ['POST', '/route/build']];
const KYBER_QUERY = ['tokenIn', 'tokenOut', 'amountIn', 'gasInclude', 'excludeRFQSources'];

async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    return typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString();
}

module.exports = async function handler(req, res) {
  const method = req.method;
  // FlowFi Live map (vercel.json rewrites /api/flows to ?provider=flows). Here because of the 12-function cap.
  // Answered before the per-IP limit on purpose: its RPC use is capped by time, see _lib/flows.js.
  if (req.query?.provider === 'flows' || /^\/api\/flows(\?|$)/.test(req.url || '')) return handleFlows(req, res, redis);
  if (method !== 'GET' && method !== 'POST') {
    return res.status(405).json({ message: 'Method not allowed' });
  }

  const key = process.env.LIFI_API_KEY;
  if (!key && process.env.NODE_ENV === 'production') {
    console.error('lifi-proxy: LIFI_API_KEY is not set');
  }

  if (!ratelimit && process.env.NODE_ENV === 'production') {
    return res.status(503).json({ message: 'Service temporarily unavailable.' });
  }
  if (ratelimit) {
    const ip = clientIp(req);
    if (!(await allow(ratelimit, ip))) return res.status(429).json({ message: 'Too many requests. Please slow down.' });
  }

  const rawPath = Array.isArray(req.query.path) ? req.query.path.join('/') : String(req.query.path || '');
  const path = '/' + rawPath.replace(/^\/+/, '').replace(/\/+$/, '');

  // Zerion (Dashboard "Other chains" line). Lives here because of the 12-function cap.
  // vercel.json rewrites /api/zerion to ?provider=zerion; locally `npm run dev` calls /api/zerion directly.
  // Wallet tokens + DeFi positions (filter[positions]=no_filter) on every chain except Arc, which FlowFi
  // computes itself, and except Circle Gateway, which it reads from Circle (see _lib/zerionPositions.js).
  // Spam is skipped and loans are subtracted. no_filter uses Zerion's smaller "advanced" quota, so results are cached 1 min per wallet.
  if (req.query.provider === 'zerion' || (req.url || '').startsWith('/api/zerion')) {
    const zKey = process.env.ZERION_API_KEY;
    const address = String(req.query.address || '');
    if (method !== 'GET' || !/^0x[0-9a-fA-F]{40}$/.test(address)) return res.status(400).json({ message: 'A wallet is required.' });
    if (!zKey) return res.status(503).json({ message: 'Not configured.' });
    const zIp = clientIp(req);
    if (!(await allow(zerionIpLimit, zIp))) return res.status(429).json({ message: 'Too many requests. Please slow down.' });
    if (!(await allow(zerionGlobalLimit, 'all'))) return res.status(503).json({ message: 'Unavailable.' });
    // ?kind=tx: the wallet's transactions on every chain except Arc (History and Dashboard read Arc from Arc's
    // own explorer), so bridges and swaps on Base, Robinhood Chain and others show up too. Spam is filtered
    // by Zerion (only_non_trash); only fungible token movements are kept, with short, plain fields.
    const auth = { Accept: 'application/json', Authorization: 'Basic ' + Buffer.from(zKey + ':').toString('base64') };
    const addr = address.toLowerCase();
    // ?maxage=<seconds>: right after a transfer the page asks for an answer no older than that. Those aren't kept by the CDN either.
    const asked = /^\d{1,2}$/.test(String(req.query.maxage ?? '')) ? Math.min(60, Number(req.query.maxage)) : null;
    const keepMs = (asked ?? 60) * 1000;
    // 'public' on purpose: a wallet's balances and transactions are public onchain, the address is in the URL, and the
    // answer is the same for everybody who asks. Nothing in it depends on who asks.
    const cacheControl = asked === null ? 'public, s-maxage=60, stale-while-revalidate=30' : 'no-store';
    const zFail = (label, error) => {
      if (error instanceof ZerionError) console.error(label, error.status, error.body);
      else console.error(label, error?.message);
      return res.status(502).json({ message: 'Unavailable.' });
    };
    if (req.query.kind === 'tx') {
      try {
        const body = await zerionCached(`tx:${addr}`, keepMs, async () => {
          // Transactions first, then the chain list (usually already in memory), so they never go out together.
          const d = await zerionJson(`https://api.zerion.io/v1/wallets/${addr}/transactions/?currency=usd&page[size]=40&filter[trash]=only_non_trash`, auth);
          const chains = await zerionChains(auth);
          const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);
          const txs = [];
          for (const t of Array.isArray(d?.data) ? d.data : []) {
            const a = t?.attributes || {};
            const chain = t?.relationships?.chain?.data?.id;
            if (!chain || chain === 'arc' || typeof a.hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(a.hash)) continue;
            if (a.flags?.is_trash) continue;
            const ts = Math.floor(Date.parse(a.mined_at) / 1000);
            if (!Number.isFinite(ts)) continue;
            const moves = [];
            for (const tr of Array.isArray(a.transfers) ? a.transfers : []) {
              const f = tr?.fungible_info;
              if (!f || f.flags?.is_trash || (tr.direction !== 'in' && tr.direction !== 'out')) continue;
              const amount = Number(tr.quantity?.numeric ?? tr.quantity?.float);
              if (!Number.isFinite(amount) || amount <= 0) continue;
              moves.push({ symbol: str(f.symbol, 20) || '?', amount, dir: tr.direction, counterparty: str(tr.direction === 'in' ? tr.sender : tr.recipient, 64) || '' });
            }
            const ap = (Array.isArray(a.approvals) ? a.approvals : []).find((x) => x?.fungible_info);
            const approve = ap ? { symbol: str(ap.fungible_info.symbol, 20) || '?', amount: Number(ap.quantity?.numeric ?? ap.quantity?.float) } : null;
            const c = chains[chain] || {};
            let explorer = null;
            if (c.tx && /\{[^}]+\}/.test(c.tx)) explorer = c.tx.replace(/\{[^}]+\}/, a.hash);
            else if (c.home) explorer = `${c.home.replace(/\/+$/, '')}/tx/${a.hash}`;
            txs.push({
              chain: str(chain, 40), chainName: str(c.name, 40) || chain, chainIcon: str(c.icon, 300), explorer: explorer && /^https:\/\//.test(explorer) ? explorer.slice(0, 300) : null,
              hash: a.hash, ts, status: a.status === 'confirmed' ? 'ok' : a.status === 'failed' ? 'error' : 'pending',
              op: str(a.operation_type, 20), app: str(a.application_metadata?.name, 40),
              from: str(a.sent_from, 64) || '', to: str(a.sent_to, 64) || '', transfers: moves.slice(0, 6), approve,
            });
          }
          return { txs };
        });
        res.setHeader('Cache-Control', cacheControl);
        return res.status(200).json(body);
      } catch (error) {
        return zFail('zerion tx upstream', error);
      }
    }
    try {
      const body = await zerionCached(`pos:${addr}`, keepMs, async () => {
        const d = await zerionJson(`https://api.zerion.io/v1/wallets/${addr}/positions/?filter[positions]=no_filter&filter[trash]=only_non_trash&currency=usd`, auth);
        // Then the chain list (usually already in memory): chain ids for the map on Home.
        return summarize(d?.data, await zerionChains(auth));
      });
      res.setHeader('Cache-Control', cacheControl);
      return res.status(200).json(body);
    } catch (error) {
      return zFail('zerion upstream', error);
    }
  }

  if (req.query.provider === 'eco') {
    const ecoKey = process.env.ECO_API_KEY;
    if (!ECO_ALLOWED.some(([m, p]) => m === method && p === path)) return res.status(400).json({ message: 'Unsupported Eco endpoint.' });
    if (!ecoKey) return res.status(503).json({ message: 'Eco quotes are not configured.' });
    try {
      const body = method === 'POST' ? await readBody(req) : undefined;
      if (body && Buffer.byteLength(body) > MAX_BODY_BYTES) return res.status(413).json({ message: 'Request too large.' });
      const q = new URLSearchParams(new URL(req.url || '/', 'https://flowfi.invalid').search);
      q.delete('path'); q.delete('provider');
      const qs = method === 'GET' && q.toString() ? `?${q}` : '';
      const upstream = await fetch(`${ECO_ORIGIN}${path}${qs}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Accept: 'application/json', 'x-api-key': ecoKey },
        body,
        signal: AbortSignal.timeout(20000),
      });
      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(text);
    } catch (error) {
      if (error?.status === 413) return res.status(413).json({ message: 'Request too large.' });
      console.error('eco-proxy error:', error?.message);
      return res.status(502).json({ message: 'Quote service unavailable. Please try again.' });
    }
  }

  if (req.query.provider === 'relay') {
    const relayKey = process.env.RELAY_API_KEY;
    if (!RELAY_ALLOWED.some(([m, p]) => m === method && p === path)) return res.status(400).json({ message: 'Unsupported Relay endpoint.' });
    if (!relayKey) return res.status(503).json({ message: 'Relay quotes are not configured.' });
    try {
      const body = method === 'POST' ? await readBody(req) : undefined;
      if (body && Buffer.byteLength(body) > MAX_BODY_BYTES) return res.status(413).json({ message: 'Request too large.' });
      // GET keeps the caller's query (e.g. ?requestId=...), minus our own routing params.
      const q = new URLSearchParams(new URL(req.url || '/', 'https://flowfi.invalid').search);
      q.delete('path'); q.delete('provider');
      const qs = method === 'GET' && q.toString() ? `?${q}` : '';
      const upstream = await fetch(`${RELAY_ORIGIN}${path}${qs}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Accept: 'application/json', 'x-api-key': relayKey },
        body,
        signal: AbortSignal.timeout(20000),
      });
      const text = await upstream.text();
      if (upstream.ok && req.headers['x-flowfi-send'] === '1' && path === '/quote/v3') await noteRelay(redis, text);
      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(text);
    } catch (error) {
      if (error?.status === 413) return res.status(413).json({ message: 'Request too large.' });
      console.error('relay-proxy error:', error?.message);
      return res.status(502).json({ message: 'Quote service unavailable. Please try again.' });
    }
  }

  if (req.query.provider === 'kyber') {
    if (!KYBER_ALLOWED.some(([m, p]) => m === method && p === path)) return res.status(400).json({ message: 'Unsupported KyberSwap endpoint.' });
    try {
      const body = method === 'POST' ? await readBody(req) : undefined;
      if (body && Buffer.byteLength(body) > MAX_BODY_BYTES) return res.status(413).json({ message: 'Request too large.' });
      const asked = new URL(req.url || '/', 'https://flowfi.invalid').searchParams;
      const q = new URLSearchParams(KYBER_QUERY.filter((k) => asked.has(k)).map((k) => [k, asked.get(k)]));
      const upstream = await fetch(`${KYBER_ORIGIN}${path}${method === 'GET' ? `?${q}` : ''}`, {
        method,
        headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), Accept: 'application/json', 'x-client-id': 'flowfi' },
        body,
        signal: AbortSignal.timeout(8000),
      });
      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader('Content-Type', 'application/json'); // never a page, whatever the other side answers
      res.setHeader('Cache-Control', 'no-store');
      return res.send(text);
    } catch (error) {
      if (error?.status === 413) return res.status(413).json({ message: 'Request too large.' });
      console.error('kyber-proxy error:', error?.message);
      return res.status(502).json({ message: 'Quote service unavailable. Please try again.' });
    }
  }

  if (req.query.provider === 'uniswap') {
    const uniKey = process.env.UNISWAP_API_KEY;
    if (method !== 'POST' || !UNISWAP_ALLOWED.includes(path)) return res.status(400).json({ message: 'Unsupported Uniswap endpoint.' });
    if (!uniKey) return res.status(503).json({ message: 'Uniswap quotes are not configured.' });
    try {
      const body = await readBody(req);
      if (Buffer.byteLength(body) > MAX_BODY_BYTES) return res.status(413).json({ message: 'Request too large.' });
      const upstream = await fetch(`${UNISWAP_ORIGIN}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-api-key': uniKey, 'x-universal-router-version': '2.1.2' },
        body,
        signal: AbortSignal.timeout(20000),
      });
      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(text);
    } catch (error) {
      if (error?.status === 413) return res.status(413).json({ message: 'Request too large.' });
      console.error('uniswap-proxy error:', error?.message);
      return res.status(502).json({ message: 'Quote service unavailable. Please try again.' });
    }
  }
  if (path.includes('..') || !isAllowed(method, path)) {
    return res.status(400).json({ message: 'Unsupported LI.FI endpoint.' });
  }

  // Rebuild the query from the original URL (keeps repeated params like chains=1&chains=2), minus our own "path".
  const original = new URL(req.url || '/', 'https://flowfi.invalid');
  const params = new URLSearchParams(original.search);
  params.delete('path');
  // Transfer history is fine per wallet, but without a wallet it would list every FlowFi transfer
  // (integrator-wide analytics), which must stay private.
  if (path === '/analytics/transfers' && !/^0x[0-9a-fA-F]{40}$|^[1-9A-HJ-NP-Za-km-z]{32,64}$|^(bc1|[13])[a-zA-HJ-NP-Z0-9]{25,62}$/.test(params.get('wallet') || '')) {
    return res.status(400).json({ message: 'A wallet is required.' });
  }
  const qs = params.toString();

  const headers = { Accept: 'application/json' };
  for (const h of FORWARD_HEADERS) {
    const v = req.headers[h];
    if (typeof v === 'string' && v.length < 200) headers[h] = v;
  }
  if (key) headers['x-lifi-api-key'] = key;

  try {
    const body = method === 'POST' ? await readBody(req) : undefined;
    if (body && Buffer.byteLength(body) > MAX_BODY_BYTES) return res.status(413).json({ message: 'Request too large.' });

    const upstream = await fetch(`${LIFI_ORIGIN}${path}${qs ? `?${qs}` : ''}`, {
      method,
      headers,
      body,
      signal: AbortSignal.timeout(25000),
    });
    const text = await upstream.text();
    if (upstream.ok && path === '/advanced/stepTransaction') await noteLifi(redis, text);
    res.status(upstream.status);
    res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(text);
  } catch (error) {
    if (error?.status === 413) return res.status(413).json({ message: 'Request too large.' });
    console.error('lifi-proxy error:', error?.message);
    return res.status(502).json({ message: 'Quote service unavailable. Please try again.' });
  }
};
