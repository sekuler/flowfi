// The rate limits' address and the one-at-a-time lock, shared by the functions in api/.
// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
const require = createRequire(import.meta.url);
const clientIp = require("../api/_lib/clientIp"), { acquireLock, releaseLock } = require("../api/_lib/singleFlight");

describe("clientIp", () => {
  const ip = (xff?: string, remoteAddress?: string) => clientIp({ headers: xff === undefined ? {} : { "x-forwarded-for": xff }, socket: { remoteAddress } });
  it("a value somebody puts in front changes nothing", () => { for (const x of ["203.0.113.7", "1.2.3.4, 203.0.113.7", "a,b , 203.0.113.7 "]) expect(ip(x)).toBe("203.0.113.7"); });
  it("without the header: the connection, or unknown", () => { expect(ip(undefined, "127.0.0.1")).toBe("127.0.0.1"); expect(ip("", undefined)).toBe("unknown"); });
  it("one person's IPv6 addresses count as one", () => {
    for (const x of ["2001:db8:1:1::1", "2001:0DB8:0001:0001:a:b:c:d", "2001:db8:1:1:ffff::"]) expect(ip(x)).toBe("2001:db8:1:1::/64");
    expect(ip("2001:db8::1")).toBe("2001:db8:0:0::/64"); expect(ip("::1")).toBe("0:0:0:0::/64"); expect(ip("::ffff:1.2.3.4")).toBe("::ffff:1.2.3.4");
  });
});

describe("the one-at-a-time lock", () => {
  const redis = () => { const kv = new Map<string, string>(); return { kv, set: async (k: string, v: string) => (kv.has(k) ? null : (kv.set(k, v), "OK")),
    eval: async (_s: string, [k]: string[], [v]: string[]) => (kv.get(k) === v ? Number(kv.delete(k)) : 0) }; };
  it("held by one at a time, and given back", async () => {
    const r = redis(), a = await acquireLock(r, "x", 30); expect(a).toBeTruthy(); expect(await acquireLock(r, "x", 30)).toBe(false);
    await releaseLock(r, "x", a); expect(await acquireLock(r, "x", 30)).toBeTruthy();
  });
  it("somebody whose lock ran out can't take away the next one's", async () => {
    const r = redis(), a = await acquireLock(r, "x", 30); r.kv.clear(); const b = await acquireLock(r, "x", 30);
    await releaseLock(r, "x", a); expect(r.kv.get("lock:x")).toBe(b); await releaseLock(r, "x", false); expect(r.kv.get("lock:x")).toBe(b);
  });
  it("Redis missing or down: the work goes on", async () => {
    const down = { set: async () => { throw new Error("down"); }, eval: async () => { throw new Error("down"); } };
    for (const r of [null, down]) { const a = await acquireLock(r, "x", 30); expect(a).toBeTruthy(); await releaseLock(r, "x", a); }
  });
});
