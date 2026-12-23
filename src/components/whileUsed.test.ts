// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { afterWhileVisible, everyWhileUsed } from "./whileUsed";
import { retryDelay } from "./usePortfolio";

const MIN = 60_000;
let hidden = false;
const show = (v: boolean) => { hidden = !v; document.dispatchEvent(new Event("visibilitychange")); };
const touch = () => window.dispatchEvent(new Event("pointermove"));
beforeEach(() => { vi.useFakeTimers(); hidden = false; Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden }); });
afterEach(() => vi.useRealTimers());

describe("everyWhileUsed", () => {
  it("runs on time while the page is in use", () => {
    const run = vi.fn(), stop = everyWhileUsed(run, 30_000);
    for (let i = 0; i < 8; i++) { vi.advanceTimersByTime(MIN); touch(); }
    expect(run).toHaveBeenCalledTimes(16); stop();
  });
  it("moving the mouse doesn't add extra runs", () => {
    const run = vi.fn(), stop = everyWhileUsed(run, 30_000);
    for (let i = 0; i < 600; i++) { vi.advanceTimersByTime(100); touch(); }
    expect(run.mock.calls.length).toBeLessThanOrEqual(2); stop();
  });
  it("never runs while hidden, and refreshes at once when shown again", () => {
    const run = vi.fn(), stop = everyWhileUsed(run, 30_000);
    show(false); vi.advanceTimersByTime(8 * 60 * MIN); expect(run).not.toHaveBeenCalled();
    show(true); expect(run).toHaveBeenCalledTimes(1); stop();
  });
  it("a short look at another tab doesn't cause an extra run", () => {
    const run = vi.fn(), stop = everyWhileUsed(run, 30_000);
    vi.advanceTimersByTime(10_000); show(false); vi.advanceTimersByTime(5000); show(true); expect(run).not.toHaveBeenCalled(); stop();
  });
  it("slows down when nobody touches the page, and is up to date again on the first touch", () => {
    const run = vi.fn(), stop = everyWhileUsed(run, 30_000);
    vi.advanceTimersByTime(5 * MIN); const before = run.mock.calls.length;
    vi.advanceTimersByTime(60 * MIN); expect(run.mock.calls.length - before).toBeLessThanOrEqual(13);
    vi.advanceTimersByTime(MIN); const idle = run.mock.calls.length; touch(); expect(run.mock.calls.length - idle).toBeLessThanOrEqual(1);
    vi.advanceTimersByTime(MIN); expect(run.mock.calls.length).toBeGreaterThanOrEqual(idle + 2); stop();
  });
  it("stops completely", () => { const run = vi.fn(); everyWhileUsed(run, 30_000)(); vi.advanceTimersByTime(MIN); touch(); show(true); expect(run).not.toHaveBeenCalled(); });
});

describe("afterWhileVisible", () => {
  it("runs once on time", () => { const run = vi.fn(); afterWhileVisible(run, 1000); vi.advanceTimersByTime(5000); show(true); expect(run).toHaveBeenCalledTimes(1); });
  it("waits for the tab to be shown", () => { const run = vi.fn(); afterWhileVisible(run, 1000); show(false); vi.advanceTimersByTime(MIN); expect(run).not.toHaveBeenCalled(); show(true); expect(run).toHaveBeenCalledTimes(1); show(true); expect(run).toHaveBeenCalledTimes(1); });
  it("being shown early doesn't run it early", () => { const run = vi.fn(); afterWhileVisible(run, 1000); show(false); show(true); expect(run).not.toHaveBeenCalled(); vi.advanceTimersByTime(1000); expect(run).toHaveBeenCalledTimes(1); });
  it("can be cancelled", () => { const run = vi.fn(); afterWhileVisible(run, 1000)(); vi.advanceTimersByTime(MIN); show(true); expect(run).not.toHaveBeenCalled(); });
});

it("a number that didn't arrive is asked for less and less often", () => expect([0, 1, 2, 3, 4, 50].map(retryDelay)).toEqual([20_000, 40_000, 80_000, 160_000, 300_000, 300_000]));
