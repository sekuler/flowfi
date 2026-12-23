import { describe, expect, it } from "vitest";
import { chartRange } from "./Sparkline";

const heights = (points: number[]) => { const { min, span } = chartRange(points); return points.map((v) => (v - min) / span); };

describe("net worth chart", () => {
  it("a few cents on a stable wallet stay a nearly flat line in the middle", () => {
    for (const y of heights([124, 124, 124.002, 123.98])) { expect(y).toBeGreaterThan(0.45); expect(y).toBeLessThan(0.55); }
  });
  it("a real change uses the full height", () => expect(heights([100, 150, 200])).toEqual([0, 0.5, 1]));
  it("equal values, zeros and debt never divide by zero", () => {
    for (const y of [...heights([5, 5]), ...heights([0, 0])]) expect(y).toBeCloseTo(0.5);
    expect(heights([-10, -20])).toEqual([1, 0]);
  });
});
