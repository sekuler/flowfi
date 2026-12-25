// Where a transfer is, as the bell sees it: "arrived" only when Arc or the carrier says so, and silence changes nothing.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Activity, Follow } from "./activity";

const k = vi.hoisted(() => ({ used: 0n as bigint | Error, receipt: null as null | { status: string } | Error, asked: [] as { id: number; f: string; args: unknown }[] }));
vi.mock("viem", async (orig) => ({
  ...(await orig<typeof import("viem")>()),
  createPublicClient: ({ chain }: { chain: { id: number } }) => ({
    readContract: async (a: { functionName: string; args: unknown }) => { k.asked.push({ id: chain.id, f: a.functionName, args: a.args }); if (k.used instanceof Error) throw k.used; return k.used; },
    getTransactionReceipt: async (a: { hash: string }) => { k.asked.push({ id: chain.id, f: "receipt", args: a.hash }); if (k.receipt instanceof Error) throw k.receipt; return k.receipt; },
  }),
}));
import { askEvery, whereIs } from "./activityWatch";

const TX = `0x${"a".repeat(64)}`, ARC_TX = `0x${"b".repeat(64)}`, NONCE = "c".repeat(64), MESSAGE = `0x${"1".repeat(24)}${NONCE}${"2".repeat(400)}`;
const NOW = 1_800_000_000_000, OWNER = "0x1111111111111111111111111111111111111111";
let answer: unknown; let urls: string[];
beforeEach(() => {
  urls = []; answer = null; k.used = 0n; k.receipt = null; k.asked = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => { urls.push(u); if (answer instanceof Error) throw answer; return answer === null ? new Response("{}", { status: 404 }) : new Response(JSON.stringify(answer)); }));
});
afterEach(() => vi.unstubAllGlobals());
const where = (follow: Follow, more: Partial<Activity> = {}) => whereIs({ id: "x", kind: "transfer", title: "", symbol: "USDC", stage: "sent", at: NOW, follow, ...more }, OWNER, NOW);
const circle = (o: object = {}) => ({ messages: [{ status: "complete", message: MESSAGE, attestation: "0x1", ...o }] });

