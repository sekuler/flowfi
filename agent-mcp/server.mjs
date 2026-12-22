// FlowFi MCP server (https://agent.flowfi.finance/mcp): the Agent API as tools for AI assistants.
// It runs apart from the paid API, as its own user, with no key, no secret and nothing on disk: if it is attacked or
// falls over, payments go on. It keeps no sessions, so there is nothing to steal or to fill up.
import http from "node:http";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { usdcFee } from "../agent-api/bridge.mjs";
import { registerTools, INSTRUCTIONS } from "./tools.mjs";
import { createLimits, ipBucket } from "./limits.mjs";

const PORT = Number(process.env.PORT || 8403), HOST = "127.0.0.1"; // only the reverse proxy on this machine reaches it
const API = (process.env.API_URL || "http://127.0.0.1:8402").replace(/\/$/, "");
const PUBLIC_API = "https://agent.flowfi.finance", ORIGINS = ["https://agent.flowfi.finance", "https://flowfi.finance"];
const MAX_BODY = 64 * 1024, MAX_PAYMENT = 8 * 1024, MAX_ACTIVE = 48, MAX_ACTIVE_PER_IP = 12;
const num = (name) => (process.env[name] ? { [name]: Number(process.env[name]) } : {});
const { FREE_PER_MINUTE: perMinute, FREE_PER_DAY: perDay } = { ...num("FREE_PER_MINUTE"), ...num("FREE_PER_DAY") };

const limits = createLimits({ perMinute, perDay, onDayLimit: () => console.error("free price limit reached for today") });
const calls = {}, started = new Date().toISOString();
const count = (name) => { calls[name] = (calls[name] || 0) + 1; };

// ---------- the paid API ----------
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
async function api(path, query, { ip, payment }) {
  const pathAndQuery = `${path}?${new URLSearchParams(query)}`;
  const unclear = payment === undefined ? "Not available right now. Nothing was charged. Try again shortly." : "The connection was lost, and it is not known whether the payment went through. Call again with the SAME payment. Do not sign a new one.";
  const sig = payment === undefined ? null : b64(payment);
  if (sig && sig.length > MAX_PAYMENT) return { status: 400, error: "The payment is too large. You were not charged." };
  let r, body;
  try {
    // The caller's own address goes along, so the API's limits count the caller and not this server.
    r = await fetch(API + pathAndQuery, { headers: { "X-Forwarded-For": ip, ...(sig ? { "PAYMENT-SIGNATURE": sig } : {}) }, redirect: "error", signal: AbortSignal.timeout(90000) });
    body = await r.json();
  } catch { return { status: 502, error: unclear }; }
  let receipt = null; try { receipt = JSON.parse(Buffer.from(r.headers.get("payment-response") || "", "base64").toString("utf8")); } catch { /* none */ }
  let error = typeof body?.error === "string" ? body.error : unclear;
  if (error.startsWith("taker is not the wallet")) error = "wallet must be the wallet that signs the payment, because the funds go to it. You were not charged.";
  else error = error.replace(/PAYMENT-SIGNATURE/g, "payment").replace(/^taker holds/, "The wallet holds").replace(/\btaker\b/g, "wallet");
  return { status: r.status, body, receipt, error, url: PUBLIC_API + pathAndQuery };
}

// ---------- MCP ----------
const create = (ip) => {
  const server = new McpServer({ name: "flowfi", title: "FlowFi", version: "1.0.0", websiteUrl: "https://docs.flowfi.finance" }, { instructions: INSTRUCTIONS, capabilities: { tools: {} } });
  registerTools(server, { free: limits.free, api, usdcFee, ip, count });
  return server;
};
const quiet = { debug() {}, info() {}, warn() {}, error() {} };
const handlerFor = (ip) => createMcpHandler(() => create(ip), { responseMode: "json", maxSubscriptions: 0, keepAliveMs: 0, maxRequestBodySize: MAX_BODY, logger: quiet, onerror: () => {} });

