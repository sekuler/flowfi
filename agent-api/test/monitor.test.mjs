// Alert rules of the server monitor (ops/monitor.mjs). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluate, newState, backup, loadState, parseLedger } from "../ops/monitor.mjs";

const MIN = 60000, T0 = Date.parse("2026-12-22T03:00:00Z"); // 06:00 in Istanbul: before the daily message
const A = `0x${"a1".repeat(20)}`, C = `0x${"c3".repeat(20)}`;
const key = (who, n) => `eip155:5042:${who}:0x${String(n).padStart(64, "0")}`;
const paid = (who, n) => `P ${key(who, n)} hash\nU ${key(who, n)}\n`;
const good = (o = {}) => ({ serviceActive: true, restarts: 0, localOk: true, publicOk: true, payToOk: true, arcOk: true, circleOk: true, certDays: 60, diskPct: 20, log: [], ledger: paid(A, 1), ...o });
function rounds(list, state = newState(), start = T0) { return list.map((o, i) => evaluate(state, good(o), start + i * MIN).messages); }

test("all well: silent", () => assert.deepEqual(rounds([{}, {}, {}]).flat(), []));
test("one failed round (a restart) stays silent", () => assert.deepEqual(rounds([{}, { serviceActive: false, localOk: false, publicOk: false }, {}]).flat(), []));
test("an outage: one alert, no repeats, one recovery", () => {
  const down = { serviceActive: false, localOk: false, publicOk: false };
  const m = rounds([{}, down, down, down, down, {}, {}]).flat();
  assert.equal(m.length, 2); assert.match(m[0], /^🔴 Agent API servisi çalışmıyor/); assert.match(m[1], /^✅ Düzeldi/);
});
test("a long outage is repeated every six hours", () => {
  const s = newState(); let n = 0; for (let i = 0; i < 13 * 60; i++) n += evaluate(s, good({ arcOk: false }), Date.parse("2026-12-21T21:30:00Z") + i * MIN).messages.length; assert.equal(n, 3);
});
for (const [name, o, re] of [["site closed from outside", { publicOk: false }, /dışarıdan açılmıyor/], ["Arc down", { arcOk: false }, /Arc RPC/], ["Circle down", { circleOk: false }, /Circle/], ["disk nearly full", { diskPct: 91 }, /%91/], ["certificate ending", { certDays: 5 }, /5 gün/], ["ledger unreadable", { ledger: null }, /okunamıyor/]])
  test(`${name}: reported`, () => assert.match(rounds([{}, o, o]).flat().join(), re));
