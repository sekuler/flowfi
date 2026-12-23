import { describe, expect, it } from "vitest";
import { ARC_OPENED, chainsText, DAY, DAYS, daysBegun, paceOf, parsePrint, seeded, storyOf, windowOf } from "./printData";

const at = (day: number, part = 0.5) => ARC_OPENED + (day - 1 + part) * DAY;
const body = (moves: unknown[], more = {}) => ({ v: 1, address: "0x7fb73fd28af2f41f337c8870b34c6381c6afbe0a", at: 0, sent: 3, partial: false, moves, ...more });
const [ARRIVED, , SWAP, EARN, , , SENT, , OTHER] = [0, 1, 2, 3, 4, 5, 6, 7, 8];

describe("the 100 days", () => {
  it("runs from the day Arc opened to December 24, and then stays put", () => {
    const w = windowOf("first", at(500));
    expect(new Date(w.from * 1000).toISOString()).toBe("2026-09-16T00:00:00.000Z");
    expect(new Date(w.to * 1000).toISOString()).toBe("2026-12-25T00:00:00.000Z");
    expect(windowOf("first", at(3))).toEqual(w);
  });
  it("knows which day it is, up to 100", () => {
    const w = windowOf("first", 0);
    expect(daysBegun(w, at(1, 0))).toBe(1);
    expect(daysBegun(w, at(99))).toBe(99);
    expect(daysBegun(w, at(140))).toBe(DAYS);
    expect(daysBegun(w, ARC_OPENED - 1)).toBe(0);
  });
  it("lets the last 100 days end today, but never start before Arc did", () => {
    const later = windowOf("last", at(150));
    expect(later.to - later.from).toBe(DAYS * DAY);
    expect(later.to).toBe(ARC_OPENED + 150 * DAY);
    expect(windowOf("last", at(20)).from).toBe(ARC_OPENED);
  });
});

describe("reading the answer", () => {
  it("skips rows that make no sense instead of breaking", () => {
    const d = parsePrint(body([[at(5), SWAP, 4, -1], [at(2), ARRIVED, 99, 6], ["x", 0, 1, 1], [at(3), 42, 1, 1], null, [NaN, 0, 1, 1], [at(4), SENT, -5, 1.5]]))!;
    expect(d.moves.map((m) => m.kind)).toEqual(["arrived", "sent", "swap"]); // oldest first
    expect(d.moves[0]).toMatchObject({ size: 1, domain: 6 });
    expect(d.moves[1]).toMatchObject({ size: 0, domain: null });
  });
  it("refuses anything that isn't a print", () => {
    for (const bad of [null, {}, "x", { v: 2, moves: [] }, { v: 1 }, { v: 1, moves: {} }]) expect(parsePrint(bad)).toBeNull();
    expect(parsePrint(body([], { address: "<img>" }))!.address).toBeNull();
  });
});

describe("the story", () => {
  const story = (moves: unknown[]) => storyOf(parsePrint(body(moves))!, windowOf("first", 0));
  it("names the firsts, the arrival before everything else that day", () => {
    const s = story([[at(2, 0.1), SWAP, 3, -1], [at(2, 0.5), ARRIVED, 5, 6], [at(2, 0.6), SENT, 5, -1], [at(9), EARN, 8, 8], [at(30), SWAP, 2, -1]]);
    expect(s.moments).toEqual([
      expect.objectContaining({ day: 2, text: "First arrival from Base, first swap" }),
      expect.objectContaining({ day: 9, text: "First deposit into a vault" }),
    ]);
    expect(s).toMatchObject({ firstDay: 2, activeDays: 3, sources: ["Base", "Sui"] });
  });
  it("mentions the busiest day only when it stands out", () => {
    const busy = Array.from({ length: 6 }, (_, i) => [at(40, i / 10), OTHER, 0, -1]);
    expect(story(busy).moments).toEqual([expect.objectContaining({ day: 40, text: "Busiest day: 6 transactions" })]);
    expect(story(busy.slice(0, 4)).moments).toEqual([]);
  });
  it("leaves out what happened outside the period", () => {
    const s = story([[ARC_OPENED - 10, SWAP, 3, -1], [at(100, 0.99), SWAP, 3, -1], [at(101, 0), SWAP, 3, -1]]);
    expect(s.moves).toHaveLength(1);
    expect(s.firstDay).toBe(100);
  });
  it("draws forward, never back, and stops at today", () => {
    const s = story([[at(2), ARRIVED, 5, 6], [at(50), SWAP, 5, -1]]), pace = paceOf(s, 0.99);
    let last = -1;
    for (let ms = 0; ms <= pace.ms + 100; ms += 50) { const p = pace.at(ms); expect(p).toBeGreaterThanOrEqual(last); last = p; }
    expect(last).toBe(0.99);
    expect(pace.ms).toBeLessThanOrEqual(15_000);
  });
  it("draws an empty wallet without trouble", () => {
    const s = story([]);
    expect(s).toMatchObject({ firstDay: null, activeDays: 0, moments: [], sources: [] });
    expect(paceOf(s, 1).at(1e9)).toBe(1);
  });
});

it("writes chain lists the way people do", () => {
  expect(chainsText([])).toBe("");
  expect(chainsText(["Base"])).toBe("Base");
  expect(chainsText(["Base", "Sui", "Solana"])).toBe("Base, Sui and Solana");
  expect(chainsText(["Base", "Sui", "Solana", "Ink"])).toBe("Base, Sui and 2 more");
});

it("gives a wallet the same shape every time, and another wallet another one", () => {
  const take = (s: string) => { const r = seeded(s); return [r(), r(), r()]; };
  expect(take("0xabc")).toEqual(take("0xabc"));
  expect(take("0xabc")).not.toEqual(take("0xabd"));
  for (const v of take("0xabc")) expect(v).toSatisfy((x: number) => x >= 0 && x < 1);
});
