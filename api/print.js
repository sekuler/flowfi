// GET /api/print?address=0x… : the data behind a Flow Print (see api/_lib/print.js for what it contains).
//
// Anyone can ask for any wallet: it is all public chain data. What needs protecting is FlowFi's Alchemy quota, so every
// answer is cached, one wallet is only read once at a time, and new reads are limited per visitor and per day.
const { createHash } = require('node:crypto');
const { Redis } = require('@upstash/redis');
const { Ratelimit } = require('@upstash/ratelimit');
const { allow, allowStrict } = require('./_lib/allow');
const clientIp = require('./_lib/clientIp');
const { acquireLock, releaseLock, waitForValue } = require('./_lib/singleFlight');
const { createPrint, alchemyCaller } = require('./_lib/print');

const redis = (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)
  ? new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN })
  : null;
const perDay = Number(process.env.PRINT_DAILY_LIMIT);
const perMonth = Number(process.env.PRINT_MONTHLY_LIMIT);
const limits = redis ? {
  asks: new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(40, '60 s'), prefix: 'ratelimit:print' }),
  reads: new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(6, '60 s'), prefix: 'ratelimit:print-read' }),
  // Five new prints a day for one person. A person is a connection plus a browser: phone networks put thousands of people
  // behind one address, and those must not use up each other's five. Changing the browser name only goes as far as the
  // second limit, which counts the connection alone.
  person: new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(5, '86400 s'), prefix: 'ratelimit:print-person' }),
  ipDay: new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(30, '86400 s'), prefix: 'ratelimit:print-ip-day' }),
  day: new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(Number.isFinite(perDay) && perDay > 0 ? Math.floor(perDay) : 1000, '86400 s'), prefix: 'ratelimit:print-day' }),
  // The ceiling on the bill. The most expensive print is 1,900 Alchemy compute units (9 lists x 120, 40 receipts x 20, one
  // count x 20), so 10,000 a month is at most 19 million units, however many people or bots ask.
  month: new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(Number.isFinite(perMonth) && perMonth > 0 ? Math.floor(perMonth) : 10000, '2592000 s'), prefix: 'ratelimit:print-month' }),
} : null;

const FRESH_SECONDS = 7200;
const FRESH_NEW_SECONDS = 600; // a wallet with little or nothing yet: its next move is worth seeing soon, and it is cheap to read
const FEW = 40;
const KEEP_SECONDS = 86400; // an older copy is still shown when a new one can't be read, instead of an error
const isFresh = (v) => Date.now() / 1000 - v.at < (v.moves.length > FEW ? FRESH_SECONDS : FRESH_NEW_SECONDS);
const personOf = (ip, agent) => createHash('sha256').update(`${ip}|${String(agent ?? '').slice(0, 300)}`).digest('hex').slice(0, 32);
const memory = new Map();
async function read(key) {
  if (redis) { try { return (await redis.get(key)) ?? null; } catch { return null; } }
  const e = memory.get(key);
  return e && e.until > Date.now() ? e.value : null;
}
async function write(key, value) {
  if (redis) { try { await redis.set(key, value, { ex: KEEP_SECONDS }); } catch { /* the answer is still sent */ } return; }
  if (memory.size > 200) memory.delete(memory.keys().next().value);
  memory.set(key, { value, until: Date.now() + KEEP_SECONDS * 1000 });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
  if (!redis && process.env.NODE_ENV === 'production') return res.status(503).json({ error: 'Service temporarily unavailable.' });
  const raw = Array.isArray(req.query?.address) ? req.query.address[0] : req.query?.address;
  if (typeof raw !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(raw)) return res.status(400).json({ error: 'Invalid address.' });
  const address = raw.toLowerCase();
  const ip = clientIp(req);
  if (limits && !(await allow(limits.asks, ip))) return res.status(429).json({ error: 'Too many requests. Please try again in a minute.' });

  const key = `print:v1:${address}`;
  const send = (value) => { // public onchain data, the same for everybody who asks, so the CDN may keep it
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300');
    return res.status(200).json(value);
  };
  const kept = await read(key);
  if (kept && isFresh(kept)) return send(kept);
  const refuse = (code, body) => (kept ? send(kept) : res.status(code).json(body));
  if (!process.env.ALCHEMY_API_KEY) return refuse(503, { error: 'Not available here.', reason: 'no-key' });

  const mine = await acquireLock(redis, key, 30);
  if (!mine) {
    const ready = kept ?? await waitForValue(() => read(key), 9000);
    return ready ? send(ready) : refuse(503, { error: 'Still drawing this one. Please try again in a moment.' });
  }
  try {
    // Spending limits: if they can't be checked, nothing is spent.
    if (limits) {
      if (!(await allowStrict(limits.reads, ip))) return refuse(429, { error: 'Too many new prints at once. Please try again in a minute.' });
      if (!(await allowStrict(limits.person, personOf(ip, req.headers?.['user-agent']))) || !(await allowStrict(limits.ipDay, ip))) {
        return refuse(429, { error: "That's today's limit of new prints. Please come back tomorrow." });
      }
      if (!(await allowStrict(limits.day, 'all')) || !(await allowStrict(limits.month, 'all'))) return refuse(503, { error: 'Prints are busy right now. Please try again later.' });
    }
    const value = await createPrint(alchemyCaller(process.env.ALCHEMY_API_KEY))(address);
    await write(key, value);
    return send(value);
  } catch (error) {
    console.error('print error:', error?.message);
    return refuse(502, { error: "Arc's history didn't answer. Please try again." });
  } finally {
    await releaseLock(redis, key, mine);
  }
};
