// @vitest-environment happy-dom
// USDC from Sui: the transaction the Sui wallet is asked to sign, the last step on Arc, and that a transfer is never
// sent twice or lost.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, parseAbi, type Hex } from "viem";
import { bell, ATTESTATION, FakeWallet, ME, MESSAGE, NONCE, OTHER, REJECTED, click, close, hasButton, inputValue, json, open, saved, text, type, wait } from "../test/bridgeHarness";

const TRANSMITTER = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64", SUI_ME = `0x${"5".repeat(64)}`;
const USDC = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const PKG = "0xeb14978abfe93a37c5d5bf86a0623b923553a5f0e794daac7724f1e2fdbfb830", HANDLER = "0x185ed207c4d64fc594882ab927f9f3c6ff957aad03df8a731ba64378faeeb2bf";
const k = vi.hoisted(() => ({ sui: {} as Record<string, any>, client: null as null | (() => object), wallets: [] as object[], sign: null as null | (() => Promise<{ digest: string }>), signed: [] as any[], built: null as any }));
vi.mock("viem", async (orig) => ({ ...(await orig<typeof import("viem")>()), createPublicClient: () => new Proxy({}, { get: (_, p) => (k.client!() as Record<PropertyKey, unknown>)[p] }) }));
vi.mock("@mysten/sui/grpc", () => ({ SuiGrpcClient: class { constructor() { return new Proxy({}, { get: (_, p) => k.sui[p as string] }); } } }));
vi.mock("@mysten/sui/transactions", async (orig) => {
  const m = await orig<typeof import("@mysten/sui/transactions")>();
  // The real transaction, without the network lookups Sui does while building it.
  return { ...m, Transaction: class extends m.Transaction { async build() { if (k.sui.dryRunFails) throw new Error("Dry run failed"); k.built = this; return new Uint8Array(); } static from() { return k.built; } } };
});
vi.mock("@mysten/wallet-standard", () => ({ SUI_MAINNET_CHAIN: "sui:mainnet", getWallets: () => ({ get: () => k.wallets, on: () => () => {} }), signAndExecuteTransaction: (_: object, p: object) => { k.signed.push(p); return k.sign!(); } }));
import SuiCctpBridge from "./SuiCctpBridge";

