// /v1/bridge safety tests: the real server.mjs with fake chains and a fake Circle API (mock-bridge.mjs). Run with: npm test
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { decodeFunctionData, encodeFunctionData, parseAbiItem } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { harness } from "./harness.mjs";
import { refuse, CHAINS as SCRIPT_CHAINS, TOKENS } from "../../skills/flowfi/scripts/flowfi.mjs";
import { TOKEN_MESSENGER, TRANSFER_SERVICE, MESSAGE_TRANSMITTER, ASSETS, CHAINS } from "../bridge.mjs";

const h = harness(18403), { get, sign, calls } = h;
const SOMEONE = "0x8F10B468b06c6FD214B65F87778827F7D113f996", CIRCLE_PROXY = "0x60806040527f360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc54600090819081906001600160a01b0316368280378136915af43d82803e15604b573d90f35b3d90fdfea2646970667358221220650cc30e881978f05f788b6d2cfdb625c944d94a994887b12c56720fcef320a664736f6c63430008180033";
const set = (bridge = {}, o = {}) => h.set({ bridge, rate: "10700000", ...o });
const ask = async (params, o = {}) => {
  const account = o.account || privateKeyToAccount(generatePrivateKey());
  const url = `/v1/bridge?${new URLSearchParams({ token: "USDC", from: "base", to: "arc", amount: "100", taker: o.taker || account.address, ...params })}`;
  return { account, ...(await get(url, await sign({ account }))) };
};
const unpaid = () => assert.equal(calls("settle").length, 0);
const encode = (tx) => { const abi = [parseAbiItem(`function ${tx.function} payable`)]; return encodeFunctionData({ abi, functionName: abi[0].name, args: tx.args }); };
const BURN = parseAbiItem("function depositForBurnWithHook(uint256,uint32,bytes32,address,bytes32,uint256,uint32,bytes)");
const TRANSFER = parseAbiItem("function crossChainTransfer(bytes32,uint256,uint32,bytes,bytes32,uint32,(bytes,address),bool,bytes) payable");
before(async () => { set(); await h.start(); }); beforeEach(() => { set(); h.clearCalls(); }); after(() => h.stop());

// ---------- what is returned ----------
test("USDC in: burn on Circle's contract, to the wallet itself, exact approval, fee capped", async () => {
  const r = await ask({}); assert.equal(r.status, 200, JSON.stringify(r.body)); const [approve, transfer] = r.body.steps;
  assert.equal(transfer.tx.to, TOKEN_MESSENGER); assert.equal(transfer.tx.chainId, 8453); assert.equal(approve.amount, "100000000");
  const { args } = decodeFunctionData({ abi: [BURN], data: transfer.tx.data });
  assert.equal(args[0], 100000000n); assert.equal(args[1], 26); assert.equal(`0x${args[2].slice(26)}`, r.account.address.toLowerCase()); assert.equal(args[3], ASSETS.USDC.on.base);
  assert.equal(args[5], 25250n); // 0.325 bps of 100 USDC, plus the delivery fee and 10%
  assert.equal(r.body.receiveAtLeast, "99.97475");
});
for (const [token, from, to, chainId] of [["USDC", "arc", "base", 5042], ["EURC", "arc", "ethereum", 5042], ["EURC", "base", "arc", 8453], ["cirBTC", "ethereum", "arc", 1], ["cirBTC", "arc", "ethereum", 5042], ["USDC", "arbitrum", "arc", 42161]])
  test(`${token} ${from} to ${to}: only Circle's contracts, both call forms equal, from the wallet`, async () => {
    const r = await ask({ token, from, to, amount: token === "cirBTC" ? "0.01" : "100" }); assert.equal(r.status, 200, JSON.stringify(r.body));
    for (const s of r.body.steps) { assert.equal(encode(s.tx), s.tx.data); assert.equal(s.tx.from, r.account.address); assert.equal(s.tx.chainId, chainId); }
    const t = r.body.steps.at(-1).tx; assert.equal(t.to, token === "USDC" ? TOKEN_MESSENGER : TRANSFER_SERVICE);
    if (token !== "USDC") { const { args } = decodeFunctionData({ abi: [TRANSFER], data: t.data }); assert.equal(args[3], r.account.address.toLowerCase()); assert.equal(args[6][1], r.account.address); assert.equal(args[7], false); }
    for (const c of r.body.circleCli) assert.match(c, new RegExp(`^circle wallet execute( '[A-Za-z0-9(),.\\[\\]"_-]*')+ --contract 0x[0-9a-fA-F]{40} --address ${r.account.address} --chain (ARC|BASE|ETH|ARB)( --amount [0-9.]+)?$`));
  });
