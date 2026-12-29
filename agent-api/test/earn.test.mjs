// /v1/earn safety tests: the real server.mjs with fake vaults (mock-earn.mjs). Run with: npm test
import { test, before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decodeFunctionData, encodeFunctionData, parseAbiItem, maxUint256 } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { harness } from "./harness.mjs";
import { refuse, VAULTS as SCRIPT_VAULTS } from "../../skills/flowfi/scripts/flowfi.mjs";
import { VAULTS, WARNING, VAULT_ABI, AAVE_ABI } from "../earn.mjs";

const h = harness(18404), { get, sign, calls } = h;
const SOMEONE = "0x8F10B468b06c6FD214B65F87778827F7D113f996", USDC = "0x3600000000000000000000000000000000000000", IDS = Object.keys(VAULTS);
const set = (earn = {}, o = {}) => h.set({ earn, ...o });
const fresh = async (earn, o) => { set(earn, o); await h.restart(); }; // the list and the 7-day numbers are kept for a while
const ask = async (action, params = {}, o = {}) => {
  const account = o.account || privateKeyToAccount(generatePrivateKey());
  const url = `/v1/earn/${action}?${new URLSearchParams({ vault: "galaxy-usdc", amount: "100", taker: o.taker || account.address, ...params })}`;
  return { account, ...(await get(url, await sign({ account }))) };
};
const free = () => assert.equal(calls("settle").length, 0);
const refused = (r, status, re) => { assert.equal(r.status, status, JSON.stringify(r.body)); assert.match(r.body.error, re); assert.match(r.body.error, /You were not charged\.$/); free(); };
const encode = (tx) => { const abi = [parseAbiItem(`function ${tx.function}`)]; return encodeFunctionData({ abi, functionName: abi[0].name, args: tx.args }); };
const read = (vault, tx) => decodeFunctionData({ abi: VAULTS[vault].kind === "aave" ? AAVE_ABI : VAULT_ABI, data: tx.data });
before(async () => { set(); await h.start(); }); beforeEach(() => { set(); h.clearCalls(); }); after(() => h.stop());

// ---------- which vaults ----------
test("only large vaults, the same contracts as in the app, and no borrowing", () => {
  const app = readFileSync(new URL("../../src/components/morpho.ts", import.meta.url), "utf8");
  assert.deepEqual(IDS, ["aave-usdc", "galaxy-usdc", "keyrock-usdc"]);
  for (const v of Object.values(VAULTS)) assert.match(app, new RegExp(`name: "${v.name}"[^\\n]*asset: "USDC", kind: "${v.kind}", address: "${v.address}"`));
  assert.doesNotMatch(readFileSync(new URL("../earn.mjs", import.meta.url), "utf8"), /function (borrow|supplyCollateral|repay)/);
});

