// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { createRequire } from "node:module";
import { pad } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { knownContract } from "../../arcContracts";
import { KINDS } from "./printData";

// api/print.js and api/_lib/print.js: what a wallet's print is made of, and what a stranger can and can't make it do.
const require = createRequire(import.meta.url);
type Row = { uniqueId: string; hash: string; from: string; to: string; rawContract?: { address?: string; value?: string }; metadata: { blockTimestamp: string } };
type Api = { call(method: string, params: unknown[]): Promise<unknown>; callAll(method: string, inputs: unknown[][]): Promise<unknown[]> };
type Fake = { call: ReturnType<typeof vi.fn<Api["call"]>>; callAll: ReturnType<typeof vi.fn<Api["callAll"]>> };
type Print = { address: string; sent: number; partial: boolean; moves: [number, number, number, number][] };
const lib = require("../../../api/_lib/print.js") as { createPrint(a: Api): (address: string) => Promise<Print>; KINDS: string[]; alchemyCaller(key: string, get: unknown): Api };
const { POOLS } = require("../../../api/_lib/printContracts.js") as { POOLS: Record<string, string> };

const ME = "0x7fb73fd28af2f41f337c8870b34c6381c6afbe0a", YOU = "0x1111111111111111111111111111111111111111", ZERO = pad("0x0", { size: 20 });
const USDC = "0x3600000000000000000000000000000000000000", EURC = "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", FAKE = "0x00000000000000000000000000000000000000bb";
const MT = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64", TM = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d", MINTER = "0x2222222d7164433c4C09B0b0D809a9b52C04C205";
const GALAXY = "0x8E357432CC12ff425c36432F312968aEb16112AF", ROUTER = "0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6", GATEWAY = "0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE";
const RECEIVED = "0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c", BURNED = "0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5";
const hash = (n: number) => pad(`0x${n.toString(16)}`, { size: 32 }), hex = (n: number) => `0x${n.toString(16)}`;
const words = (...n: number[]) => `0x${n.map((x) => pad(hex(x) as `0x${string}`).slice(2)).join("")}`;

let id = 0;
const T = 1_790_000_000;
const token = (tx: number, from: string, to: string, contract: string, value: number): Row =>
  ({ uniqueId: `u${++id}`, hash: hash(tx), from, to, rawContract: { address: contract, value: hex(value) }, metadata: { blockTimestamp: new Date((T + tx) * 1000).toISOString() } });
const signed = (tx: number, to: string, from = ME): Row => ({ uniqueId: `u${++id}`, hash: hash(tx), from, to, metadata: { blockTimestamp: new Date((T + tx) * 1000).toISOString() } });

function api({ sent = [] as Row[], tokens = [] as Row[], receipts = {} as Record<string, object[]>, pages = 1 } = {}): Fake {
  return {
    call: vi.fn<Api["call"]>(async (method, params) => {
      const f = params[0] as { category: string[]; fromAddress?: string };
      if (method === "eth_getTransactionCount") return "0x10d";
      const all = f.category[0] === "external" ? sent : tokens.filter((r) => (f.fromAddress ? r.from.toLowerCase() === ME : r.to.toLowerCase() === ME));
      return { transfers: all, ...(pages > 1 ? { pageKey: "more" } : {}) };
    }),
    callAll: vi.fn<Api["callAll"]>(async (_m, inputs) => inputs.map(([h]) => (receipts[String(h)] ? { logs: receipts[String(h)] } : null))),
  };
}
const kinds = async (a: Api) => (await lib.createPrint(a)(ME)).moves.map((m) => [KINDS[m[1]], m[3]]);

