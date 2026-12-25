// KyberSwap's limit per visitor (20 requests per 10 seconds, the browser's own OPTIONS requests included): when it is
// used up, quotes and the chosen swap go through FlowFi's server instead of failing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetKyberRest, kyberFetch } from "./kyberApi";
import { fairOut, kyberQuote, type KeptRates, type SwapTok } from "./bestPriceExec";
// @ts-expect-error plain JS module
import proxy from "../../api/lifi-proxy.js";

const DIRECT = "https://aggregator-api.kyberswap.com/arc/api/v1", OURS = "/api/kyber";
const USDC: SwapTok = { symbol: "USDC", address: "0x3600000000000000000000000000000000000000", decimals: 6 }, EURC: SwapTok = { symbol: "EURC", address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", decimals: 6 };
const ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
let asked: { url: string; init: RequestInit & { headers: Record<string, string> } }[], direct: () => Response, ours: () => Response;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
const limited = () => { throw new TypeError("Failed to fetch"); }; // what a browser makes of a 429 it may not read
const ways = () => asked.map((a) => (a.url.startsWith(DIRECT) ? "direct" : a.url.startsWith(OURS) ? "ours" : a.url));

beforeEach(() => {
  forgetKyberRest(); asked = []; vi.useFakeTimers({ now: 1_000_000 });
  direct = () => json({ from: "direct" }); ours = () => json({ from: "ours" });
  vi.stubGlobal("fetch", async (url: string, init: never) => { asked.push({ url, init }); return url.startsWith(DIRECT) ? direct() : ours(); });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("asking KyberSwap", () => {
  it("asks KyberSwap itself, with FlowFi's name", async () => {
    expect(await (await kyberFetch("/routes?a=1")).json()).toEqual({ from: "direct" });
    expect(asked[0].url).toBe(`${DIRECT}/routes?a=1`); expect(asked[0].init.headers["x-client-id"]).toBe("flowfi"); expect(ways()).toEqual(["direct"]);
  });
  it.each([["unreadable to the browser", limited], ["readable", () => json({}, 429)]])("over the limit (%s): the same request goes through FlowFi's server", async (_n, over) => {
    direct = over; const body = JSON.stringify({ routeSummary: 1 });
    expect(await (await kyberFetch("/route/build", { method: "POST", body })).json()).toEqual({ from: "ours" });
    expect(asked[1].url).toBe(`${OURS}/route/build`); expect(asked[1].init.method).toBe("POST"); expect(asked[1].init.body).toBe(body); expect(asked[1].init.headers["Content-Type"]).toBe("application/json");
  });
  it("leaves KyberSwap alone from the browser for 10 seconds, then asks it again", async () => {
    direct = limited; await kyberFetch("/routes?a=1"); direct = () => json({});
    await kyberFetch("/routes?a=2"); vi.advanceTimersByTime(9_999); await kyberFetch("/routes?a=3"); expect(ways()).toEqual(["direct", "ours", "ours", "ours"]);
    vi.advanceTimersByTime(1); await kyberFetch("/routes?a=4"); expect(ways().at(-1)).toBe("direct");
  });
  it("a refusal or a timeout isn't asked twice", async () => {
    direct = () => json({ message: "no route" }, 400); expect((await kyberFetch("/routes?a=1")).status).toBe(400);
    direct = () => { throw new DOMException("timed out", "TimeoutError"); }; await expect(kyberFetch("/routes?a=1")).rejects.toThrow(/timed out/); expect(ways()).toEqual(["direct", "direct"]);
  });
  it("neither way answers: no quote, and no error on the screen", async () => { direct = limited; ours = limited; expect(await kyberQuote(USDC, EURC, 5n)).toBeNull(); });
  it("a quote for another router isn't shown, whichever way it came", async () => {
    direct = limited; ours = () => json({ data: { routerAddress: USDC.address, routeSummary: { amountOut: "5" } } }); expect(await kyberQuote(USDC, EURC, 5n)).toBeNull();
    ours = () => json({ data: { routerAddress: ROUTER, routeSummary: { amountOut: "5" } } }); expect((await kyberQuote(USDC, EURC, 5n))?.out).toBe(5n);
  });
});

describe("the rate behind the loss warning", () => {
  it("is asked once per pair for 45 seconds, and scaled to each amount", async () => {
    direct = () => json({ data: { routerAddress: ROUTER, routeSummary: { amountOut: "9300000" } } }); const kept: KeptRates = new Map();
    expect(await fairOut(USDC, EURC, 100_000000n, undefined, kept)).toEqual({ out: 93_000000n }); expect(await fairOut(USDC, EURC, 250_000000n, undefined, kept)).toEqual({ out: 232_500000n }); expect(asked).toHaveLength(1);
    await fairOut(EURC, USDC, 100_000000n, undefined, kept); expect(asked).toHaveLength(2);
    vi.advanceTimersByTime(45_000); await fairOut(USDC, EURC, 100_000000n, undefined, kept); expect(asked).toHaveLength(3);
  });
  it("a failed answer isn't kept", async () => {
    const kept: KeptRates = new Map(); direct = limited; ours = limited; expect(await fairOut(USDC, EURC, 100_000000n, undefined, kept)).toBeNull(); expect(kept.size).toBe(0);
  });
});

describe("FlowFi's server, /api/kyber", () => {
  const handler = proxy as (req: unknown, res: unknown) => Promise<unknown>;
  const call = async (method: string, path: string, query = "", body?: string) => {
    const out: { status: number; type?: string; body?: unknown } = { status: 200 };
    const res = { status(c: number) { out.status = c; return res; }, setHeader(k: string, v: string) { if (k === "Content-Type") out.type = v; return res; }, json(b: unknown) { out.body = b; return res; }, send(b: unknown) { out.body = b; return res; } };
    await handler({ method, url: `/api/lifi-proxy?provider=kyber&path=${path}${query}`, query: { provider: "kyber", path }, headers: {}, body, socket: {} }, res);
    return out;
  };
  it("passes on a quote on Arc with only the known fields", async () => {
    const r = await call("GET", "routes", "&tokenIn=0x1&tokenOut=0x2&amountIn=5&gasInclude=true&excludeRFQSources=true&x=evil"); expect(r.status).toBe(200);
    expect(asked[0].url).toBe(`${DIRECT}/routes?tokenIn=0x1&tokenOut=0x2&amountIn=5&gasInclude=true&excludeRFQSources=true`); expect(asked[0].init.headers["x-client-id"]).toBe("flowfi");
  });
  it("passes on a build with its body", async () => { await call("POST", "route/build", "", '{"a":1}'); expect(asked[0].url).toBe(`${DIRECT}/route/build`); expect(asked[0].init.body).toBe('{"a":1}'); });
  it.each([["GET", "route/build"], ["POST", "routes"], ["GET", "../../ethereum/api/v1/routes"], ["GET", "tokens"]])("refuses %s %s", async (m, p) => { expect((await call(m, p)).status).toBe(400); expect(asked).toHaveLength(0); });
  it("never answers with a page, and says so when KyberSwap is down", async () => {
    direct = () => new Response("<html>", { status: 503, headers: { "content-type": "text/html" } }); expect(await call("GET", "routes")).toMatchObject({ status: 503, type: "application/json" });
    direct = limited; expect((await call("GET", "routes")).status).toBe(502);
  });
  it("too large a body is refused", async () => { expect((await call("POST", "route/build", "", "x".repeat(300 * 1024))).status).toBe(413); expect(asked).toHaveLength(0); });
});
