// The address a request comes from, for the rate limits.
//
// X-Forwarded-For can be written by anyone, but on Vercel nobody's own value gets here: Vercel overwrites the header with
// the address that connected to it (vercel.com/docs/headers/request-headers). The last entry is read, because that is the
// one the nearest proxy wrote: a value somebody puts in front of it changes nothing, even where a proxy only appends.
// One person gets a whole /64 of IPv6 addresses, so those count as one.
module.exports = function clientIp(req) {
  const ip = String(req.headers?.['x-forwarded-for'] || '').split(',').at(-1).trim() || req.socket?.remoteAddress || 'unknown';
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [head, tail] = ip.toLowerCase().split('::'), a = head ? head.split(':') : [], b = tail ? tail.split(':') : [];
  const full = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return `${full.slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':')}::/64`;
};
