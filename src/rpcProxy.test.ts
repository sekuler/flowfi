// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { readdirSync, readFileSync } from "node:fs";
// @ts-expect-error -- same
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// api/rpc-proxy.js with ?network=solana: the key stays on the server, only the bridge's own calls get through, and a
// provider that is down or full never stops a transfer.
const require = createRequire(import.meta.url);
declare const process: { env: Record<string, string | undefined>; cwd(): string };
type Loose = any;
const KEY = { ALCHEMY_API_KEY: "GIZLI" }, KEYED = "https://solana-mainnet.g.alchemy.com/v2/GIZLI", PUBLIC = "https://solana-rpc.publicnode.com", LAST = "https://api.mainnet-beta.solana.com";
const path = require.resolve("../api/rpc-proxy.js"), limiter = require.resolve("@upstash/ratelimit"), redis = require.resolve("@upstash/redis");
let asked: { url: string; body: Loose }[], answers: Record<string, () => Loose>, left: Record<string, number | "down">, counted: string[];

const answer = (body: object | string, status = 200) => ({ status, headers: { get: () => "application/json" }, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
function load(env: Record<string, string> = KEY, withRedis = true) {
  for (const k of ["VITE_SOLANA_RPC", "UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "NODE_ENV", "ALCHEMY_API_KEY"]) delete process.env[k];
  Object.assign(process.env, env, withRedis ? { UPSTASH_REDIS_REST_URL: "https://r.test", UPSTASH_REDIS_REST_TOKEN: "t" } : {});
  class Ratelimit {
    static slidingWindow = (n: number) => n; static fixedWindow = (n: number) => n;
    prefix: string; constructor(o: { prefix: string; limiter: number }) { this.prefix = o.prefix.replace("ratelimit:rpc-proxy", ""); left[`${this.prefix}#`] = o.limiter; }
    async limit(key: string) { const n = left[this.prefix] ?? 1e9; if (n === "down") throw new Error("redis down"); counted.push(`${this.prefix}:${key}`); left[this.prefix] = n - 1; return { success: n > 0 }; }
  }
  require.cache[limiter] = { exports: { Ratelimit } } as never; require.cache[redis] = { exports: { Redis: class {} } } as never;
  delete require.cache[path];
  return require(path) as (req: Loose, res: Loose) => Promise<void>;
}
async function call(handler: ReturnType<typeof load>, body: Loose, query: object = { network: "solana" }) {
  const out: { code: number; body: Loose } = { code: 200, body: undefined };
  const res = { status(c: number) { out.code = c; return res; }, setHeader() { return res; }, json(b: Loose) { out.body = b; return res; }, send(b: string) { out.body = JSON.parse(b); return res; } };
  await handler({ method: "POST", headers: { "x-forwarded-for": "1.2.3.4, 9.9.9.9" }, query, body }, res);
  return out;
}
const rpc = (method: string, params: unknown[] = []) => ({ jsonrpc: "2.0", id: "7", method, params });
const env = { ...process.env };

beforeEach(() => {
  asked = []; counted = []; left = {}; answers = {};
  vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (url: string, o: { body: string }) => { asked.push({ url, body: JSON.parse(o.body) }); const a = answers[url]; return a ? a() : answer({ jsonrpc: "2.0", id: "7", result: url }); }));
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  for (const k of [path, limiter, redis]) delete require.cache[k];
  for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
  Object.assign(process.env, env);
});

describe("the calls that get through", () => {
  it("covers every call LI.FI's Solana package and FlowFi's own sender make", async () => {
    const dir = `${process.cwd()}/node_modules/@lifi/sdk-provider-solana/dist/esm/`, used = new Set<string>();
    for (const f of readdirSync(dir, { recursive: true }) as string[]) if (f.endsWith(".js")) for (const m of readFileSync(dir + f, "utf8").matchAll(/^(?!\s*\*).*?\brpc\.([a-z]\w+)\(/gm)) used.add(m[1]);
    for (const m of readFileSync(`${process.cwd()}/src/components/relaySolana.ts`, "utf8").matchAll(/\(urls, "(\w+)"/g)) used.add(m[1]);
    expect(used.size).toBeGreaterThan(7);
    const h = load(), refused: string[] = [];
    for (const m of used) if ((await call(h, rpc(m, m === "getBlock" ? [1, { transactionDetails: "signatures", rewards: false }] : []))).body.error) refused.push(m);
    // Jito's bundles need a paid plan. LI.FI finds out by asking and then doesn't use them.
    expect(refused.sort()).toEqual(["sendBundle"]);
    expect((await call(h, rpc("getBundleStatuses"))).body).toEqual({ jsonrpc: "2.0", id: "7", error: { code: -32601, message: "Method not found" } });
  });
  it("refuses anything else before it costs something", async () => {
    const h = load();
    for (const m of ["getProgramAccounts", "getAsset", "requestAirdrop", "eth_call", "__proto__", "constructor"]) expect((await call(h, rpc(m))).body.error.code).toBe(-32601);
    for (const body of [null, "x", [rpc("getSlot")], {}, { method: 5 }]) expect((await call(h, body)).code).toBe(400);
    expect((await call(h, rpc("getBlock", [5]))).code).toBe(400);
    expect((await call(h, rpc("getBlock", [5, { transactionDetails: "full", rewards: false }]))).code).toBe(400);
    expect((await call(h, rpc("sendTransaction", ["A".repeat(20_000)]))).code).toBe(400);
    expect(asked).toEqual([]); expect(counted).toEqual([]);
  });
  it("sends only the call itself, to the keyed provider", async () => {
    const r = await call(load(), { ...rpc("getBalance", ["abc"]), extra: "x" });
    expect(r).toEqual({ code: 200, body: { jsonrpc: "2.0", id: "7", result: KEYED } });
    expect(asked).toEqual([{ url: KEYED, body: rpc("getBalance", ["abc"]) }]); expect(counted).toEqual(["-solana:9.9.9.9", "-solana-daily:global"]);
  });
});

describe("limits", () => {
  it("stops one address, and says so", async () => { const h = load(); left["-solana"] = 0; expect((await call(h, rpc("getSlot"))).code).toBe(429); expect(asked).toEqual([]); });
  it("uses the public RPCs past the daily ceiling, or when it can't be counted", async () => {
    const h = load();
    for (const n of [0, "down"] as const) { left["-solana-daily"] = n; asked = []; expect((await call(h, rpc("getSlot"))).body.result).toBe(PUBLIC); expect(asked.map((a) => a.url)).toEqual([PUBLIC]); }
  });
  it("has a ceiling of its own, so Solana can't use up Arc's", async () => {
    const h = load(); expect(left["-solana-daily#"]).toBe(30000); expect(left["-alchemy-daily#"]).toBe(100000);
    await call(h, rpc("getSlot")); expect(counted.some((c) => c.startsWith("-alchemy"))).toBe(false);
  });
  it("doesn't run in production without its counters", async () => { expect((await call(load({ ...KEY, NODE_ENV: "production" }, false), rpc("getSlot"))).code).toBe(503); });
});

describe("a provider that doesn't answer", () => {
  it.each<[string, () => Loose]>([
    ["is down", () => { throw new Error("fetch failed"); }], ["is full", () => answer("{}", 429)], ["refuses the key", () => answer("{}", 401)], ["has Solana switched off", () => answer("{}", 403)], ["fails", () => answer("x", 500)],
    ["says the plan is used up", () => answer({ error: { code: -32429, message: "max usage reached" } })], ["doesn't offer the method", () => answer({ error: { code: -32601, message: "Method not found" } })], ["sends a web page", () => answer("<html>")],
  ])("%s: the next one is asked", async (_n, bad) => {
    answers = { [KEYED]: bad, [PUBLIC]: bad };
    expect((await call(load(), rpc("getSlot"))).body.result).toBe(LAST); expect(asked.map((a) => a.url)).toEqual([KEYED, PUBLIC, LAST]);
  });
  it("passes a real refusal of the transaction on, and doesn't send it elsewhere", async () => {
    const error = { code: -32002, message: "Transaction simulation failed: Blockhash not found" };
    answers = { [KEYED]: () => answer({ jsonrpc: "2.0", id: "7", error }) };
    expect((await call(load(), rpc("sendTransaction", ["AQ=="]))).body.error).toEqual(error); expect(asked).toHaveLength(1);
  });
  it("answers with an error when nobody does, without the key in it or in the logs", async () => {
    answers = Object.fromEntries([KEYED, PUBLIC, LAST].map((u) => [u, () => { throw new Error("fetch failed"); }]));
    const r = await call(load(), rpc("getSlot"));
    expect(r.code).toBe(502);
    expect(JSON.stringify([r, vi.mocked(console.warn).mock.calls, vi.mocked(console.error).mock.calls])).not.toContain("GIZLI");
  });
  it("works without a key, and never reads the setting the browser used to have", async () => {
    for (const e of [{}, { VITE_SOLANA_RPC: "https://old.test/?api-key=GIZLI" }] as Record<string, string>[]) { asked = []; expect((await call(load(e), rpc("getSlot"))).body.result).toBe(PUBLIC); }
  });
});

it("leaves Arc as it was", async () => {
  const h = load({});
  expect((await call(h, [rpc("eth_chainId"), rpc("eth_blockNumber")], { network: "mainnet" })).code).toBe(200);
  expect(asked.map((a) => a.url)).toEqual(["https://rpc.mainnet.arc.io"]); expect(counted).toEqual([":9.9.9.9"]);
  expect((await call(h, rpc("getSlot"), { network: "mainnet" })).code).toBe(403);
  asked = []; for (const query of [{}, { network: "testnet" }]) expect((await call(h, rpc("eth_chainId"), query)).code).toBe(200);
  expect(asked.map((a) => a.url)).toEqual(["https://rpc.mainnet.arc.io", "https://rpc.mainnet.arc.io"]); // there is no other Arc
  expect((await call(h, rpc("eth_chainId"))).body.error.code).toBe(-32601);
});

it("puts no key into the app: nothing there reads a build setting", () => {
  const all = (readdirSync(`${process.cwd()}/src`, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f)).map((f) => readFileSync(`${process.cwd()}/src/${f}`, "utf8")).join("\n");
  expect(all).not.toMatch(/import\.meta\.env\.VITE_/);
});
