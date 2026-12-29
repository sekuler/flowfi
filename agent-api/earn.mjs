// /v1/earn: deposits USDC from the agent's wallet into a large Morpho vault or Aave on Arc, and takes it out again.
// FlowFi has no contract here and never holds funds: the wallet itself calls the vault, and only that wallet can withdraw.
// Unlike a swap, the money stays somewhere, so these rules are about getting it back:
//  - only the vaults listed below, and what they hold is checked onchain every time
//  - a deposit is refused if it would be more than 10% of the vault, or if
//    ten times the amount couldn't be withdrawn right now (tried on the live vault, not taken from a number it reports)
//  - a withdrawal is never refused for a rule of ours
//  - shares and money only ever go to the wallet itself; approvals are exact; every transaction is dry-run first
//  - no ranking, no "best", no promised rate: past growth read from the chain, and the same warning in every answer
// No borrowing here on purpose: a loan can be liquidated while nobody is watching.
import { createPublicClient, http, encodeFunctionData, decodeFunctionResult, decodeAbiParameters, encodeAbiParameters, keccak256, pad, numberToHex, parseAbi, parseUnits, formatUnits, erc20Abi, getAddress, isAddress, maxUint256 } from "viem";
import { SIMULATOR_CODE, SIM_ABI } from "./flowfiRoute.mjs";
import { circleCommand, plainArgs } from "./call.mjs";

const PUBLIC_RPC = "https://rpc.mainnet.arc.io", RPC = process.env.ARC_RPC_URL || PUBLIC_RPC;
const pc = createPublicClient({ transport: http(RPC, { timeout: 10000 }) });
const archives = [...new Set([PUBLIC_RPC, RPC])].map((u) => createPublicClient({ transport: http(u, { timeout: 10000 }) })); // state of a week ago

const USDC = "0x3600000000000000000000000000000000000000";
const AAVE_HUB = "0x17288dfc86205301064577b98B02b81017e6F79C", RESERVE = 0n;
// Same addresses as FlowFi's app (src/components/morpho.ts), large vaults only. In alphabetical order, which is not a ranking.
export const VAULTS = {
  "aave-usdc": { name: "Aave USDC", protocol: "Aave V4", kind: "aave", address: "0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d" },
  "galaxy-usdc": { name: "Galaxy USDC", protocol: "Morpho", kind: "morpho", address: "0x8E357432CC12ff425c36432F312968aEb16112AF" },
  "keyrock-usdc": { name: "Keyrock Prime USDC", protocol: "Morpho", kind: "morpho", address: "0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123" },
};
export const WARNING = "The rate changes and is not guaranteed, and losing part or all of a deposit is possible. The funds are held by the vault, not by FlowFi. This API is not needed to get them back: flowfi.finance and the vault's own contract work too.";
const SHARE_OF_VAULT = 10n, EXIT_ROOM = 10n; // at most 1/10 of the vault, and 10 times the amount must be able to leave
const WEEK_BLOCKS = 1209600n, DAY = 86400; // Arc makes two blocks a second; the real time between them is read, not assumed

export const VAULT_ABI = parseAbi([
  "function asset() view returns (address)", "function totalAssets() view returns (uint256)", "function balanceOf(address) view returns (uint256)",
  "function convertToAssets(uint256) view returns (uint256)", "function deposit(uint256 assets, address receiver) returns (uint256)",
  "function withdraw(uint256 assets, address receiver, address owner) returns (uint256)", "function redeem(uint256 shares, address receiver, address owner) returns (uint256)",
]);
export const AAVE_ABI = parseAbi([
  "struct Reserve { address underlying; address hub; uint16 assetId; uint8 decimals; uint24 collateralRisk; uint8 flags; uint32 dynamicConfigKey; }",
  "function getReserve(uint256 reserveId) view returns (Reserve)", "function getReserveSuppliedAssets(uint256 reserveId) view returns (uint256)",
  "function getUserSuppliedAssets(uint256 reserveId, address user) view returns (uint256)",
  "function supply(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)", "function withdraw(uint256 reserveId, uint256 amount, address onBehalfOf) returns (uint256, uint256)",
]);
const HUB_ABI = parseAbi(["function getAssetLiquidity(uint256 assetId) view returns (uint256)", "function previewRemoveByShares(uint256 assetId, uint256 shares) view returns (uint256)"]);

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const usdc = (v) => formatUnits(v, 6);
const refuse = (status, error) => ({ ok: false, status, error });
const read = (v, functionName, args = [], o = {}) => (o.client || pc).readContract({ address: v.address, abi: v.kind === "aave" ? AAVE_ABI : VAULT_ABI, functionName, args, ...(o.blockNumber ? { blockNumber: o.blockNumber } : {}) });
const reverted = (e) => /revert/i.test(`${e?.shortMessage} ${e?.details}`);

