// Watches the FlowFi Agent API from the server it runs on and reports to Telegram. Started every minute by
// flowfi-monitor.timer, as its own user: it can't write the payment ledger and never sees the API's keys.
//  - alerts when something breaks (after two failed checks in a row, so a restart doesn't count) and when it recovers
//  - tells when a vault in /v1/earn closes or opens for deposits, or when little can be withdrawn from it
//  - tells when a new customer pays
//  - once a day sends a short summary with a verified backup of the payment ledger attached
// A dead server can't report itself: .github/workflows/agent-uptime.yml checks from the outside.
import { readFileSync, writeFileSync, renameSync, mkdirSync, readdirSync, rmSync, statfsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { gzipSync, gunzipSync } from "node:zlib";
import { connect } from "node:tls";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const REMIND = 6 * HOUR;          // an open problem is repeated this often
const FAILS_BEFORE_ALERT = 2;
const ERROR_WINDOW = 10 * MIN, ERROR_LIMIT = 5;
const REFUSED_LIMIT = 10;         // refused settlements in ERROR_WINDOW
const STUCK_AFTER = 15 * MIN;     // a payment still unsettled after this long
const SPIKE_PER_HOUR = 200;
const DISK_LIMIT = 85, CERT_DAYS = 10;
const KEEP_BACKUPS = 30, DAILY_HOUR = 10;

export const newState = () => ({ v: 1, problems: {}, ledger: null, events: [], errors: [], pending: {}, cursor: null, restarts: null, lastBlock: null, lastDaily: null });

// ---------- ledger ----------
// Lines: "P <network>:<payer>:<nonce> <hash>" (settling), "U <key>" (paid), "C <key>" (refused).
export function parseLedger(text) {
  return text.split("\n").filter(Boolean).map((l) => { const [type, key] = l.split(" "); return { type, key, payer: key?.split(":").at(-2) }; })
    .filter((x) => x.key && "PUC".includes(x.type));
}

// Log lines that must never happen: reported at once.
const CRITICAL = [
  [/ledger write failed/, "Ödeme kaydı diske yazılamıyor"],
  [/settle answer names another payer/, "Circle cevabındaki ödeyen kişi, imzalayan kişi değil"],
  [/authorization is still unused onchain/, "Circle 'ödendi' dedi ama zincirde ödeme görünmüyor"],
];
const ERRORS = /settle rejected|settle error|payment check failed|settlement lookup failed|Error:/;

const localDay = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(now);
const localHour = (now) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Istanbul", hour: "2-digit", hourCycle: "h23" }).format(now));
const usd = (n) => String(Math.round(n * 1e6) / 1e6);
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// One round. `seen` is what the checks found; returns the messages to send. Changes `state` in place.
export function evaluate(state, seen, now, price = seen.price ?? 0.001) {
  const out = [];
  const problem = (id, bad, text, { fails = FAILS_BEFORE_ALERT, recovered = null } = {}) => {
    const p = state.problems[id];
    if (!bad) {
      if (p?.alertedAt) out.push(`✅ Düzeldi: ${recovered || p.text}`);
      delete state.problems[id];
      return;
    }
    const cur = (state.problems[id] = { fails: (p?.fails || 0) + 1, alertedAt: p?.alertedAt || 0, text });
    if (cur.fails >= fails && now - cur.alertedAt >= REMIND) { out.push(`🔴 ${text}`); cur.alertedAt = now; }
  };

  problem("service", !seen.serviceActive, "Agent API servisi çalışmıyor");
  problem("local", seen.serviceActive && !seen.localOk, "Agent API servisi açık ama cevap vermiyor");
  problem("public", seen.localOk && !seen.publicOk, "agent.flowfi.finance dışarıdan açılmıyor (servis çalışıyor; Caddy, DNS veya sertifikaya bak)");
  problem("payto", seen.payToOk === false, "DİKKAT: API ödemeleri beklenen gelir cüzdanından başka bir adrese istiyor", { fails: 1 });
  problem("arc", !seen.arcOk, "Arc RPC'ye ulaşılamıyor, ödemeler doğrulanamaz");
  problem("circle", !seen.circleOk, "Circle Facilitator'a ulaşılamıyor, ödemeler tahsil edilemez");
  problem("disk", seen.diskPct >= DISK_LIMIT, `Sunucu diski dolmak üzere (%${seen.diskPct})`, { recovered: "Disk doluluğu" });
  problem("cert", seen.certDays !== null && seen.certDays < CERT_DAYS, `Site sertifikasının bitmesine ${seen.certDays} gün kaldı, Caddy yenileyememiş`, { recovered: "Site sertifikası" });

  // An automatic restart means the process died on its own (a deploy resets the counter).
  if (seen.restarts !== null) {
    if (state.restarts !== null && seen.restarts > state.restarts) out.push(`🟠 Agent API çöktü ve kendiliğinden yeniden başladı (${seen.restarts}. kez)`);
    state.restarts = seen.restarts;
  }

  // ---------- MCP server (null: not installed here) ----------
  const mcp = seen.mcp ?? null;
  problem("mcp", mcp && !mcp.localOk, "MCP servisi çalışmıyor (ücretli API bundan etkilenmez)", { recovered: "MCP servisi" });
  problem("mcppublic", mcp?.localOk && !mcp.publicOk, "MCP dışarıdan açılmıyor (servis çalışıyor; Caddy ayarına bak)", { recovered: "MCP dışarıdan açılıyor" });
  if (mcp?.log.some((l) => /free price limit reached/.test(l))) out.push("🟠 MCP'de bugünkü ücretsiz fiyat hakkı doldu. Ücretli istekler çalışıyor. Biri kötüye kullanıyor olabilir.");
  // The server counts from its last start, so a smaller number means it was restarted.
  if (mcp?.calls) {
    const was = state.mcp?.started === mcp.started ? state.mcp.calls : {};
    for (const [name, n] of Object.entries(mcp.calls)) { const kind = name.startsWith("prepare_") ? "MP" : "MF", more = n - (was[name] || 0); if (more > 0) state.mcpEvents = [...(state.mcpEvents || []), [now, kind, more]]; }
    state.mcp = { started: mcp.started, calls: mcp.calls };
  }
  state.mcpEvents = (state.mcpEvents || []).filter(([t]) => now - t < DAY);

  // ---------- vaults (looked at every ten minutes; null: not this time) ----------
  if (seen.earn) {
    const was = state.earn || {}, now_ = {};
    for (const v of seen.earn) {
      if (v.closed === "unknown") { now_[v.id] = was[v.id]; continue; } // couldn't be read: not news
      const why = v.openForDeposits ? "open" : v.closed; now_[v.id] = why;
      if (was[v.id] && was[v.id] !== why) out.push(why === "open" ? `ℹ️ Earn: ${v.name} yeniden yatırmaya açıldı`
        : `🔴 Earn: ${v.name} yatırmaya kapandı (${{ liquidity: "şu an az para çekilebiliyor", contract: "kontrat kontrolünden geçmedi, hemen bakılmalı" }[why] || "nedeni belirsiz"}). Çekme açık.`);
    }
    state.earn = now_;
  }

  // ---------- log ----------
  for (const [re, text] of CRITICAL) {
    const hit = seen.log.some((l) => re.test(l)), id = `critical:${re.source}`;
    const last = state.problems[id]?.alertedAt || 0;
    if (hit && now - last >= 10 * MIN) { out.push(`🔴 ${text}. Hemen bakılmalı.`); state.problems[id] = { fails: 1, alertedAt: now, text }; }
    else if (!hit && last && now - last >= DAY) delete state.problems[id];
  }
  state.errors = [...state.errors.filter((t) => now - t < ERROR_WINDOW), ...seen.log.filter((l) => ERRORS.test(l)).slice(0, 500).map(() => now)];
  problem("errors", state.errors.length >= ERROR_LIMIT, `Ödeme hataları arttı: son 10 dakikada ${state.errors.length} hata`, { fails: 1, recovered: "Ödeme hataları" });

  // ---------- payments ----------
  problem("ledger", seen.ledger === null, "Ödeme kaydı okunamıyor");
  if (seen.ledger !== null) {
    const rows = parseLedger(seen.ledger);
    if (state.ledger && rows.length < state.ledger.rows) out.push(`🔴 Ödeme kaydı küçülmüş (${state.ledger.rows} satırdan ${rows.length} satıra). Son yedekle karşılaştırılmalı.`);
    const first = !state.ledger;
    const fresh = first ? [] : rows.slice(Math.min(state.ledger.rows, rows.length));
    const known = new Set(first ? rows.map((r) => r.payer) : state.ledger.known);
    const newcomers = new Map();
    for (const r of fresh) {
      if (r.type === "U") { state.events.push([now, "U"]); if (!known.has(r.payer)) newcomers.set(r.payer, (newcomers.get(r.payer) || 0) + 1); }
      if (r.type === "C") state.events.push([now, "C"]);
    }
    for (const payer of newcomers.keys()) known.add(payer);
    if (newcomers.size && newcomers.size <= 3) for (const payer of newcomers.keys()) out.push(`🎉 Yeni müşteri ödeme yaptı: ${payer}`);
    else if (newcomers.size) out.push(`🎉 ${newcomers.size} yeni müşteri ödeme yaptı`);
    state.ledger = { rows: rows.length, known: [...known] };

    const open = new Set();
    for (const r of rows) if (r.type === "P") open.add(r.key); else open.delete(r.key);
    const before = state.pending; state.pending = {};
    for (const key of open) state.pending[key] = before[key] || now;
    const stuck = Object.entries(state.pending).filter(([, t]) => now - t >= STUCK_AFTER);
    // Each stuck payment is reported once; it isn't an outage, and the payer can still finish it.
    const told = new Set(state.told || []), untold = stuck.filter(([k]) => !told.has(k));
    if (untold.length) out.push(`🟠 ${untold.length} ödemenin sonucu 15 dakikadır belirsiz: ${untold.slice(0, 3).map(([k]) => short(k.split(":").at(-2))).join(", ")}`);
    state.told = stuck.map(([k]) => k);
  }
  state.events = state.events.filter(([t]) => now - t < DAY);
  const count = (type, ms) => state.events.filter(([t, x]) => x === type && now - t < ms).length;
  const refused = count("C", ERROR_WINDOW), hour = count("U", HOUR);
  problem("refused", refused >= REFUSED_LIMIT, `Çok sayıda ödeme reddediliyor: son 10 dakikada ${refused}`, { fails: 1, recovered: "Reddedilen ödemeler" });
  problem("spike", hour >= SPIKE_PER_HOUR, `Olağan dışı yoğunluk: son 1 saatte ${hour} ödeme`, { fails: 1, recovered: "Ödeme yoğunluğu normale döndü" });

  // ---------- once a day ----------
  let daily = null;
  if (localHour(now) >= DAILY_HOUR && state.lastDaily !== localDay(now)) {
    const uses = (kind) => state.mcpEvents.filter(([, k]) => k === kind).reduce((n, [, , x]) => n + x, 0);
    const paid = count("U", DAY), open = Object.values(state.problems).filter((p) => p.alertedAt && now - p.alertedAt < DAY).map((p) => p.text);
    daily = `${open.length ? `🟠 Açık sorun: ${open.join("; ")}` : "🟢 Agent API sağlıklı"}\nSon 24 saat: ${paid} ödeme, ${usd(paid * price)} USDC\nToplam müşteri cüzdanı: ${state.ledger?.known.length ?? "?"}${mcp ? `\nMCP: ${uses("MF")} ücretsiz, ${uses("MP")} hazırlama isteği` : ""}\nDisk: %${seen.diskPct}`;
  }
  return { messages: out, daily };
}

// ---------- backup ----------
// Writes a compressed copy, reads it back and compares before calling it a backup. Old copies are removed.
export function backup(dir, text, day) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const name = `flowfi-payments-${day}.log.gz`, file = join(dir, name);
  writeFileSync(`${file}.tmp`, gzipSync(text), { mode: 0o600 });
  if (gunzipSync(readFileSync(`${file}.tmp`)).toString("utf8") !== text) throw new Error("backup does not match the ledger");
  renameSync(`${file}.tmp`, file);
  const all = readdirSync(dir).filter((f) => /^flowfi-payments-\d{4}-\d\d-\d\d\.log\.gz$/.test(f)).sort();
  for (const f of all.slice(0, -KEEP_BACKUPS)) rmSync(join(dir, f));
  return { name, file };
}

