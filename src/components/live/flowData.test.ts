import { describe, expect, it } from "vitest";
import { ago, byChain, chainOf, flowKey, formatUsd, indexAfter, layout, parseDay, parseLive, shortUsd, sizeOf, totalsOf, type Flow } from "./flowData";

const TX = "0x" + "ab".repeat(32);
const flow = (o: Partial<Flow> = {}): Flow => ({ t: 100, out: false, domain: 0, usd: 10, ...o });

describe("chain names", () => {
  it("uses Circle's domain numbers and the Bridge's own chain keys", () => {
    expect([0, 3, 5, 6, 8, 29, 37].map((d) => chainOf(d).name)).toEqual(["Ethereum", "Arbitrum", "Solana", "Base", "Sui", "Injective", "X Layer"]);
    expect(chainOf(6).bridgeKey).toBe("base");
    expect(chainOf(8).bridgeKey).toBe("sui");
    expect(chainOf(5).bridgeKey).toBeUndefined(); // the Bridge has no Solana prefill
  });
  it("never invents a name for an unknown chain", () => expect(chainOf(77)).toEqual({ domain: 77, name: "Chain 77" }));
});

describe("reading /api/flows", () => {
  it("reads the 24-hour answer, sorts it and drops broken rows", () => {
    const d = parseDay({ ready: true, from: 0, to: 86400, events: [[200, 6, 5, 1], [100, 0, 25000, 0, TX], [1, 2], null, [5, 0, -1, 0], [5, 1.5, 3, 0], ["x", 0, 3, 0]] });
    expect(d?.events).toEqual([{ t: 100, domain: 0, usd: 25000, out: false, tx: TX }, { t: 200, domain: 6, usd: 5, out: true }]);
  });
  it("treats 'still collecting' and nonsense as no data", () => {
    for (const b of [{ ready: false }, null, {}, { ready: true, from: 5, to: 5, events: [] }, "x"]) expect(parseDay(b)).toBeNull();
    expect(parseLive({ at: "now", events: [] })).toBeNull();
  });
  it("drops a transaction hash that isn't one, so it can't end up in a link", () => {
    const l = parseLive({ at: 5, events: [{ t: 1, d: 0, usd: 3, out: false, tx: "javascript:alert(1)" }] });
    expect(l?.events).toEqual([{ t: 1, domain: 0, usd: 3, out: false }]);
  });
  it("tells two transfers in one transaction apart", () => {
    expect(flowKey(flow({ tx: TX, usd: 1 }))).not.toBe(flowKey(flow({ tx: TX, usd: 2 })));
    expect(flowKey(flow({ tx: TX, out: true }))).not.toBe(flowKey(flow({ tx: TX })));
  });
});

describe("totals", () => {
  const events = [flow({ usd: 100 }), flow({ domain: 6, usd: 300 }), flow({ domain: 6, usd: 50, out: true })];
  it("keeps arrivals and departures apart", () => expect(totalsOf(events)).toEqual({ arrived: 400, left: 50, arrivals: 2, departures: 1 }));
  it("orders chains by what they sent to Arc", () => expect(byChain(events).map((c) => [c.chain.name, c.arrived, c.left])).toEqual([["Base", 300, 50], ["Ethereum", 100, 0]]));
});

describe("replay position", () => {
  it("plays every transfer exactly once, whatever the frame length", () => {
    const events = [1, 2, 2, 2, 5, 9, 9].map((t) => flow({ t }));
    let t = 0, played = 0;
    for (const step of [1, 0.4, 0.6, 3, 0, 5]) {
      const next = t + step;
      played += indexAfter(events, next) - indexAfter(events, t);
      t = next;
    }
    expect(played).toBe(events.length);
  });
  it("handles the ends", () => { expect(indexAfter([], 5)).toBe(0); expect(indexAfter([flow({ t: 5 })], 5)).toBe(1); expect(indexAfter([flow({ t: 5 })], 4)).toBe(0); });
});

describe("layout", () => {
  it.each([1, 2, 7, 11, 18])("keeps %i chains inside the map and apart", (n) => {
    const { spots } = layout(n, 1000, 600, 60);
    expect(spots).toHaveLength(n);
    for (const s of spots) { expect(s.x).toBeGreaterThanOrEqual(59.9); expect(s.x).toBeLessThanOrEqual(940.1); expect(s.y).toBeGreaterThanOrEqual(59.9); expect(s.y).toBeLessThanOrEqual(540.1); }
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) expect(Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y)).toBeGreaterThan(50);
  });
  it("survives a map with no size yet", () => expect(layout(3, 0, 0, 60).spots.every((s) => Number.isFinite(s.x + s.y))).toBe(true));
});

describe("numbers on screen", () => {
  it("formats money", () => {
    expect([0.4, 1, 1234.6, 52102027].map(formatUsd)).toEqual(["<$1", "$1", "$1,235", "$52,102,027"]);
    expect([950, 2664, 836024, 999600, 21359348].map(shortUsd)).toEqual(["$950", "$2.7K", "$836K", "$1M", "$21.4M"]);
  });
  it("grows the light with the amount", () => {
    const sizes = [0.01, 10, 1000, 100000, 1e6].map(sizeOf);
    expect([...sizes].sort((a, b) => a - b)).toEqual(sizes);
    expect(sizeOf(1e12)).toBe(sizeOf(1e6));
  });
  it("says how long ago", () => expect([-3, 42, 125, 7300].map(ago)).toEqual(["0s ago", "42s ago", "2m ago", "2h ago"]));
});