describe("what each transaction was", () => {
  it("reads the source chain of an arrival from Circle's own message", async () => {
    const a = api({ tokens: [token(1, ZERO, ME, USDC, 5e6), token(2, ZERO, ME, USDC, 5e6)], receipts: { [hash(1)]: [{ address: MT, topics: [RECEIVED], data: words(8, 0) }] } });
    expect(await kinds(a)).toEqual([["arrived", 8], ["arrived", -1]]); // the second receipt didn't come: still an arrival, chain unknown
  });
  it("tells swaps, vaults, payments, Gateway and trips out apart", async () => {
    const a = api({
      sent: [signed(1, ROUTER), signed(2, GALAXY), signed(3, USDC), signed(4, GATEWAY), signed(5, TM), signed(6, USDC)],
      tokens: [
        token(1, ME, ROUTER, USDC, 5e6), token(1, ROUTER, ME, EURC, 4e6),
        token(2, ME, GALAXY, USDC, 9e6), token(2, ZERO, ME, GALAXY, 8e6),
        token(3, ME, YOU, USDC, 1e6),
        token(4, ME, GATEWAY, USDC, 1e6),
        token(5, ME, FAKE, USDC, 1e6),
        token(7, YOU, ME, USDC, 3e6),
      ],
      receipts: { [hash(5)]: [{ address: TM, topics: [BURNED], data: words(1e6, 0, 6) }] },
    });
    expect(await kinds(a)).toEqual([["swap", -1], ["earn", -1], ["sent", -1], ["gateway", -1], ["left", 6], ["other", -1], ["received", -1]]);
  });
  it("knows a vault deposit that came straight from another chain", async () => {
    const a = api({ tokens: [token(1, ZERO, ME, GALAXY, 8e6)], receipts: { [hash(1)]: [{ address: MT, topics: [RECEIVED], data: words(6) }] } });
    expect(await kinds(a)).toEqual([["earn", 6]]);
  });
  it("sees a Gateway withdrawal on Arc as Gateway, and one from another chain as an arrival", async () => {
    const log = (d: number) => [{ address: MINTER, topics: ["0xbb"], data: words(d) }];
    const a = api({ tokens: [token(1, ZERO, ME, USDC, 5e6), token(2, ZERO, ME, USDC, 5e6)], receipts: { [hash(1)]: log(26), [hash(2)]: log(0) } });
    expect(await kinds(a)).toEqual([["gateway", -1], ["arrived", 0]]);
  });
});

describe("what never gets in", () => {
  it("ignores airdropped tokens, zero-value poison and dust from strangers", async () => {
    const a = api({ tokens: [token(1, YOU, ME, FAKE, 1e12), token(2, ME, YOU, USDC, 0), token(3, YOU, ME, USDC, 10), token(4, YOU, ME, USDC, 2e6)] });
    expect(await kinds(a)).toEqual([["received", -1]]);
  });
  it("sends no amounts and no other addresses", async () => {
    const p = await lib.createPrint(api({ sent: [signed(1, USDC)], tokens: [token(1, ME, YOU, USDC, 123_456_789)] }))(ME);
    expect(p).toMatchObject({ address: ME, sent: 269, partial: false });
    expect(JSON.stringify(p)).not.toMatch(/123|1111111111/);
    for (const m of p.moves) { expect(m).toHaveLength(4); expect(m[2]).toBeLessThanOrEqual(20); }
  });
  it("counts one transaction once, however many movements it has", async () => {
    const row = token(1, ME, YOU, USDC, 1e6);
    expect((await lib.createPrint(api({ tokens: [row, row, token(1, ME, YOU, EURC, 1e6)] }))(ME)).moves).toHaveLength(1);
  });
  it("stops after a fixed number of pages and receipts for a very busy wallet", async () => {
    const many = Array.from({ length: 300 }, (_, i) => token(i + 1, ZERO, ME, USDC, 5e6));
    const a = api({ tokens: many, pages: 99 });
    const p = await lib.createPrint(a)(ME);
    expect(p.partial).toBe(true);
    expect(a.call.mock.calls.length).toBeLessThanOrEqual(10);
    expect(a.callAll.mock.calls[0][1]).toHaveLength(40);
  });
});

it("uses the same contract list and the same order of kinds as the app", () => {
  expect(lib.KINDS).toEqual([...KINDS]);
  for (const [address, kind] of Object.entries(POOLS)) expect([address, knownContract(address)?.kind]).toEqual([address, kind]);
});

it("never puts the key in an error", async () => {
  const c = lib.alchemyCaller("SECRET", async () => new Response("no", { status: 429 }));
  await expect(c.call("eth_blockNumber", [])).rejects.toThrow(/^Alchemy 429$/);
  const bad = lib.alchemyCaller("SECRET", async () => new Response(JSON.stringify({ error: { message: "bad key SECRET" } })));
  await expect(bad.call("eth_blockNumber", [])).rejects.not.toThrow(/SECRET/);
});

