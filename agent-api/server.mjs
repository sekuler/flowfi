// FlowFi Agent API: swaps on Arc, transfers to and from Arc, and deposits into large USDC vaults on Arc, sold to AI agents per request over x402 (USDC on Arc or Base).
// Sources: the FlowFi route (FlowFi's own split router, see swap.mjs / flowfiRoute.mjs), KyberSwap, Uniswap and LI.FI.
// Payments are settled by Circle's Facilitator Service. No user funds are touched: /v1/quote returns prices, /v1/swap, /v1/bridge and /v1/earn return transactions the agent signs itself.
import http from "node:http";
import { isIPv6 } from "node:net";
import { randomBytes } from "node:crypto";
import { keccak256, toBytes, toHex, parseUnits, formatUnits, getAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { parseTaker, precheck, buildSwap, flowfiQuoteOut, priceImpactBps, usdcValue } from "./swap.mjs";
import { parseBridge, buildBridge, parseStatus, bridgeStatus, ASSETS, CHAINS } from "./bridge.mjs";
import { parseEarn, parseWallet, earnList, earnPositions, buildDeposit, buildWithdraw } from "./earn.mjs";
import { PRICE_ATOMIC as PRICE, PRICE_USDC } from "./price.mjs";
import { PAGES, PAID } from "./discovery.mjs";
import { readPayment, verifyPayment, requestHash, openLedger, paymentId, settledOnchain, findSettlement } from "./payments.mjs";
import { fileURLToPath } from "node:url";

// ---------- config ----------
const PORT = Number(process.env.PORT || 8402);
const HOST = process.env.HOST || "127.0.0.1"; // only the local reverse proxy (Caddy) may reach the app
// NETWORK must be set on purpose: a missing value must never quietly switch payments to testnet USDC.
if (process.env.NETWORK !== "mainnet" && process.env.NETWORK !== "testnet") throw new Error("Set NETWORK=mainnet (or NETWORK=testnet) in .env");
const TESTNET = process.env.NETWORK === "testnet";
const CHAIN_ID = TESTNET ? 5042002 : 5042;
const NETWORK = `eip155:${CHAIN_ID}`;
const USDC = "0x3600000000000000000000000000000000000000"; // same address on Arc mainnet and testnet
// Networks we accept payment on. Arc is primary; on mainnet, Base USDC is also accepted (set ACCEPT_BASE=false to turn off).
const PAY_NETWORKS = [
  { network: NETWORK, chainId: CHAIN_ID, asset: USDC, extra: { name: "USDC", version: "2", assetTransferMethod: "eip3009" } },
  ...(!TESTNET && process.env.ACCEPT_BASE !== "false"
    ? [{ network: "eip155:8453", chainId: 8453, asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", extra: { name: "USD Coin", version: "2", assetTransferMethod: "eip3009" } }]
    : []),
];
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const FACILITATOR = "https://api.circle.com/v1/facilitator/x402";
const CIRCLE_API_KEY = process.env.CIRCLE_API_KEY || ""; // mainnet
const PAY_TO = getAddress(process.env.PAY_TO);
// The seller key is only needed for keyless (testnet) use. With a Circle API key nothing is signed here, so keep it off the server.
let seller = null;
if (!CIRCLE_API_KEY) {
  if (!process.env.SELLER_PRIVATE_KEY) throw new Error("Set CIRCLE_API_KEY, or SELLER_PRIVATE_KEY for keyless testnet use");
  seller = privateKeyToAccount(process.env.SELLER_PRIVATE_KEY);
  if (seller.address !== PAY_TO) throw new Error("SELLER_PRIVATE_KEY does not belong to PAY_TO");
} else if (process.env.SELLER_PRIVATE_KEY) {
  console.warn("SELLER_PRIVATE_KEY is not needed with CIRCLE_API_KEY: remove it from .env");
}
const ledger = openLedger(process.env.PAYMENTS_FILE || fileURLToPath(new URL("./payments.log", import.meta.url)));
const inflight = new Set();              // payments being processed right now
const served = new Map();                // requestHash -> answer, so a lost response can be fetched again
const SERVED_TTL = 10 * 60 * 1000;

// Quote sources (all Arc mainnet liquidity; the payment network is separate).
const ARC_MAINNET = 5042;
const KYBER_API = "https://aggregator-api.kyberswap.com/arc/api/v1";
const KYBER_ROUTER = "0x6131b5fae19ea4f9d964eac0408e4408b66337b5";
const LIFI_API = "https://li.quest/v1";
const UNI_API = "https://trade-api.gateway.uniswap.org/v1";
const QUOTE_ADDRESS = "0x000000000000000000000000000000000000dEaD";
const TOKENS = {
  USDC: { address: "0x3600000000000000000000000000000000000000", decimals: 6 },
  EURC: { address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", decimals: 6 },
  CIRBTC: { address: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0", decimals: 8 },
  USYC: { address: "0x8a5D989Bbb96929F689B0200f435f53dA42bF490", decimals: 6 },
};
const SYMBOL = { USDC: "USDC", EURC: "EURC", CIRBTC: "cirBTC", USYC: "USYC" };

// ---------- helpers ----------
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const unb64 = (s) => JSON.parse(Buffer.from(s, "base64").toString("utf8"));
const timeout = (ms) => AbortSignal.timeout(ms);

const SECURITY_HEADERS = { "Strict-Transport-Security": "max-age=31536000", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" };

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, Retry-After", ...SECURITY_HEADERS, ...headers });
  res.end(JSON.stringify(body));
}

// Simple per-IP limit so nobody can burn the upstream quote APIs.
const hits = new Map();
function limited(address) {
  const now = Date.now();
  const ip = ipBucket(address);
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  hits.set(ip, arr);
  if (arr.length >= 30) return true;
  arr.push(now);
  return false;
}
// One IPv6 customer usually holds a whole /64, so the limit counts the /64, not the single address.
function ipBucket(address) {
  const a = String(address).replace(/^::ffff:(?=\d+\.)/i, "");
  if (!isIPv6(a)) return a;
  const [head, tail] = a.split("%")[0].split("::");
  const h = head ? head.split(":") : [], t = tail ? tail.split(":") : [];
  const full = tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(":");
}

// Quotes are worked out before the payment is settled (so a failed quote is never charged). To keep that from being
// used for free work: a wallet gets a limited number of unpaid tries, and only so many requests run at once. Wallets cost
// nothing to make, so the address they come from has a limit as well.
const MAX_ACTIVE = 24, MAX_ACTIVE_PER_PAYER = 6, MAX_UNPAID = 20, MAX_UNPAID_PER_IP = 25, UNPAID_WINDOW = 10 * 60 * 1000;
const active = new Map(); // payer -> requests running now
const unpaid = new Map(); // payer, or "ip " and an address -> times of work that ended without a payment
const recentUnpaid = (payer, now = Date.now()) => (unpaid.get(payer) || []).filter((t) => now - t < UNPAID_WINDOW);

setInterval(() => {
  const now = Date.now();
  for (const payer of unpaid.keys()) if (!recentUnpaid(payer, now).length) unpaid.delete(payer);
  for (const [ip, arr] of hits) if (!arr.some((t) => now - t < 60000)) hits.delete(ip);
  for (const [k, v] of served) if (now - v.at > SERVED_TTL) served.delete(k);
}, 60000).unref();
// X-Forwarded-For is believed only when the connection comes from the local proxy.
function clientIp(req) {
  const remote = req.socket.remoteAddress;
  const local = remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
  return (local && req.headers["x-forwarded-for"]?.split(",").at(-1).trim()) || remote;
}

// ---------- quotes ----------
async function kyber(from, to, amt) {
  try {
    const r = await fetch(`${KYBER_API}/routes?tokenIn=${from.address}&tokenOut=${to.address}&amountIn=${amt}&gasInclude=true&excludeRFQSources=true`,
      { headers: { "x-client-id": "flowfi" }, signal: timeout(8000) });
    const d = await r.json();
    const rs = d?.data?.routeSummary;
    if (!r.ok || !rs?.amountOut || String(d.data.routerAddress).toLowerCase() !== KYBER_ROUTER) return null;
    return { source: "KyberSwap", out: BigInt(rs.amountOut) };
  } catch { return null; }
}
async function lifi(from, to, amt) {
  try {
    const q = new URLSearchParams({ fromChain: String(ARC_MAINNET), toChain: String(ARC_MAINNET), fromToken: from.address, toToken: to.address,
      fromAmount: amt.toString(), fromAddress: QUOTE_ADDRESS, integrator: "flowfi", slippage: "0.005" });
    const headers = process.env.LIFI_API_KEY ? { "x-lifi-api-key": process.env.LIFI_API_KEY } : {};
    const r = await fetch(`${LIFI_API}/quote?${q}`, { headers, signal: timeout(10000) });
    const d = await r.json();
    if (!r.ok || !d?.estimate?.toAmount) return null;
    return { source: "LI.FI", out: BigInt(d.estimate.toAmount) };
  } catch { return null; }
}
async function uniswap(from, to, amt) {
  if (!process.env.UNISWAP_API_KEY) return null;
  try {
    const r = await fetch(`${UNI_API}/quote`, {
      method: "POST", signal: timeout(10000),
      headers: { "Content-Type": "application/json", "x-api-key": process.env.UNISWAP_API_KEY, "x-universal-router-version": "2.1.2" },
      body: JSON.stringify({ type: "EXACT_INPUT", amount: amt.toString(), tokenIn: from.address, tokenOut: to.address,
        tokenInChainId: String(ARC_MAINNET), tokenOutChainId: String(ARC_MAINNET), swapper: QUOTE_ADDRESS,
        slippageTolerance: 0.5, routingPreference: "BEST_PRICE", protocols: ["V2", "V3", "V4"] }),
    });
    const d = await r.json();
    if (!r.ok || d?.routing !== "CLASSIC" || !d?.quote?.output?.amount) return null;
    return { source: "Uniswap", out: BigInt(d.quote.output.amount) };
  } catch { return null; }
}

function parseQuery(url) {
  const f = (url.searchParams.get("from") || "").toUpperCase();
  const t = (url.searchParams.get("to") || "").toUpperCase();
  const a = url.searchParams.get("amount") || "";
  if (!TOKENS[f] || !TOKENS[t] || f === t) return { error: `from/to must be two different tokens of: ${Object.values(SYMBOL).join(", ")}` };
  if (!/^\d+(\.\d+)?$/.test(a) || Number(a) <= 0 || Number(a) > 1e9) return { error: "amount must be a positive number, e.g. 100" };
  let amt;
  if ((a.split(".")[1] || "").length > TOKENS[f].decimals) return { error: "amount has too many decimals" };
  try { amt = parseUnits(a, TOKENS[f].decimals); } catch { return { error: "amount is not valid" }; }
  if (amt <= 0n) return { error: "amount is too small" };
  return { f, t, a, amt };
}

async function bestQuote({ f, t, a, amt }) {
  const from = TOKENS[f], to = TOKENS[t];
  const [ff, ...others] = await Promise.all([flowfiQuoteOut(from, to, amt), kyber(from, to, amt), lifi(from, to, amt), uniswap(from, to, amt)]);
  const all = others.filter(Boolean).map((q) => {
    const real = ff?.verified?.[q.source];
    return real !== undefined && real < q.out ? { ...q, out: real } : q; // never list a source above what it really pays
  });
  if (ff) all.push({ source: "FlowFi", out: ff.out });
  if (!all.length) return null;
  // Most output first; on a tie the FlowFi route goes first (same amount for the agent).
  all.sort((x, y) => (y.out > x.out ? 1 : y.out < x.out ? -1 : x.source === "FlowFi" ? -1 : y.source === "FlowFi" ? 1 : 0));
  const fmt = (q) => ({ source: q.source, amountOut: formatUnits(q.out, to.decimals), amountOutRaw: q.out.toString() });
  return {
    chain: "Arc mainnet", chainId: ARC_MAINNET,
    from: SYMBOL[f], to: SYMBOL[t], amountIn: a,
    best: fmt(all[0]), quotes: all.map(fmt),
    priceImpactBps: await priceImpactBps(f, t, amt, all[0].out, TOKENS), // 100 = 1% worse than a small swap; null if unknown
    validForSeconds: 30, timestamp: new Date().toISOString(),
  };
}

// ---------- x402 ----------
function requirements() {
  return PAY_NETWORKS.map((n) => ({
    scheme: "exact", network: n.network, amount: PRICE, asset: n.asset, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: n.extra,
  }));
}
// What it costs and how to call it (discovery.mjs), as x402 clients and marketplaces read it.
function paymentRequired(path, error = "Payment required") {
  const { resource, bazaar } = PAID[path];
  return { x402Version: 2, error, resource: { url: `${PUBLIC_URL}${path}`, ...resource }, accepts: requirements(), extensions: { bazaar } };
}

async function sellerProof(purpose, method, body, net) {
  const issuedAt = Math.floor(Date.now() / 1000), expiresAt = issuedAt + 300;
  const nonce = toHex(randomBytes(32));
  const signature = await seller.signTypedData({
    domain: { name: "Circle Facilitator Seller Request", version: "1", chainId: net.chainId },
    types: { SellerRequest: [
      { name: "purpose", type: "string" }, { name: "method", type: "string" }, { name: "bodyHash", type: "bytes32" },
      { name: "network", type: "string" }, { name: "payTo", type: "address" }, { name: "nonce", type: "bytes32" },
      { name: "issuedAt", type: "uint64" }, { name: "expiresAt", type: "uint64" } ] },
    primaryType: "SellerRequest",
    message: { purpose, method, bodyHash: keccak256(toBytes(body)), network: net.network, payTo: PAY_TO, nonce,
      issuedAt: BigInt(issuedAt), expiresAt: BigInt(expiresAt) },
  });
  const env = { version: 1, signature, network: net.network, payTo: PAY_TO, nonce, issuedAt, expiresAt };
  return Buffer.from(JSON.stringify(env)).toString("base64url");
}

async function facilitator(purpose, method, path, body = "", net = PAY_NETWORKS[0]) {
  // With an API key (mainnet) Circle expects only the key; the seller proof is for keyless use.
  const headers = CIRCLE_API_KEY ? {} : { "Facilitator-Seller-Proof": await sellerProof(purpose, method, body, net) };
  if (method === "POST") headers["Content-Type"] = "application/json";
  if (CIRCLE_API_KEY) headers.Authorization = `Bearer ${CIRCLE_API_KEY}`;
  const r = await fetch(`${FACILITATOR}${path}`, { method, headers, body: method === "POST" ? body : undefined, signal: timeout(20000) });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: r.status, json };
}

// Returns { ok, tx, payer } once Circle reports the payment completed; never serves on "pending".
async function settle(paymentPayload, req) {
  const net = PAY_NETWORKS.find((n) => n.network === req.network);
  const body = JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements: req });
  const s = await facilitator("settle", "POST", "/settle", body, net);
  if (s.json?.success) return { ok: true, tx: s.json.transaction, payer: s.json.payer };
  const st = s.json?.extensions?.["settlement-status"];
  if (s.json?.errorReason === "settlement_pending" && st?.paymentId) {
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      // GET status: body is empty, so bodyHash = keccak256 of an empty string.
      const p = await facilitator("status", "GET", `/status/${encodeURIComponent(st.paymentId)}`, "", net);
      if (p.json?.status === "completed") return { ok: true, tx: p.json.transaction, payer: p.json.payer };
      if (p.json?.status === "failed") return { ok: false, status: 200, reason: p.json.reason || "failed" };
    }
    return { ok: false, pending: true, reason: "settlement_pending" };
  }
  console.error("settle rejected:", s.status, JSON.stringify(s.json));
  // 5xx: we don't know whether money moved.
  return { ok: false, status: s.status, pending: s.status >= 500, reason: s.json?.errorReason || `facilitator_${s.status}` };
}

function checkPayload(p, req) {
  const a = p?.accepted || {};
  const auth = p?.payload?.authorization || {};
  if (p?.x402Version !== 2) return "x402Version must be 2";
  if (a.scheme !== req.scheme || a.network !== req.network || String(a.amount) !== req.amount) return "payment does not match requirements";
  if (String(a.asset).toLowerCase() !== String(req.asset).toLowerCase() || String(a.payTo).toLowerCase() !== PAY_TO.toLowerCase()) return "wrong asset or payTo";
  if (String(auth.to || "").toLowerCase() !== PAY_TO.toLowerCase() || String(auth.value) !== req.amount) return "authorization does not match";
  return null;
}

// ---------- transfer status (free) ----------
// Looked up at Circle and onchain, so it has a cache and a limit for everybody together, besides the one per IP.
const statuses = new Map(); // from:tx -> { at, body }
const STATUS_TTL = 4000, STATUS_PER_MINUTE = 240;
let statusCalls = [];
function lookupsUsedUp(now = Date.now()) {
  statusCalls = statusCalls.filter((t) => now - t < 60000);
  if (statusCalls.length >= STATUS_PER_MINUTE) return true;
  statusCalls.push(now);
  return false;
}
async function status(res, url) {
  const q = parseStatus(url);
  if (q.error) return send(res, 400, { error: q.error });
  const key = `${q.from}:${q.tx}:${q.wallet}`, now = Date.now(), hit = statuses.get(key);
  if (hit && now - hit.at < (hit.body.state === "delivered" ? 600000 : STATUS_TTL)) return send(res, 200, hit.body);
  if (lookupsUsedUp(now)) return send(res, 429, { error: "Too many status requests right now. Try again shortly." }, { "Retry-After": "15" });
  const body = await bridgeStatus(q).catch(() => null);
  if (!body) return send(res, 503, { error: "The transfer could not be looked up right now. Try again shortly." }, { "Retry-After": "10" });
  if (statuses.size > 5000) statuses.clear();
  statuses.set(key, { at: now, body });
  return send(res, 200, body);
}

// ---------- vaults and positions (free) ----------
async function earn(res, url) {
  const wallet = url.pathname.endsWith("/position") ? parseWallet(url) : null;
  if (wallet?.error) return send(res, 400, { error: wallet.error });
  // The list is kept for a minute, so only positions count towards the shared limit.
  if (wallet && lookupsUsedUp()) return send(res, 429, { error: "Too many lookups right now. Try again shortly." }, { "Retry-After": "15" });
  const body = await (wallet ? earnPositions(wallet) : earnList()).catch(() => null);
  return body ? send(res, 200, body) : send(res, 503, { error: "Arc could not be read right now. Try again shortly." }, { "Retry-After": "10" });
}

// ---------- routes ----------
const server = http.createServer(async (req, res) => {
  try {
    let url;
    try { url = new URL(req.url, PUBLIC_URL); } catch { return send(res, 400, { error: "Bad request path" }); }
    const read = req.method === "GET" || req.method === "HEAD"; // uptime checks use HEAD
    const ip = clientIp(req);
    if (req.method === "OPTIONS") return send(res, 204, {}, { "Access-Control-Allow-Headers": "PAYMENT-SIGNATURE, Content-Type" });
    const page = Object.hasOwn(PAGES, url.pathname) ? PAGES[url.pathname] : null;
    if (page && read) {
      res.writeHead(200, { "Content-Type": page[0], "Cache-Control": "no-store", ...(url.pathname === "/" ? {} : { "Access-Control-Allow-Origin": "*" }), ...SECURITY_HEADERS });
      return res.end(page[1]);
    }
    if (url.pathname === "/health") return send(res, 200, { ok: true, network: NETWORK, networks: PAY_NETWORKS.map((n) => n.network), payTo: PAY_TO, priceUsdc: PRICE_USDC });
    const isSwap = url.pathname === "/v1/swap", isBridge = url.pathname === "/v1/bridge", isStatus = url.pathname === "/v1/bridge/status";
    const isEarn = url.pathname === "/v1/earn" || url.pathname === "/v1/earn/position"; // free
    const earnAction = url.pathname === "/v1/earn/deposit" ? "deposit" : url.pathname === "/v1/earn/withdraw" ? "withdraw" : null;
    const isPaid = Object.hasOwn(PAID, url.pathname);
    if ((page || isPaid || isStatus || isEarn) && !read) return send(res, 405, { error: "Use GET. The parameters go into the address." }, { Allow: "GET, HEAD, OPTIONS" });
    if (!isPaid && !isStatus && !isEarn) return send(res, 404, { error: "Not found. Use GET /v1/quote?from=USDC&to=EURC&amount=100, /v1/swap?from=USDC&to=EURC&amount=100&taker=0x..., /v1/bridge?token=USDC&from=base&to=arc&amount=100&taker=0x... or /v1/earn (free). How to use it: /skill.md" });
    if (limited(ip)) return send(res, 429, { error: "Too many requests, try again in a minute." });
    if (isStatus) return status(res, url);
    if (isEarn) return earn(res, url);

    // Marketplaces and Circle's CLI look at an address without any parameters first, and expect the terms, not an error.
    // A request that does have parameters is still checked before anybody is asked to pay.
    const terms = () => { const pr = paymentRequired(url.pathname); return send(res, 402, pr, { "PAYMENT-REQUIRED": b64(pr) }); };
    const sig = req.method === "GET" ? req.headers["payment-signature"] : undefined;
    if (!sig && ![...url.searchParams.values()].some(Boolean)) return terms();

    const tk = isSwap || isBridge || earnAction ? parseTaker(url) : {};
    const q = earnAction ? parseEarn(url, earnAction) : isBridge ? parseBridge(url, tk.taker) : parseQuery(url);
    if (q.error || tk.error) return send(res, 400, { error: q.error || tk.error });
    if (tk.bridgeTo && (!isSwap || tk.bridgeTo === "arc" || !Object.hasOwn(CHAINS, tk.bridgeTo) || !ASSETS[q.t]?.on[tk.bridgeTo])) return send(res, 400, { error: `bridgeTo works only on /v1/swap, for a chain that ${SYMBOL[q.t] || "the token"} can be moved to: ${Object.keys(ASSETS[q.t]?.on || {}).filter((c) => c !== "arc").join(", ") || "none"}` });
    const allReqs = requirements();
    if (!sig) return terms();

    let payload;
    try { payload = unb64(sig); } catch { return send(res, 400, { error: "PAYMENT-SIGNATURE is not valid base64 JSON" }); }
    // Match the payment to the network the agent chose (Arc or Base).
    const reqs = allReqs.find((r) => r.network === payload?.accepted?.network);
    const bad = reqs ? checkPayload(payload, reqs) : "unsupported network";
    if (bad) { const pr = paymentRequired(url.pathname, bad); return send(res, 402, pr, { "PAYMENT-REQUIRED": b64(pr) }); }
    const pay = readPayment(payload, reqs.network);
    if (pay.error) { const pr = paymentRequired(url.pathname, pay.error); return send(res, 402, pr, { "PAYMENT-REQUIRED": b64(pr) }); }
    const hash = requestHash(sig, url.pathname + url.search);
    const refuse = (reason) => { const pr = paymentRequired(url.pathname, reason); return send(res, 402, pr, { "PAYMENT-REQUIRED": b64(pr) }); };
    // Same payment, same request, already answered: give the same answer again, no new work, no new charge.
    const again = served.get(hash);
    if (again && Date.now() - again.at <= SERVED_TTL) return send(res, 200, again.body, again.headers);
    if (ledger.isUsed(pay.key)) return refuse("this payment was already used");
    if (inflight.has(pay.key)) return send(res, 409, { error: "This payment is being processed. Retry shortly with the same PAYMENT-SIGNATURE." });
    const waiting = ledger.pendingHash(pay.key);
    if (waiting && waiting !== hash) return refuse("this payment belongs to another request");
    const retry = waiting === hash; // settlement outcome unknown last time
    const payer = String(pay.auth.from).toLowerCase();
    const busy = (error, after) => send(res, 429, { error }, { "Retry-After": String(after) });
    if (!retry && recentUnpaid(payer).length >= MAX_UNPAID) return busy("Too many unpaid requests from this wallet. You were not charged. Try again in a few minutes.", 120);
    const place = `ip ${ipBucket(ip)}`;
    if (!retry && recentUnpaid(place).length >= MAX_UNPAID_PER_IP) return busy("Too many unpaid requests from this address. You were not charged. Try again in a few minutes.", 120);
    if (inflight.size >= MAX_ACTIVE || (active.get(payer) || 0) >= MAX_ACTIVE_PER_PAYER) return busy("Too many requests at once. You were not charged for this one. Retry with the same PAYMENT-SIGNATURE.", 3);

    inflight.add(pay.key);
    active.set(payer, (active.get(payer) || 0) + 1);
    let worked = false, paid = retry;
    try {
      const net = PAY_NETWORKS.find((n) => n.network === reqs.network);
      if (!retry) {
        const v = await verifyPayment(pay, net);
        if (v?.unavailable) return send(res, 503, { error: "Could not check the payment right now. You were not charged. Try again." });
        if (v) return refuse(v.error);
      }
      // Idempotency key made from the signed payment, so a retry never charges twice. It is the only extension Circle gets:
      // an id the payer sent is dropped, and so is the description of this API that x402 clients send back from the 402.
      payload.extensions = { "payment-identifier": { info: { required: true, id: paymentId(pay.key) } } };
      const { url: at, description, mimeType } = payload.resource ?? {};
      if (payload.resource) payload.resource = { url: at, description, mimeType };

      // Do the work first: if it fails, the agent is not charged.
      let quote;
      worked = true;
      if (isSwap || isBridge || earnAction) {
        // The output goes to the taker, so a swap built for somebody else's address is how an agent gets robbed.
        // A payer who really uses a separate trading wallet has to say so.
        if (String(pay.auth.from).toLowerCase() !== tk.taker.toLowerCase() && !tk.otherTaker) {
          worked = false;
          return send(res, 400, { error: `taker is not the wallet that signed the payment. The funds would go to taker. If you own both wallets, add allowOtherTaker=true.${retry ? "" : " You were not charged."}` });
        }
        if (earnAction) {
          const feeDue = !retry && payer === tk.taker.toLowerCase() && reqs.network === `eip155:${ARC_MAINNET}` ? BigInt(PRICE) : 0n;
          const b = earnAction === "deposit" ? await buildDeposit(q, tk.taker, () => precheck(TOKENS.USDC, q.amt, tk.taker, feeDue, "deposit")) : await buildWithdraw(q, tk.taker, feeDue);
          if (!b.ok) return send(res, b.status, { error: retry ? b.error : `${b.error} You were not charged.` });
          quote = b.result;
        }
        if (isBridge) {
          const feeDue = !retry && payer === tk.taker.toLowerCase() && reqs.network === `eip155:${CHAINS[q.from].id}` ? BigInt(PRICE) : 0n;
          const b = await buildBridge(q, (t, v) => usdcValue(t, v, TOKENS), feeDue);
          if (!b.ok) return send(res, b.status, { error: retry ? b.error : `${b.error} You were not charged.` });
          quote = b.result;
        }
      }
      if (isSwap) {
        const samePayer = reqs.network === `eip155:${ARC_MAINNET}` && String(pay.auth.from).toLowerCase() === tk.taker.toLowerCase();
        const pre = await precheck(TOKENS[q.f], q.amt, tk.taker, samePayer && !retry ? BigInt(PRICE) : 0n);
        if (pre) return send(res, 400, { error: retry ? pre : `${pre}. You were not charged.` });
        const b = await buildSwap(q, tk.taker, TOKENS, SYMBOL, tk.maxImpactBps);
        if (!b.ok) return send(res, b.status, { error: retry ? b.error : `${b.error} You were not charged.` });
        quote = b.result;
        if (tk.bridgeTo) quote.next = { when: "confirmed", request: `/v1/bridge?token=${quote.to}&from=arc&to=${tk.bridgeTo}&amount=${quote.minOut}&taker=${tk.taker}`, note: "The amount is the guaranteed minimum. Use the received amount from the swap's receipt to move all of it." };
      } else if (!isBridge && !earnAction) {
        quote = await bestQuote(q);
        if (!quote) return send(res, 404, { error: `No route found for this pair and amount.${retry ? "" : " You were not charged."}` });
      }

      ledger.markPending(pay.key, hash);
      let s;
      try { s = await settle(payload, reqs); }
      catch (e) { console.error("settle error:", e?.message); s = { ok: false, pending: true }; }
      // Trust, but check: a success must be for this payer and visible onchain. If the chain can't be read, Circle's answer stands.
      if (s.ok && s.payer && String(s.payer).toLowerCase() !== payer) {
        console.error(`settle answer names another payer (${s.payer} instead of ${payer})`);
        s = { ok: false, pending: true };
      } else if (s.ok && (await settledOnchain(pay, net)) === false) {
        console.error(`settle reported ${s.tx} but the authorization is still unused onchain`);
        s = { ok: false, pending: true };
      }
      if (!s.ok) {
        // Unclear outcome (also when a retry is refused because the payment already went through): the chain decides.
        const unclear = s.pending || retry || s.status === 409 || s.reason === "invalid_transaction_state";
        const found = unclear ? await findSettlement(pay, net) : { open: true };
        if (found.paid) s = { ok: true, tx: found.paid, payer: pay.auth.from };
        else if (found.dead) {
          ledger.clear(pay.key);
          return refuse(`Payment not settled: ${found.dead}`);
        }
        // Still unknown: no new PAYMENT-REQUIRED header, so the agent doesn't sign (and pay) a second time.
        else if (found.unavailable || s.pending || (retry && s.status !== 200)) {
          paid = true; // may still settle: doesn't count as free work
          return send(res, 503, { error: "Payment is still settling. Retry this same request with the SAME PAYMENT-SIGNATURE. Do not sign a new payment." }, { "Retry-After": "5" });
        } else {
          ledger.clear(pay.key);
          // Our own access to Circle failed: not the payer's fault, and nothing was sent.
          if (s.status === 401 || s.status === 429) { paid = true; return send(res, 503, { error: "Payments are unavailable right now. You were not charged. Try again shortly." }, { "Retry-After": "30" }); }
          return refuse(`Payment not settled: ${s.reason}`);
        }
      }
      paid = true;
      ledger.markUsed(pay.key);
      const headers = { "PAYMENT-RESPONSE": b64({ success: true, transaction: s.tx, network: reqs.network, payer: s.payer }) };
      served.set(hash, { at: Date.now(), body: quote, headers });
      console.log(`paid ${PRICE_USDC} USDC on ${reqs.network} by ${s.payer} tx ${s.tx} | ${earnAction ? `earn ${earnAction} ${q.a} USDC ${q.vault}` : isBridge ? `bridge ${q.a} ${q.token} ${q.from}->${q.to}` : `${isSwap ? "swap" : "quote"} ${q.a} ${q.f}->${q.t} via ${isSwap ? quote.source : quote.best.source}`}`);
      return send(res, 200, quote, headers);
    } finally {
      inflight.delete(pay.key);
      const left = active.get(payer) - 1;
      if (left > 0) active.set(payer, left); else active.delete(payer);
      if (worked && !paid) for (const who of [payer, place]) unpaid.set(who, [...recentUnpaid(who), Date.now()]);
    }
  } catch (e) {
    console.error(e);
    if (res.headersSent) return res.end();
    return send(res, 500, { error: "Internal error" });
  }
});

server.listen(PORT, HOST, () => console.log(`FlowFi Agent API on ${HOST}:${PORT} | ${PAY_NETWORKS.map((n) => n.network).join(", ")} | payTo ${PAY_TO} | price ${PRICE_USDC} USDC`));

// On restart (deploy), let requests that are taking a payment finish before exiting.
process.on("SIGTERM", () => {
  console.log("stopping: finishing open requests");
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 45000).unref();
});