// ---------- parameters ----------
const vaultOf = (url) => { const k = (url.searchParams.get("vault") || "").toLowerCase(); return Object.hasOwn(VAULTS, k) ? k : null; };
export function parseEarn(url, action) {
  const vault = vaultOf(url), a = url.searchParams.get("amount") || "";
  if (!vault) return { error: `vault must be one of: ${Object.keys(VAULTS).join(", ")}` };
  if (action === "withdraw" && a.toLowerCase() === "all") return { action, vault, a: "all", amt: null };
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(a)) return { error: `amount must be a number of USDC with at most 6 decimals, e.g. 100${action === "withdraw" ? ', or "all"' : ""}` };
  const amt = parseUnits(a, 6);
  return amt > 0n ? { action, vault, a, amt } : { error: "amount must be more than zero" };
}
export function parseWallet(url) {
  const w = url.searchParams.get("wallet") || "";
  return isAddress(w, { strict: false }) && !/^0x0{40}$/i.test(w) ? { wallet: getAddress(w) } : { error: "wallet must be an address (0x + 40 characters)" };
}

// ---------- what a vault is and how it is doing ----------
// The vault must still be the USDC vault we know. false: it isn't. Throws if the chain can't be read.
async function isRight(v) {
  if (v.kind === "morpho") return same(await read(v, "asset"), USDC);
  const r = await read(v, "getReserve", [RESERVE]);
  return same(r.underlying, USDC) && same(r.hub, AAVE_HUB) && r.assetId === 0 && r.decimals === 6;
}
const total = (v) => (v.kind === "morpho" ? read(v, "totalAssets") : read(v, "getReserveSuppliedAssets", [RESERVE]));

// What one share is worth, now and about a week ago, from the contract itself: what a depositor really got after fees.
// Returns { percent, perYear, days }, or null if the past can't be read.
const worth = (v, o) => (v.kind === "morpho" ? read(v, "convertToAssets", [10n ** 30n], o) : o.client.readContract({ address: AAVE_HUB, abi: HUB_ABI, functionName: "previewRemoveByShares", args: [0n, 10n ** 24n], blockNumber: o.blockNumber }));
const growths = new Map(); // vault -> { at, value }
async function growth(key) {
  const hit = growths.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.value;
  for (const client of archives) {
    try {
      const now = await client.getBlock(), then = await client.getBlock({ blockNumber: now.number - WEEK_BLOCKS });
      const days = Number(now.timestamp - then.timestamp) / DAY;
      if (!(days > 3 && days < 14)) continue;
      const [b, a] = await Promise.all([worth(VAULTS[key], { client, blockNumber: now.number }), worth(VAULTS[key], { client, blockNumber: then.number })]);
      if (a <= 0n || b <= 0n) continue;
      const ratio = Number((b * 10n ** 12n) / a) / 1e12;
      const value = { percent: Number(((ratio - 1) * 100).toFixed(4)), perYear: Number(((ratio ** (365 / days) - 1) * 100).toFixed(2)), days: Number(days.toFixed(1)) };
      growths.set(key, { at: Date.now(), value });
      return value;
    } catch { /* the next one */ }
  }
  return null;
}

