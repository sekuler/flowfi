// @vitest-environment happy-dom
// Earn from the Gateway balance: the one thing the user signs (only Circle's contracts, shares only for the user, a limit on
// the fee), and that a deposit is never made twice, never lost and never called done before Arc shows the shares.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { concat, encodeAbiParameters, encodeEventTopics, pad, parseAbi, parseAbiParameters, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { bell, FakeWallet, OTHER, REJECTED, button, click, close, h32, hasButton, inputValue, json, open, saved, text, type, wait } from "../test/bridgeHarness";
import { arriveActivity } from "../activity";
import { intoVault } from "../crossChainEarn";
import { GATEWAY_FROM, depositSpec, specHash, type Spec } from "../gatewayEarn";

const EXECUTOR = "0xFa7be2f04F3Ad4ca969260729c6d45B5625984A7", HANDLER = "0x16529813203f77E036576666336554a1210dce4D", MINTER = "0x2222222d7164433c4C09B0b0D809a9b52C04C205", WALLET = "0x77777777Dcc4d5A8B6E418Fd04D8997ef11000eE";
const ARC_USDC = "0x3600000000000000000000000000000000000000", BASE_USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", VAULT = "0x8E357432CC12ff425c36432F312968aEb16112AF";
const EV = parseAbi(["event Executed(bytes4 indexed transport,uint8 version,address indexed handler,address indexed token,uint256 amount,bytes32 nonce)", "event Handled(address indexed token, address indexed target, address indexed spender, uint256 amount)", "event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)"]);
const user = privateKeyToAccount(h32("5")), ME = user.address, b32 = (a: string) => pad(a.toLowerCase() as Hex);
const k = vi.hoisted(() => ({ client: null as null | ((id: number) => object) }));
vi.mock("viem", async (orig) => ({ ...(await orig<typeof import("viem")>()), createPublicClient: ({ chain }: { chain: { id: number } }) => new Proxy({}, { get: (_, p) => (k.client!(chain.id) as Record<PropertyKey, unknown>)[p] }) }));
import GatewayEarnDeposit from "./GatewayEarnDeposit";

type Loose = any;
const logs = (o: { owner?: string; vault?: string; amount?: bigint; shares?: bigint; executed?: boolean } = {}) => {
  const vault = (o.vault ?? VAULT) as Hex, amount = o.amount ?? w.amount;
  return [
    ...(o.executed === false ? [] : [{ address: EXECUTOR, topics: encodeEventTopics({ abi: EV, eventName: "Executed", args: { transport: "0x00000002", handler: HANDLER, token: ARC_USDC } }), data: encodeAbiParameters(parseAbiParameters("uint8,uint256,bytes32"), [1, amount, h32("1")]) }]),
    { address: HANDLER, topics: encodeEventTopics({ abi: EV, eventName: "Handled", args: { token: ARC_USDC, target: vault, spender: vault } }), data: encodeAbiParameters(parseAbiParameters("uint256"), [amount]) },
    { address: vault, topics: encodeEventTopics({ abi: EV, eventName: "Deposit", args: { sender: HANDLER, owner: (o.owner ?? ME) as Hex } }), data: encodeAbiParameters(parseAbiParameters("uint256,uint256"), [amount, o.shares ?? 99n]) },
  ];
};
let w: { bal: Record<number, string>; accepts: boolean; fee: string[]; maxFee: bigint; hash: Hex | null; estimate: number; post: (Loose | Error)[]; status: (Loose | Error)[]; used: boolean; logs: Loose[] | null; amount: bigint; quotes: Spec[]; posted: Loose[]; statusAsked: number };
let wallet: FakeWallet & { typed: Loose[]; sign: Loose }; let mine: (chain: number) => string | undefined; const onDone = vi.fn(), onOpenGateway = vi.fn();
const key = `flowfi-gwearn-${ME.toLowerCase()}`, TX = h32("f");
const big = (s: Loose): Spec => ({ ...s, value: BigInt(s.value) });