it("Circle: arrives when Arc has used the message, not when a delivery is only announced", async () => {
  const f: Follow = { by: "circle", domain: 6, tx: TX };
  expect(await where(f)).toBeNull(); // Circle hasn't seen it
  expect(urls[0]).toBe(`https://iris-api.circle.com/v2/messages/6?transactionHash=${TX}`);
  answer = circle({ status: "pending_confirmations", message: "0x" }); expect(await where(f)).toBeNull();
  answer = circle({ forwardState: "COMPLETE", forwardTxHash: ARC_TX }); expect(await where(f)).toEqual({ stage: "confirmed" });
  k.used = 1n; expect(await where(f)).toEqual({ stage: "arrived", dst: `https://arc.etherscan.io/tx/${ARC_TX}` });
  expect(k.asked[k.asked.length - 1]).toMatchObject({ id: 5042, f: "usedNonces", args: [`0x${NONCE}`] });
  answer = circle(); expect(await where(f)).toEqual({ stage: "arrived", dst: undefined });
});
it("Circle: the user's own signature is asked for only once it can be given, and a failed delivery is said", async () => {
  answer = circle(); expect(await where({ by: "circle", domain: 8, tx: "SuiDigest", sign: true })).toEqual({ stage: "sign" });
  answer = circle({ forwardState: "FAILED" }); expect((await where({ by: "circle", domain: 6, tx: TX }))?.stage).toBe("stuck");
  k.used = new Error("rpc"); expect(await where({ by: "circle", domain: 6, tx: TX })).toBeNull();
});
it("Relay, Eco, LI.FI and Gateway, in their own words", async () => {
  const path = `/intents/status/v3?requestId=${TX}`;
  const table: [Follow, unknown, string | null][] = [
    [{ by: "relay", path }, { status: "success" }, "arrived"], [{ by: "relay", path }, { status: "pending" }, null], [{ by: "relay", path }, { status: "refund" }, "ended"], [{ by: "relay", path }, { status: "failure" }, "stuck"],
    [{ by: "eco", intent: TX }, { results: [{ status: "filled" }] }, "arrived"], [{ by: "eco", intent: TX }, { results: [{ status: "pending" }] }, null], [{ by: "eco", intent: TX }, { results: [{ status: "refunded" }] }, "ended"], [{ by: "eco", intent: TX }, { results: [{ status: "expired" }] }, "stuck"],
    [{ by: "lifi", tx: TX }, { status: "DONE", substatus: "COMPLETED", receiving: { txLink: "https://x.y/tx/1" } }, "arrived"], [{ by: "lifi", tx: TX }, { status: "PENDING" }, null], [{ by: "lifi", tx: TX }, { status: "NOT_FOUND" }, null],
    [{ by: "lifi", tx: TX }, { status: "DONE", substatus: "REFUNDED" }, "ended"], [{ by: "lifi", tx: TX }, { status: "FAILED" }, "stuck"], [{ by: "lifi", tx: TX, more: true }, { status: "DONE" }, "stuck"],
    [{ by: "gateway", id: "id-1" }, { status: "finalized" }, "arrived"], [{ by: "gateway", id: "id-1" }, { status: "pending" }, null], [{ by: "gateway", id: "id-1" }, { status: "expired" }, "ended"],
  ];
  for (const [f, a, stage] of table) { answer = a; expect((await where(f))?.stage ?? null, JSON.stringify([f, a])).toBe(stage); }
  expect(urls[0]).toBe(`/api/relay${path}`); expect(urls[4]).toBe(`/api/eco/v1/intents/status?intentHash=${TX}`); expect(urls[8]).toBe(`/api/lifi-proxy/status?txHash=${TX}`);
  answer = { status: "DONE", receiving: { txLink: "javascript:alert(1)" } }; expect(await where({ by: "lifi", tx: TX })).toEqual({ stage: "arrived", dst: undefined });
});
it("never asks Relay for anything but a status", async () => {
  answer = { status: "success" };
  for (const path of ["/quote/v3", "/intents/status/v3?requestId=1&x=2", "/../lifi-proxy", "https://evil.example/"]) expect(await where({ by: "relay", path })).toBeNull();
  expect(urls).toEqual([]);
});
it("a Gateway deposit is there when the balance has grown by it", async () => {
  const f: Follow = { by: "gateway-in", token: "USDC", domain: 6, want: 104, until: NOW + 1000 };
  answer = { balances: [{ domain: 6, balance: "5" }] }; expect(await where(f)).toBeNull();
  answer = { balances: [{ domain: 6, balance: "105", pendingBatch: "50" }] }; expect(await where(f)).toBeNull();
  answer = { balances: [{ domain: 6, balance: "105" }] }; expect(await where(f)).toEqual({ stage: "arrived" });
  answer = { balances: [] }; expect((await where({ ...f, until: NOW - 1 }))?.stage).toBe("stuck");
});
it("a transaction: done, failed, or lost after half an hour", async () => {
  const f: Follow = { by: "chain", chainId: 8453, tx: TX }, missing = Object.assign(new Error("x"), { name: "TransactionReceiptNotFoundError" });
  k.receipt = { status: "success" }; expect(await where(f)).toEqual({ stage: "arrived" }); expect(k.asked[0]).toMatchObject({ id: 8453, args: TX });
  k.receipt = { status: "reverted" }; expect((await where(f))?.stage).toBe("ended");
  k.receipt = missing; expect(await where(f)).toBeNull(); expect((await where(f, { at: NOW - 31 * 60_000 }))?.stage).toBe("ended");
  k.receipt = new Error("rpc down"); expect(await where(f, { at: NOW - 31 * 60_000 })).toBeNull(); // no answer isn't "not found"
});
it("no answer is no news, and it asks less often as time passes", async () => {
  answer = new TypeError("Failed to fetch");
  for (const f of [{ by: "circle", domain: 6, tx: TX }, { by: "eco", intent: TX }, { by: "lifi", tx: TX }, { by: "gateway", id: "1" }] as Follow[]) expect(await where(f)).toBeNull();
  const every = (min: number, stage: Activity["stage"] = "sent") => askEvery({ id: "", kind: "transfer", title: "", symbol: "", stage, at: NOW - min * 60_000, follow: { by: "eco", intent: TX } }, NOW);
  expect([1, 10, 60, 300].map((m) => every(m))).toEqual([6_000, 15_000, 60_000, 300_000]); expect(every(1, "sign")).toBe(30_000);
});
it("says so when nobody had news for long, and doesn't wait for a route that can't be followed", async () => {
  const f: Follow = { by: "lifi", tx: TX }; answer = { status: "NOT_FOUND" };
  expect(await where(f, { at: NOW - 40 * 3600_000 })).toBeNull(); expect((await where(f, { at: NOW - 73 * 3600_000 }))?.stage).toBe("stuck");
  expect(await where(f, { at: NOW - 73 * 3600_000, stage: "confirmed" })).toBeNull();
  const none = { follow: undefined, to: "Base" }; expect(await where(f, none)).toBeNull(); expect(await where(f, { ...none, at: NOW - 2 * 3600_000 })).toEqual({ stage: "ended", note: "Sent. Check your wallet on Base." });
});