test("a changed revenue address is reported at once", () => assert.match(rounds([{}, { payToOk: false }])[1].join(), /başka bir adrese/));
test("a crash is reported, a deploy isn't", () => {
  assert.match(rounds([{ restarts: 0 }, { restarts: 1 }])[1].join(), /çöktü/); assert.deepEqual(rounds([{ restarts: 3 }, { restarts: 0 }]).flat(), []);
});
test("critical log lines are reported at once, and not every minute", () => {
  const log = ["ledger write failed: ENOSPC"]; const m = rounds([{}, { log }, { log }, {}]); assert.match(m[1].join(), /diske yazılamıyor/); assert.equal(m.flat().length, 1);
});
test("a burst of payment errors is reported, a single one isn't", () => {
  assert.deepEqual(rounds([{}, { log: ["settle rejected: 200 {}"] }]).flat(), []);
  assert.match(rounds([{}, { log: Array(6).fill("payment check failed: timeout") }]).flat().join(), /6 hata/);
});
test("first run learns the existing payers; only a new wallet is a new customer", () => {
  const s = newState(); const one = paid(A, 1), two = one + paid(A, 2), three = two + paid(C, 3);
  const m = rounds([{ ledger: one }, { ledger: two }, { ledger: three }, { ledger: three + paid(C, 4) }], s);
  assert.deepEqual(m.map((x) => x.length), [0, 0, 1, 0]); assert.match(m[2][0], new RegExp(`Yeni müşteri.*${C}`));
});
test("many refused payments are reported", () => {
  const bad = Array.from({ length: 12 }, (_, i) => `P ${key(C, i)} h\nC ${key(C, i)}\n`).join(""); assert.match(rounds([{ ledger: "" }, { ledger: bad }]).flat().join(), /reddediliyor/);
});
test("a payment stuck without an outcome is reported once", () => {
  const s = newState(), ledger = `P ${key(C, 9)} h\n`; let n = 0; for (let i = 0; i < 60; i++) n += evaluate(s, good({ ledger }), T0 + i * MIN).messages.length; assert.equal(n, 1);
});
test("a ledger that shrank is reported", () => assert.match(rounds([{ ledger: paid(A, 1) + paid(A, 2) }, { ledger: paid(A, 1) }]).flat().join(), /küçülmüş/));
test("a vault that closes or opens is reported once; what can't be read isn't news", () => {
  const v = (closed) => ({ earn: [{ id: "galaxy-usdc", name: "Galaxy USDC", openForDeposits: !closed, closed }] });
  const m = rounds([v("liquidity"), v("liquidity"), {}, v(), v("unknown"), v(), v("liquidity"), v("liquidity"), v("contract")]);
  assert.deepEqual(m.map((x) => x.length), [0, 0, 0, 1, 0, 0, 1, 0, 1]); assert.match(m[3][0], /yeniden yatırmaya açıldı/); assert.match(m[6][0], /🔴.*az para çekilebiliyor.*Çekme açık/); assert.match(m[8][0], /🔴.*hemen bakılmalı/);
});
test("daily summary: once a day, after 10:00 Istanbul", () => {
  const s = newState(); const at = (iso, o) => { const r = evaluate(s, good(o), Date.parse(iso)); if (r.daily) s.lastDaily = "2026-12-22"; return r.daily; };
  assert.equal(at("2026-12-22T06:59:00Z"), null); evaluate(s, good({ ledger: paid(A, 1) + paid(A, 2) }), Date.parse("2026-12-22T06:59:30Z"));
  assert.match(at("2026-12-22T07:00:00Z", { ledger: paid(A, 1) + paid(A, 2) }), /🟢[^]*1 ödeme, 0\.001 USDC/); assert.equal(at("2026-12-22T08:00:00Z"), null);
  assert.match(evaluate(newState(), good({ price: 0.05, ledger: "" }), Date.parse("2026-12-22T07:00:00Z")).daily, /0 ödeme, 0 USDC/);
});
test("backup: restores to the exact ledger, keeps 30 days, leaves other files alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "flowfi-mon-")); try {
    writeFileSync(join(dir, "note.txt"), "x"); const text = paid(A, 1) + paid(C, 2);
    for (let i = 1; i <= 35; i++) backup(dir, text, `2027-${i <= 31 ? "01" : "02"}-${String(i <= 31 ? i : i - 31).padStart(2, "0")}`);
    const files = readdirSync(dir).filter((f) => f.endsWith(".gz")).sort(); assert.equal(files.length, 30); assert.equal(files.at(-1), "flowfi-payments-2027-02-04.log.gz");
    assert.equal(gunzipSync(readFileSync(join(dir, files.at(-1)))).toString(), text); assert.ok(readdirSync(dir).includes("note.txt"));
  } finally { rmSync(dir, { recursive: true }); }
});
test("damaged state or ledger lines don't stop the monitor", () => {
  const f = join(tmpdir(), `flowfi-state-${process.pid}`); writeFileSync(f, "{broken"); assert.deepEqual(loadState(f), newState()); rmSync(f);
  assert.equal(parseLedger("\n\nP\ngarbage line\nU \n" + paid(A, 1)).length, 2);
});

// ---------- MCP server ----------
const mcp = (o = {}) => ({ localOk: true, publicOk: true, started: "a", calls: {}, log: [], ...o });
test("MCP: silent when well or not installed; an outage is reported apart from the paid API", () => {
  assert.deepEqual(rounds([{}, { mcp: null }, { mcp: mcp() }, { mcp: mcp() }]).flat(), []);
  const m = rounds([{ mcp: mcp() }, { mcp: mcp({ localOk: false, publicOk: false, calls: null }) }, { mcp: mcp({ localOk: false, publicOk: false, calls: null }) }, { mcp: mcp() }]).flat();
  assert.equal(m.length, 2); assert.match(m[0], /MCP servisi çalışmıyor/); assert.match(m[1], /Düzeldi: MCP/);
  assert.match(rounds([{ mcp: mcp() }, { mcp: mcp({ publicOk: false }) }, { mcp: mcp({ publicOk: false }) }]).flat().join(), /dışarıdan açılmıyor/);
});
test("MCP: used-up free prices are reported", () => assert.match(rounds([{ mcp: mcp() }, { mcp: mcp({ log: ["free price limit reached for today"] }) }])[1].join(), /ücretsiz fiyat hakkı doldu/));
test("MCP: the daily summary counts calls across restarts", () => {
  const s = newState(), go = (started, calls, iso) => evaluate(s, good({ mcp: mcp({ started, calls }) }), Date.parse(iso)).daily;
  go("a", { estimate_swap: 5, prepare_swap: 1 }, "2026-12-22T05:00:00Z"); go("a", { estimate_swap: 7, prepare_swap: 1 }, "2026-12-22T05:01:00Z"); go("b", { estimate_swap: 2, prepare_transfer: 3 }, "2026-12-22T05:02:00Z");
  assert.match(go("b", { estimate_swap: 2, prepare_transfer: 3 }, "2026-12-22T07:00:00Z"), /MCP: 9 ücretsiz, 4 hazırlama isteği/);
});