beforeEach(() => {
  vi.useFakeTimers(); localStorage.clear(); onDone.mockClear(); onOpenGateway.mockClear(); mine = () => undefined;
  wallet = Object.assign(new FakeWallet(), { typed: [], sign: null }); const plain = wallet.request;
  wallet.request = async (c) => {
    if (c.method !== "eth_signTypedData_v4") return plain(c);
    const t = JSON.parse(c.params![1] as string); expect((c.params![0] as string).toLowerCase()).toBe(ME.toLowerCase()); wallet.typed.push(t);
    if (wallet.sign) return wallet.sign(t);
    const { EIP712Domain: _, ...types } = t.types; return user.signTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: t.message }) as never;
  };
  w = { bal: { 26: "50", 6: "20.5" }, accepts: true, fee: ["0.0411"], maxFee: 41100n, hash: null, estimate: 200, post: [{ transferId: "g-1" }], status: [{ status: "confirmed", transactionHash: TX }], used: false, logs: null, amount: 10_000000n, quotes: [], posted: [], statusAsked: 0 };
  k.client = (id) => ({
    getCode: async () => mine(id),
    call: async (a: { account: string; to: string }) => { expect([id, a.account, a.to]).toEqual([5042, EXECUTOR, HANDLER]); if (!w.accepts) throw new Error("reverted"); return {}; },
    readContract: async (r: Loose) => { expect([id, r.address, r.functionName, r.args[0]]).toEqual([5042, MINTER, "isTransferSpecHashUsed", specHash(w.quotes.at(-1) ?? ({} as never))]); return w.used; },
    getTransactionReceipt: async () => ({ status: "success", logs: w.logs ?? logs() }),
  });
  const next = (q: Loose[]) => { const a = q.length > 1 ? q.shift() : q[0]; if (a instanceof Error) throw a; return a; };
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: { body: string }) => {
    if (u.endsWith("/v1/balances")) { const b = JSON.parse(init!.body); expect(b.token).toBe("USDC"); expect(b.sources.every((s: Loose) => s.depositor === ME)).toBe(true); return json({ balances: Object.entries(w.bal).map(([domain, balance]) => ({ domain: Number(domain), balance })) }); }
    if (u === "https://gateway-api.circle.com/v1/estimate?enableForwarder=true") {
      if (w.estimate !== 200) return json({ success: false, message: "Forwarding service rejected request with status 422", forwardingFailure: { failureReason: "UNESTIMABLE_FORWARD" } }, w.estimate);
      const s = big(JSON.parse(init!.body)[0].spec); w.quotes.push(s);
      return json({ body: [{ burnIntent: { maxBlockHeight: "39611967", maxFee: String(w.maxFee), spec: {} } }], fees: { token: "USDC", total: w.fee[Math.min(w.quotes.length, w.fee.length) - 1], perIntent: [{ transferSpecHash: w.hash ?? specHash(s) }] } });
    }
    if (u === "https://gateway-api.circle.com/v1/transfer?enableForwarder=true") { w.posted.push(JSON.parse(init!.body)); const a = next(w.post); return json(a.body ?? a, a.code ?? 201); }
    if (u === "https://gateway-api.circle.com/v1/transfer/g-1") { w.statusAsked++; return json(next(w.status)); }
    throw new Error(`unexpected ${u}`);
  }));
});
afterEach(async () => { await close(); vi.useRealTimers(); vi.unstubAllGlobals(); });
const screen = (vault = VAULT) => open(GatewayEarnDeposit, { owner: ME, provider: wallet as never, vault: vault as Hex, vaultName: "Test Vault", onDone, onOpenGateway });
const fill = async (v = "10") => { await type(v); await wait(700); };
const go = async (v = "10") => { w.amount = BigInt(Math.round(Number(v) * 1e6)); await screen(); await fill(v); await click(`Deposit ${v} USDC from Gateway`); };
const ok = (v = "10") => expect(text()).toContain(`Deposited ${v} USDC from your Gateway balance into Test Vault.`);
const listed = () => bell(ME);
const record = () => JSON.parse(saved()[key] ?? "null");

