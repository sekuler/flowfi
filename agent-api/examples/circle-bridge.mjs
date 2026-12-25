// A complete transfer to or from Arc from a Circle agent wallet: pays 0.001 USDC for the transaction, checks it, sends it
// and follows it until the funds arrive.
//   node circle-bridge.mjs <wallet> <token> <from> <to> <amount> [--pay-on ARC|BASE] [--yes]
//   node circle-bridge.mjs 0xYourAgentWallet USDC arc base 10
import { pathToFileURL } from "node:url";
import { API, same, units, fail, needCli, paidRequest, confirm, send } from "./circle-swap.mjs";

const CHAINS = { arc: { id: 5042, cli: "ARC", domain: "26" }, base: { id: 8453, cli: "BASE", domain: "6" }, ethereum: { id: 1, cli: "ETH", domain: "0" }, arbitrum: { id: 42161, cli: "ARB", domain: "3" } };
// Circle's contracts, the only ones this agent will call: developers.circle.com/cctp/references/contract-addresses
const TOKEN_MESSENGER = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d", TRANSFER_SERVICE = "0x431871229103b780868f8C6BB820cd16ECf942BC";
const DECIMALS = { USDC: 6, EURC: 6, CIRBTC: 8 };
const wordOf = (wallet) => `0x${"0".repeat(24)}${wallet.slice(2)}`;

// Never sign what an API returned without looking at it. Returns a reason to refuse, or null.
export function refuseBridge(r, { wallet, token, from, to, amount }) {
  const t = token.toUpperCase(), want = units(amount, DECIMALS[t]).toString(), src = CHAINS[from], dst = CHAINS[to], usdc = t === "USDC";
  if (!Array.isArray(r?.steps) || !r.steps.length || !same(r.wallet, wallet)) return "the transfer was built for another wallet";
  if (r.steps.some((s) => !same(s.tx.from, wallet) || s.tx.chainId !== src.id)) return "a step is for another wallet or chain";
  const last = r.steps.at(-1).tx, a = last.args;
  if (!same(last.to, usdc ? TOKEN_MESSENGER : TRANSFER_SERVICE)) return "the transfer calls an unknown contract";
  if (usdc && !(last.function.startsWith("depositForBurnWithHook(") && a[0] === want && a[1] === dst.domain && same(a[2], wordOf(wallet)) && last.value === "0")) return "amount, destination or recipient is wrong";
  if (!usdc && !(last.function.startsWith("crossChainTransfer(") && a[1] === want && a[2] === dst.domain && same(a[3], wallet))) return "amount, destination or recipient is wrong";
  for (const s of r.steps.slice(0, -1)) if (s.tx.function !== "approve(address,uint256)" || s.tx.value !== "0" || BigInt(s.tx.args[1]) > (s.token === "USDC" && !usdc ? 5000000n : BigInt(want))) return "an approval is larger than this transfer needs";
  return null;
}

async function main() {
  const [wallet, token, from, to, amount] = process.argv.slice(2);
  if (!/^0x[0-9a-fA-F]{40}$/.test(wallet || "") || !DECIMALS[token?.toUpperCase()] || !CHAINS[from] || !CHAINS[to] || !/^\d+(\.\d+)?$/.test(amount || "")) fail("Usage: node circle-bridge.mjs <wallet> <USDC|EURC|cirBTC> <from> <to> <amount> [--pay-on ARC|BASE] [--yes]");
  needCli();
  const at = process.argv.indexOf("--pay-on");
  const r = paidRequest(`/v1/bridge?${new URLSearchParams({ token, from, to, amount, taker: wallet })}`, wallet, at > 0 ? process.argv[at + 1] : "ARC");
  const no = refuseBridge(r, { wallet, token, from, to, amount });
  if (no) fail(`Refused: ${no}.`);
  console.log(`${amount} ${r.token} ${r.from} -> ${r.to}: at least ${r.receiveAtLeast} ${r.token} arrive in about ${r.estimatedSeconds} seconds. Delivery fee: ${r.fee.amount} ${r.fee.token}, ${r.fee.paid}.`);
  await confirm();
  let hash;
  for (const s of r.steps) hash = send(s.step === "approve" ? `approve ${s.token}` : "transfer", s.tx, wallet, CHAINS[from].cli, s.tx.value === "0" ? null : `${BigInt(s.tx.value) / 10n ** 18n}.${(BigInt(s.tx.value) % 10n ** 18n).toString().padStart(18, "0")}`);
  if (!/^0x[0-9a-fA-F]{64}$/.test(hash || "")) fail("The transfer was sent, but its hash could not be read. Do not send it again; look it up in the wallet's history.");
  for (let i = 0, shown = ""; i < 180; i++) {
    const s = await fetch(`${API}/v1/bridge/status?from=${from}&wallet=${wallet}&tx=${hash}`).then((x) => x.json()).catch(() => null);
    if (s?.state && s.state !== shown) console.log(`status: ${(shown = s.state)}${s.deliveryTx ? ` ${s.deliveryTx}` : ""}`);
    if (["delivered", "failed", "claim"].includes(shown)) return;
    await new Promise((x) => setTimeout(x, 10000));
  }
  console.log(`Still on its way. Check again: ${API}/v1/bridge/status?from=${from}&wallet=${wallet}&tx=${hash}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
