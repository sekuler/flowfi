// Deposits USDC into a vault on Arc from a Circle agent wallet, or takes it out again: pays 0.001 USDC for the
// transaction, checks it, then sends it. The rate changes and is not guaranteed, and a deposit can lose value.
//   node circle-earn.mjs vaults
//   node circle-earn.mjs deposit  <wallet> <vault> <amount> [--yes]
//   node circle-earn.mjs withdraw <wallet> <vault> <amount|all> [--yes]
import { pathToFileURL } from "node:url";
import { API, same, units, fail, needCli, paidRequest, confirm, send } from "./circle-swap.mjs";

const USDC = "0x3600000000000000000000000000000000000000";
// The only contracts this agent will ever put money into: docs.flowfi.finance/technical/agent-api-security
const VAULTS = { "aave-usdc": "0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d", "galaxy-usdc": "0x8E357432CC12ff425c36432F312968aEb16112AF", "keyrock-usdc": "0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123" };

// Never sign what an API returned without looking at it. Returns a reason to refuse, or null.
export function refuseEarn(r, { action, wallet, vault, amount }) {
  const aave = vault === "aave-usdc", all = amount === "all", want = all ? null : units(amount, 6).toString();
  if (!Array.isArray(r?.steps) || !r.steps.length || !same(r.wallet, wallet) || r.steps.some((s) => !same(s.tx.from, wallet))) return "it was built for another wallet";
  if (r.steps.some((s) => s.tx.chainId !== 5042 || s.tx.value !== "0")) return "wrong chain or value";
  const last = r.steps.at(-1).tx, a = last.args, fn = last.function.split("(")[0];
  if (!same(last.to, VAULTS[vault])) return "it calls an unknown contract";
  const right = aave
    ? fn === (action === "deposit" ? "supply" : "withdraw") && a.length === 3 && a[0] === "0" && (all ? BigInt(a[1]) > 0n : a[1] === want || (action === "withdraw" && a[1] === (2n ** 256n - 1n).toString())) && same(a[2], wallet)
    : action === "deposit" ? fn === "deposit" && a.length === 2 && a[0] === want && same(a[1], wallet)
    : a.length === 3 && same(a[1], wallet) && same(a[2], wallet) && (fn === "redeem" || (fn === "withdraw" && a[0] === want));
  if (!right) return "amount or owner is wrong";
  const before = r.steps.slice(0, -1);
  if (before.length > (action === "deposit" ? 1 : 0)) return "it has a step that isn't needed";
  if (before.some(({ tx }) => !same(tx.to, USDC) || tx.function !== "approve(address,uint256)" || !same(tx.args[0], VAULTS[vault]) || tx.args[1] !== want)) return "the approval isn't for exactly this deposit";
  return null;
}

async function main() {
  const [action, wallet, vault, amount] = process.argv.slice(2);
  if (action === "vaults") return console.log(JSON.stringify(await (await fetch(`${API}/v1/earn`)).json(), null, 2));
  if (!["deposit", "withdraw"].includes(action) || !/^0x[0-9a-fA-F]{40}$/.test(wallet || "") || !Object.hasOwn(VAULTS, vault || "") || !(/^\d+(\.\d{1,6})?$/.test(amount || "") || (action === "withdraw" && amount === "all")))
    fail(`Usage: node circle-earn.mjs vaults | deposit|withdraw <wallet> <${Object.keys(VAULTS).join("|")}> <amount> [--yes]`);
  needCli();
  const r = paidRequest(`/v1/earn/${action}?${new URLSearchParams({ vault, amount, taker: wallet })}`, wallet);
  const no = refuseEarn(r, { action, wallet, vault, amount });
  if (no) fail(`Refused: ${no}.`);
  console.log(action === "deposit" ? `${amount} USDC into ${r.name}. Last 7 days: ${r.last7Days ? `${r.last7Days.growthPercent}%` : "unknown"}.` : `${r.receive} USDC out of ${r.name}.`);
  console.log(r.warning);
  await confirm();
  for (const s of r.steps) send(s.step, s.tx, wallet);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