describe("the instructions and their id are Circle's", () => {
  const A = "0x000077D4cAd5a94A505CAeA8d5A5c4C4Eff969Da", salt = h32("1");
  it("the same bytes that Circle's mainnet API took and dry-ran for this vault", () => {
    const s = depositSpec(GATEWAY_FROM[0], A, intoVault(A, VAULT), 10_000000n, salt), z = (x: string) => x.padStart(64, "0"), v = VAULT.slice(2).toLowerCase(), a = A.slice(2).toLowerCase();
    expect(s.hookData.toLowerCase()).toBe(`0x636972636c652d67656e657269632d6578656375746f720000000001000001e0${z("1")}${z(a)}${z(HANDLER.slice(2).toLowerCase())}${z("80")}${z("140")}${z(v)}${z(v)}${z("80")}${z("100")}${z("44")}6e553f65${z("0")}${z(a)}${"0".repeat(56)}${z("1")}${z("4")}`);
  });
  it("the id that Circle returned for a known transfer", () => {
    const s: Spec = { ...depositSpec(GATEWAY_FROM[0], A, intoVault(A, VAULT), 10_000000n, salt), destinationRecipient: b32(A), destinationCaller: h32("0"), hookData: "0x" };
    expect(specHash(s)).toBe("0x4ad54dd86176b04d8b8680298990c1a67e53fb98573d5169bc19d0bacf4a1427");
  });
  it("every deposit gets another id", () => { const s = () => specHash(depositSpec(GATEWAY_FROM[0], A, intoVault(A, VAULT), 1n)); expect(s()).not.toBe(s()); });
});

describe("what the user signs", () => {
  it.each([["Arc", 26, ARC_USDC], ["Base", 6, BASE_USDC]])("from the balance on %s: USDC only for Circle's executor, shares only for the user, no transaction", async (name, domain, token) => {
    await screen(); await click(new RegExp(`^${name}`)); await fill(); expect(text()).toContain("0.05 USDC"); expect(text()).toContain("once, no network fee"); await click("Deposit 10 USDC from Gateway");
    expect(wallet.typed).toHaveLength(1); const { domain: d, primaryType, message } = wallet.typed[0]; expect(d).toEqual({ name: "GatewayWallet", version: "1" }); expect(primaryType).toBe("BurnIntent");
    expect({ ...message, spec: undefined }).toEqual({ maxBlockHeight: "39611967", maxFee: "49320", spec: undefined }); // Circle's estimate and 20%
    expect(message.spec).toMatchObject({ version: 1, sourceDomain: domain, destinationDomain: 26, sourceContract: b32(WALLET), destinationContract: b32(MINTER), sourceToken: b32(token), destinationToken: b32(ARC_USDC), sourceDepositor: b32(ME), sourceSigner: b32(ME), destinationRecipient: b32(EXECUTOR), destinationCaller: b32(EXECUTOR), value: "10000000" });
    expect(message.spec.hookData).toBe(w.quotes[0].hookData); expect(message.spec.hookData).toContain(concat([b32(VAULT)]).slice(2)); // Circle priced exactly this
    expect(w.posted).toHaveLength(1); expect(w.posted[0][0].burnIntent).toEqual(message); expect(w.posted[0][0].signature).toMatch(/^0x[0-9a-f]{130}$/);
    ok(); expect(saved()).toEqual({}); expect(onDone).toHaveBeenCalledTimes(1); expect(wallet.sent).toEqual([]); expect(wallet.calls.some((c) => c.method === "wallet_switchEthereumChain")).toBe(false);
    await click("New deposit"); expect(inputValue()).toBe("");
  });
  it("starts with the chain that costs least, and only lists chains with a balance", async () => {
    w.bal = { 0: "500", 6: "20", 3: "0" }; await screen(); expect(button(/^Base/).getAttribute("aria-checked")).toBe("true"); expect(hasButton(/^Ethereum/)).toBe(true); for (const c of [/^Arc/, /^Arbitrum/, /^Avalanche/]) expect(hasButton(c)).toBe(false);
  });
  it("MAX leaves room for the fee and stays short", async () => { w.bal = { 26: "7.239" }; await screen(); await click("MAX"); await wait(700); await wait(700); expect(inputValue()).toBe("7.18"); expect(hasButton(/^Deposit 7.18 USDC/)).toBe(true); });
  it("no balance: says so and leads to Gateway", async () => { w.bal = {}; await screen(); expect(text()).toContain("no USDC in your Gateway balance yet"); await click("Open Gateway"); expect(onOpenGateway).toHaveBeenCalled(); });
});

