// Only one serverless instance at a time rebuilds an expensive cache entry. The others wait a
// moment for its result instead of each paying the upstream again. If Redis is missing or fails,
// callers just continue without the lock (the rate limits still apply).
const crypto = require('crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The lock holds a random word that only its owner knows, and only that owner can take it away. Without that, somebody
// whose lock had already run out would remove the lock of the one who came next.
const DELETE_IF_MINE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0";

/** The owner's word when the lock is ours (hand it to releaseLock), or false when somebody else has it. */
async function acquireLock(redis, key, ttlSeconds) {
  const mine = crypto.randomUUID();
  if (!redis) return mine;
  try { return (await redis.set(`lock:${key}`, mine, { nx: true, ex: ttlSeconds })) ? mine : false; } catch { return mine; }
}

async function releaseLock(redis, key, mine) {
  if (!redis || !mine) return;
  try { await redis.eval(DELETE_IF_MINE, [`lock:${key}`], [mine]); } catch { /* expires on its own */ }
}

// Polls `read` until it returns a value or the wait is over.
async function waitForValue(read, maxWaitMs, stepMs = 300) {
  const end = Date.now() + maxWaitMs;
  while (Date.now() < end) {
    await sleep(stepMs);
    const v = await read();
    if (v) return v;
  }
  return null;
}

module.exports = { acquireLock, releaseLock, waitForValue };