// ---------- checks ----------
const env = process.env;
const getJson = async (url, init = {}) => { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10000) }); return { status: r.status, body: await r.json().catch(() => null) }; };
const quiet = (fn) => Promise.resolve().then(fn).catch(() => null);

function certDays(host) {
  return new Promise((resolve) => {
    const s = connect({ host, port: 443, servername: host, timeout: 8000 }, () => { const to = Date.parse(s.getPeerCertificate().valid_to); s.destroy(); resolve(Number.isFinite(to) ? Math.floor((to - Date.now()) / DAY) : null); });
    s.on("error", () => resolve(null)); s.on("timeout", () => { s.destroy(); resolve(null); });
  });
}
function systemd(unit) {
  try {
    const o = Object.fromEntries(execFileSync("systemctl", ["show", unit, "-p", "LoadState,ActiveState,NRestarts"], { encoding: "utf8", timeout: 5000 }).trim().split("\n").map((l) => l.split("=")));
    return { installed: o.LoadState === "loaded", active: o.ActiveState === "active", restarts: Number(o.NRestarts) };
  } catch { return { installed: false, active: false, restarts: null }; }
}
function journal(unit, state, key = "cursor") {
  try {
    const from = state[key] ? ["--after-cursor", state[key]] : ["-n", "1"];
    const rows = execFileSync("journalctl", ["-u", unit, "-o", "json", "--no-pager", "-q", ...from], { encoding: "utf8", timeout: 15000, maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const first = !state[key];
    if (rows.length) state[key] = rows.at(-1).__CURSOR;
    return first ? [] : rows.map((r) => String(r.MESSAGE ?? ""));
  } catch { state[key] = null; return []; } // e.g. the cursor's log file was rotated away: start again from now
}

async function checkMcp(state, base) {
  const unit = "flowfi-mcp";
  if (!systemd(unit).installed) return null;
  const init = { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), signal: AbortSignal.timeout(10000) };
  const [local, pub] = await Promise.all([
    quiet(() => getJson(env.LOCAL_MCP_URL || "http://127.0.0.1:8403/internal/health")),
    quiet(() => fetch(`${base}/mcp`, init).then(async (r) => r.status === 200 && (await r.text()).includes('"prepare_swap"'))),
  ]);
  const ok = local?.status === 200 && local.body?.ok === true;
  return { localOk: ok, publicOk: pub === true, started: local?.body?.started, calls: ok ? local.body.calls : null, log: journal(unit, state, "mcpCursor") };
}

async function check(state) {
  const unit = "flowfi-agent", base = env.PUBLIC_URL || "https://agent.flowfi.finance";
  const ok = (r) => r?.status === 200 && r.body?.ok === true;
  const earnNow = new Date().getMinutes() % 10 === 0;
  const [local, pub, arc, circle, cert, mcp, earn] = await Promise.all([
    quiet(() => getJson(env.LOCAL_URL || "http://127.0.0.1:8402/health")),
    quiet(() => getJson(`${base}/health`)),
    quiet(() => getJson(env.ARC_RPC_URL || "https://rpc.mainnet.arc.io", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }) })),
    // No key is sent, so a refusal is the expected answer; only a gateway error or silence means it is down.
    quiet(() => fetch("https://api.circle.com/v1/facilitator/x402/status/health-check", { signal: AbortSignal.timeout(10000) }).then((r) => r.status)),
    certDays(new URL(base).hostname),
    checkMcp(state, base),
    earnNow ? quiet(() => getJson(new URL("/v1/earn", env.LOCAL_URL || "http://127.0.0.1:8402"))) : null,
  ]);
  const sd = systemd(unit), fs = statfsSync("/");
  const block = /^0x[0-9a-f]+$/i.test(arc?.body?.result || "") ? Number(arc.body.result) : null;
  const arcOk = block !== null && (state.lastBlock === null || block > state.lastBlock); // also catches a node that stopped following the chain
  if (block !== null) state.lastBlock = block;
  const payTo = [local, pub].filter(ok).map((r) => String(r.body.payTo).toLowerCase());
  let ledger = null; try { ledger = readFileSync(env.LEDGER_COPY, "utf8"); } catch { /* reported as a problem */ }
  return {
    price: Number(local?.body?.priceUsdc) || undefined, // the server knows it; this file runs from a folder of its own
    serviceActive: sd.active, restarts: sd.restarts, localOk: ok(local), publicOk: ok(pub),
    payToOk: payTo.length && env.EXPECTED_PAY_TO ? payTo.every((a) => a === env.EXPECTED_PAY_TO.toLowerCase()) : null,
    arcOk, circleOk: typeof circle === "number" && ![502, 503, 504].includes(circle), certDays: cert,
    diskPct: Math.round(100 * (1 - fs.bavail / (fs.blocks - fs.bfree + fs.bavail))), log: journal(unit, state), ledger, mcp,
    earn: earn?.status === 200 && Array.isArray(earn.body?.vaults) ? earn.body.vaults : null,
  };
}