let w: { message: object | null; used: bigint[]; arcGas: bigint; receipt: string; fee: unknown; told: any[] };
let wallet: FakeWallet;
const DIGEST = "5uiDigest";
const coin = (n: string, balance: string) => ({ objectId: `0x${n.repeat(64)}`, version: "1", digest: "11111111111111111111111111111111", balance });
const pend = (address: string = ME) => localStorage.setItem(`flowfi-sui-pending-${address}`, JSON.stringify({ digest: DIGEST, address, amount: "25" }));
const attested = { message: MESSAGE, attestation: ATTESTATION };

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); wallet = new FakeWallet(); k.signed = []; k.built = null;
  w = { message: attested, used: [0n, 1n], arcGas: 10n ** 18n, receipt: "success", fee: null, told: [] }; // fee null: no delivery quote
  const acc = { address: SUI_ME, chains: ["sui:mainnet"] };
  k.wallets = [{ name: "Slush", icon: "", chains: ["sui:mainnet"], accounts: [], features: { "standard:connect": { connect: async () => ({ accounts: [acc] }) }, "sui:signAndExecuteTransaction": {} } }];
  k.sign = async () => ({ digest: DIGEST });
  k.sui = {
    getBalance: async ({ coinType }: { coinType: string }) => ({ balance: { balance: coinType === USDC ? "100000000" : "1000000000" } }),
    listCoins: async ({ coinType }: { coinType: string }) => ({ objects: coinType === USDC ? [coin("a", "60000000"), coin("b", "40000000")] : [coin("c", "1000000000")], hasNextPage: false, cursor: null }),
    waitForTransaction: async () => ({ $kind: "Transaction" }),
  };
  k.client = () => ({
    getBalance: async () => w.arcGas, getGasPrice: async () => 10n ** 10n,
    readContract: async ({ args }: { args: string[] }) => { expect(args[0]).toBe(`0x${NONCE}`); return w.used.length > 1 ? w.used.shift() : w.used[0] ?? 0n; },
    waitForTransactionReceipt: async ({ hash }: { hash: Hex }) => ({ status: w.receipt, transactionHash: hash }),
  });
  vi.stubGlobal("fetch", vi.fn(async (u: string, o?: { body?: string }) => {
    if (u === "/api/stats") { w.told.push(JSON.parse(o!.body!)); return json({ status: "recorded" }); }
    if (u.includes("/fees/")) { expect(u).toBe("https://iris-api.circle.com/v2/burn/USDC/fees/8/26?forward=true"); return json(w.fee ?? {}, w.fee ? 200 : 500); }
    expect(u).toContain(`/v2/messages/8?transactionHash=${DIGEST}`); return w.message ? json({ messages: [w.message] }) : json({}, 404); }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const screen = async (address: string = ME) => { await open(SuiCctpBridge, { address, provider: wallet as never }); if (!localStorage.getItem("flowfi-sui-wallet")) { await click(/^Connect Sui wallet/); await click("Slush"); } };
const send = async (amount = "12.5") => { await screen(); await type(amount); await click("Send USDC to Arc"); };
const records = () => Object.keys(saved()).filter((x) => x.includes("pending"));

describe("sending", () => {
  it("the Sui wallet signs a burn of the exact amount that only the user's own Arc wallet can receive", async () => {
    await send();
    expect(k.signed).toHaveLength(1); expect(k.signed[0]).toMatchObject({ chain: "sui:mainnet", account: { address: SUI_ME } });
    const d = k.signed[0].transaction.getData(); expect(d.sender).toBe(SUI_ME);
    const pure = (a: { Input: number }) => [...Buffer.from(d.inputs[a.Input].Pure.bytes, "base64")];
    const split = d.commands.find((c: any) => c.SplitCoins).SplitCoins; expect(split.amounts).toHaveLength(1);
    expect(Buffer.from(pure(split.amounts[0])).readBigUInt64LE()).toBe(12_500000n);
    const calls = d.commands.flatMap((c: any) => c.MoveCall ?? []); expect(calls.map((c: any) => `${c.package}::${c.module}::${c.function}`)).toEqual([`${PKG}::deposit_for_burn::deposit_for_burn`, `${HANDLER}::handler::burn`, `${PKG}::deposit_for_burn::complete_burn`]);
    const a = calls[0].arguments; expect(calls[0].typeArguments).toEqual([USDC]); expect(Buffer.from(pure(a[1])).readUInt32LE()).toBe(26);
    expect(Buffer.from(pure(a[2])).toString("hex")).toBe("0".repeat(24) + ME.slice(2)); expect(pure(a[3]).every((b) => b === 0)).toBe(true); expect(pure(a[4]).every((b) => b === 0)).toBe(true); expect(Buffer.from(pure(a[5])).readUInt32LE()).toBe(2000);
  });
  it("then the user's own wallet receives on Arc with exactly Circle's message", async () => {
    await send(); expect(wallet.sent).toHaveLength(1); const [tx] = wallet.sent; expect(tx.chain.toLowerCase()).toBe("0x13b2"); expect(tx.to).toBe(TRANSMITTER);
    expect(decodeFunctionData({ abi: parseAbi(["function receiveMessage(bytes,bytes) returns (bool)"]), data: tx.data }).args).toEqual([MESSAGE, ATTESTATION]);
    expect(text()).toContain("Your USDC is now on Arc."); expect(records()).toEqual([]);
  });
  it("a dry run that fails never reaches the wallet", async () => { k.sui.dryRunFails = true; await send(); expect(k.signed).toEqual([]); expect(records()).toEqual([]); });
  it("more than the balance, or no gas on Sui or Arc, can't be sent", async () => {
    await screen(); await type("100.5"); expect(hasButton(/^Send/)).toBe(false);
    w.arcGas = 1n; await screen(); await type("5"); expect(hasButton(/^Send/)).toBe(false); expect(text()).toContain("Add a little USDC on Arc for gas");
  });
  it("failed on Sui: nothing was sent, nothing to resume", async () => {
    k.sui.waitForTransaction = async () => ({ $kind: "FailedTransaction" }); await send(); expect(text()).toContain("Nothing was sent."); expect(records()).toEqual([]); expect(wallet.sent).toEqual([]);
  });
  it("cancelled in the Sui wallet: trying again is fine", async () => { k.sign = async () => { throw REJECTED; }; await send(); expect(text()).toContain("You cancelled"); expect(hasButton(/^Try again/)).toBe(true); expect(records()).toEqual([]); });
  it("no answer from the Sui wallet: the user checks it first", async () => {
    k.sign = async () => { throw new Error("socket hang up"); }; await send(); expect(text()).toContain("couldn't confirm whether your transfer went through"); expect(hasButton(/^I checked my wallet/)).toBe(true); expect(hasButton(/^Try again/)).toBe(false);
  });
});

describe("Circle delivers on Arc", () => {
  const QUOTE = [{ finalityThreshold: 1000, minimumFee: 0, forwardFee: { low: 17219, med: 17219, high: 17532 } }, { finalityThreshold: 2000, minimumFee: 0, forwardFee: { low: 17219, med: 17219, high: 17532 } }];
  const ARC_TX = `0x${"f".repeat(64)}`, delivered = { ...attested, forwardState: "COMPLETE", forwardTxHash: ARC_TX };
  const burn = () => { const d = k.signed[0].transaction.getData(), c = d.commands.flatMap((x: any) => x.MoveCall ?? [])[0]; return c.arguments.map((a: any) => (a.Input === undefined || !d.inputs[a.Input].Pure ? null : Buffer.from(d.inputs[a.Input].Pure.bytes, "base64"))); };
  beforeEach(() => { w.fee = QUOTE; w.message = delivered; w.arcGas = 0n; });

  it("a wallet with nothing on Arc: one signature on Sui, and the USDC arrives", async () => {
    await screen(); await type("12.5"); expect(text()).toContain("Not needed"); expect(text()).toContain("1 on Sui"); expect(text()).not.toContain("1 on Sui, 1 on Arc"); expect(text()).toContain("12.48 USDC"); await click("Send USDC to Arc");
    expect(k.signed).toHaveLength(1); expect(wallet.sent).toEqual([]);
    const a = burn(); expect(a[2]!.toString("hex")).toBe("0".repeat(24) + ME.slice(2)); expect(a[3]!.every((b: number) => b === 0)).toBe(true);
    expect(BigInt(`0x${Buffer.from(a[4]!).reverse().toString("hex")}`)).toBe(17532n); expect(a[5]!.readUInt32LE()).toBe(2000);
    expect(a[6]!.toString("hex")).toBe(`20${Buffer.from("cctp-forward").toString("hex")}${"0".repeat(40)}`); // 32 bytes
    await wait(6000); expect(text()).toContain("Your USDC is now on Arc."); expect(records()).toEqual([]); expect(bell()[0]).toMatchObject({ stage: "arrived", dst: `https://arc.etherscan.io/tx/${ARC_TX}` });
  });
  it("the volume counter hears of it before the Sui wallet is asked, and again with Circle's transaction", async () => {
    k.sign = async () => { expect(w.told).toEqual([{ fingerprint: expect.stringMatching(/^0x[0-9a-f]{64}$/) }]); return { digest: DIGEST }; };
    await send(); await wait(15_000); expect(w.told[1]).toMatchObject({ hash: ARC_TX, chainId: 5042, from: ME, feature: "native-sui" });
  });
  it("the quote is gone when sending: nothing is signed, and the next try says that Arc gas is needed", async () => {
    await screen(); await type("5"); w.fee = null; await click("Send USDC to Arc"); expect(k.signed).toEqual([]); expect(text()).toContain("nothing was sent");
    await click("Try again"); expect(text()).toContain("Add a little USDC on Arc for gas");
  });
  it("a protocol fee the quote doesn't cover, or an amount below the fee: not sent", async () => {
    await screen(); await type("0.01"); expect(text()).toContain("Amount is too small"); expect(hasButton(/^Send/)).toBe(false);
    w.fee = QUOTE.map((q) => ({ ...q, minimumFee: 1 })); await type("5"); await click("Send USDC to Arc"); expect(k.signed).toEqual([]);
  });
  it("Circle is late: saved without a call to sign, Resume finds the delivery", async () => {
    w.message = attested; w.used = [0n]; await send(); await wait(200_000); expect(text()).toContain("Circle hasn't delivered on Arc yet"); expect(wallet.sent).toEqual([]); expect(records()).toHaveLength(1); expect(bell()[0].follow).toEqual({ by: "circle", domain: 8, tx: DIGEST });
    w.message = delivered; w.used = [1n]; await click("Resume"); expect(text()).toContain("now on Arc"); expect(wallet.sent).toEqual([]);
  });
  it("Circle can't deliver: after a reload Resume lets the user receive, once there is gas on Arc", async () => {
    localStorage.setItem(`flowfi-sui-pending-${ME}`, JSON.stringify({ digest: DIGEST, address: ME, amount: "25", forwarded: true }));
    w.message = { ...attested, forwardState: "FAILED" }; w.used = [0n]; await screen(); await click("Resume"); expect(wallet.sent).toEqual([]); expect(records()).toHaveLength(1); expect(text()).toContain("Your USDC is safe");
    w.arcGas = 10n ** 18n; w.used = [0n, 1n]; await click("Resume"); expect(wallet.sent).toHaveLength(1); expect(wallet.sent[0].to).toBe(TRANSMITTER); expect(text()).toContain("now on Arc");
  });
});

describe("finishing a transfer", () => {
  it("cancelled on Arc after leaving Sui: saved, and only Resume is offered", async () => {
    wallet.answers = [REJECTED]; await send(); expect(records()).toHaveLength(1); expect(bell()).toMatchObject([{ title: "12.5 USDC", from: "Sui", to: "Arc", follow: { by: "circle", domain: 8, tx: DIGEST, sign: true } }]); expect(hasButton(/^Resume/)).toBe(true); expect(hasButton(/^(Send|Try)/)).toBe(false);
    w.used = [0n, 1n]; await click("Resume"); expect(text()).toContain("now on Arc"); expect(records()).toEqual([]); expect(k.signed).toHaveLength(1); expect(bell()[0].stage).toBe("arrived");
  });
  it("already received: no second transaction", async () => { pend(); w.used = [1n]; await screen(); await click("Resume"); expect(wallet.sent).toEqual([]); expect(records()).toEqual([]); });
  it("the wallet's transaction went through but the message is still open (cancelled there): the record is kept", async () => {
    pend(); w.used = [0n]; await screen(); await click("Resume"); expect(wallet.sent).toHaveLength(1); expect(records()).toHaveLength(1); expect(hasButton(/^Resume/)).toBe(true); expect(text()).not.toContain("now on Arc");
  });
  it("Circle isn't ready: the record is kept", async () => { pend(); w.message = null; await screen(); await click("Resume"); await wait(61_000); expect(text()).toContain("still confirming"); expect(records()).toHaveLength(1); });
});

describe("one transfer at a time, one record per wallet", () => {
  it("another wallet's unfinished transfer isn't shown, and survives a transfer from this one", async () => {
    wallet.answers = [REJECTED]; await open(SuiCctpBridge, { address: OTHER, provider: wallet as never }); await click(/^Connect Sui wallet/); await click("Slush"); await type("7"); await click("Send USDC to Arc"); expect(hasButton(/^Resume/)).toBe(true);
    w.used = [0n, 1n]; await screen(ME); expect(hasButton(/^Resume/)).toBe(false); await type("5"); await click("Send USDC to Arc"); expect(text()).toContain("now on Arc");
    await screen(OTHER); expect(hasButton(/^Resume/)).toBe(true); expect(inputValue()).toBe("7");
  });
  it("another tab has an unfinished transfer: nothing is sent and its record stays", async () => {
    await screen(); await type("5"); pend(); await click("Send USDC to Arc"); expect(k.signed).toEqual([]); expect(text()).toContain("already have an unfinished transfer"); expect(records()).toHaveLength(1);
  });
  it("a record saved by the older version still opens", async () => {
    localStorage.setItem("flowfi-sui-pending", JSON.stringify({ digest: DIGEST, address: ME, amount: "25" })); w.used = [1n]; await screen(); await click("Resume"); expect(text()).toContain("now on Arc"); expect(records()).toEqual([]);
  });
});