test("the agent's script accepts the real answer and refuses a tampered one", async () => {
  for (const [token, from, to] of [["USDC", "arc", "base"], ["USDC", "arbitrum", "arc"], ["EURC", "base", "arc"], ["cirBTC", "arc", "ethereum"]]) {
    const { account, body } = await ask({ token, from, to, amount: "0.5" }), input = { token, from, to, amount: "0.5" }, check = (c, i = input) => refuse("bridge", c, i, account.address);
    assert.equal(check(body), null, `${token} ${from} ${to}`);
    const last = (f) => (c) => f(c.steps.at(-1).tx), usdc = token === "USDC", r = usdc ? 2 : 3;
    for (const f of [(c) => (c.wallet = SOMEONE), (c) => (c.steps = []), last((t) => (t.to = SOMEONE)), last((t) => (t.from = SOMEONE)), last((t) => (t.chainId = 1337)), last((t) => (t.args[r] = usdc ? `0x${"0".repeat(24)}${SOMEONE.slice(2)}` : SOMEONE)), last((t) => (t.args[r - 1] = "7")), last((t) => (t.args[r - 2] = "99999999999")), last((t) => (t.value = "123456789")), (c) => (c.receiveAtLeast = "0.4999999"),
      (c) => (c.steps[0].tx.args[1] = "99999999999999"), (c) => (c.steps[0].tx.args[0] = SOMEONE), (c) => (c.steps[0].tx.to = SOMEONE), (c) => (c.steps[0].tx.function = "transfer(address,uint256)"), ...(usdc ? [last((t) => (t.args[5] = "400000")), last((t) => (t.args[3] = SOMEONE)), last((t) => (t.args[7] = "0x1234")), last((t) => (t.args[6] = "0")), last((t) => (t.args[5] = String(BigInt(t.args[5]) - 1n))), (c) => (c.fee.amount = "0.000001"), (c) => (c.fee.token = "EURC")] : [last((t) => (t.args[6][1] = SOMEONE)), last((t) => (t.args[0] = `0x${"11".repeat(32)}`)), (c) => (c.fee.amount = "9"), (c) => (c.fee.token = "DAI"), last((t) => (t.args[5] = "0")), last((t) => (t.args[7] = true)), last((t) => (t.args[8] = "0x12"))])]) {
      const c = structuredClone(body); f(c); assert.ok(check(c), `${token} ${from}: ${f}`);
    }
    assert.ok(check(body, { ...input, amount: "0.6" })); assert.ok(check(body, { ...input, from: to, to: from }));
  }
});
test("the agent's script knows the same networks, coins and contracts as the API", () => {
  for (const [k, c] of Object.entries(CHAINS)) assert.deepEqual([c.name, c.id, String(c.domain), c.cli, c.gas], [SCRIPT_CHAINS[k].name, SCRIPT_CHAINS[k].id, SCRIPT_CHAINS[k].domain, SCRIPT_CHAINS[k].cli, SCRIPT_CHAINS[k].gas]);
  for (const a of Object.values(ASSETS)) { const t = TOKENS[a.symbol]; assert.deepEqual([t.decimals, t.on, t.id, t.manager], [a.decimals, a.on, a.id, a.manager], a.symbol); }
});
test("the two-step answers point at the next request", async () => {
  const r = await ask({ swapTo: "EURC" }); assert.match(r.body.next.request, /^\/v1\/swap\?from=USDC&to=EURC&amount=99\.97475&taker=0x/);
  h.set({}); const account = privateKeyToAccount(generatePrivateKey()), s = await get(`/v1/swap?from=EURC&to=USDC&amount=100&taker=${account.address}&bridgeTo=base&maxImpactBps=3000`, await sign({ account }));
  assert.equal(s.status, 200, JSON.stringify(s.body)); assert.match(s.body.next.request, /^\/v1\/bridge\?token=USDC&from=arc&to=base&amount=92\.535&taker=0x/);
});

