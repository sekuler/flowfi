// @vitest-environment happy-dom
// Gateway: what is handed to Circle's Unified Balance Kit, and that an unclear answer never invites a second transfer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bell, FakeWallet, ME, OTHER, REJECTED, button, click, close, hasButton, inputValue, json, open, saved, text, type, wait } from "../test/bridgeHarness";

const k = vi.hoisted(() => ({ deposits: [] as Record<string, any>[], spends: [] as Record<string, any>[], deposit: null as null | (() => Promise<object>), spend: null as null | (() => Promise<object>), walletBal: 50_000000n }));
vi.mock("viem", async (orig) => ({ ...(await orig<typeof import("viem")>()), createPublicClient: () => ({ readContract: async () => k.walletBal }) }));
vi.mock("../kitAdapter", () => ({ createKitAdapter: async (p: unknown) => ({ wallet: p }) }));
vi.mock("@circle-fin/unified-balance-kit", () => ({ UnifiedBalanceKit: class {
  deposit(p: Record<string, any>) { k.deposits.push(p); return k.deposit!(); }
  spend(p: Record<string, any>) { k.spends.push(p); return k.spend!(); }
  async estimateSpend() { return { fees: [{ token: "USDC", amount: "0.10" }, { token: "ETH", amount: "9" }] }; }
} }));
import GatewayMainnet from "./GatewayMainnet";

const SOL = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const kitError = (type: string, message: string, recoverability = "RETRYABLE") => Object.assign(new Error(message), { type, recoverability, code: 1 });
let w: { gateway: Record<number, string>; status: (object | Error)[] }; let wallet: FakeWallet;
beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); wallet = new FakeWallet(); k.deposits = []; k.spends = [];
  k.deposit = async () => ({}); k.spend = async () => ({ transferId: "t-1" });
  w = { gateway: { 26: "100", 6: "20" }, status: [{ status: "confirmed" }] };
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: { body: string }) => {
    if (u.endsWith("/v1/balances")) { const b = JSON.parse(init!.body); expect(b.sources.every((s: any) => s.depositor === ME)).toBe(true); return json({ balances: Object.entries(w.gateway).map(([domain, balance]) => ({ domain: Number(domain), balance })) }); }
    if (u.includes("/v1/transfer/")) { expect(u).toContain("t-1"); const s = w.status.length > 1 ? w.status.shift()! : w.status[0]; if (s instanceof Error) throw s; return json(s); }
    throw new Error(`unexpected ${u}`);
  }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const screen = () => open(GatewayMainnet, { browserAddress: ME, provider: wallet as never });
const chain = async (n: string) => { await click(new RegExp(`^${n}`)); };
const TO = "#gw-recipient";
const sendTo = async (amount = "10", to: string = OTHER) => { await screen(); await click("Send"); await type(to, TO); await type(amount); await click(/^Send \d/); };

describe("deposit", () => {
  it.each([["USDC", "Arc", "Arc", "0x13b2"], ["EURC", "Base", "Base", "0x2105"], ["cirBTC", "Ethereum", "Ethereum", "0x1"]])("%s on %s: the right token, amount and chain, with an exact approval", async (token, name, kitChain, id) => {
    await screen(); if (token !== "USDC") await click(new RegExp(`^${token}`)); await chain(name); await type("2.5"); await click(`Deposit 2.5 ${token}`);
    expect(k.deposits).toHaveLength(1); expect(k.deposits[0]).toMatchObject({ from: { chain: kitChain }, amount: "2.5", token, allowanceStrategy: "approve" }); expect(k.deposits[0].from.adapter.wallet).toBe(wallet);
    expect(wallet.chain).toBe(id); expect(text()).toContain("Deposit sent."); expect(inputValue()).toBe("");
  });
  it("shows as arrived once Gateway credits it", async () => {
    await screen(); await chain("Arc"); await type("5"); await click("Deposit 5 USDC"); expect(Object.keys(saved())).toEqual([`flowfi-gw-arriving-${ME}`]);
    expect(bell()).toMatchObject([{ title: "5 USDC", from: "Arc", to: "your Gateway balance", stage: "sent", follow: { by: "gateway-in", token: "USDC", domain: 26, want: 104.95 } }]);
    w.gateway[26] = "105"; await wait(3100); expect(text()).toContain("5 USDC is now in your Gateway balance."); expect(saved()).toEqual({}); expect(bell()[0].stage).toBe("arrived");
  });
  it("cancelled: said plainly. No answer: check first", async () => {
    k.deposit = async () => { throw REJECTED; }; await screen(); await type("5"); await click(/^Deposit 5/); expect(text()).toContain("Transaction cancelled.");
    k.deposit = async () => { throw new Error("Failed to fetch"); }; await click(/^Deposit 5/); expect(text()).toContain("couldn't confirm whether your deposit went through");
  });
});

