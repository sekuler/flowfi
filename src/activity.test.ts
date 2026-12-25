// @vitest-environment happy-dom
// The list behind the bell: a line only moves forward, an arrival is announced once, and each wallet has its own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  arriveActivity, clearFinished, dropActivity, lineOf, moveActivity, noteActivity, noteArcTx, noteGatewayDeposit, passed, readActivities, removeActivity, renameActivity, shortAmount, since, swapAmount, stationsOf,
  type Activity,
} from "./activity";
import { subscribeToasts } from "./toast";

const A = "0xAAAA000000000000000000000000000000000001", B = "0xBBBB000000000000000000000000000000000002", H = `0x${"a".repeat(64)}`, H2 = `0x${"b".repeat(64)}`;
let said: string[];
let stop: () => void;
beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); localStorage.clear(); said = []; stop = subscribeToasts((t) => { const m = t[t.length - 1]?.message; if (m && said[said.length - 1] !== m) said.push(m); }); });
afterEach(() => { stop(); vi.useRealTimers(); });

const bridge = (id = H, more: object = {}) => noteActivity(A, { id, kind: "transfer", title: "10 USDC", symbol: "USDC", from: "Base", to: "Arc", via: "Circle CCTP", src: `https://basescan.org/tx/${id}`, follow: { by: "circle", domain: 6, tx: id }, ...more });
const one = (id = H): Activity => readActivities(A).find((a) => a.id === id)!;

describe("a vault deposit", () => {
  it("is news only when it came from another network, and always says where it went", () => {
    noteArcTx(A, H, { kind: "earn", title: "Deposit 20 USDC into Galaxy USDC", symbol: "USDC" });
    arriveActivity(A, H);
    expect(said).toEqual([]);
    noteActivity(A, { id: H2, kind: "earn", title: "20 USDC", symbol: "USDC", from: "Base", to: "Galaxy USDC" });
    arriveActivity(A, H2);
    expect(said).toEqual(["20 USDC arrived in Galaxy USDC"]);
  });
});

describe("a transfer", () => {
  it("goes from sent to arrived, is announced once, and doesn't go back", () => {
    bridge();
    expect(one()).toMatchObject({ stage: "sent", at: Date.now() });
    moveActivity(A, H, { stage: "confirmed" });
    vi.advanceTimersByTime(60_000);
    arriveActivity(A, H, "https://arc.etherscan.io/tx/0x1");
    arriveActivity(A, H); moveActivity(A, H, { stage: "stuck" }); bridge(); dropActivity(A, H);
    expect(one()).toMatchObject({ stage: "arrived", end: Date.now(), dst: "https://arc.etherscan.io/tx/0x1" });
    expect(said).toEqual(["10 USDC arrived on Arc"]);
  });
  it("noted again after a reload it keeps its time and its stage", () => {
    bridge(); const at = Date.now();
    moveActivity(A, H, { stage: "sign" });
    vi.advanceTimersByTime(3600_000); bridge();
    expect(one()).toMatchObject({ at, stage: "sign" }); expect(readActivities(A)).toHaveLength(1);
  });
  it("sped up in the wallet: one line, under the hash that landed", () => {
    bridge(); renameActivity(A, H, H2);
    expect(readActivities(A)).toHaveLength(1);
    expect(one(H2)).toMatchObject({ src: `https://basescan.org/tx/${H2}`, follow: { by: "circle", domain: 6, tx: H2 } });
  });
  it("nothing was sent: the line goes", () => { bridge(); dropActivity(A, H); expect(readActivities(A)).toEqual([]); expect(said).toEqual([]); });
  it("a note belongs to its stage", () => {
    bridge(); moveActivity(A, H, { stage: "stuck", note: "Look here." }); expect(lineOf(one())).toBe("Look here.");
    moveActivity(A, H, { stage: "confirmed" }); expect(lineOf(one())).toBe("Arriving on Arc");
  });
});

