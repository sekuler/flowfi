import { describe, expect, it } from "vitest";
import { partOf } from "./swapTokens";

describe("how much of a balance is sold", () => {
  it("all of the USDC leaves 0.05 for the network fee, in a short amount", () => expect(partOf(85_158_321n, 1, "USDC", 6)).toBe(85_100_000n));
  it("all of another token is all of it, cut to a short amount", () => { expect(partOf(12_349_999n, 1, "EURC", 6)).toBe(12_340_000n); expect(partOf(123_456n, 1, "cirBTC", 8)).toBe(123_400n); });
  it("a part is a part of the whole balance", () => { expect(partOf(100_000_000n, 0.5, "USDC", 6)).toBe(50_000_000n); expect(partOf(100_000_000n, 0.999999, "USDC", 6)).toBe(99_950_000n); });
  it("never more than there is, and small rests stay usable", () => {
    expect(partOf(40_000n, 1, "USDC", 6)).toBe(0n); expect(partOf(50_000n, 1, "USDC", 6)).toBe(0n); expect(partOf(0n, 1, "EURC", 6)).toBe(0n);
    expect(partOf(9_000n, 1, "EURC", 6)).toBe(9_000n); expect(partOf(55_000n, 1, "USDC", 6)).toBe(5_000n); expect(partOf(50n, 1, "cirBTC", 8)).toBe(50n);
  });
  it("a token with 18 decimals", () => expect(partOf(1_239_000_000_000_000_000n, 1, "ARGUS", 18)).toBe(1_230_000_000_000_000_000n));
});
