// A complete swap on Arc from a Circle agent wallet: pays 0.001 USDC for the transaction, checks it, then sends it.
//   node circle-swap.mjs <wallet> <from> <to> <amount> [--yes]
// Without --yes it stops before spending anything beyond the 0.001 USDC. Needs the Circle CLI 1.2.3 or newer, logged in.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";

export const API = process.env.FLOWFI_API || "https://agent.flowfi.finance";
const TOKENS = {
  USDC: { address: "0x3600000000000000000000000000000000000000", decimals: 6 },
  EURC: { address: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", decimals: 6 },
  CIRBTC: { address: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0", decimals: 8 },
  USYC: { address: "0x8a5D989Bbb96929F689B0200f435f53dA42bF490", decimals: 6 },
};
// The only contracts this agent will ever call: docs.flowfi.finance/technical/agent-api-security
const ROUTERS = ["0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6", "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5", "0xA4072583658Fae592A3506A42431cb6316a8d40b"];
export const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
export const units = (amount, decimals) => { const [i, f = ""] = amount.split("."); return BigInt(i + f.padEnd(decimals, "0")); };

// Never sign what an API returned without looking at it. Returns a reason to refuse, or null.
export function refuse(r, { wallet, from, amount }) {
  const t = TOKENS[from.toUpperCase()], want = units(amount, t.decimals);
  if (!r?.tx || !same(r.taker, wallet) || !same(r.tx.from, wallet)) return "the swap was built for another wallet";
  if (!ROUTERS.some((x) => same(x, r.tx.to))) return "the swap calls an unknown contract";
  if (r.tx.chainId !== 5042 || r.tx.value !== "0") return "wrong chain or value";
  const a = r.approval;
  if (a && (!same(a.token, t.address) || !same(a.tx.to, t.address) || !same(a.spender, r.tx.to) || a.tx.function !== "approve(address,uint256)"
    || !same(a.tx.args[0], r.tx.to) || BigInt(a.tx.args[1]) !== want)) return "the approval isn't for exactly this swap";
  return null;
}

// Arguments go to the CLI as a list, not through a shell.
export const circle = (args) => {
  const r = spawnSync("circle", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.error) throw new Error(`Could not run the Circle CLI: ${r.error.message}`);
  return { ok: r.status === 0, out: r.stdout.trim(), err: r.stderr.trim() };
};
export const fail = (text) => { console.error(text); process.exit(1); };

export function needCli() {
  const v = circle(["--version"]).out.match(/(\d+)\.(\d+)\.(\d+)/);
  if (!v || v.slice(1).map(Number).reduce((a, n) => a * 1000 + n, 0) < 1002003) fail(`Circle CLI 1.2.3 or newer is needed (found ${v?.[0] ?? "none"}). Update: npm install -g @circle-fin/cli@latest`);
}
// Asks the API and pays its 0.001 USDC from the wallet on `payOn`.
export function paidRequest(path, wallet, payOn = "ARC") {
  const paid = circle(["services", "pay", `${API}${path}`, "-X", "GET", "--address", wallet, "--chain", payOn, "--max-amount", "0.001", "--timeout", "60", "-q"]);
  if (!paid.ok) fail(`The API request failed:\n${paid.out}\n${paid.err}`);
  try { return JSON.parse(paid.out); } catch { return fail(`Unexpected answer:\n${paid.out}`); }
}
export async function confirm() {
  if (process.argv.includes("--yes")) return;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question("Send it? (y/n) "); rl.close();
  if (!/^y/i.test(answer)) fail("Nothing was sent.");
}
// Sends one transaction and waits for it. value: native coin in whole units, or null. Returns its hash.
export function send(name, tx, wallet, chain = "ARC", value = null) {
  const args = tx.args.map((a) => (typeof a === "string" ? a : JSON.stringify(a)));
  const s = circle(["wallet", "execute", tx.function, ...args, "--contract", tx.to, "--address", wallet, "--chain", chain, ...(value ? ["--amount", value] : []), "--output", "json"]);
  if (!s.ok) fail(`${name} failed:\n${s.out}\n${s.err}`);
  let d; try { d = JSON.parse(s.out); d = d.data ?? d; } catch { d = {}; }
  console.log(`${name}: ${d.state ?? "sent"} ${d.txHash ?? s.out}`);
  return d.txHash;
}

async function main() {
  const [wallet, from, to, amount] = process.argv.slice(2);
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet || "") || !TOKENS[from?.toUpperCase()] || !TOKENS[to?.toUpperCase()] || !/^\d+(\.\d+)?$/.test(amount || "")) fail("Usage: node circle-swap.mjs <wallet> <from> <to> <amount> [--yes]");
  needCli();
  const r = paidRequest(`/v1/swap?${new URLSearchParams({ from, to, amount, taker: wallet })}`, wallet);
  const no = refuse(r, { wallet, from, amount });
  if (no) fail(`Refused: ${no}.`);
  console.log(`${amount} ${r.from} -> about ${r.expectedOut} ${r.to} (at least ${r.minOut}) via ${r.source}, price impact ${r.priceImpactBps === null ? "unknown" : `${r.priceImpactBps / 100}%`}`);

  await confirm();
  if (r.approval) send("approve", r.approval.tx, wallet);
  send("swap", r.tx, wallet);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
