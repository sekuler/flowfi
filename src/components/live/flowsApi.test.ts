// @ts-expect-error -- Node types are not part of the app tsconfig; this test runs in Node
import { createRequire } from "node:module";
import { encodeAbiParameters, encodeEventTopics, pad, parseAbi } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";

// api/_lib/flows.js: what /api/flows reads from Arc and how rarely it asks.
interface Row { t: number; out: boolean; d: number; usd: number; tx: string }
interface Day { ready: boolean; from?: number; to?: number; events?: [number, number, number, number, string?][] }
interface Flows { live(): Promise<{ at: number; block: number; events: Row[] }>; day(): Promise<Day> }
const { createFlows, decode, handleFlows } = createRequire(import.meta.url)("../../../api/_lib/flows.js") as {
  createFlows(o: object): Flows; decode(logs: object[]): Row[];
  handleFlows(req: object, res: object, redis: null): Promise<unknown>;
};

const MT = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64", TM = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d";
const USDC = "0x3600000000000000000000000000000000000000", OTHER = "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1";
const WHO = "0x1111111111111111111111111111111111111111", B32 = pad("0x01"), TXH = (n: number) => pad(`0x${n.toString(16)}`);
const abi = parseAbi([
  "event MessageReceived(address indexed caller, uint32 sourceDomain, bytes32 indexed nonce, bytes32 sender, uint32 indexed finalityThresholdExecuted, bytes messageBody)",
  "event MintAndWithdraw(address indexed mintRecipient, uint256 amount, address indexed mintToken, uint256 feeCollected)",
  "event DepositForBurn(address indexed burnToken, uint256 amount, address indexed depositor, bytes32 mintRecipient, uint32 destinationDomain, bytes32 destinationTokenMessenger, bytes32 destinationCaller, uint256 maxFee, uint32 indexed minFinalityThreshold, bytes hookData)",
]);
const meta = (tx: number, index: number, t: number) => ({ transactionHash: TXH(tx), logIndex: `0x${index.toString(16)}`, blockTimestamp: `0x${t.toString(16)}`, removed: false });
const received = (tx: number, i: number, t: number, domain: number) => ({ ...meta(tx, i, t), address: MT, topics: encodeEventTopics({ abi, eventName: "MessageReceived", args: { caller: WHO, nonce: B32, finalityThresholdExecuted: 2000 } }), data: encodeAbiParameters([{ type: "uint32" }, { type: "bytes32" }, { type: "bytes" }], [domain, B32, "0x1234"]) });
const minted = (tx: number, i: number, t: number, usd: number, token = USDC) => ({ ...meta(tx, i, t), address: TM, topics: encodeEventTopics({ abi, eventName: "MintAndWithdraw", args: { mintRecipient: WHO, mintToken: token as `0x${string}` } }), data: encodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], [BigInt(Math.round(usd * 1e6)), 0n]) });
const burned = (tx: number, i: number, t: number, usd: number, domain: number, token = USDC) => ({ ...meta(tx, i, t), address: TM, topics: encodeEventTopics({ abi, eventName: "DepositForBurn", args: { burnToken: token as `0x${string}`, depositor: WHO, minFinalityThreshold: 1000 } }), data: encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }, { type: "uint32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "bytes" }], [BigInt(Math.round(usd * 1e6)), B32, domain, B32, B32, 0n, "0x"]) });

describe("decode", () => {
  it("pairs each arrival with its source chain, in log order", () => {
    const logs = [received(1, 4, 50, 6), minted(1, 3, 50, 250.5), received(1, 2, 50, 0), minted(1, 1, 50, 10)];
    expect(decode(logs)).toEqual([
      { t: 50, out: false, d: 0, usd: 10, tx: TXH(1) },
      { t: 50, out: false, d: 6, usd: 250.5, tx: TXH(1) },
    ]);
  });
  it("counts only USDC: other tokens and token-less messages are left out", () => {
    expect(decode([minted(1, 1, 5, 9, OTHER), received(1, 2, 5, 0), received(2, 1, 6, 3), burned(3, 1, 7, 8, 6, OTHER)])).toEqual([]);
  });
  it("a USDC mint is used once, not again for the next message", () => {
    expect(decode([minted(1, 1, 5, 9), received(1, 2, 5, 0), received(1, 3, 5, 3)])).toHaveLength(1);
  });
  it("reads departures with their destination", () => expect(decode([burned(4, 1, 9, 1951, 29)])).toEqual([{ t: 9, out: true, d: 29, usd: 1951, tx: TXH(4) }]));
  it("carries no wallet address", () => expect(JSON.stringify(decode([minted(1, 1, 5, 9), received(1, 2, 5, 0), burned(4, 1, 9, 5, 6)]))).not.toContain(WHO.slice(2)));
});

// A small Arc: 0.5 s blocks, `logsAt` places transfers by block.
function chain(logsAt: [number, object][], head = 400_000) {
  const state = { head, fail: false, calls: [] as string[], ranges: [] as [number, number][] };
  const time = (b: number) => 1_800_000_000 + Math.floor((b - head) / 2);
  const fetchImpl = vi.fn(async (_url: string, init: { body: string }) => {
    const { method, params } = JSON.parse(init.body);
    state.calls.push(method);
    if (state.fail) return { status: 200, json: async () => ({ error: { message: "rate limit exceeded" } }) };
    let result: unknown;
    if (method === "eth_blockNumber") result = `0x${state.head.toString(16)}`;
    if (method === "eth_getBlockByNumber") result = { timestamp: `0x${time(parseInt(params[0], 16)).toString(16)}` };
    if (method === "eth_getLogs") {
      const a = parseInt(params[0].fromBlock, 16), b = parseInt(params[0].toBlock, 16);
      state.ranges.push([a, b]);
      result = logsAt.filter(([n]) => n >= a && n <= b).map(([, l]) => l);
    }
    return { status: 200, json: async () => ({ result }) };
  });
  return { state, time, fetchImpl };
}

describe("reading Arc", () => {
  let clock: number;
  beforeEach(() => { clock = 1_800_000_000_000; });
  const make = (c: ReturnType<typeof chain>, o: object = {}) => createFlows({
    rpcUrls: ["http://a", "http://b"], fetchImpl: c.fetchImpl, now: () => clock, wait: async (ms: number) => { clock += ms; }, log: () => {}, ...o,
  });

  it("a crowd of visitors costs one read", async () => {
    const c = chain([]);
    const f = make(c);
    await Promise.all(Array.from({ length: 50 }, () => f.live()));
    await f.live();
    expect(c.state.calls).toEqual(["eth_blockNumber", "eth_getLogs"]);
    clock += 15_000;
    c.state.head += 18;
    await f.live();
    expect(c.state.ranges.at(-1)).toEqual([400_001, 400_018]); // only the new blocks
  });

  it("keeps the last answer when Arc can't be read, and gives an error only if it never could", async () => {
    const c = chain([[399_990, burned(1, 1, 1_799_999_995, 7, 6)]]);
    const f = make(c);
    expect((await f.live()).events).toHaveLength(1);
    c.state.fail = true;
    clock += 20_000;
    expect((await f.live()).events).toHaveLength(1);
    await expect(make(c).live()).rejects.toThrow("rate limit");
  });

  it("builds the last 24 hours from chunks the public RPC accepts, without gaps, repeats or older transfers", async () => {
    const c = chain([]);
    const at = (b: number, n: number): [number, object] => [b, burned(n, 1, c.time(b), n, 6)];
    const filled = chain([at(400_000 - 172_900, 1), at(400_000 - 172_700, 2), at(350_999, 3), at(351_000, 4), at(400_000, 20_000)]);
    const day = await make(filled).day();
    expect(day.ready).toBe(true);
    expect(day.events?.map((e) => e[2])).toEqual([2, 3, 4, 20_000]);
    expect(day.events?.map((e) => e.length)).toEqual([4, 4, 4, 5]); // the hash only on large ones
    const r = [...filled.state.ranges].sort((x, y) => x[0] - y[0]);
    r.forEach(([a, b], i) => { expect(b - a).toBeLessThan(10_000); if (i) expect(a).toBe(r[i - 1][1] + 1); });
  });

  it("reads finished chunks once, from Redis on a new server", async () => {
    const store = new Map<string, unknown>();
    const redis = { mget: async (...k: string[]) => k.map((x) => store.get(x) ?? null), set: async (k: string, v: unknown) => { store.set(k, v); } };
    const c = chain([[350_000, burned(1, 1, 1_799_975_000, 44, 6)]]);
    const first = await make(c, { redis }).day();
    c.state.ranges.length = 0;
    const second = await make(c, { redis }).day();
    expect(second.events).toEqual(first.events);
    expect(c.state.ranges).toHaveLength(1); // just the chunk still growing
  });

  it("works without Redis when Redis is down", async () => {
    const redis = { mget: async () => { throw new Error("down"); }, set: async () => { throw new Error("down"); } };
    expect((await make(chain([]), { redis }).day()).ready).toBe(true);
  });

  it("says 'still collecting' on a slow start, then continues where it stopped", async () => {
    const c = chain([]);
    const slow = vi.fn(async (u: string, i: { body: string }) => { clock += 900; return c.fetchImpl(u, i); });
    const f = make(c, { fetchImpl: slow });
    let tries = 1;
    while (!(await f.day()).ready) { tries++; expect(tries).toBeLessThan(9); }
    expect(tries).toBeGreaterThan(1);
    const read = c.state.ranges.map(([a]) => a);
    expect(new Set(read).size).toBe(read.length);
  });
});

describe("the endpoint", () => {
  const call = async (req: object) => {
    const out = { status: 0, body: undefined as unknown, headers: {} as Record<string, string> };
    const res = { status(c: number) { out.status = c; return res; }, json(b: unknown) { out.body = b; }, setHeader(k: string, v: string) { out.headers[k] = v; } };
    await handleFlows(req, res, null);
    return out;
  };
  it("refuses anything but the two views", async () => {
    expect((await call({ method: "POST", query: {} })).status).toBe(405);
    for (const range of ["week", ["day", "x"], ""]) expect((await call({ method: "GET", query: { range } })).status).toBe(400);
  });
});
