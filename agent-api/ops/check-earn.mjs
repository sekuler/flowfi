// Tries every vault in /v1/earn on the live chain without spending anything:   node ops/check-earn.mjs
// Deposits are built for a wallet that holds USDC right now, withdrawals for a wallet that really has a deposit, by the
// code the API runs. Nothing is signed or sent: this has no key.
import { createPublicClient, http, parseAbiItem, parseUnits, formatUnits, erc20Abi } from "viem";
import { VAULTS, VAULT_ABI, AAVE_ABI, earnList, earnPositions, buildDeposit, buildWithdraw } from "../earn.mjs";
import { precheck } from "../swap.mjs";

const pc = createPublicClient({ transport: http(process.env.ARC_RPC_URL || "https://rpc.mainnet.arc.io", { timeout: 15000 }) });
const USDC = { address: "0x3600000000000000000000000000000000000000", decimals: 6 };
const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const plain = async (a) => !(await pc.getCode({ address: a }).catch(() => "0x1"));
let bad = 0; const line = (ok, name, text) => { if (ok === false) bad++; console.log(`${ok ? "OK  " : ok === null ? "?   " : "HATA"} ${name.padEnd(36)} ${text}`); };
const head = await pc.getBlockNumber();

// People who used a vault lately: the ones who sent USDC into it.
async function people(v, want, test) {
  const found = [], seen = new Set(), into = v.kind === "aave" ? "0x17288dfc86205301064577b98B02b81017e6F79C" : v.address;
  for (let to = head, i = 0; i < 80 && found.length < want; i++, to -= 9999n) {
    const logs = await pc.getLogs({ address: v.kind === "aave" ? USDC.address : v.address, event: TRANSFER, args: v.kind === "aave" ? { to: into } : {}, fromBlock: to - 9998n, toBlock: to }).catch(() => []);
    for (const l of logs.reverse()) for (const a of v.kind === "aave" ? [l.args.from] : [l.args.to, l.args.from]) {
      if (BigInt(a) < 1000n || seen.has(a) || seen.size > 200) continue; seen.add(a);
      if (await test(a).catch(() => false)) { found.push(a); if (found.length >= want) return found; }
    }
  }
  return found;
}

const list = await earnList();
for (const x of list.vaults) line(x.closed === "contract" || x.closed === "unknown" ? false : true, x.name, `${Number(x.totalDeposits).toFixed(0)} USDC, cekilebilir en az ${Number(x.withdrawableNowAtLeast).toFixed(0)}, 7 gun %${x.last7Days?.growthPercent}, ${x.openForDeposits ? "yatirmaya acik" : `yatirmaya kapali (${x.closed})`}`);
for (const [id, v] of Object.entries(VAULTS)) {
  const open = list.vaults.find((x) => x.id === id).openForDeposits;
  const mine = (a) => (v.kind === "aave" ? pc.readContract({ address: v.address, abi: AAVE_ABI, functionName: "getUserSuppliedAssets", args: [0n, a] }) : pc.readContract({ address: v.address, abi: VAULT_ABI, functionName: "balanceOf", args: [a] }).then((s) => pc.readContract({ address: v.address, abi: VAULT_ABI, functionName: "convertToAssets", args: [s] })));
  const rich = await people(v, 2, async (a) => (await pc.readContract({ address: USDC.address, abi: erc20Abi, functionName: "balanceOf", args: [a] })) > 3_000000n && (await plain(a)));
  for (const w of rich) for (const a of ["1", "2.345678"]) {
    const amt = parseUnits(a, 6), r = await buildDeposit({ action: "deposit", vault: id, a, amt }, w, () => precheck(USDC, amt, w, 10000n, "deposit"));
    line(open ? r.ok : !r.ok && /closed/.test(r.error), `${v.name}: ${a} yatir`, r.ok ? `prova gecti, ${r.result.steps.map((s) => s.step).join(" + ")}` : r.error);
  }
  if (!rich.length) line(null, `${v.name}: yatir`, "deneyecek cuzdan bulunamadi");
  const holders = await people(v, 3, async (a) => (await mine(a)) > 10000n);
  for (const w of holders) {
    const value = await mine(w), half = value / 2n, seen = (await earnPositions({ wallet: w })).positions.find((p) => p.id === id);
    for (const q of [{ a: "all", amt: null }, { a: formatUnits(half, 6), amt: half }]) {
      const r = await buildWithdraw({ action: "withdraw", vault: id, ...q }, w, 0n);
      line(r.ok ? true : /for gas/.test(r.error) ? null : false, `${v.name}: ${q.amt ? "yarisini" : "hepsini"} cek`, r.ok ? `prova gecti, ${r.result.receive} USDC gelir (deposit ${seen?.value})` : r.error);
    }
  }
  if (!holders.length) line(null, `${v.name}: cek`, "yatirimcisi bulunamadi");
}
console.log(bad ? `\n${bad} HATA var.` : "\nTAMAM: hata yok."); process.exit(bad ? 1 : 0);
