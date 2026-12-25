import { afterEach, describe, expect, it, vi } from "vitest";
import { AiSilent, askAi, lost } from "./copilotAi";
import { act } from "./copilotChat";

const answers = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));
const failure = (p: Promise<unknown>) => p.then(() => { throw new Error("answered"); }, (e: Error) => e);
afterEach(() => vi.unstubAllGlobals());

describe("when the AI doesn't answer", () => {
  it.each([
    [500, { error: "Server misconfigured: ANTHROPIC_API_KEY not set" }], [503, { error: "rate limiting is not configured" }], [400, { error: { message: "credit balance is too low" } }], [502, "<html>Bad Gateway</html>"], [200, {}],
  ])("%s: the visitor never reads the server's own words", async (status, body) => {
    answers(status, body);
    const e = await failure(askAi("mainnet-intent", "hello"));
    expect(e).toBeInstanceOf(AiSilent);
    expect(e.message).toBe("I can't answer questions right now.");
  });
  it("also without a connection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect((await failure(askAi("mainnet-intent", "hello"))).message).toBe("I can't answer questions right now.");
  });
  it("tells about the daily limit", async () => {
    answers(429, { error: "You've used today's free AI questions. Please come back tomorrow." });
    const e = await failure(askAi("mainnet-general", "what is Arc"));
    expect(lost("what is Arc", e).content).toBe("You've used today's free AI questions. Please come back tomorrow. These always work:");
  });
  it("gives the answer when there is one", async () => {
    answers(200, { content: [{ text: "Arc is a network." }] });
    expect(await askAi("mainnet-general", "what is Arc")).toBe("Arc is a network.");
  });
  it.each(["is Galaxy safe?", "Galaxy güvenli mi", "what is the APY of 5 vaults", "should I send 5 USDC to ali.eth", "which vault is best"])("never answers a question with a deposit: %s", (t) => {
    expect(lost(t)).toEqual({ content: "I can't answer questions right now. These always work:", tries: ["Bring 5 USDC from Base to Arc", "Swap 5 USDC to EURC"] });
  });
  it("offers sentences that work, close to what was typed", () => {
    expect(lost("getaway den birine bişey at 5").tries?.[0]).toContain("Gateway");
    expect(lost("5 usdc vault olsun").tries?.[0]).toContain("Galaxy");
    for (const t of ["gateway 5", "galaxy 5", "send 5 x", "5 usdc bla", "hello"]) for (const x of lost(t).tries!) expect(act(x)?.card, x).toBeTruthy();
  });
});