describe("the list", () => {
  it("is one per wallet, and Clear leaves what is still moving", () => {
    bridge(); bridge(H2); arriveActivity(A, H2);
    expect(readActivities(B)).toEqual([]);
    clearFinished(A); expect(readActivities(A).map((a) => a.id)).toEqual([H]);
    removeActivity(A, H); expect(readActivities(A)).toEqual([]);
  });
  it("keeps the last 20 finished ones for a week, and everything that is still moving", () => {
    bridge();
    for (let i = 0; i < 25; i++) { vi.advanceTimersByTime(1000); noteArcTx(A, `t${i}`, { kind: "swap", title: "Swap", symbol: "USDC" }); arriveActivity(A, `t${i}`); }
    expect(readActivities(A)).toHaveLength(21); expect(one().stage).toBe("sent");
    expect(said).toEqual([]); // a swap on Arc shows its own result
    vi.advanceTimersByTime(8 * 24 * 3600_000); expect(readActivities(A).map((a) => a.id)).toEqual([H]);
  });
  it("survives broken storage", () => {
    localStorage.setItem(`flowfi-activity-${A.toLowerCase()}`, "{oops"); expect(readActivities(A)).toEqual([]);
    localStorage.setItem(`flowfi-activity-${A.toLowerCase()}`, JSON.stringify([null, 5, { id: 1 }, { id: "x", title: "t", at: Date.now(), stage: "??" }])); expect(readActivities(A)).toEqual([]);
    bridge(); expect(readActivities(A)).toHaveLength(1);
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(() => { bridge(H2); arriveActivity(A, H); }).not.toThrow(); full.mockRestore();
  });
});

it("two Gateway deposits from one chain wait for their own money", () => {
  const d = { token: "USDC", from: "Base", domain: 6, baseline: 5, until: 0, about: "about 20 min" };
  noteGatewayDeposit(A, { ...d, id: "1", amount: "100" }); noteGatewayDeposit(A, { ...d, id: "2", amount: "10" });
  expect(one("1").follow).toMatchObject({ want: 104 }); expect(one("2").follow).toMatchObject({ want: 113.9 });
});

describe("words", () => {
  const a = (o: Partial<Activity>): Activity => ({ id: "x", kind: "transfer", title: "10 USDC", symbol: "USDC", stage: "sent", at: 0, from: "Base", to: "Arc", ...o });
  it("names the three stations", () => {
    expect(stationsOf(a({ via: "Circle CCTP", follow: { by: "circle", domain: 6, tx: H } }))).toEqual(["Sent from Base", "Circle confirms", "On Arc"]);
    expect(stationsOf(a({ via: "Relay" }))).toEqual(["Sent from Base", "Relay delivers", "On Arc"]);
    expect(stationsOf(a({ kind: "earn", to: "Gauntlet USDC", via: "Circle CCTP", follow: { by: "circle", domain: 6, tx: H } }))![2]).toBe("In Gauntlet USDC");
    const into = { kind: "gateway-in", to: "your Gateway balance" } as const, circle = { by: "circle", domain: 6, tx: H } as const;
    expect(stationsOf(a({ ...into, follow: circle }))).toEqual(["Sent from Base", "Circle confirms", "In your Gateway balance"]); expect(stationsOf(a(into))![1]).toBe("Gateway confirms");
    expect(lineOf(a({ ...into, stage: "confirmed" }))).toBe("Arriving in your Gateway balance");
    expect(stationsOf(a({ kind: "swap" }))).toBeNull(); expect(stationsOf(a({ kind: "earn", from: undefined }))).toBeNull();
    expect((["sent", "confirmed", "sign", "arrived"] as const).map((stage) => passed(a({ stage })))).toEqual([1, 2, 2, 3]);
  });
  it("shows enough of a price, and never more than there is", () => {
    expect([["0.935653", "EURC"], ["0.930974", "EURC"], ["0.99999", "USDC"], ["93.520786", "EURC"], ["0.001234", "USDC"], ["0.00001285", "cirBTC"], ["0.5", "USYC"]].map(([v, s]) => swapAmount(v, s))).toEqual(["0.9356", "0.9309", "0.9999", "93.52", "0.001234", "0.000012", "0.5"]);
  });
  it("keeps amounts short", () => {
    expect(["12.50", "0.001285443", "1250.5", "0.0000000001", "7.236", "0.29", "1.15", "100", ""].map(shortAmount)).toEqual(["12.5", "0.001285", "1,250.5", "<0.000001", "7.23", "0.29", "1.15", "100", ""]);
    expect([5_000, 65_000, 7200_000, 90_000_000].map((t) => since(0, t))).toEqual(["5s", "1m", "2h", "1d"]);
  });
});