// ---------- deposit ----------
for (const vault of IDS) test(`${vault}: exact approval, then a deposit that belongs to the wallet`, async () => {
  const r = await ask("deposit", { vault, amount: "100.5" }); assert.equal(r.status, 200, JSON.stringify(r.body)); const [approve, dep] = r.body.steps, w = r.account.address;
  assert.equal(r.body.steps.length, 2); assert.equal(approve.tx.to, USDC); assert.deepEqual(approve.tx.args, [VAULTS[vault].address, "100500000"]);
  assert.equal(dep.tx.to, VAULTS[vault].address); const { functionName, args } = read(vault, dep.tx);
  if (vault === "aave-usdc") { assert.equal(functionName, "supply"); assert.deepEqual(args, [0n, 100500000n, w]); } else { assert.equal(functionName, "deposit"); assert.deepEqual(args, [100500000n, w]); }
  for (const s of r.body.steps) { assert.equal(encode(s.tx), s.tx.data); assert.equal(s.tx.from, w); assert.equal(s.tx.chainId, 5042); assert.equal(s.tx.value, "0"); }
  for (const c of r.body.circleCli) assert.match(c, new RegExp(`^circle wallet execute( '[A-Za-z0-9(),]*')+ --contract 0x[0-9a-fA-F]{40} --address ${w} --chain ARC$`));
  assert.equal(r.body.warning, WARNING); assert.equal(r.body.last7Days.growthPercent, 0.0999); assert.match(r.body.exit.request, new RegExp(`^/v1/earn/withdraw\\?vault=${vault}&amount=all&taker=${w}$`));
  assert.equal(calls("money").length, 1);
});
test("an approval that is already there isn't asked for again", async () => { set({ allowance: "100000000" }); assert.deepEqual((await ask("deposit")).body.steps.map((s) => s.step), ["deposit"]); });
test("a vault that lost value in the last 7 days: the number is shown, and deposits stay open", async () => { // Keyrock, seen live Dec 23, 2026
  await fresh({ shareNow: 1.0032, sharePast: 1.0034, deposit: "500000000" }); const l = (await get("/v1/earn")).body.vaults; assert.ok(l.every((v) => v.openForDeposits === true && v.last7Days.growthPercent < 0));
  for (const vault of IDS) { const r = await ask("deposit", { vault }); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.ok(r.body.last7Days.growthPercent < 0); assert.equal(r.body.warning, WARNING); assert.equal((await ask("withdraw", { vault, amount: "all" })).status, 200); } await fresh();
});
test("a past that can't be read is said to be unknown", async () => {
  await fresh({ noPast: true, deposit: "500000000" }); const r = await ask("deposit"); assert.equal(r.status, 200); assert.equal(r.body.last7Days, null); assert.equal((await get("/v1/earn")).body.vaults[1].last7Days, null); assert.equal((await ask("withdraw", { amount: "all" })).status, 200); await fresh();
});
for (const vault of IDS) test(`${vault}: too large for the vault, or money that couldn't get out again`, async () => {
  set({ total: "999999999", free: "999999999999" }); refused(await ask("deposit", { vault }), 409, /more than 10%.*at most 99\.999999 USDC/);
  set({ total: "1000000000", free: "1000000000" }); assert.equal((await ask("deposit", { vault })).status, 200); h.clearCalls();
  set({ free: "999999999" }); refused(await ask("deposit", { vault }), 409, /too little money free/);
});
test("a stand-in that can't be set up is not taken for an answer", async () => { set({ down: "shares", free: "0" }); refused(await ask("deposit"), 503, /could not be checked/); });
test("a vault that turned into something else is closed", async () => {
  set({ asset: SOMEONE }); for (const vault of IDS) refused(await ask("deposit", { vault }), 409, /contract check/);
  set({ hub: SOMEONE }); refused(await ask("deposit", { vault: "aave-usdc" }), 409, /contract check/);
});
test("a deposit that fails, costs more or is worth less is stopped", async () => {
  for (const vault of IDS) { set({ reverts: "deposit" }); refused(await ask("deposit", { vault }), 409, /dry run/); set({ eats: "20000" }); refused(await ask("deposit", { vault }), 409, /worth less/); set({ overspend: "1" }); refused(await ask("deposit", { vault }), 409, /stopped/); }
  set({ down: "sim" }); refused(await ask("deposit"), 503, /could not be read/);
});
test("a wallet without the money, gas or fee", async () => { set({ cash: "99000000" }); refused(await ask("deposit"), 400, /less than the amount to deposit/); set({ cash: "100000000" }); refused(await ask("deposit"), 400, /gas and the API fee/); });