describe("GET /api/print", () => {
  type Res = { code: number; body?: unknown; headers: Record<string, string>; status(c: number): Res; json(b: unknown): Res; setHeader(k: string, v: string): Res };
  const ask = async (query: object, method = "GET", headers: Record<string, string> = {}) => {
    const res: Res = { code: 0, headers: {}, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; return this; } };
    await (require("../../../api/print.js") as (q: object, r: object) => Promise<unknown>)({ method, query, headers }, res);
    return res;
  };
  const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
  beforeEach(() => { delete env.ALCHEMY_API_KEY; vi.restoreAllMocks(); });

  it("only takes a real address, and only GET", async () => {
    for (const address of [undefined, "", "0x12", `${ME}'`, "vitalik.eth", [`${ME}0`]]) expect((await ask({ address })).code).toBe(400);
    expect((await ask({ address: ME }, "POST")).code).toBe(405);
  });
  it("says so when it has no key, without trying anything", async () => {
    const get = vi.spyOn(globalThis, "fetch");
    expect((await ask({ address: ME })).code).toBe(503);
    expect(get).not.toHaveBeenCalled();
  });
  it("answers the second visitor from memory, whatever the capitals in the address", async () => {
    env.ALCHEMY_API_KEY = "k";
    const get = vi.spyOn(globalThis, "fetch").mockImplementation(async (_u, init) => {
      const b = JSON.parse(String(init?.body)) as { method: string };
      return new Response(JSON.stringify({ result: b.method === "eth_getTransactionCount" ? "0x1" : { transfers: [] } }));
    });
    const first = await ask({ address: ME });
    expect(first.code).toBe(200);
    const calls = get.mock.calls.length;
    expect((await ask({ address: ME.toUpperCase().replace("0X", "0x") })).body).toEqual(first.body);
    expect(get.mock.calls.length).toBe(calls);
  });
  it("reads nothing once the day or the month is used up, or when that can't be checked", async () => {
    env.ALCHEMY_API_KEY = "k"; env.UPSTASH_REDIS_REST_URL = "https://redis.test"; env.UPSTASH_REDIS_REST_TOKEN = "t";
    const get = vi.spyOn(globalThis, "fetch");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const cache = (require as unknown as { cache: Record<string, { exports: unknown }> }).cache, files = ["@upstash/redis", "@upstash/ratelimit"].map((n) => require.resolve(n));
    files.forEach((f) => require(f));
    const real = files.map((f) => cache[f].exports), api = require.resolve("../../../api/print.js");
    let answer: (prefix: string) => boolean = () => true;
    let kept: unknown = null;
    const asked: Record<string, string[]> = {};
    class Redis { async get() { return kept; } async set() { return "OK"; } async del() { return 1; } }
    class Ratelimit { static slidingWindow() {} static fixedWindow() {} prefix: string; constructor(o: { prefix: string }) { this.prefix = o.prefix; } async limit(key: string) { (asked[this.prefix] ??= []).push(key); return { success: answer(this.prefix) }; } }
    try {
      cache[files[0]].exports = { Redis }; cache[files[1]].exports = { Ratelimit };
      for (const used of ["ratelimit:print-day", "ratelimit:print-month", "ratelimit:print-person", "ratelimit:print-ip-day", "ratelimit:print-read"]) {
        for (const how of [() => false, () => { throw new Error("redis is down"); }]) {
          delete cache[api];
          answer = (p) => (p === used ? how() : true);
          expect([used, (await ask({ address: ME })).code]).toEqual([used, /person|ip-day|read/.test(used) ? 429 : 503]);
        }
      }
      // A copy from earlier today is shown instead of an error, also to someone who has used up their five.
      kept = { v: 1, address: ME, at: Date.now() / 1000 - 10_000, sent: 1, partial: false, moves: [[1, 0, 1, 6]] };
      delete cache[api];
      answer = (p) => p !== "ratelimit:print-person";
      expect(await ask({ address: ME })).toMatchObject({ code: 200, body: kept });
      expect(get).not.toHaveBeenCalled();
      // Two phones on one network are two people; the same phone stays one.
      asked["ratelimit:print-person"] = [];
      for (const agent of ["phone A", "phone B", "phone A"]) await ask({ address: ME }, "GET", { "x-forwarded-for": "1.2.3.4", "user-agent": agent });
      const [a, b, again] = asked["ratelimit:print-person"];
      expect(a).not.toBe(b);
      expect(again).toBe(a);
      expect(a).toMatch(/^[0-9a-f]{32}$/);
    } finally {
      files.forEach((f, i) => { cache[f].exports = real[i]; });
      delete cache[api]; delete env.UPSTASH_REDIS_REST_URL; delete env.UPSTASH_REDIS_REST_TOKEN;
    }
  });
  it("hides what went wrong upstream", async () => {
    env.ALCHEMY_API_KEY = "k";
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("connect to https://arc-mainnet.g.alchemy.com/v2/k failed"));
    const r = await ask({ address: YOU });
    expect(r.code).toBe(502);
    expect(JSON.stringify(r.body)).not.toMatch(/alchemy|\/v2/);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/\/v2/); // the key must not end up in the logs either
  });
});