// ---------- funds must stay reachable ----------
test("a smart wallet that doesn't exist on the other chain is stopped, not charged", async () => {
  set({ code: { base: "0x6005" } }); const r = await ask({}); assert.equal(r.status, 400); assert.match(r.body.error, /doesn't exist on Arc/); unpaid();
});
test("two Safes at one address pass only with the same owners", async () => {
  const code = { base: "0x6005", arc: "0x6005" };
  set({ code, owners: { base: [SOMEONE], arc: [ASSETS.EURC.manager] } }); const r = await ask({}); assert.equal(r.status, 400); assert.match(r.body.error, /different owners/); unpaid();
  set({ code }); assert.equal((await ask({})).status, 400);
  set({ code, owners: { base: [SOMEONE], arc: [SOMEONE] } }); assert.equal((await ask({})).status, 200);
  set({ code: { base: "0x6005", arc: "0x6006" }, owners: { base: [SOMEONE], arc: [SOMEONE] } }); assert.equal((await ask({})).status, 400);
});
test("a contract waiting at a normal wallet's address on the other chain is stopped", async () => { set({ code: { arc: "0x6005" } }); const r = await ask({}); assert.equal(r.status, 400); assert.match(r.body.error, /contract on Arc but not on Base/); unpaid(); });
test("Circle's high fee tier is used when it is above the middle one plus 10%", async () => { set({ feeHigh: 30000 }); assert.equal((await ask({})).body.receiveAtLeast, "99.96675"); });
test("a wallet with an EIP-7702 delegation is a normal wallet", async () => { set({ code: { base: `0xef0100${"11".repeat(20)}` } }); assert.equal((await ask({})).status, 200); });
test("a Circle agent wallet can receive where it isn't opened yet; a look-alike can't", async () => {
  set({ code: { base: CIRCLE_PROXY } }); assert.equal((await ask({})).status, 200); // same address on every chain, proven by replaying the factory
  set({ code: { base: CIRCLE_PROXY }, impl: SOMEONE }); assert.equal((await ask({})).status, 400);
  set({ code: { base: `${CIRCLE_PROXY}00` } }); assert.equal((await ask({})).status, 400);
});
test("a Circle agent wallet can send from a chain where it has never sent before, without ETH", async () => {
  const native = { base: "0" };
  set({ code: { arc: CIRCLE_PROXY }, native }); assert.equal((await ask({})).status, 200); // seen live Dec 22, 2026: funds on Base, wallet open only on Arc
  set({ code: { arc: CIRCLE_PROXY }, impl: SOMEONE, native }); assert.equal((await ask({})).status, 400);
  set({ code: { ethereum: CIRCLE_PROXY }, native }); assert.equal((await ask({})).status, 200); // open on neither side, known from a third chain
  set({ code: { ethereum: "0x6005" } }); assert.equal((await ask({})).status, 400);
  set({ native }); assert.match((await ask({})).body.error, /gas/);
});
test("a wallet the token refuses is stopped", async () => { set({ blocked: ["arc"] }); assert.equal((await ask({})).status, 400); unpaid(); });
test("when that can't be read, no transfer is prepared", async () => { for (const chain of ["arc", "base"]) { set({ blockedDown: chain }); const r = await ask({}); assert.equal(r.status, 503, JSON.stringify(r.body)); unpaid(); } });
test("a taker that isn't the payer is refused, unless asked for", async () => {
  const r = await ask({}, { taker: SOMEONE }); assert.equal(r.status, 400); assert.match(r.body.error, /allowOtherTaker/); unpaid();
  assert.equal((await ask({ allowOtherTaker: "true" }, { taker: SOMEONE })).status, 200);
});

// ---------- fees and Circle's answers ----------
test("a fee that eats the amount is refused, and the agent can raise the limit", async () => {
  set({ fee: 900000 }); const r = await ask({ from: "arc", to: "ethereum", amount: "5" }); assert.equal(r.status, 409); assert.match(r.body.error, /19\.8%/); unpaid();
  assert.equal((await ask({ from: "arc", to: "ethereum", amount: "5", maxFeeBps: "2500" })).status, 200);
  assert.equal((await ask({ from: "arc", to: "ethereum", amount: "0.5" })).status, 400);
});
test("an absurd fee from outside can't be signed away", async () => { set({ fee: 40000000 }); const r = await ask({ token: "EURC" }); assert.equal(r.status, 409); unpaid(); });
test("junk or silence from Circle's fee service: no transaction, no charge", async () => {
  for (const iris of ["junk", "down"]) for (const token of ["USDC", "EURC"]) { set({ iris }); assert.equal((await ask({ token })).status, 503); } unpaid();
});
test("a fee quote in another token than asked is not used", async () => { set({ wrongFeeToken: SOMEONE }); assert.equal((await ask({ token: "EURC" })).status, 503); });
test("no ETH on the source chain: the fee is paid in USDC only where the contract takes it", async () => {
  set({ code: { base: "0x6005", arc: "0x6005" }, owners: { base: [SOMEONE], arc: [SOMEONE] }, native: { base: "0" } }); const a = await ask({ token: "EURC" });
  assert.equal(a.status, 200, JSON.stringify(a.body)); assert.equal(a.body.steps.length, 3); assert.equal(a.body.fee.token, "USDC"); assert.equal(a.body.steps.at(-1).tx.value, "0");
  set({ code: { base: "0x6005", arc: "0x6005" }, owners: { base: [SOMEONE], arc: [SOMEONE] }, native: { base: "0" }, refusesUsdcFee: true }); const b = await ask({ token: "EURC" });
  assert.equal(b.status, 400); assert.match(b.body.error, /ETH on Base/);
});
test("large amounts fall back to the standard speed", async () => { set({ fastLeft: 50 }); assert.equal((await ask({})).body.estimatedSeconds, 1200); });
test("a transfer that fails its dry run is not returned", async () => { for (const p of [{}, { from: "arc", to: "base" }, { token: "EURC" }]) { set({ revert: true }); assert.equal((await ask(p)).status, 409); } unpaid(); });
test("not enough balance or gas: refused, not charged", async () => {
  set({ balances: { "base:USDC": "99999999" } }); assert.equal((await ask({})).status, 400);
  set({ balances: { "base:EURC": "99999999" } }); assert.match((await ask({ token: "EURC" })).body.error, /holds 99\.999999 EURC/);
  set({ balances: { "base:USDC": "100000000" } }); assert.equal((await ask({})).status, 200);
  set({ native: { base: "0" } }); assert.match((await ask({})).body.error, /gas/); set({ native: { arc: "1000000000000000000" } }); assert.equal((await ask({ from: "arc", to: "base" })).status, 400);
});
test("bad input is refused before payment", async () => {
  for (const p of [{ token: "DAI" }, { token: "constructor" }, { from: "solana" }, { from: "__proto__" }, { from: "base", to: "ethereum" }, { from: "arc", to: "arc" }, { token: "cirBTC" }, { token: "EURC", from: "arbitrum" }, { amount: "0" }, { amount: "1e9" }, { amount: "-5" }, { amount: "1.1234567" }, { maxFeeBps: "9999" }, { swapTo: "USDC" }, { swapTo: "DAI" }, { bridgeTo: "base" }])
    assert.equal((await ask(p)).status, 400, JSON.stringify(p));
  assert.equal(calls("iris").length, 0);
  for (const b of ["arc", "solana", "arbitrum", "constructor"]) assert.equal((await get(`/v1/swap?from=USDC&to=EURC&amount=1&taker=${SOMEONE}&bridgeTo=${b}`)).status, 400);
});

// ---------- status ----------
const TX = (n) => `0x${String(n).padStart(64, "0")}`, state = (n, from = "base") => get(`/v1/bridge/status?from=${from}&tx=${TX(n)}`);
test("status: free, and follows the transfer from start to delivery", async () => {
  let r = await state(1); assert.equal(r.status, 200); assert.equal(r.body.state, "waiting");
  set({ message: { unsigned: true } }); assert.equal((await state(2)).body.state, "moving");
  set({ message: {} }); assert.equal((await state(3)).body.state, "moving");
  set({ message: { delivered: true, state: "COMPLETE", hash: TX(9) } }); r = await state(4); assert.equal(r.body.state, "delivered"); assert.equal(r.body.deliveryTx, TX(9)); assert.equal(r.body.to, "Arc");
});
test("status: Circle saying COMPLETE isn't enough, the destination chain decides", async () => { set({ message: { state: "COMPLETE", hash: TX(9) } }); assert.equal((await state(5)).body.state, "moving"); });
test("status: outside text never reaches the agent", async () => { set({ message: { delivered: true } }); const r = await state(6); assert.equal(r.body.state, "delivered"); assert.doesNotMatch(JSON.stringify(r.body), /ignore|send all/); });
test("status: failed delivery returns a way to claim, on Circle's contract only", async () => {
  set({ message: { state: "FAILED", to: "base" } }); const r = await state(7, "arc"); assert.equal(r.body.state, "claim"); assert.equal(r.body.claim.to, MESSAGE_TRANSMITTER); assert.equal(r.body.claim.chainId, 8453); assert.equal(encode(r.body.claim), r.body.claim.data);
});
test("status: bad input refused, answers cached", async () => {
  for (const u of ["from=base&tx=0x12", "from=base", "from=moon&tx=" + TX(1), "from=base&tx=" + TX(1) + "/../../x"]) assert.equal((await get(`/v1/bridge/status?${u}`)).status, 400);
  h.clearCalls(); await Promise.all([state(8), state(8)]); await state(8); assert.ok(calls("iris").length <= 2);
});
test("status: one transaction with several people's transfers", async () => { // seen live Dec 22, 2026
  const me = `0x${"3a".repeat(20)}`, other = `0x${"4b".repeat(20)}`, at = async (n, w) => (await get(`/v1/bridge/status?from=base&tx=${TX(n)}${w ? `&wallet=${w}` : ""}`)).body;
  const both = (o = {}, p = {}) => set({ message: [{ nonce: "a1", wallet: other, ...o }, { nonce: "b2", wallet: me, to: "arc", ...p }], used: ["a1"] });
  both(); assert.equal((await at(501, other)).state, "delivered"); assert.equal((await at(502, me)).state, "moving", "somebody else's delivery is not mine");
  let r = await at(503); assert.equal(r.state, "moving"); assert.equal(r.transfers, 2); assert.match(r.note, /wallet=/);
  assert.equal((await at(501, me)).state, "moving", "the answer kept for another wallet is not used");
  both({}, { state: "FAILED" }); assert.equal((await at(504, other)).claim, undefined); r = await at(505, me.toUpperCase().replace("0X", "0x")); assert.equal(r.state, "claim"); assert.equal(r.transfers, undefined);
  both(); assert.match((await at(506, SOMEONE)).detail, /no transfer to this wallet/);
  both({}, { unsigned: true }); assert.equal((await at(507, me)).state, "moving", "Circle has not read it yet");
  assert.equal((await get(`/v1/bridge/status?from=base&tx=${TX(508)}&wallet=0x12`)).status, 400);
});
test("status: limited for everybody together", async () => { let n = 0; for (let i = 100; i < 380; i++) if ((await state(i)).status === 429) n++; assert.ok(n >= 25, `${n} refused`); });
