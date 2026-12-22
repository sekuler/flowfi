// Free lookups cost us calls at KyberSwap and Circle, from the same server address the paid API uses. So they are counted
// for everybody together, not only per caller: assistants such as Claude reach us from a few shared addresses, and an
// attacker can have many. When the free part runs out, the paid part doesn't notice.
import { isIPv6 } from "node:net";

export function createLimits({ perMinute = 40, perDay = 4000, perIpMinute = 15, perIpDay = 1500, requestsPerMinute = 120, now = Date.now, onDayLimit = () => {} } = {}) {
  const cache = new Map(), running = new Map(); // key -> { at, ttl, value } / key -> promise
  let minute = [], day = { id: "", total: 0, ips: new Map() }, requests = new Map();
  const recent = (list) => list.filter((x) => now() - x.at < 60000);

  // One slot per outside call, or false.
  function take(ip) {
    const id = new Date(now()).toISOString().slice(0, 10);
    if (day.id !== id) day = { id, total: 0, ips: new Map() };
    minute = recent(minute);
    const mine = day.ips.get(ip) || 0;
    if (minute.length >= perMinute || day.total >= perDay || mine >= perIpDay || minute.filter((x) => x.ip === ip).length >= perIpMinute) return false;
    minute.push({ at: now(), ip });
    day.total++; day.ips.set(ip, mine + 1);
    if (day.total === perDay) onDayLimit();
    return true;
  }
  // { value } from the cache or a fresh call, { limited: true } or { failed: true }. The same question asked twice at once is one call.
  async function free(key, ttl, ip, work) {
    const hit = cache.get(key);
    if (hit && now() - hit.at < hit.ttl) return { value: hit.value };
    if (!running.has(key)) {
      if (!take(ip)) return { limited: true };
      running.set(key, work().then((value) => {
        if (cache.size >= 1000) for (const k of [...cache.keys()].slice(0, 500)) cache.delete(k);
        cache.set(key, { at: now(), ttl: value === null ? 3000 : ttl, value });
        return { value };
      }, () => ({ failed: true })).finally(() => running.delete(key)));
    }
    return running.get(key);
  }
  // Every request to the server, also the ones that cost nothing.
  function tooMany(ip) {
    const list = (requests.get(ip) || []).filter((t) => now() - t < 60000);
    requests.set(ip, list);
    if (list.length >= requestsPerMinute) return true;
    list.push(now());
    return false;
  }
  setInterval(() => { for (const [ip, list] of requests) if (!list.some((t) => now() - t < 60000)) requests.delete(ip); }, 60000).unref();
  return { free, tooMany, usage: () => ({ day: day.id, freeCalls: day.total, freeLimit: perDay }) };
}

// One IPv6 customer usually holds a whole /64, so the /64 is counted, not the single address.
export function ipBucket(address) {
  const a = String(address).replace(/^::ffff:(?=\d+\.)/i, "");
  if (!isIPv6(a)) return a.slice(0, 45);
  const [head, tail] = a.split("%")[0].split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":");
}