// Could this much leave the vault right now? Morpho vaults don't tell (they report 0 for everybody), so it is tried: an
// eth_call in which a stand-in holder has enough shares withdraws it. Nothing is sent. null: couldn't be tried.
const HOLDER = "0x000000000000000000000000000000000000F1F1";
const shareSlot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [HOLDER, 12n])); // balanceOf in Morpho's VaultV2
const LOTS = 10n ** 30n;
async function canLeave(v, amount) {
  if (v.kind === "aave") return (await pc.readContract({ address: AAVE_HUB, abi: HUB_ABI, functionName: "getAssetLiquidity", args: [0n] })) >= amount;
  const stateOverride = [{ address: v.address, stateDiff: [{ slot: shareSlot, value: pad(numberToHex(LOTS)) }] }];
  const call = (functionName, args) => pc.call({ account: HOLDER, to: v.address, data: encodeFunctionData({ abi: VAULT_ABI, functionName, args }), stateOverride });
  // Make sure the stand-in really holds the shares, so a "no" is about the vault's money and nothing else.
  const held = await call("balanceOf", [HOLDER]);
  if (!held.data || BigInt(held.data) !== LOTS) return null;
  return call("withdraw", [amount, HOLDER, HOLDER]).then(() => true, (e) => { if (reverted(e)) return false; throw e; });
}
// A lower bound, in steps: enough to see whether a vault is liquid.
async function leavable(v, all) {
  if (v.kind === "aave") { const l = await pc.readContract({ address: AAVE_HUB, abi: HUB_ABI, functionName: "getAssetLiquidity", args: [0n] }); return l < all ? l : all; }
  for (const p of [99n, 75n, 50n, 25n, 10n, 5n, 1n]) { const x = (all * p) / 100n, ok = await canLeave(v, x); if (ok === null) return null; if (ok) return x; }
  return 0n;
}

const CLOSED = {
  contract: "The vault did not pass FlowFi's contract check.",
  liquidity: "Too little can be withdrawn right now.",
  unknown: "Some of its numbers could not be read right now.",
};
async function describe(key) {
  const v = VAULTS[key], out = { id: key, name: v.name, protocol: v.protocol, token: "USDC", contract: getAddress(v.address) };
  const [right, all, g] = await Promise.all([isRight(v).catch(() => null), total(v).catch(() => null), growth(key)]);
  const free = all === null ? null : await leavable(v, all).catch(() => null);
  const why = right === false ? "contract" : right === null || all === null || free === null ? "unknown" : free * 10n < all ? "liquidity" : null;
  return { ...out, totalDeposits: all === null ? null : usdc(all), withdrawableNowAtLeast: free === null ? null : usdc(free),
    last7Days: g === null ? null : { growthPercent: g.percent, asYearlyRatePercent: g.perYear }, openForDeposits: why === null, ...(why ? { closed: why, reason: CLOSED[why] } : {}) };
}
const LIST_TTL = 60000, UNREAD_TTL = 5000; // also kept for a moment when Arc can't be read: asking again and again must not mean work
let list = null, listing = null;
export async function earnList() {
  if (list && Date.now() - list.at < list.ttl) return list.body;
  listing ??= Promise.all(Object.keys(VAULTS).map(describe)).then((vaults) => {
    const body = { chain: "Arc mainnet", chainId: 5042, vaults, order: "Alphabetical. This is not a ranking or a recommendation.",
      note: "last7Days is what a deposit really gained or lost, after the vault's fees, read from the contract. It says nothing about the future. Withdrawals are always open.", warning: WARNING, timestamp: new Date().toISOString() };
    list = { at: Date.now(), body, ttl: vaults.every((x) => x.closed !== "unknown") ? LIST_TTL : UNREAD_TTL };
    return body;
  }).finally(() => { listing = null; });
  return listing;
}

// ---------- what a wallet has in them ----------
async function position(v, wallet) {
  if (v.kind === "aave") { const value = await read(v, "getUserSuppliedAssets", [RESERVE, wallet]); return { value, shares: null }; }
  const shares = await read(v, "balanceOf", [wallet]);
  return { shares, value: shares ? await read(v, "convertToAssets", [shares]) : 0n };
}
export async function earnPositions({ wallet }) {
  const all = await Promise.all(Object.entries(VAULTS).map(async ([id, v]) => ({ id, name: v.name, protocol: v.protocol, contract: getAddress(v.address), value: (await position(v, wallet)).value })));
  return { chain: "Arc mainnet", chainId: 5042, wallet, positions: all.filter((p) => p.value > 0n).map((p) => ({ ...p, token: "USDC", value: usdc(p.value) })),
    note: "value is what the deposit is worth now. Only the vaults in /v1/earn are looked up.", warning: WARNING, timestamp: new Date().toISOString() };
}