// ---------- withdraw ----------
for (const vault of IDS) test(`${vault}: part and everything, only to the wallet`, async () => {
  set({ deposit: "500000000" }); const part = await ask("withdraw", { vault }), all = await ask("withdraw", { vault, amount: "all" }), w = all.account.address, aave = vault === "aave-usdc";
  assert.equal(part.status, 200, JSON.stringify(part.body)); assert.equal(part.body.receive, "100"); assert.equal(part.body.left, "400"); assert.equal(part.body.steps.length, 1);
  assert.deepEqual(read(vault, part.body.steps[0].tx).args, aave ? [0n, 100000000n, part.account.address] : [100000000n, part.account.address, part.account.address]);
  const { functionName, args } = read(vault, all.body.steps[0].tx); assert.equal(functionName, aave ? "withdraw" : "redeem"); assert.deepEqual(args.slice(1), aave ? [maxUint256, w] : [w, w]);
  assert.equal(all.body.receive, "500"); assert.equal(all.body.left, "0"); assert.equal(all.body.warning, WARNING); assert.equal(encode(all.body.steps[0].tx), all.body.steps[0].tx.data);
});
test("a number is built as that number, also when it is everything", async () => {
  for (const vault of IDS) { set({ deposit: "100000000" }); const r = await ask("withdraw", { vault }), aave = vault === "aave-usdc"; assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.left, "0");
    const { functionName, args } = read(vault, r.body.steps[0].tx); assert.equal(functionName, "withdraw"); assert.equal(args[aave ? 1 : 0], 100000000n); }
});
test("no deposit, or less than asked for", async () => { refused(await ask("withdraw"), 400, /no deposit/); set({ deposit: "50000000" }); refused(await ask("withdraw"), 400, /worth 50 USDC.*amount=all/); });
test("money that is lent out: says how much can leave now", async () => {
  for (const vault of IDS) { set({ deposit: "500000000", free: "300000000" }); refused(await ask("withdraw", { vault, amount: "all" }), 409, /About 250 USDC can be withdrawn now/); }
  set({ deposit: "500000000", free: "0" }); refused(await ask("withdraw", { amount: "all" }), 409, /stays in the vault/);
});
test("a withdrawal that pays less is stopped", async () => { set({ deposit: "500000000", short: "1" }); refused(await ask("withdraw"), 409, /pay less/); set({ deposit: "500000000", short: "60000" }); refused(await ask("withdraw", { amount: "all" }), 409, /pay less/); });
test("gas: a normal wallet needs some, a smart wallet usually has it paid", async () => {
  set({ deposit: "500000000", cash: "1000" }); refused(await ask("withdraw"), 400, /outside the vault for gas and the API fee/);
  set({ deposit: "500000000", cash: "1000", code: "0x6001" }); assert.equal((await ask("withdraw")).status, 200);
});

// ---------- who and what ----------
test("a payment can't buy a deposit or a withdrawal for another wallet", async () => {
  set({ deposit: "500000000" }); for (const a of ["deposit", "withdraw"]) refused(await ask(a, {}, { taker: SOMEONE }), 400, /not the wallet that signed/);
});
test("odd input is refused before any payment", async () => {
  for (const [a, p] of [["deposit", { vault: "bitwise" }], ["deposit", { vault: SOMEONE }], ["deposit", { vault: "__proto__" }], ["deposit", { vault: "constructor" }], ["deposit", { amount: "all" }], ["deposit", { amount: "-1" }], ["deposit", { amount: "1e5" }], ["deposit", { amount: "0" }], ["deposit", { amount: "0.0000001" }],
    ["deposit", { amount: "9".repeat(40) }], ["withdraw", { amount: "" }], ["withdraw", { amount: "everything" }], ["deposit", { taker: "0x12" }], ["withdraw", { taker: `0x${"0".repeat(40)}` }]]) {
    const r = await ask(a, p); assert.equal(r.status, 400, JSON.stringify([a, p, r.body])); free();
  }
  assert.equal((await get("/v1/earn/borrow", await sign())).status, 404); assert.equal(calls("sim").length, 0);
});
test("without a payment: the terms, and no work", async () => {
  const r = await get(`/v1/earn/deposit?vault=galaxy-usdc&amount=100&taker=${SOMEONE}`); assert.equal(r.status, 402); assert.equal(r.asksPayment, true); assert.match(r.body.resource.description, /deposit of USDC/); assert.equal(calls("sim").length, 0);
});
test("the same payment again: the same answer, one charge; for a withdrawal it is refused", async () => {
  set({ deposit: "500000000" }); const account = privateKeyToAccount(generatePrivateKey()), sig = await sign({ account }), url = `/v1/earn/deposit?vault=galaxy-usdc&amount=100&taker=${account.address}`;
  const one = await get(url, sig), two = await get(url, sig); assert.equal(one.status, 200); assert.deepEqual(one.body, two.body);
  assert.equal((await get(url.replace("deposit", "withdraw"), sig)).status, 402); assert.equal(calls("money").length, 1);
});