// ---------- telegram ----------
async function telegram(method, body) {
  let r;
  // Errors are logged without the address, which contains the bot token.
  try { r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/${method}`, { method: "POST", signal: AbortSignal.timeout(20000), ...body }); }
  catch { throw new Error(`Telegram ${method}: unreachable`); }
  if (!r.ok) throw new Error(`Telegram ${method}: HTTP ${r.status}`);
}
const say = (text) => telegram("sendMessage", { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: text.slice(0, 4000) }) });
function sendFile(file, name, caption) {
  const f = new FormData();
  f.set("chat_id", env.TELEGRAM_CHAT_ID); f.set("caption", caption.slice(0, 1000)); f.set("document", new Blob([readFileSync(file)]), name);
  return telegram("sendDocument", { body: f });
}

export function loadState(file) {
  try { const s = JSON.parse(readFileSync(file, "utf8")); if (s?.v === 1) return { ...newState(), ...s }; } catch { /* first run or unreadable */ }
  return newState();
}
function saveState(file, state) { writeFileSync(`${file}.tmp`, JSON.stringify(state), { mode: 0o600 }); renameSync(`${file}.tmp`, file); }

async function main() {
  const dir = env.STATE_DIRECTORY, file = join(dir, "state.json");
  const state = loadState(file), now = Date.now();
  const seen = await check(state);
  const { messages, daily } = evaluate(state, seen, now);
  // Messages that couldn't be delivered wait in the state and go out on the next round.
  state.outbox = [...(state.outbox || []), ...messages].slice(-50);
  saveState(file, state);
  let failed = null;
  while (state.outbox.length && !failed) await say(state.outbox[0]).then(() => state.outbox.shift(), (e) => (failed = e));
  if (daily && !failed) {
    try {
      if (seen.ledger === null) await say(`${daily}\n🔴 Yedek alınamadı: ödeme kaydı okunamıyor`);
      else {
        let b = null; try { b = backup(join(dir, "backups"), seen.ledger, localDay(now)); } catch (e) { console.error(`backup failed: ${e.message}`); }
        if (b) await sendFile(b.file, b.name, `${daily}\nYedek: ${parseLedger(seen.ledger).length} satır, doğrulandı`);
        else await say(`${daily}\n🔴 Yedek alınamadı, sunucuda disk veya izin sorunu olabilir`);
      }
      state.lastDaily = localDay(now);
    } catch (e) { failed = e; }
  }
  saveState(file, state);
  if (failed) { console.error(failed.message); process.exitCode = 1; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
