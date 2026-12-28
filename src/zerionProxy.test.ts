import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error -- plain JS server function
import proxy from "../api/lifi-proxy.js";

// The server keeps Zerion's answer for a minute. Right after a transfer the page asks for one no older than ten seconds.
const ME = "0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da";
let asked = 0;
const call = async (query: Record<string, string>) => {
  const out = { status: 0, headers: {} as Record<string, string>, body: null as unknown };
  const res = { status(s: number) { out.status = s; return res; }, setHeader(k: string, v: string) { out.headers[k] = v; }, json(b: unknown) { out.body = b; return out; }, send(b: unknown) { out.body = b; return out; } };
  const done = (proxy as (a: unknown, b: unknown) => Promise<unknown>)({ method: "GET", url: "/api/zerion", query: { provider: "zerion", ...query }, headers: {}, socket: {} }, res);
  await vi.advanceTimersByTimeAsync(3000);
  await done;
  return out;
};
beforeEach(() => {
  asked = 0; vi.useFakeTimers({ now: 1_000_000 }); vi.stubEnv("ZERION_API_KEY", "k");
  vi.stubGlobal("fetch", async (url: string) => { if (/positions|transactions/.test(url)) asked++; return new Response(JSON.stringify({ data: [] }), { status: 200 }); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe.each([["balances", {}], ["history", { kind: "tx" }]])("%s", (_n, kind) => {
  it("is kept for a minute, and asked anew when the page needs it newer", async () => {
    const address = ME.slice(0, -1) + (_n === "balances" ? "1" : "2");
    const first = await call({ address, ...kind });
    expect(first.status).toBe(200);
    expect(first.headers["Cache-Control"]).toContain("s-maxage=60");
    await vi.advanceTimersByTimeAsync(15_000);
    await call({ address, ...kind });
    expect(asked).toBe(1);
    const newer = await call({ address, ...kind, maxage: "10" });
    expect(asked).toBe(2);
    expect(newer.headers["Cache-Control"]).toBe("no-store");
    await call({ address, ...kind, maxage: "10" }); // that one is new enough for everybody
    expect(asked).toBe(2);
  });
  it("a strange maxage is ignored", async () => {
    const address = ME.slice(0, -1) + (_n === "balances" ? "3" : "4");
    await call({ address, ...kind });
    for (const maxage of ["-1", "abc", "999", "1e1", ""]) await call({ address, ...kind, maxage });
    expect(asked).toBe(1);
  });
});