// ---------- free lookups ----------
test("the list: numbers and fixed words, no ranking, the warning always there", async () => {
  await fresh(); const { status, body } = await get("/v1/earn"); assert.equal(status, 200); assert.deepEqual(body.vaults.map((v) => v.id), IDS); assert.match(body.order, /not a ranking/); assert.equal(body.warning, WARNING);
  for (const v of body.vaults) { assert.equal(v.openForDeposits, true); assert.equal(v.totalDeposits, "100000000"); assert.equal(v.withdrawableNowAtLeast, "50000000"); assert.equal(v.last7Days.growthPercent, 0.0999); assert.equal(v.last7Days.asYearlyRatePercent, 5.34); }
  assert.doesNotMatch(JSON.stringify(body), /\bbest\b|\bsafe(st)?\b|guaranteed return/i);
});
test("the list: little to withdraw closes deposits; what can't be read is unknown, not zero, and kept only for a moment", async () => {
  await fresh({ free: "9000000000000" }); assert.ok((await get("/v1/earn")).body.vaults.every((v) => v.closed === "liquidity"));
  await fresh({}, { rpcDown: true }); const v = (await get("/v1/earn")).body.vaults[1]; assert.deepEqual([v.totalDeposits, v.last7Days, v.openForDeposits, v.closed], [null, null, false, "unknown"]);
  set(); assert.equal((await get("/v1/earn")).body.vaults[1].closed, "unknown"); await new Promise((r) => setTimeout(r, 5100)); assert.equal((await get("/v1/earn")).body.vaults[1].openForDeposits, true);
});
test("positions", async () => {
  set({ deposit: "123456789" }); const { body } = await get(`/v1/earn/position?wallet=${SOMEONE.toLowerCase()}`); assert.equal(body.wallet, SOMEONE); assert.deepEqual(body.positions.map((p) => [p.id, p.value]), IDS.map((i) => [i, "123.456789"])); assert.equal(body.warning, WARNING);
  set(); assert.deepEqual((await get(`/v1/earn/position?wallet=${SOMEONE}`)).body.positions, []);
  for (const w of ["", "0x12", "vitalik.eth", `0x${"0".repeat(40)}`]) assert.equal((await get(`/v1/earn/position?wallet=${w}`)).status, 400);
  h.set({ earn: {}, rpcDown: true }); assert.equal((await get(`/v1/earn/position?wallet=${SOMEONE}`)).status, 503, "unreadable is not the same as empty");
});
test("positions are limited for everybody together", async () => {
  await fresh(); const codes = await Promise.all(Array.from({ length: 260 }, () => get(`/v1/earn/position?wallet=${SOMEONE}`).then((r) => r.status))); assert.equal(codes.filter((c) => c === 200).length, 240); assert.ok(codes.includes(429)); await fresh();
});

// ---------- the agent's script ----------
test("the agent's script accepts the real answers and refuses tampered ones", async () => {
  assert.deepEqual(Object.values(SCRIPT_VAULTS).map((v) => [v.id, v.at.toLowerCase()]), Object.entries(VAULTS).map(([id, v]) => [id, v.address.toLowerCase()]));
  set({ deposit: "500000000" });
  for (const vault of IDS) for (const [action, amount] of [["deposit", "100"], ["withdraw", "100"], ["withdraw", "all"]]) {
    const { account, body } = await ask(action, { vault, amount }), check = (c) => refuse(action, c, { vault: vault.replace("-usdc", ""), amount }, account.address); assert.equal(check(body), null, `${vault} ${action} ${amount}`);
    const last = (f) => (c) => f(c.steps.at(-1).tx), owner = body.steps.at(-1).tx.args.length - 1;
    for (const f of [(c) => (c.wallet = SOMEONE), (c) => (c.steps = []), last((t) => (t.to = SOMEONE)), last((t) => (t.from = SOMEONE)), last((t) => (t.chainId = 1)), last((t) => (t.value = "1")), last((t) => (t.args[owner] = SOMEONE)), last((t) => (t.function = "transfer(address,uint256)")),
      (c) => c.steps.unshift({ step: "approve", tx: { ...c.steps[0].tx, to: USDC, function: "approve(address,uint256)", args: [SOMEONE, "1"] } }), ...(action === "deposit" ? [(c) => (c.steps[0].tx.args[1] = "100000001"), (c) => (c.steps[0].tx.args[0] = SOMEONE), (c) => (c.steps[0].tx.to = SOMEONE), last((t) => (t.args[owner - 1] = "100000001"))] : [])]) {
      const c = structuredClone(body); f(c); assert.ok(check(c), `${vault} ${action}: ${f}`);
    }
    // A number never lets everything go, and "all" is only what takes everything (audit of Dec 28, 2026: N3).
    if (action === "withdraw") { const other = structuredClone(body), t = other.steps[0].tx; other.steps[0].tx = (await ask("withdraw", { vault, amount: amount === "all" ? "100" : "all" }, { account })).body.steps[0].tx; assert.notDeepEqual(other.steps[0].tx, t); assert.ok(check(other), `${vault}: ${amount}`); }
  }
});
