// Rate-limit checks that survive a Redis (Upstash) outage.
//
// @upstash/ratelimit throws when Redis can't be reached. Unhandled, that turned every swap quote, price,
// history and stats request into a 500 the moment Upstash had a hiccup.
//
// allow():       free, read-only lookups. If the check itself fails, the request goes through (fail open),
//                so the site keeps working; the limits come back as soon as Redis does.
// allowStrict(): anything that spends money per request (the AI endpoints). If the check fails, the request
//                is refused (fail closed), so an outage can never run up the bill.

function log(error) {
  console.error('rate limit check failed:', error?.message ?? error);
}

async function allow(limiter, key, opts) {
  if (!limiter) return true;
  try {
    return (await limiter.limit(key, opts)).success;
  } catch (error) {
    log(error);
    return true;
  }
}

async function allowStrict(limiter, key, opts) {
  if (!limiter) return true;
  try {
    return (await limiter.limit(key, opts)).success;
  } catch (error) {
    log(error);
    return false;
  }
}

module.exports = { allow, allowStrict };
