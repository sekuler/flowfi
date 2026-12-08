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
const { Redis } = require('@upstash/redis');

const LIFI_ORIGIN = 'https://li.quest/v1';

// [method, path]. A trailing "/" means "this prefix plus one more segment" (e.g. /gas/suggestion/5042).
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
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
    if (!(await ratelimit.limit(ip)).success) return res.status(429).json({ message: 'Too many requests. Please slow down.' });
  }

  const rawPath = Array.isArray(req.query.path) ? req.query.path.join('/') : String(req.query.path || '');
  const path = '/' + rawPath.replace(/^\/+/, '').replace(/\/+$/, '');

  // Zerion (Dashboard "Other chains" line). Lives here because of the 12-function cap.
  // vercel.json rewrites /api/zerion to ?provider=zerion; locally `npm run dev` calls /api/zerion directly.
  // Wallet tokens + DeFi positions (filter[positions]=no_filter) on every chain except Arc, which FlowFi
  // computes itself. Spam (only_non_trash) and positions Zerion leaves out of its own totals
  // (flags.displayable === false, e.g. share tokens that would double count) are skipped; loans are
  // subtracted. no_filter uses Zerion's smaller "advanced" quota, so results are cached 1 min per wallet.
  if (req.query.provider === 'zerion' || (req.url || '').startsWith('/api/zerion')) {
    const zKey = process.env.ZERION_API_KEY;
    const address = String(req.query.address || '');
    if (method !== 'GET' || !/^0x[0-9a-fA-F]{40}$/.test(address)) return res.status(400).json({ message: 'A wallet is required.' });
    if (!zKey) return res.status(503).json({ message: 'Not configured.' });
    const zIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
    if (zerionIpLimit && !(await zerionIpLimit.limit(zIp)).success) return res.status(429).json({ message: 'Too many requests. Please slow down.' });
    if (zerionGlobalLimit && !(await zerionGlobalLimit.limit('all')).success) return res.status(503).json({ message: 'Unavailable.' });
    try {
      const upstream = await fetch(`https://api.zerion.io/v1/wallets/${address.toLowerCase()}/positions/?filter[positions]=no_filter&filter[trash]=only_non_trash&currency=usd`, {
        headers: { Accept: 'application/json', Authorization: 'Basic ' + Buffer.from(zKey + ':').toString('base64') },
        signal: AbortSignal.timeout(15000),
      });
      if (!upstream.ok) {
        console.error('zerion upstream', upstream.status, (await upstream.text()).slice(0, 200));
        return res.status(502).json({ message: 'Unavailable.' });
      }
      const d = await upstream.json();
      const byChain = {};
      for (const p of Array.isArray(d?.data) ? d.data : []) {
        const a = p?.attributes || {};
        const chain = p?.relationships?.chain?.data?.id;
        const raw = a.value;
        if (!chain || chain === 'arc' || typeof raw !== 'number' || !Number.isFinite(raw) || !(Math.abs(raw) >= 0.01)) continue;
        if (a.flags?.displayable === false || a.flags?.is_trash || a.fungible_info?.flags?.is_trash) continue;
        const loan = a.position_type === 'loan';
        const value = loan ? -Math.abs(raw) : raw;
        const app = a.application_metadata?.name || a.protocol || null;
        const c = (byChain[chain] ||= { chain, value: 0, items: [] });
        c.value += value;
        c.items.push({ symbol: String(a.fungible_info?.symbol || '?').slice(0, 20), app: app ? String(app).slice(0, 30) : null, type: a.position_type || null, value });
      }
      const chains = Object.values(byChain).filter((c) => Math.abs(c.value) >= 0.01).sort((x, y) => y.value - x.value).slice(0, 40);
      for (const c of chains) c.items = c.items.sort((x, y) => Math.abs(y.value) - Math.abs(x.value)).slice(0, 12);
      const other = chains.reduce((s, c) => s + c.value, 0);
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=30');
      return res.status(200).json({ other, chains });
    } catch (error) {
      console.error('zerion-proxy error:', error?.message);
      return res.status(502).json({ message: 'Unavailable.' });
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