describe("nothing is signed when", () => {
  const none = () => { expect(wallet.typed).toEqual([]); expect(w.posted).toEqual([]); };
  it("the vault doesn't take it, before or after the quote", async () => {
    w.accepts = false; await screen(); await fill(); expect(hasButton(/^Deposit \d/)).toBe(false); expect(text()).toContain("isn't taking this deposit");
    w.accepts = true; await screen(); await fill(); w.accepts = false; await click(/^Deposit 10/); none(); expect(text()).toContain("Nothing was sent");
  });
  it("Circle's dry run fails", async () => { w.estimate = 400; await screen(); await fill(); expect(hasButton(/^Deposit \d/)).toBe(false); expect(text()).toContain("isn't taking this deposit"); });
  it("Circle priced something else", async () => { w.hash = h32("9"); await screen(); await fill(); expect(hasButton(/^Deposit \d/)).toBe(false); expect(text()).toContain("quoted a different deposit"); });
  it("amount and fee don't fit, on the screen or by the time of signing", async () => {
    w.bal = { 26: "10.02" }; await screen(); await fill(); expect(hasButton(/^Deposit \d/)).toBe(false); expect(text()).toContain("Not enough on Arc");
    w.bal = { 26: "50" }; await screen(); await fill(); w.bal = { 26: "3" }; await click(/^Deposit 10/); none(); expect(text()).toContain("Not enough USDC in your Gateway balance on Arc");
  });
  it("the fee went up a lot since it was shown. A little more is fine", async () => {
    w.fee = ["0.0411", "0.0911"]; await screen(); await fill(); await wait(61_000); await click(/^Deposit 10/); none(); expect(text()).toContain("Circle's fee went up. Nothing was sent."); expect(text()).toContain("0.1 USDC");
    w.quotes = []; w.fee = ["0.0411", "0.0451"]; await screen(); await fill(); await wait(61_000); await click(/^Deposit 10/); expect(wallet.typed).toHaveLength(1); ok();
  });
  it("another tab has an unfinished deposit: its record stays", async () => {
    await screen(); await fill(); localStorage.setItem(key, JSON.stringify({ src: "arc", amount: "1", vault: VAULT, vaultName: "V", hash: h32("a"), at: 1, id: "x" })); const before = saved(); await click(/^Deposit 10/); none(); expect(saved()).toEqual(before); expect(text()).toContain("already have an unfinished deposit");
  });
  it("a contract wallet that isn't on Arc", async () => { mine = (c) => (c === 8453 ? "0x6001" : undefined); await screen(); await click(/^Base/); await fill(); expect(text()).toContain("smart contract on Base"); expect(hasButton(/^Deposit \d/)).toBe(false); });
});

describe("the wallet", () => {
  it("cancelled: back to the form with the amount, nothing sent, nothing listed", async () => { wallet.sign = () => { throw REJECTED; }; await go(); expect(w.posted).toEqual([]); expect(saved()).toEqual({}); expect(listed()).toEqual([]); expect(inputValue()).toBe("10"); expect(hasButton(/^Deposit 10/)).toBe(true); });
  it("signs with another key, or like a contract wallet: never handed to Circle", async () => {
    for (const sign of [async () => privateKeyToAccount(h32("6")).signMessage({ message: "x" }), async () => "0x1234"]) { wallet.sign = sign; await go(); expect(w.posted).toEqual([]); expect(text()).toContain("can't sign for a Gateway balance"); expect(saved()).toEqual({}); }
  });
  it("its connection breaks: nothing was sent", async () => { wallet.sign = () => { throw new Error("socket hang up"); }; await go(); expect(w.posted).toEqual([]); expect(saved()).toEqual({}); });
  it("one tap is one signature, and nothing can be changed meanwhile", async () => {
    let sign: () => void = () => {}; wallet.sign = (t: Loose) => new Promise((r) => { sign = () => { const { EIP712Domain: _, ...types } = t.types; void user.signTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: t.message }).then(r); }; });
    await go(); expect(button(/^Waiting for your signature/).disabled).toBe(true); expect(button(/^Base/).disabled).toBe(true); expect(wallet.typed).toHaveLength(1); sign(); await wait(100); await wait(100); ok(); expect(w.posted).toHaveLength(1);
  });
});

