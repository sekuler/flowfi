// Starts the real server.mjs with every outside service faked (mock.mjs) and signs test payments for it.
import { spawn } from "node:child_process";
import http from "node:http";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { PRICE_ATOMIC } from "../price.mjs";

export const PAY_TO = "0xB7D7DB9712E575B5E1b6b5c8687986fFA329b6C7";
const USDC = "0x3600000000000000000000000000000000000000";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function harness(PORT) {
  const dir = mkdtempSync(join(tmpdir(), "flowfi-agent-"));
  const MOCK_FILE = join(dir, "mock.json"), MOCK_LOG = join(dir, "calls.log"), LEDGER = join(dir, "payments.log");
  const B = `http://127.0.0.1:${PORT}`;
  let srv, out = "", ipn = 0;

  const set = (o = {}) => writeFileSync(MOCK_FILE, JSON.stringify({ balance: "1000000000", authUsed: "after-settle", kyberOut: "93000000", lifiOut: "92000000", ...o }));
  const calls = (type) => (existsSync(MOCK_LOG) ? readFileSync(MOCK_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.type === type) : []);
  async function start() {
    srv = spawn(process.execPath, ["--import", new URL("./mock.mjs", import.meta.url).href, fileURLToPath(new URL("../server.mjs", import.meta.url))],
      { env: { PATH: process.env.PATH, MOCK_FILE, MOCK_LOG, PAY_TO, PAYMENTS_FILE: LEDGER, NETWORK: "mainnet", CIRCLE_API_KEY: "test", PORT: String(PORT), PUBLIC_URL: B } });
    srv.stdout.on("data", (d) => (out += d)); srv.stderr.on("data", (d) => (out += d));
    for (let i = 0; i < 100; i++) { try { await fetch(`${B}/health`); return; } catch { await sleep(50); } }
    throw new Error(`server did not start:\n${out}`);
  }
  const stop = () => new Promise((r) => { if (srv.exitCode !== null || srv.signalCode) return r(); srv.on("exit", r); srv.kill("SIGKILL"); });

  async function sign(o = {}) {
    const acct = o.account || privateKeyToAccount(generatePrivateKey());
    const a = { from: acct.address, to: PAY_TO, value: PRICE_ATOMIC, validAfter: "0", validBefore: String(Math.floor(Date.now() / 1000) + (o.ttl ?? 300)), nonce: o.nonce || generatePrivateKey() };
    const signature = await acct.signTypedData({ domain: { name: "USDC", version: "2", chainId: 5042, verifyingContract: USDC },
      types: { TransferWithAuthorization: [{ name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" }, { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" }] },
      primaryType: "TransferWithAuthorization", message: { ...a, value: BigInt(PRICE_ATOMIC), validAfter: 0n, validBefore: BigInt(a.validBefore) } });
    const p = { x402Version: 2, accepted: { scheme: "exact", network: "eip155:5042", amount: PRICE_ATOMIC, asset: USDC, payTo: PAY_TO },
      payload: { signature: o.forge ? `0x${"11".repeat(65)}` : signature, authorization: a }, ...(o.extensions !== undefined ? { extensions: o.extensions } : {}), ...(o.resource !== undefined ? { resource: o.resource } : {}) };
    return Buffer.from(JSON.stringify(p)).toString("base64");
  }
  const fresh = () => `10.0.${ipn >> 8}.${ipn++ & 255}`;
  async function get(path, sig, ip = fresh()) {
    const r = await fetch(B + path, { headers: { "X-Forwarded-For": ip, ...(sig ? { "PAYMENT-SIGNATURE": String(sig) } : {}) } });
    return { status: r.status, asksPayment: !!r.headers.get("payment-required"), body: await r.json().catch(() => null) };
  }
  const raw = (method, path) => new Promise((ok, no) => { const r = http.request({ host: "127.0.0.1", port: PORT, method, path, headers: { "X-Forwarded-For": fresh() } }, (s) => { s.resume(); ok(s.statusCode); }); r.on("error", no); r.end(); });

  const clearCalls = () => rmSync(MOCK_LOG, { force: true });
  return { set, calls, clearCalls, sign, get, raw, start, restart: async () => { await stop(); await start(); }, stop: async () => { await stop(); rmSync(dir, { recursive: true, force: true }); } };
}