describe("send and withdraw", () => {
  it("sends the typed amount from the picked chain to the typed address, delivered by Circle", async () => {
    await sendTo(); expect(k.spends).toHaveLength(1);
    expect(k.spends[0]).toMatchObject({ amount: "10", token: "USDC", from: { allocations: { amount: "10", chain: "Arc" } }, to: { chain: "Base", recipientAddress: OTHER, useForwarder: true } });
    expect(text()).toContain("10 USDC delivered on Base."); expect(inputValue()).toBe("");
  });
  it("Base to Base: what stays on a chain can be sent to others there", async () => {
    await screen(); await click("Send"); await click(/^Base/); await type(OTHER, TO); await type("10"); await click("Send 10 USDC to Base"); expect(k.spends[0]).toMatchObject({ from: { allocations: { amount: "10", chain: "Base" } }, to: { chain: "Base", recipientAddress: OTHER, useForwarder: true } });
  });
  it("withdraw always goes to the user's own wallet, whatever was typed under Send", async () => {
    await screen(); await click("Send"); await type(OTHER, TO); await click("Withdraw"); await type("10"); await click(/^Withdraw 10/); expect(k.spends[0].to.recipientAddress).toBe(ME);
  });
  it("Solana needs a Solana address", async () => {
    await screen(); await click("Send"); await chain("Solana"); await type("10"); await type(OTHER, TO); expect(hasButton(/^Send \d/)).toBe(false);
    await type(SOL, TO); await click(/^Send 10/); expect(k.spends[0].to).toMatchObject({ chain: "Solana", recipientAddress: SOL });
  });
  it("a bad address, or the whole balance without room for the fee, can't be sent", async () => {
    await screen(); await click("Send"); await type("0x123", TO); await type("10"); expect(hasButton(/^Send \d/)).toBe(false);
    await type(OTHER, TO); await type("100"); expect(hasButton(/^Send \d/)).toBe(false); expect(text()).toContain("Not enough on Arc");
    await click("MAX"); await wait(0); expect(Number(inputValue())).toBeLessThan(99.9); expect(Number(inputValue())).toBeGreaterThan(99.8);
  });
  it("Circle's fee moved: one more signature, never a third", async () => {
    k.spend = async () => { throw new Error("Insufficient total maxFee: 1 < 2"); }; await sendTo(); expect(k.spends).toHaveLength(2); expect(k.spends[1]).toMatchObject({ amount: "10", to: { recipientAddress: OTHER } });
  });
  it("cancelled, no balance or refused by Circle: nothing was sent, the reason is shown", async () => {
    k.spend = async () => { throw REJECTED; }; await sendTo(); expect(text()).toContain("Transaction cancelled.");
    k.spend = async () => { throw kitError("BALANCE", "Insufficient unified balance", "FATAL"); }; await sendTo(); expect(text()).toContain("Insufficient unified balance"); expect(text()).not.toContain("couldn't confirm");
    k.spend = async () => { throw kitError("ONCHAIN", "Forwarder transfer failed: bad recipient", "FATAL"); }; await sendTo(); expect(text()).toContain("Forwarder transfer failed"); expect(text()).not.toContain("couldn't confirm");
  });
});

describe("an unclear answer never invites a second transfer", () => {
  it("a connection error while Circle delivers: keeps checking until it's there", async () => {
    w.status = [{ status: "pending" }, new TypeError("Failed to fetch"), new TypeError("Failed to fetch"), { status: "finalized" }]; await sendTo(); expect(text()).not.toContain("Failed to fetch"); expect(hasButton(/^Send \d/)).toBe(false);
    await wait(10_000); expect(text()).toContain("10 USDC delivered on Base."); expect(k.spends).toHaveLength(1);
  });
  it.each([["Circle's kit gave up waiting for a slow delivery", kitError("NETWORK", "Forwarder polling timed out waiting for transfer completion.")], ["the connection broke after signing", new TypeError("Failed to fetch")]])("%s: the user is told to check first, and the amount is cleared", async (_, e) => {
    k.spend = async () => { throw e; }; await sendTo(); expect(text()).toContain("couldn't confirm whether your transfer went through"); expect(inputValue()).toBe(""); expect(hasButton(/^Send \d/)).toBe(false); expect(k.spends).toHaveLength(1);
  });
  it("five minutes without a result: the same", async () => {
    w.status = [{ status: "pending" }]; await sendTo(); await wait(301_000); expect(text()).toContain("delivery isn't confirmed yet"); expect(inputValue()).toBe("");
  });
  it("while a transfer runs, the other tabs can't start a second one", async () => {
    w.status = [{ status: "pending" }]; await sendTo(); expect(button("Withdraw").disabled).toBe(true); expect(button("Deposit").disabled).toBe(true); expect(hasButton(/^(Send|Withdraw) \d/)).toBe(false);
  });
});