describe("Circle says no", () => {
  it.each([["Insufficient total maxFee: 1 < 2", "Circle's fee changed. Nothing was sent."], ["Insufficient balance for depositor", "Not enough USDC in your Gateway balance on Arc"], ["Invalid burn intent", "Circle didn't take this deposit. Nothing was sent."]])("%s: said plainly, and it can be tried again with a new quote", async (message, says) => {
    w.post = [{ code: 400, body: { success: false, message } }, { transferId: "g-1" }]; await go(); expect(text()).toContain(says); expect(saved()).toEqual({}); expect(listed()).toEqual([]);
    await wait(700); await click(/^Deposit 10/); expect(w.posted).toHaveLength(2); expect(w.posted[0][0].burnIntent.spec.salt).not.toBe(w.posted[1][0].burnIntent.spec.salt); ok();
  });
  it.each(["failed", "expired"])("%s: nothing went into the vault, the money is back in the balance, and a new deposit works", async (status) => {
    w.status = [{ status: "pending" }, { status }]; await go(); await wait(4000); expect(text()).toContain("Nothing went into the vault"); expect(text()).toContain("about 10 minutes after you signed"); expect(saved()).toEqual({}); expect(listed()).toMatchObject([{ stage: "ended" }]); expect(onDone).not.toHaveBeenCalled();
    w.status = [{ status: "finalized", transactionHash: TX }]; await wait(700); await click(/^Deposit 10/); await wait(0); ok();
  });
  it("it reports a failure, but Arc has used it: it is done", async () => { w.used = true; w.status = [{ status: "failed" }]; await go(); ok(); });
});

describe("no clear answer never leads to a second deposit", () => {
  it("the connection breaks while handing it over: the same signed deposit again, not a new one", async () => {
    w.post = [new TypeError("Failed to fetch"), { code: 503, body: {} }, { transferId: "g-1" }]; await go(); expect(record().signed).toBeTruthy(); expect(hasButton(/^Deposit \d/)).toBe(false); await wait(7000);
    expect(w.posted).toHaveLength(3); expect(new Set(w.posted.map((p) => JSON.stringify(p))).size).toBe(1); expect(wallet.typed).toHaveLength(1); ok(); expect(saved()).toEqual({});
  });
  it("Circle had taken it although its answer was lost: seen on Arc", async () => {
    w.post = [new TypeError("Failed to fetch"), { code: 400, body: { message: "Transfer spec already submitted" } }]; await go(); await wait(4000); expect(text()).toContain("hasn't given a clear answer yet"); expect(saved()[key]).toBeTruthy(); w.used = true; await wait(3100); ok(); expect(w.posted.length).toBeGreaterThan(1); expect(wallet.typed).toHaveLength(1);
  });
  it("never confirmed and never used on Arc: handed over for 5 minutes, over after 20", async () => {
    w.post = [new TypeError("Failed to fetch")]; await go(); await wait(5 * 60_000); const n = w.posted.length; await wait(14 * 60_000); expect(w.posted).toHaveLength(n); expect(saved()[key]).toBeTruthy(); await wait(2 * 60_000); expect(text()).toContain("it can't happen any more. Nothing went into the vault."); expect(saved()).toEqual({}); expect(listed()).toMatchObject([{ stage: "ended" }]);
  });
  it("connection errors while Circle delivers are survived", async () => { w.status = [new TypeError("Failed to fetch"), { status: "pending" }, new TypeError("Failed to fetch"), { status: "confirmed", transactionHash: TX }]; await go(); await wait(10_000); ok(); });
  it("the page was closed: it picks the deposit up again, without a new signature", async () => {
    w.status = [{ status: "pending" }]; await go(); expect(record()).toMatchObject({ src: "arc", amount: "10", id: "g-1" }); expect(record().signed).toBeUndefined(); await close();
    w.status = [{ status: "confirmed", transactionHash: TX }]; await screen(); ok(); expect(wallet.typed).toHaveLength(1); expect(w.posted).toHaveLength(1); expect(saved()).toEqual({});
  });
  it("closed before Circle answered: the same signed deposit is handed over again", async () => {
    w.post = [new TypeError("Failed to fetch")]; await go(); const signed = record().signed; await close(); w.post = [{ transferId: "g-1" }]; await screen(); expect(JSON.stringify(w.posted.at(-1))).toBe(signed); expect(wallet.typed).toHaveLength(1); ok();
  });
  it("signed yesterday and never handed over: it isn't sent now, and the next deposit works", async () => {
    w.post = [new TypeError("Failed to fetch")]; await go(); const old = record(); await close(); const n = w.posted.length; vi.setSystemTime(Date.now() + 86400_000); w.post = [{ transferId: "g-1" }]; await screen();
    expect(w.posted).toHaveLength(n); expect(old.signed).toBeTruthy(); expect(text()).toContain("it can't happen any more"); expect(saved()).toEqual({}); await fill("11"); w.amount = 11_000000n; await click(/^Deposit 11/); ok("11"); expect(wallet.typed).toHaveLength(2);
  });
  it("the page is left while the wallet is asked: what was signed is handed over once, and kept", async () => {
    let sign: () => void = () => {}; wallet.sign = (t: Loose) => new Promise((r) => { sign = () => { const { EIP712Domain: _, ...types } = t.types; void user.signTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: t.message }).then(r); }; });
    w.status = [{ status: "pending" }]; await go(); await close(); sign(); await vi.advanceTimersByTimeAsync(5000); expect(w.posted).toHaveLength(1); expect(record()).toMatchObject({ id: "g-1" }); expect(listed()).toMatchObject([{ stage: "sent", follow: { by: "gateway", id: "g-1" } }]);
  });
  it("Circle has no end for it and Arc never used it: over after 20 minutes. Used after all: done", async () => {
    w.status = [{ status: "pending" }]; await go(); await wait(19 * 60_000); expect(saved()[key]).toBeTruthy(); await wait(2 * 60_000); expect(text()).toContain("it can't happen any more"); expect(saved()).toEqual({});
    await fill("12"); await click(/^Deposit 12/); w.used = true; await wait(3100); ok("12");
  });
  it("a record that can't be read doesn't block the next deposit", async () => { localStorage.setItem(key, "{broken"); await go(); ok(); });
  it("neither Circle nor Arc answers for 25 minutes: saved, only checking again is offered", async () => { const real = k.client!; k.client = (id) => ({ ...real(id), readContract: async () => { throw new Error("rpc"); } }); w.status = [{ status: "pending" }]; await go(); await wait(26 * 60_000); expect(hasButton(/^Check again/)).toBe(true); expect(hasButton(/^Deposit \d/)).toBe(false); expect(saved()[key]).toBeTruthy(); w.status = [{ status: "finalized", transactionHash: TX }]; await click("Check again"); ok(); });
});