// ---------- dry run ----------
// Runs the exact transaction from the wallet on live state, as in swap.mjs. `watch`: a second token whose balance counts.
async function dryRun(wallet, to, data, approve, watch) {
  try {
    const r = await pc.call({ to: wallet, gas: 15000000n, stateOverride: [{ address: wallet, code: SIMULATOR_CODE }], data: encodeFunctionData({ abi: SIM_ABI, functionName: "run", args: [to, USDC, watch, approve, data] }) });
    const [ok, ret, inBefore, inAfter, outBefore, outAfter] = decodeFunctionResult({ abi: SIM_ABI, functionName: "run", data: r.data });
    return ok ? { pass: true, ret, spent: inBefore - inAfter, got: outAfter - outBefore } : { fail: true };
  } catch { return {}; }
}
const nearly = (x) => (x * 9999n) / 10000n - 2n; // room for the rounding of shares, not for a loss
const RPC_DOWN = "Arc could not be read right now. Try again.";
const step = (wallet, name, to, abi, functionName, args) => ({ step: name, tx: { from: wallet, to: getAddress(to), data: encodeFunctionData({ abi, functionName, args }), value: "0", chainId: 5042, ...plainArgs(abi, functionName, args) } });
const answer = (q, wallet, steps, more) => ({ ok: true, result: { chain: "Arc mainnet", chainId: 5042, action: q.action, vault: q.vault, name: VAULTS[q.vault].name, protocol: VAULTS[q.vault].protocol, token: "USDC", wallet, ...more,
  steps, // send in order from this wallet; wait for each to confirm before the next
  circleCli: steps.map((s) => circleCommand(s.tx.to, s.tx.function, s.tx.args, wallet)), simulated: true, warning: WARNING, timestamp: new Date().toISOString() } });

// `precheck` (swap.mjs) says whether the wallet can pay the amount, gas and API fee. Nothing is paid for until the caller settles.
export async function buildDeposit(q, wallet, precheck) {
  const v = VAULTS[q.vault], { amt } = q, aave = v.kind === "aave";
  const poor = await precheck(); if (poor) return refuse(400, `${poor}.`);
  let right, all, g, room;
  try { [right, all, g, room] = await Promise.all([isRight(v), total(v), growth(q.vault), canLeave(v, amt * EXIT_ROOM)]); } catch { return refuse(503, RPC_DOWN); }
  if (!right) return refuse(409, `Deposits are closed. ${CLOSED.contract}`);
  if (room === null) return refuse(503, "How much can leave the vault could not be checked right now. Try again.");
  if (amt * SHARE_OF_VAULT > all) return refuse(409, `This would be more than 10% of everything in the vault. Deposit at most ${usdc(all / SHARE_OF_VAULT)} USDC.`);
  if (!room) return refuse(409, "The vault has too little money free for this amount: getting it back out could take a while. Deposit less, or choose another vault.");

  const [fn, args, abi] = aave ? ["supply", [RESERVE, amt, wallet], AAVE_ABI] : ["deposit", [amt, wallet], VAULT_ABI];
  const last = step(wallet, "deposit", v.address, abi, fn, args);
  const run = await dryRun(wallet, v.address, last.tx.data, amt, aave ? USDC : v.address);
  if (!run.pass) return refuse(run.fail ? 409 : 503, run.fail ? "The deposit did not pass the onchain dry run. Try again." : RPC_DOWN);
  let worthNow;
  try { worthNow = aave ? decodeAbiParameters([{ type: "uint256" }, { type: "uint256" }], run.ret)[1] : await read(v, "convertToAssets", [run.got]); } catch { return refuse(503, RPC_DOWN); }
  if (run.spent !== amt || worthNow <= 0n || worthNow < nearly(amt)) return refuse(409, "The deposit would be worth less than what goes in. It was stopped.");

  const open = await pc.readContract({ address: USDC, abi: erc20Abi, functionName: "allowance", args: [wallet, v.address] }).catch(() => 0n);
  const steps = [...(open >= amt ? [] : [{ ...step(wallet, "approve", USDC, erc20Abi, "approve", [getAddress(v.address), amt]), token: "USDC", amount: amt.toString() }]), last];
  return answer(q, wallet, steps, { amount: q.a, last7Days: g === null ? null : { growthPercent: g.percent, asYearlyRatePercent: g.perYear },
    exit: { request: `/v1/earn/withdraw?vault=${q.vault}&amount=all&taker=${wallet}`, note: "Takes everything out again. There is no lock-up, but if most of the vault is lent out at that moment, part of it has to wait." },
    note: "Send from this wallet only: the deposit belongs to it, and only it can withdraw." });
}