// ---------- http ----------
const HEADERS = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Strict-Transport-Security": "max-age=31536000", "Referrer-Policy": "no-referrer" };
const send = (res, status, body, headers = {}) => { res.writeHead(status, { "Content-Type": "application/json", ...HEADERS, ...headers }); res.end(JSON.stringify(body)); };
const rpcError = (res, status, message, headers) => send(res, status, { jsonrpc: "2.0", id: null, error: { code: -32600, message } }, headers);

function clientIp(req) {
  const last = String(req.headers["x-forwarded-for"] || "").split(",").at(-1).trim(); // set by the proxy; only it can connect
  return ipBucket(last || req.socket.remoteAddress);
}
async function readBody(req) {
  const parts = []; let size = 0;
  for await (const part of req) { size += part.length; if (size > MAX_BODY) return null; parts.push(part); }
  return Buffer.concat(parts).toString("utf8");
}

const active = new Map(); let running = 0;
const server = http.createServer(async (req, res) => {
  const ip = clientIp(req);
  let counted = false, working = false;
  try {
    const path = String(req.url).split("?")[0];
    // The proxy passes on /mcp only, so this is for the monitor on this machine.
    if (path === "/internal/health" && req.method === "GET") return send(res, 200, { ok: true, started, calls, ...limits.usage() });
    if (path !== "/mcp" && path !== "/mcp/") return send(res, 404, { error: "Not found. The MCP endpoint is /mcp" });
    // A web page must not use its visitors to call this. No CORS headers are sent either.
    if (req.headers.origin && !ORIGINS.includes(req.headers.origin)) return rpcError(res, 403, "Origin not allowed");
    if (limits.tooMany(ip)) return rpcError(res, 429, "Too many requests, try again in a minute", { "Retry-After": "30" });
    if (req.method !== "POST") return rpcError(res, 405, "This is an MCP server. Add https://agent.flowfi.finance/mcp to your AI assistant; see docs.flowfi.finance", { Allow: "POST" });
    const busy = () => rpcError(res, 429, "Too many requests at once, try again shortly", { "Retry-After": "5" });
    if ((active.get(ip) || 0) >= MAX_ACTIVE_PER_IP) return busy();
    active.set(ip, (active.get(ip) || 0) + 1); counted = true;

    // Counted for its sender only until it is complete, so slow senders can't use up the places everybody shares.
    const raw = await readBody(req);
    if (raw === null) return rpcError(res, 413, "Request too large", { Connection: "close" });
    let parsedBody; try { parsedBody = JSON.parse(raw); } catch { return rpcError(res, 400, "Not valid JSON"); }
    // A batch would put hundreds of calls into one counted request. The protocol dropped batches in 2025.
    if (typeof parsedBody !== "object" || parsedBody === null || Array.isArray(parsedBody)) return rpcError(res, 400, "Send one message per request");

    if (running >= MAX_ACTIVE) return busy();
    running++; working = true;
    const headers = new Headers();
    for (const name of ["content-type", "accept", "mcp-protocol-version", "mcp-method", "mcp-name"]) if (typeof req.headers[name] === "string") headers.set(name, req.headers[name]);
    const answer = await handlerFor(ip).fetch(new Request("https://agent.flowfi.finance/mcp", { method: "POST", headers, body: raw }), { parsedBody });
    const body = Buffer.from(await answer.arrayBuffer());
    res.writeHead(answer.status, { ...Object.fromEntries(answer.headers), ...HEADERS });
    res.end(body);
  } catch (e) {
    console.error(`request failed: ${e?.name}: ${String(e?.message).slice(0, 200)}`);
    if (res.headersSent) res.end(); else rpcError(res, 500, "Internal error");
  } finally {
    if (working) running--;
    if (counted) { const left = active.get(ip) - 1; if (left > 0) active.set(ip, left); else active.delete(ip); }
  }
});
server.headersTimeout = 10000; server.requestTimeout = 20000; server.maxConnections = 512;
server.listen(PORT, HOST, () => console.log(`FlowFi MCP on ${HOST}:${PORT}, API ${API}`));
process.on("SIGTERM", () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 95000).unref(); });
