#!/usr/bin/env node
// FlowFi for an agent with its own Circle agent wallet. One file, no packages: read it before you run it. ../SKILL.md says
// when to use it; `node flowfi.mjs` lists what it can do.
// It talks to agent.flowfi.finance, which prepares a transaction for 0.001 USDC and can't send anything, and to the Circle
// CLI on this computer, which signs and sends. Rules:
//  - preparing sends nothing. `send` sends what was shown, or something at least as good, or nothing
//  - every transaction is checked here, field by field, against fixed contract addresses. What the API says about it is
//    never taken on trust: a broken-into API must not be able to take more than its 0.001 USDC
//  - assets only move within the wallet that pays. There is no way to name another recipient
//  - a job is sent once. If its end is unknown it stays closed, and the wallet's history has the last word
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

// Only the tests, which run on this computer, can put something else in place of the real addresses.
const local = (v, real) => (/^http:\/\/127\.0\.0\.1:\d+$/.test(v || "") ? v : real);
const API = local(process.env.FLOWFI_TEST_API, "https://agent.flowfi.finance"), ARC_RPC = local(process.env.FLOWFI_TEST_RPC, "https://rpc.mainnet.arc.io"), CIRCLE = local(process.env.FLOWFI_TEST_CIRCLE, "https://agentic-wallet.circle.com");
const PRICE = "0.001"; // USDC per answer
const FRESH = 40000;   // a prepared transaction older than this is prepared again before it is sent
const SLACK = 9975n;   // what is promised is 0.25% under the first answer, so that a second one can still keep the promise