describe("done means that Arc shows the shares", () => {
  it.each<[string, () => Loose[]]>([["for somebody else", () => logs({ owner: OTHER })], ["of another vault", () => logs({ vault: OTHER })], ["for another amount", () => logs({ amount: 1n })], ["none", () => logs({ shares: 0n })], ["without Circle's executor", () => logs({ executed: false })], ["no events", () => []]])("shares %s: not called done, and the next deposit isn't blocked", async (_n, l) => {
    w.logs = l(); await go(); expect(text()).not.toContain("Deposited 10"); expect(text()).toContain("couldn't see your vault shares"); expect(listed()).toMatchObject([{ stage: "ended" }]); expect(saved()).toEqual({});
  });
  it("Arc's node is behind: waits for the transaction", async () => {
    let n = 0; const real = k.client!; k.client = (id) => ({ ...real(id), getTransactionReceipt: async () => { if (n++ < 2) throw new Error("not found"); return { status: "success", logs: logs() }; } }); await go(); expect(text()).not.toContain("Deposited 10"); await wait(7000); ok();
  });
});

describe("behind the bell", () => {
  it("is followed into its vault, and leads back to where it is shown", async () => {
    w.status = [{ status: "pending" }]; await go(); expect(listed()).toMatchObject([{ kind: "earn", title: "10 USDC", from: "Gateway", to: "Test Vault", stage: "sent", follow: { by: "gateway", id: "g-1" }, open: { tab: "morphomainnet", part: `${VAULT}:gateway` } }]);
    w.status = [{ status: "confirmed", transactionHash: TX }]; await wait(3100); expect(listed()).toMatchObject([{ stage: "arrived", dst: `https://arc.etherscan.io/tx/${TX}` }]);
  });
  it("the bell sees it arrive while the page has stopped asking", async () => { const real = k.client!; k.client = (id) => ({ ...real(id), readContract: async () => { throw new Error("rpc"); } }); w.status = [{ status: "pending" }]; await go(); const id = record().hash; await wait(26 * 60_000); arriveActivity(ME, id); await wait(0); ok(); expect(saved()).toEqual({}); });
});