export async function buildWithdraw(q, wallet, feeDue = 0n) {
  const v = VAULTS[q.vault], aave = v.kind === "aave";
  let have, code, balance, gasPrice;
  try { [have, code, balance, gasPrice] = await Promise.all([position(v, wallet), pc.getCode({ address: wallet }), pc.getBalance({ address: wallet }), pc.getGasPrice()]); } catch { return refuse(503, RPC_DOWN); }
  if (have.value <= 0n) return refuse(400, `The wallet has no deposit in ${v.name}.`);
  if (q.amt !== null && q.amt > have.value) return refuse(400, `The deposit is worth ${usdc(have.value)} USDC, less than the amount to withdraw. Use amount=all to take everything.`);
  // Smart wallets usually have their gas paid for them, so only normal wallets are checked.
  const need = feeDue * 10n ** 12n + (code && code !== "0x" ? 0n : gasPrice * 700000n);
  if (balance < need) return refuse(400, `The wallet needs about ${Number(formatUnits(need, 18)).toFixed(3)} USDC outside the vault for gas${feeDue ? " and the API fee" : ""}.`);

  // Only "all" is built as "all": for a number, the transaction carries that number, so what was asked is what is signed.
  const everything = q.amt === null, want = everything ? have.value : q.amt;
  const [fn, args, abi] = aave ? ["withdraw", [RESERVE, everything ? maxUint256 : want, wallet], AAVE_ABI] : everything ? ["redeem", [have.shares, wallet, wallet], VAULT_ABI] : ["withdraw", [want, wallet, wallet], VAULT_ABI];
  const last = step(wallet, "withdraw", v.address, abi, fn, args);
  const run = await dryRun(wallet, v.address, last.tx.data, 0n, USDC);
  if (!run.pass && !run.fail) return refuse(503, RPC_DOWN);
  if (run.fail) {
    // Most likely the money is lent out: say how much can leave now, instead of just "no".
    for (const p of [75n, 50n, 25n, 10n, 5n, 1n]) {
      const x = (want * p) / 100n; if (x <= 0n) break;
      const part = encodeFunctionData(aave ? { abi: AAVE_ABI, functionName: "withdraw", args: [RESERVE, x, wallet] } : { abi: VAULT_ABI, functionName: "withdraw", args: [x, wallet, wallet] });
      if ((await dryRun(wallet, v.address, part, 0n, USDC)).pass) return refuse(409, `Not all of it can leave right now, because the vault has lent most of its money out. About ${usdc(x)} USDC can be withdrawn now. The rest stays in the vault and can be withdrawn as loans are paid back.`);
    }
    return refuse(409, `The withdrawal did not pass the onchain dry run. The vault may have lent all of its money out for the moment${aave ? ", or the deposit backs a loan in Aave" : ""}. The deposit stays in the vault. Try again later.`);
  }
  if (run.got < (everything ? nearly(want) : want)) return refuse(409, "The withdrawal would pay less than the deposit is worth. It was stopped. Try again.");
  return answer(q, wallet, [last], { amount: q.a, receive: usdc(run.got), left: everything ? "0" : usdc(have.value - want), note: "Send from this wallet only: the USDC goes to it." });
}