// ---------- what may be touched ----------
// Fixed on purpose. The same list, with sources: https://docs.flowfi.finance/technical/agent-api-security
export const CHAINS = {
  arc: { name: "Arc", id: 5042, cli: "ARC", domain: "26", gas: "USDC", tx: "https://arc.etherscan.io/tx/" },
  base: { name: "Base", id: 8453, cli: "BASE", domain: "6", gas: "ETH", tx: "https://basescan.org/tx/" },
  ethereum: { name: "Ethereum", id: 1, cli: "ETH", domain: "0", gas: "ETH", tx: "https://etherscan.io/tx/" },
  arbitrum: { name: "Arbitrum", id: 42161, cli: "ARB", domain: "3", gas: "ETH", tx: "https://arbiscan.io/tx/" },
};
export const TOKENS = {
  USDC: { decimals: 6, on: { arc: "0x3600000000000000000000000000000000000000", base: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", ethereum: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", arbitrum: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" } },
  EURC: { decimals: 6, id: "0x6ca9e29fa53becc29becaf4a90b9ca7a995ad4d2234880da13ca38c657fb241c", manager: "0x8c27579e24F9f19D96724e19fC059dAcd1469e10",
    on: { arc: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", base: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", ethereum: "0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c" } },
  cirBTC: { decimals: 8, id: "0x3d26699fb5d40190fc3fa0dcbc1cd24e558355043c1997572ff9fd6efbb3fdca", manager: "0xa1DB0FDA2d1BfEBE2E5701FE73b252bc2b25700E",
    on: { arc: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0", ethereum: "0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E" } },
  USYC: { decimals: 6, on: { arc: "0x8a5D989Bbb96929F689B0200f435f53dA42bF490" } },
};
const ROUTERS = { flowfi: "0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6", kyber: "0x6131B5fae19EA4f9D964eAc0408E4408b66337b5", lifi: "0xA4072583658Fae592A3506A42431cb6316a8d40b" };
const TOKEN_MESSENGER = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d", TRANSFER_SERVICE = "0x431871229103b780868f8C6BB820cd16ECf942BC";
export const VAULTS = { aave: { id: "aave-usdc", name: "Aave", at: "0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d" }, galaxy: { id: "galaxy-usdc", name: "Galaxy", at: "0x8E357432CC12ff425c36432F312968aEb16112AF" }, keyrock: { id: "keyrock-usdc", name: "Keyrock", at: "0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123" } };
const SPEEDS = new Set(["1000", "2000"]); // Circle's two finality levels: fast and standard
const FORWARD_HOOK = "0x636374702d666f72776172640000000000000000000000000000000000000000", ZERO32 = `0x${"0".repeat(64)}`, MAX = (2n ** 256n - 1n).toString();

// ---------- numbers and words ----------
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const units = (amount, decimals) => { const m = /^(\d{1,15})(?:\.(\d+))?$/.exec(String(amount)); if (!m || (m[2] || "").length > decimals) throw new Error("not an amount"); return BigInt(m[1] + (m[2] || "").padEnd(decimals, "0")); };
const plain = (v, d) => { const s = v.toString().padStart(d + 1, "0"); return `${s.slice(0, -d)}.${s.slice(-d)}`.replace(/\.?0+$/, ""); };
// For people: 0.935653 EURC is shown as 0.9356. Always rounded down.
const short = (v, token) => { const d = TOKENS[token].decimals, keep = token === "cirBTC" ? 6 : 4, cut = 10n ** BigInt(d - keep); return v >= cut ? plain((v / cut) * cut, d) : plain(v, d); };
const is = (fn) => { try { return fn() === true; } catch { return false; } }; // an answer in the wrong shape is a "no", not a crash
const APPROVE = "approve(address,uint256)";
const approves = (tx, { token, spender, amount }) => same(tx.to, token) && tx.function === APPROVE && tx.value === "0" && tx.args.length === 2 && same(tx.args[0], spender) && tx.args[1] === amount.toString();

// ---------- the checks ----------
// Each returns a reason to refuse, or null.
const oneWallet = (steps, wallet, chain) => steps.every((s) => same(s.tx.from, wallet) && s.tx.chainId === CHAINS[chain].id && Array.isArray(s.tx.args));

// The least the swap itself pays to the wallet, read from its own arguments; null if it isn't exactly the swap asked for.
// The routers revert when less than that arrives, whatever contracts the route goes through inside them. That is why those
// (callTarget, callTo, approveTo) aren't compared with a list: a route that keeps the input can't end well, it only reverts.
function enforcedByRouter(tx, { wallet, tokenIn, tokenOut, amount }) {
  const a = tx.args, fn = tx.function;
  if (same(tx.to, ROUTERS.flowfi)) return fn.startsWith("swap(address,address,uint256,uint256,(") && a.length === 7 && same(a[0], tokenIn) && same(a[1], tokenOut) && a[2] === amount && same(a[5], wallet) ? BigInt(a[3]) : null;
  if (same(tx.to, ROUTERS.kyber)) {
    const d = fn.startsWith("swap((address,address,bytes,(") ? a[0][3] : fn.startsWith("swapSimpleMode(address,(") ? a[1] : null;
    // Flag 1 would let the router lower the minimum along with what it spends.
    return d && same(d[0], tokenIn) && same(d[1], tokenOut) && same(d[6], wallet) && d[7] === amount && (BigInt(d[9]) & 1n) === 0n && d[10] === "0x" ? BigInt(d[8]) : null;
  }
  if (same(tx.to, ROUTERS.lifi)) {
    const steps = fn.startsWith("swapTokensSingleV3ERC20ToERC20(") ? [a[5]] : fn.startsWith("swapTokensMultipleV3ERC20ToERC20(") ? a[5] : [];
    return steps.length && same(a[3], wallet) && same(steps[0][2], tokenIn) && steps[0][4] === amount && same(steps.at(-1)[3], tokenOut) ? BigInt(a[4]) : null;
  }
  return null;
}
function checkSwap(r, { from, to, amount }, wallet) {
  const f = TOKENS[from], t = TOKENS[to], want = units(amount, f.decimals), all = [...(r.approval ? [{ tx: r.approval.tx }] : []), { tx: r.tx }];
  if (!is(() => same(r.taker, wallet) && oneWallet(all, wallet, "arc"))) return "the swap was built for another wallet or network";
  if (!Object.values(ROUTERS).some((x) => same(x, r.tx.to)) || r.tx.value !== "0") return "the swap calls an unknown contract";
  if (r.approval && !is(() => approves(r.approval.tx, { token: f.on.arc, spender: r.tx.to, amount: want }))) return "the approval isn't for exactly this swap";
  let least = null; try { least = enforcedByRouter(r.tx, { wallet, tokenIn: f.on.arc, tokenOut: t.on.arc, amount: want.toString() }); } catch { /* not a swap we can read */ }
  if (least === null) return "it isn't the swap that was asked for";
  if (!is(() => least > 0n && least >= units(r.minOut, t.decimals) && units(r.minOut, t.decimals) * 100n >= units(r.expectedOut, t.decimals) * 98n)) return "the guaranteed minimum is too low";
  return null;
}
function checkBridge(r, { token, from, to, amount }, wallet) {
  const t = TOKENS[token], coin = t.on[from], usdc = TOKENS.USDC.on[from], want = units(amount, t.decimals);
  if (!is(() => r.steps.length > 0 && r.steps.length <= 3 && same(r.wallet, wallet) && oneWallet(r.steps, wallet, from))) return "the transfer was built for another wallet or network";
  const tx = r.steps.at(-1).tx, a = tx.args, before = r.steps.slice(0, -1).map((s) => s.tx);
  if (token === "USDC") {
    if (!same(tx.to, TOKEN_MESSENGER)) return "the transfer calls an unknown contract";
    if (!is(() => tx.function.startsWith("depositForBurnWithHook(") && tx.value === "0" && a[0] === want.toString() && a[1] === CHAINS[to].domain && same(a[2], `0x${"0".repeat(24)}${wallet.slice(2)}`) && same(a[3], coin) && a[4] === ZERO32 && SPEEDS.has(a[6]) && same(a[7], FORWARD_HOOK))) return "amount, destination or recipient is wrong";
    if (!is(() => r.fee.token === "USDC" && BigInt(a[5]) === units(r.fee.amount, 6) && BigInt(a[5]) + units(r.receiveAtLeast, 6) <= want)) return "the delivery fee is higher than the answer says";
    if (!before.every((x) => is(() => approves(x, { token: coin, spender: TOKEN_MESSENGER, amount: want })))) return "an approval isn't for exactly this transfer";
    return null;
  }
  if (!same(tx.to, TRANSFER_SERVICE)) return "the transfer calls an unknown contract";
  if (!is(() => tx.function.startsWith("crossChainTransfer(") && same(a[0], t.id) && a[1] === want.toString() && a[2] === CHAINS[to].domain && same(a[3], wallet) && a[4] === ZERO32 && SPEEDS.has(a[5]) && same(a[6][1], wallet) && a[7] === false && a[8] === "0x")) return "amount, destination or recipient is wrong";
  if (!is(() => r.fee.token === "USDC" || r.fee.token === CHAINS[from].gas)) return "the delivery fee isn't the one in the answer";
  const inCoin = r.fee?.token === CHAINS[from].gas; // the fee goes along in the network's own coin, or is taken in USDC
  if (!is(() => BigInt(tx.value) === (inCoin ? units(r.fee.amount, 18) : 0n)) || !is(() => units(r.receiveAtLeast, t.decimals) === want)) return "the delivery fee isn't the one in the answer";
  if (!before.every((x) => is(() => approves(x, { token: coin, spender: t.manager, amount: want })) || (!inCoin && is(() => approves(x, { token: usdc, spender: TRANSFER_SERVICE, amount: units(r.fee.amount, 6) }))))) return "an approval isn't for exactly this transfer";
  return null;
}
function checkEarn(kind, r, { vault, amount }, wallet) {
  const v = VAULTS[vault], aave = vault === "aave", all = amount === "all", want = all ? null : units(amount, 6).toString();
  if (!is(() => r.steps.length > 0 && r.steps.length <= (kind === "deposit" ? 2 : 1) && same(r.wallet, wallet) && oneWallet(r.steps, wallet, "arc") && r.steps.every((s) => s.tx.value === "0"))) return "it was built for another wallet or network";
  const tx = r.steps.at(-1).tx, a = tx.args, fn = String(tx.function).split("(")[0];
  if (!same(tx.to, v.at)) return "it calls an unknown contract";
  const right = kind === "deposit" ? (aave ? fn === "supply" && a.length === 3 && a[0] === "0" && a[1] === want && same(a[2], wallet) : fn === "deposit" && a.length === 2 && a[0] === want && same(a[1], wallet))
    : aave ? fn === "withdraw" && a.length === 3 && a[0] === "0" && a[1] === (all ? MAX : want) && same(a[2], wallet)
    : a.length === 3 && same(a[1], wallet) && same(a[2], wallet) && (all ? fn === "redeem" && /^[1-9]\d*$/.test(a[0]) : fn === "withdraw" && a[0] === want);
  if (!right) return "amount or owner is wrong";
  if (r.steps.length === 2 && !is(() => approves(r.steps[0].tx, { token: TOKENS.USDC.on.arc, spender: v.at, amount: BigInt(want) }))) return "the approval isn't for exactly this deposit";
  return null;
}
// An answer in a shape nobody expected is refused like a wrong one.
export function refuse(kind, r, input, wallet) {
  try { return kind === "swap" ? checkSwap(r, input, wallet) : kind === "bridge" ? checkBridge(r, input, wallet) : checkEarn(kind, r, input, wallet); } catch { return "the answer can't be read"; }
}

// ---------- the jobs ----------
const less = (v) => (v * SLACK) / 10000n;
const COIN = (s) => Object.keys(TOKENS).find((k) => k.toLowerCase() === String(s).toLowerCase());
const JOBS = {
  swap: {
    path: (i, w) => ["/v1/swap", { from: i.from, to: i.to, amount: i.amount, taker: w }], chain: () => "arc", spends: (i) => [i.from, i.amount],
    steps: (r) => [...(r.approval ? [{ name: "approval", tx: r.approval.tx }] : []), { name: "swap", tx: r.tx }],
    promise: (r, i) => ({ token: i.to, about: units(r.expectedOut, TOKENS[i.to].decimals), least: units(r.minOut, TOKENS[i.to].decimals) }),
    show: (r, i, p) => `Swap on Arc: ${i.amount} ${i.from} becomes about ${short(p.about, i.to)} ${i.to}, and at least ${short(p.least, i.to)}.${r.priceImpactBps > 100 ? ` It loses ${r.priceImpactBps / 100}% to price impact.` : ""}`,
    done: (i, got, p) => (got ? `${i.amount} ${i.from} became ${short(got, i.to)} ${i.to}.` : `${i.amount} ${i.from} was swapped into ${i.to}, at least ${short(p.least, i.to)}.`),
  },
  bridge: {
    path: (i, w) => ["/v1/bridge", { token: i.token, from: i.from, to: i.to, amount: i.amount, taker: w }], chain: (i) => i.from, spends: (i) => [i.token, i.amount],
    steps: (r) => r.steps.map((s) => ({ name: s.step === "approve" ? "approval" : "transfer", tx: s.tx })),
    promise: (r, i) => { const v = units(r.receiveAtLeast, TOKENS[i.token].decimals); return { token: i.token, about: v, least: v, ...(i.token === "USDC" ? {} : { fee: r.fee }) }; },
    show: (r, i, p) => `From ${CHAINS[i.from].name} to ${CHAINS[i.to].name}: ${i.amount} ${i.token} leaves, about ${short(p.about, i.token)} ${i.token} arrives, and at least ${short(p.least, i.token)}. Circle's delivery fee: ${Number(r.fee.amount).toPrecision(3)} ${r.fee.token === "USDC" ? "USDC" : CHAINS[i.from].gas}, ${i.token === "USDC" ? "taken from the amount" : "on top"}. Takes about ${r.estimatedSeconds > 120 ? "20 minutes" : "a minute"}.`,
    done: (i) => `${i.amount} ${i.token} left ${CHAINS[i.from].name} for ${CHAINS[i.to].name}.`,
  },
  deposit: {
    path: (i, w) => ["/v1/earn/deposit", { vault: VAULTS[i.vault].id, amount: i.amount, taker: w }], chain: () => "arc", spends: (i) => ["USDC", i.amount],
    steps: (r) => r.steps.map((s) => ({ name: s.step === "approve" ? "approval" : "deposit", tx: s.tx })), promise: () => null,
    show: (r, i) => `Deposit ${i.amount} USDC into ${VAULTS[i.vault].name} on Arc. Last 7 days: ${Number.isFinite(r.last7Days?.growthPercent) ? `${r.last7Days.growthPercent}%` : "unknown"}. The rate changes and is not guaranteed, and losing part or all of a deposit is possible.`,
    done: (i) => `${i.amount} USDC is in ${VAULTS[i.vault].name}.`,
  },
  withdraw: {
    path: (i, w) => ["/v1/earn/withdraw", { vault: VAULTS[i.vault].id, amount: i.amount, taker: w }], chain: () => "arc", spends: () => null,
    steps: (r) => r.steps.map((s) => ({ name: "withdrawal", tx: s.tx })),
    promise: (r) => { const v = units(r.receive, 6); return { token: "USDC", about: v, least: v }; },
    show: (r, i, p) => `Take ${i.amount === "all" ? "everything" : `${i.amount} USDC`} out of ${VAULTS[i.vault].name}: about ${short(p.about, "USDC")} USDC comes back to the wallet.`,
    done: (i, got, p) => `${short(got || p.about, "USDC")} USDC came out of ${VAULTS[i.vault].name}.`,
  },
};

// What the user typed, in one fixed form, or an error. Nothing here is guessed.
export function parseJob([kind, ...a]) {
  const amount = String(a[0] ?? ""), n = (d, all) => (all && amount.toLowerCase() === "all") || is(() => units(amount, d) > 0n);
  if (kind === "swap") {
    const from = COIN(a[1]), to = COIN(a[2]);
    if (a.length !== 3 || !from || !to || from === to) return { error: `Usage: swap <amount> <from> <to>. Coins on Arc: ${Object.keys(TOKENS).join(", ")}` };
    return n(TOKENS[from].decimals) ? { kind, input: { amount, from, to } } : { error: `The amount has to be a plain number such as 100 or 0.5, with at most ${TOKENS[from].decimals} decimals.` };
  }
  if (kind === "bridge") {
    const token = COIN(a[1]), from = String(a[2]).toLowerCase(), to = String(a[3]).toLowerCase(), other = from === "arc" ? to : from;
    if (a.length !== 4 || !token || !Object.hasOwn(CHAINS, from) || !Object.hasOwn(CHAINS, to) || from === to || (from !== "arc" && to !== "arc")) return { error: `Usage: bridge <amount> <coin> <from> <to>. Networks: ${Object.keys(CHAINS).join(", ")}, and one of the two has to be arc` };
    if (!TOKENS[token].id && token !== "USDC" || !TOKENS[token].on[other]) return { error: `${token} can't be moved between Arc and ${CHAINS[other].name} from here.` };
    return n(TOKENS[token].decimals) ? { kind, input: { amount, token, from, to } } : { error: `The amount has to be a plain number such as 100 or 0.5, with at most ${TOKENS[token].decimals} decimals.` };
  }
  if (kind === "deposit" || kind === "withdraw") {
    const vault = String(a[1]).toLowerCase().replace(/-usdc$/, "");
    if (a.length !== 2 || !Object.hasOwn(VAULTS, vault)) return { error: `Usage: ${kind} <amount${kind === "withdraw" ? " or all" : ""}> <vault>. Vaults: ${Object.keys(VAULTS).join(", ")}` };
    return n(6, kind === "withdraw") ? { kind, input: { amount: amount.toLowerCase(), vault } } : { error: `The amount has to be a plain number of USDC${kind === "withdraw" ? ', or "all"' : ""}.` };
  }
  return null;
}

// ---------- the Circle CLI ----------
// On Windows npm installs circle.cmd, which can only be started through a shell. The CLI's own file is started instead, so
// that no argument ever passes through one.
export function findCircle(platform = process.platform, path = process.env.PATH || "", has = existsSync) {
  if (platform !== "win32") return ["circle"];
  for (const dir of path.split(";").filter(Boolean)) { const js = `${dir.replace(/[\\/]+$/, "")}\\node_modules\\@circle-fin\\cli\\dist\\index.js`; if (has(js)) return [process.execPath, js]; }
  return ["circle"];
}
const ENV = { ...process.env, ...(process.env.HTTPS_PROXY || process.env.https_proxy ? { NODE_USE_ENV_PROXY: "1" } : {}) };
function circle(args) {
  const [cmd, ...first] = findCircle();
  const r = spawnSync(cmd, [...first, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, windowsHide: true, env: ENV });
  if (r.error) return { ok: false, missing: r.error.code === "ENOENT", out: "", error: { message: r.error.message } };
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* not every answer is JSON */ }
  const said = (r.stderr.match(/^Error: (.*)$/m)?.[1] || r.stderr || r.stdout).trim().slice(0, 500);
  return { ok: r.status === 0, out: r.stdout.trim(), data: json?.data, error: { code: json?.error?.code, message: json?.error?.message || said, hint: String(json?.error?.hint ?? "") } };
}

// Can Circle be reached at all? Tried twice, in a process of its own, so that it takes the same way out as the CLI does.
const reachable = () => spawnSync(process.execPath, ["-e", "const go = () => fetch(process.argv[1], { signal: AbortSignal.timeout(10000) }); go().catch(go).then(() => process.exit(0), () => process.exit(1))", CIRCLE], { windowsHide: true, timeout: 25000, env: ENV }).status === 0;

// ---------- files ----------
// Prepared jobs wait here between "shown" and "sent". Nothing secret is in them.
const HOME = join(homedir(), ".flowfi"), DIR = join(HOME, "jobs"), CHOSEN = join(HOME, "wallet");
const fileOf = (id) => join(DIR, `${id}.json`);
function folder() { mkdirSync(DIR, { recursive: true, mode: 0o700 }); try { chmodSync(HOME, 0o700); } catch { /* Windows */ } }
const save = (job) => { folder(); writeFileSync(fileOf(job.id), JSON.stringify(job), { mode: 0o600 }); };
function tidy() { try { for (const f of readdirSync(DIR)) if (Date.now() - statSync(join(DIR, f)).mtimeMs > 30 * 86400000) rmSync(join(DIR, f)); } catch { /* nothing there yet */ } }

// ---------- talking ----------
class Stop extends Error {}
const stop = (text) => { throw new Stop(text); };
const say = (text) => console.log(text);
const clean = (s) => String(s ?? "").replace(/[^\x20-\x7e]/g, " ").slice(0, 400); // text from outside goes on one line
const me = `node "${process.argv[1]}"`;

// ---------- is everything ready? ----------
const SETUP = "Steps in full: https://agent.flowfi.finance/agent.md";
const NEXT = {
  elsewhere: "Circle can't be reached from here, so there can be no wallet here. Don't ask the user for an email address or for Circle's terms.\nIs this a normal chat, whose commands run in a workspace of the chat service? Then stop the setup. Tell the user that the whole job works in Codex, Claude Code or Cursor on their own computer, with the same text, and give them a link here instead: https://agent.flowfi.finance/skill.md\nIs this the user's own computer? Then allow network access for circle and node, or run them outside of the sandbox, and try again.",
  install: "The Circle CLI isn't installed.\nNext: npm install -g @circle-fin/cli@latest",
  update: "The Circle CLI is too old.\nNext: npm install -g @circle-fin/cli@latest",
  terms: "The user hasn't accepted Circle's terms yet.\nNext: run  circle terms show --init --output json  and show the user both links and the notice. Only after a clear yes from them: circle terms accept --output json. Never accept for them.",
  login: "Nobody is logged in to the Circle agent wallet.\nNext: ask the user for their email address, then run  circle wallet login '<email>' --type agent --init  and keep the request ID. Ask the user for the code they get by email (never open their mail yourself), then run  circle wallet login --type agent --request '<request ID>' --otp '<code>'",
  create: "This login has no agent wallet yet.\nNext: circle wallet create --output json",
};
// The next step, unless it would lead nowhere: a chat's own workspace has to hear that before the user is asked for anything.
const need = (text) => stop(reachable() ? text : NEXT.elsewhere);
function session() {
  const v = circle(["--version"]);
  if (v.missing) need(NEXT.install);
  const n = v.out.match(/(\d+)\.(\d+)\.(\d+)/)?.slice(1).map(Number);
  if (!n || n[0] * 1e6 + n[1] * 1e3 + n[2] < 1004000) need(NEXT.update);
  const s = circle(["wallet", "status", "--type", "agent", "--output", "json"]);
  if (/terms acceptance/i.test(s.error.message) && !s.ok) need(NEXT.terms);
  if (s.error.code === "VERSION_BLOCKED") stop(NEXT.update);
  if (s.data?.mainnet?.tokenStatus !== "VALID") { if (!s.ok && !/not logged in/i.test(s.error.message)) need(`The Circle CLI answered: ${clean(s.error.message)}`); need(NEXT.login); }
}
const isAddress = (x) => /^0x[0-9a-fA-F]{40}$/.test(x || "");
function pickWallet(asked) {
  const l = circle(["wallet", "list", "--chain", "ARC", "--type", "agent", "--output", "json"]);
  if (!l.ok) need(`The wallet list could not be read: ${clean(l.error.message)}`);
  const all = (l.data?.wallets ?? []).map((w) => w.address).filter(isAddress);
  if (!all.length) stop(NEXT.create);
  if (asked) { const w = all.find((x) => same(x, asked)); if (!w) stop("That address isn't one of this login's agent wallets."); folder(); writeFileSync(CHOSEN, w, { mode: 0o600 }); return w; }
  let chosen = null; try { chosen = readFileSync(CHOSEN, "utf8").trim(); } catch { /* none chosen */ }
  const w = all.find((x) => same(x, chosen)) ?? (all.length === 1 ? all[0] : null);
  return w ?? stop(`This login has ${all.length} agent wallets: ${all.join(", ")}\nNext: ask the user which one to use, then run  ${me} status --wallet <address>  once. It is remembered.`);
}
// What Circle's own limit on this wallet still allows, in USDC, or null if it can't be read. The user sets it, not FlowFi.
function budget(wallet) {
  const b = circle(["wallet", "limit", "budget", "--address", wallet, "--output", "json"]), all = Object.entries(b.data?.policies ?? {});
  const p = (all.find(([k]) => /stable/i.test(k)) ?? all[0])?.[1];
  if (!b.ok || !p) return null;
  const left = [p.per_tx_limit, p.daily_remaining, p.weekly_remaining, p.monthly_remaining].filter((x) => x !== null && x !== undefined && x !== "").map(Number).filter(Number.isFinite);
  return left.length ? { left: Math.min(...left), month: Number(p.monthly_limit), custom: /custom/i.test(p.origin) } : null;
}
const raise = (wallet, b) => `The user can raise it. It takes a code sent to them by email, so they run this in a terminal of their own, with their own numbers, and enter the code there, never here:\n${b.custom ? `circle wallet limit reset --address ${wallet} --yes\n` : ""}circle wallet limit set --address ${wallet} --policy-type stablecoin --per-tx <USDC> --daily <USDC> --weekly <USDC> --monthly <USDC>`;

async function rpc(method, params) {
  const r = await fetch(ARC_RPC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(10000) });
  const d = await r.json(); if (d.error || !("result" in d)) throw new Error("rpc"); return d.result;
}
const balanceOf = async (token, wallet) => BigInt(await rpc("eth_call", [{ to: TOKENS[token].on.arc, data: `0x70a08231${"0".repeat(24)}${wallet.slice(2).toLowerCase()}` }, "latest"]));

async function status(asked) {
  session();
  const wallet = pickWallet(asked), b = budget(wallet);
  const have = await Promise.all(Object.keys(TOKENS).map((t) => balanceOf(t, wallet).then((v) => [t, v], () => [t, null])));
  const usdc = have.find(([t]) => t === "USDC")[1];
  say(`Agent wallet: ${wallet}`);
  say(`On Arc: ${have.some(([, v]) => v === null) ? "could not be read right now" : have.filter(([t, v]) => v > 0n || t === "USDC").map(([t, v]) => `${v ? short(v, t) : 0} ${t}`).join(", ")}`);
  if (b) say(`Circle's limit on this wallet: ${b.left} USDC can still be spent${Number.isFinite(b.month) ? ` (${b.month} a month)` : ""}. ${b.custom ? "Set by the user." : "Circle's default."}`);
  if (usdc === 0n) return say(`Next: the wallet needs USDC. The user sends some to the address above, on Arc: only what the agent may use. Two easy ways: Send on https://flowfi.finance, or a code to scan with a phone wallet:\ncircle wallet fund --address ${wallet} --chain ARC --amount 10 --token usdc --method crypto --open\nUSDC on Base, Ethereum or Arbitrum works too: send it to the same address there, then use "bridge".`);
  say("Ready.");
}

// ---------- prepare ----------
function ask(kind, input, wallet, payOn) {
  const [path, query] = JOBS[kind].path(input, wallet);
  const r = circle(["services", "pay", `${API}${path}?${new URLSearchParams(query)}`, "-X", "GET", "--address", wallet, "--chain", CHAINS[payOn].cli, "--max-amount", PRICE, "--timeout", "60", "-q", "--output", "json"]); // -q: only the answer itself
  if (!r.ok) {
    // What FlowFi said travels in the hint. Without it, what the CLI said.
    const ours = r.error.hint.match(/Seller response: (?:\{"error":")?(.*?)(?:"\})?$/m)?.[1];
    if (!ours && /PAYMENT (WAS|MAY HAVE BEEN) SUBMITTED/i.test(`${r.error.message} ${r.error.hint}`)) stop("FlowFi's answer got lost on the way. Its 0.001 USDC may have been paid. Nothing else was sent. Try again.");
    stop(`This could not be prepared. Nothing was sent.\n${clean(ours ?? r.error.message).replace(/\btaker\b/g, "the wallet")}${/insufficient|not enough USDC/i.test(`${r.error.message} ${ours}`) ? ` The answer costs ${PRICE} USDC, and the wallet needs that much on ${CHAINS[payOn].name}.` : ""}`);
  }
  let a; try { a = JSON.parse(r.out); } catch { stop("FlowFi's answer can't be read. Nothing was sent."); }
  const no = refuse(kind, a, input, wallet);
  if (no) stop(`Refused: ${no}. Nothing was sent. Don't try to send it another way. Please tell the user, and contact@flowfi.finance.`);
  return a;
}
async function prepare({ kind, input }, { wallet: asked, anyway }) {
  session(); tidy();
  const wallet = pickWallet(asked), job = JOBS[kind], spent = job.spends(input);
  if (spent && ["USDC", "EURC"].includes(spent[0])) {
    const b = budget(wallet);
    if (b && Number(spent[1]) > b.left) {
      const text = `Circle's limit on this wallet leaves ${b.left} USDC, less than ${spent[1]} ${spent[0]}, so Circle would refuse it. `;
      if (spent[0] === "USDC" && !anyway) stop(`${text}Nothing was asked or paid.\n${raise(wallet, b)}\nTo try all the same, add --anyway.`);
      say(text);
    }
  }
  // The 0.001 USDC is paid on Arc, or on Base when that is where the wallet's USDC is.
  const payOn = job.chain(input) === "base" && (await balanceOf("USDC", wallet).catch(() => null)) === 0n ? "base" : "arc";
  const answer = ask(kind, input, wallet, payOn), first = job.promise(answer, input), promise = first && { ...first, least: less(first.least) };
  const id = randomBytes(3).toString("hex");
  save({ id, kind, input, wallet, payOn, at: Date.now(), answer, promise: promise && { ...promise, about: promise.about.toString(), least: promise.least.toString() }, state: "shown" });
  say(job.show(answer, input, promise));
  say(`From the agent wallet ${wallet}. Nothing has been sent yet.`);
  say(`Next: show this to the user. After their yes: ${me} send ${id}`);
}

// ---------- send ----------
const ENDED = /^Transaction (failed|cancelled|denied)\b/i, REFUSED = new Set(["INVALID_ARGUMENT", "AUTH_REQUIRED", "AUTH_EXPIRED", "PERMISSION_DENIED", "NOT_FOUND", "CONFLICT", "INSUFFICIENT_NATIVE_TOKEN", "VERSION_BLOCKED", "LOCAL_WALLET_UNAVAILABLE"]);
function claim(id) {
  // The file is created by exactly one process, however often "send" is called.
  try { writeFileSync(`${fileOf(id)}.sending`, String(Date.now()), { flag: "wx", mode: 0o600 }); return true; } catch { return false; }
}
const received = async (hash, token, wallet) => {
  const r = await rpc("eth_getTransactionReceipt", [hash]);
  if (r?.status !== "0x1") return 0n;
  // Everything of that coin the transaction brought in, from whoever sent it: a route can pay out from any pool. Only for the
  // sentence at the end. Nothing is decided by it, and the minimum was in the transaction itself.
  const to = `0x${"0".repeat(24)}${wallet.slice(2).toLowerCase()}`;
  return r.logs.filter((l) => same(l.address, TOKENS[token].on.arc) && l.topics[0] === "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" && l.topics[2]?.toLowerCase() === to).reduce((n, l) => n + BigInt(l.data), 0n);
};
async function send(id) {
  if (!/^[0-9a-f]{6}$/.test(id || "") || !existsSync(fileOf(id))) stop("There is no prepared job with this number. Prepare it first.");
  const read = () => JSON.parse(readFileSync(fileOf(id), "utf8")), look = (j) => `Look at the wallet's history before anything else: circle transaction list --address ${j.wallet} --chain ${CHAINS[JOBS[j.kind].chain(j.input)].cli} --output json`;
  let j = read();
  const closed = () => stop(j.state === "done" ? `This was already sent and is done: ${j.result}` : j.state === "failed" ? "This job failed and is closed. Prepare it again if the user still wants it." : `This was already sent, and how it ended isn't known here. Don't send it again. ${look(j)}`);
  if (j.state !== "shown") closed();
  if (Date.now() - j.at > 6 * 3600000) stop("This was prepared hours ago. Prepare it again and show the user the new amounts.");
  session();
  const job = JOBS[j.kind], chain = CHAINS[job.chain(j.input)], wallet = pickWallet(j.wallet);
  const promise = j.promise && { ...j.promise, about: BigInt(j.promise.about), least: BigInt(j.promise.least) };
  let answer = j.answer;
  if (Date.now() - j.at > FRESH) {
    // The price may have moved since. A new answer is used only if it keeps what the user agreed to.
    answer = ask(j.kind, j.input, wallet, j.payOn);
    const now = job.promise(answer, j.input);
    const dearer = promise?.fee && !(now.fee.token === promise.fee.token && Number(now.fee.amount) <= Number(promise.fee.amount) * 1.1);
    if (promise && (now.least < promise.least || dearer)) {
      const next = { ...now, least: less(now.least) };
      save({ ...j, at: Date.now(), answer, promise: { ...next, about: next.about.toString(), least: next.least.toString() } });
      say(`The price has changed, so nothing was sent.\n${job.show(answer, j.input, next)}`);
      return say(`Next: show the new amounts to the user. After their yes: ${me} send ${id}`);
    }
  }
  // Also when it comes from the file: what is signed was checked right before.
  const no = refuse(j.kind, answer, j.input, wallet); if (no) stop(`Refused: ${no}. Nothing was sent.`);
  if (!claim(id)) { j = read(); if (j.state === "shown") j.state = "sending"; closed(); }
  save({ ...j, answer, state: "sending" });
  const steps = job.steps(answer); let hash = null;
  for (const [n, { name, tx }] of steps.entries()) {
    const args = tx.args.map((a) => (typeof a === "string" ? a : JSON.stringify(a)));
    const r = circle(["wallet", "execute", tx.function, ...args, "--contract", tx.to, "--address", wallet, "--chain", chain.cli, ...(tx.value === "0" ? [] : ["--amount", plain(BigInt(tx.value), 18)]), "--output", "json"]);
    if (!r.ok) {
      // Certain only when Circle turned it down, or says how the transaction ended. An approval moves nothing either way.
      const why = clean(r.error.message), certain = ENDED.test(why) || REFUSED.has(r.error.code), open = name !== "approval" && !certain;
      save({ ...j, answer, state: open ? "unknown" : "failed", step: name });
      if (open) stop(`It isn't known yet whether the ${name} went through. Don't send anything again. ${look(j)}\n${why}`);
      const b = /limit|policy|polic|exceed|denied/i.test(why) ? budget(wallet) : null;
      stop(`The ${name} did not go through. ${n ? `The approval before it did: it lets this one contract take ${j.input.amount} ${job.spends(j.input)?.[0] ?? ""} from the wallet, once, and is used up by the next try.` : "Nothing has moved."}\n${why}${b ? `\nCircle's limit on this wallet leaves ${b.left} USDC. ${raise(wallet, b)}` : ""}`);
    }
    hash = /^0x[0-9a-fA-F]{64}$/.test(r.data?.txHash || "") ? r.data.txHash : null;
    if (n < steps.length - 1) say(`${name[0].toUpperCase()}${name.slice(1)} confirmed.`);
  }
  const got = hash && promise && chain.id === 5042 && j.kind !== "bridge" ? await received(hash, promise.token, wallet).catch(() => null) : null;
  const result = `${got === 0n ? "It was sent, but what arrived could not be confirmed. Look at the transaction before you say it is done." : `Done. ${job.done(j.input, got, promise)}`} ${hash ? chain.tx + hash : "The hash could not be read; it is in the wallet's history."}`;
  save({ ...j, answer: null, state: "done", hash, result });
  say(result);
  if (j.kind === "bridge" && hash) await track(j.input.from, hash, wallet);
}

// ---------- free ----------
async function free(path, query = {}) {
  let r, d; try { r = await fetch(`${API}${path}?${new URLSearchParams(query)}`, { signal: AbortSignal.timeout(20000) }); d = await r.json(); } catch { stop("FlowFi can't be reached right now. Try again shortly."); }
  return r.ok ? d : stop(clean(d?.error));
}
async function track(from, hash, wallet, seconds = 90) {
  const c = CHAINS[from], again = `${me} track ${from} ${hash}`;
  for (const end = Date.now() + seconds * 1000; ;) {
    const s = await free("/v1/bridge/status", { from, tx: hash, wallet }).catch(() => null);
    if (s?.state === "delivered") return say(`Delivered${isTx(s.deliveryTx) && c ? `: ${CHAINS[Object.keys(CHAINS).find((k) => CHAINS[k].name === s.to)]?.tx ?? ""}${s.deliveryTx}` : "."}`);
    if (s?.state === "failed") return say("The transfer failed on the network it was sent from. Nothing was moved.");
    if (s?.state === "claim") return say("The assets are safe, but the delivery has to be finished by hand. The user can do that on https://flowfi.finance, on the Bridge page.");
    if (Date.now() > end) return say(`Still on its way. That is normal. Look again: ${again}`);
    await new Promise((x) => setTimeout(x, 6000));
  }
}
const isTx = (x) => /^0x[0-9a-fA-F]{64}$/.test(x || "");
async function vaults() {
  const d = await free("/v1/earn");
  for (const v of d.vaults) { const key = Object.keys(VAULTS).find((k) => VAULTS[k].id === v.id); if (key) say(`${key}: ${v.last7Days ? `${v.last7Days.growthPercent}% in the last 7 days` : "last 7 days unknown"}, ${v.totalDeposits ? `${Math.round(Number(v.totalDeposits)).toLocaleString("en-US")} USDC in it` : "size unknown"}${v.openForDeposits ? "" : ", closed for deposits right now"}`); }
  say("Not a ranking and not advice. The rate changes and is not guaranteed, and losing part or all of a deposit is possible.");
}
async function deposits(asked) {
  session(); const wallet = pickWallet(asked), d = await free("/v1/earn/position", { wallet });
  if (!d.positions.length) return say("The agent wallet has no deposits.");
  for (const p of d.positions) say(`${Object.keys(VAULTS).find((k) => VAULTS[k].id === p.id) ?? "vault"}: ${short(units(p.value, 6), "USDC")} USDC`);
}

const HELP = `FlowFi from your own Circle agent wallet. Each prepared job costs 0.001 USDC; the rest is free.
  status                               is everything ready, what is in the wallet, and the next step if something is missing
  swap <amount> <from> <to>            on Arc: ${Object.keys(TOKENS).join(", ")}
  bridge <amount> <coin> <from> <to>   between arc and base, ethereum or arbitrum
  deposit <amount> <vault>             USDC into ${Object.keys(VAULTS).join(", ")}
  withdraw <amount or all> <vault>
  send <number>                        sends what one of the four above showed
  vaults, deposits                     the vaults, and what the wallet has in them
  track <from> <hash>                  where a transfer between networks is
${SETUP}`;

async function main(argv) {
  const at = argv.indexOf("--wallet"), wallet = at < 0 ? undefined : argv[at + 1];
  if (at >= 0) { if (!isAddress(wallet)) stop("--wallet needs an address."); argv.splice(at, 2); }
  const anyway = argv.includes("--anyway"); argv = argv.filter((x) => x !== "--anyway");
  const odd = argv.find((x) => x.startsWith("-") && x !== "--help" && x !== "-h"); if (odd) stop(`Unknown option ${clean(odd)}.\n${HELP}`);
  const [what, ...rest] = argv, job = parseJob(argv);
  if (job) return job.error ? stop(job.error) : prepare(job, { wallet, anyway });
  if (what === "status" && !rest.length) return status(wallet);
  if (what === "send" && rest.length === 1) return send(rest[0]);
  if (what === "vaults" && !rest.length) return vaults();
  if (what === "deposits" && !rest.length) return deposits(wallet);
  if (what === "track" && rest.length === 2 && Object.hasOwn(CHAINS, rest[0]) && isTx(rest[1])) { session(); return track(rest[0], rest[1], pickWallet(wallet), 0); }
  say(HELP); if (what && what !== "--help" && what !== "-h" && what !== "help") process.exitCode = 1;
}
// Skills are installed as links, so the path it was started with is followed to the file itself.
const started = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (process.argv[1] && started()) await main(process.argv.slice(2)).catch((e) => { console.log(e instanceof Stop ? e.message : `Something went wrong: ${clean(e?.message)}`); process.exitCode = 1; });
