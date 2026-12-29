// /v1/bridge: moves USDC, EURC or cirBTC between Arc and another chain over Circle's CCTP, from the agent's own wallet.
// Only Circle's contracts are called, and Circle delivers on the other side (Forwarding Service), so the agent signs
// nothing there and needs no gas there. FlowFi never holds funds or keys. Rules:
//  - the calldata is built here; from outside come only Circle's fees and its signed fee quote
//  - the recipient is always the sending wallet itself. A smart wallet must exist on the other chain, or be one whose
//    address is provably the same there; otherwise the funds could land where nobody can reach them
//  - the exact transaction is dry-run on the source chain first; one that can't be dry-run is never returned
//  - approvals are for the exact amount, and a transfer whose fee eats too much of the amount is refused
import { createPublicClient, http, encodeFunctionData, decodeFunctionResult, erc20Abi, parseAbi, keccak256, encodeAbiParameters, pad, numberToHex, getAddress, formatUnits, zeroAddress } from "viem";
import { SIMULATOR_CODE, SIM_ABI } from "./flowfiRoute.mjs";
import { circleCommand, plainArgs } from "./call.mjs";

const IRIS = "https://iris-api.circle.com";
// developers.circle.com/cctp/references/contract-addresses (same address on every EVM chain)
export const TOKEN_MESSENGER = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d", MESSAGE_TRANSMITTER = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64";
// developers.circle.com/cctp/expanded-assets/references/contract-addresses
export const TRANSFER_SERVICE = "0x431871229103b780868f8C6BB820cd16ECf942BC";
export const CHAINS = {
  arc: { name: "Arc", id: 5042, domain: 26, cli: "ARC", gas: "USDC", rpc: process.env.ARC_RPC_URL || "https://rpc.mainnet.arc.io", explorer: "https://arc.etherscan.io/tx/" },
  base: { name: "Base", id: 8453, domain: 6, cli: "BASE", gas: "ETH", rpc: process.env.BASE_RPC_URL || "https://mainnet.base.org", explorer: "https://basescan.org/tx/" },
  ethereum: { name: "Ethereum", id: 1, domain: 0, cli: "ETH", gas: "ETH", rpc: process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com", explorer: "https://etherscan.io/tx/" },
  arbitrum: { name: "Arbitrum", id: 42161, domain: 3, cli: "ARB", gas: "ETH", rpc: process.env.ARB_RPC_URL || "https://arb1.arbitrum.io/rpc", explorer: "https://arbiscan.io/tx/" },
};
// Token contracts per chain; for EURC and cirBTC also Circle's token id and the contract that pulls the token (its TokenManager).
export const ASSETS = {
  USDC: { symbol: "USDC", decimals: 6, on: { arc: "0x3600000000000000000000000000000000000000", base: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", ethereum: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", arbitrum: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" } },
  EURC: { symbol: "EURC", decimals: 6, id: "0x6ca9e29fa53becc29becaf4a90b9ca7a995ad4d2234880da13ca38c657fb241c", manager: "0x8c27579e24F9f19D96724e19fC059dAcd1469e10",
    on: { arc: "0xbEf5f6d51CB62b58e6A8f77868681825C6fe21c1", base: "0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42", ethereum: "0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c" } },
  CIRBTC: { symbol: "cirBTC", decimals: 8, id: "0x3d26699fb5d40190fc3fa0dcbc1cd24e558355043c1997572ff9fd6efbb3fdca", manager: "0xa1DB0FDA2d1BfEBE2E5701FE73b252bc2b25700E",
    on: { arc: "0x171A4217b86A807A64eB94757Db6849fb4bDbAA0", ethereum: "0x72DFB2E44f59C5AD2bAFE84314E5b99a7cd5075E" } },
};
const BURN_ABI = parseAbi(["function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)"]);
const TRANSFER_ABI = parseAbi(["function crossChainTransfer(bytes32 tokenId, uint256 amount, uint32 destinationDomain, bytes destinationAddress, bytes32 destinationCaller, uint32 minFinalityThreshold, (bytes signedQuote, address refundAddress) claim, bool autoExecuteHookData, bytes hookData) payable"]);
const RECEIVE_ABI = parseAbi(["function receiveMessage(bytes message, bytes attestation) returns (bool)"]);
const NONCE_ABI = parseAbi(["function usedNonces(bytes32) view returns (uint256)"]);
const BLOCKED_ABI = parseAbi(["function isBlacklisted(address) view returns (bool)"]);
const SAFE_ABI = parseAbi(["function getOwners() view returns (address[])", "function getThreshold() view returns (uint256)"]);
const FORWARD_HOOK = "0x636374702d666f72776172640000000000000000000000000000000000000000"; // "cctp-forward", version 0, no payload
const ZERO32 = `0x${"00".repeat(32)}`;
const FAST = 1000, STANDARD = 2000;
const DEFAULT_FEE_BPS = 1000, MAX_FEE_BPS = 5000;
// Circle's agent wallets (ERC-1967 proxies from one factory, deployed with the same code on every chain): the address
// depends only on the owner, so the same wallet can always be opened at the same address on the other chain.
const CIRCLE_WALLET = { proxyHash: "0xd09e34b2e51f09092e73e3ba1d520a42972496bf2a3bfdb22bb50b9729a9fd66", implementation: "0x9c6e09bc32d1e012dcaa2623e66d2cc9860c1aed", factory: "0x3Fdcd9Aa254Aca13296219213Df5e2AdE36C85f9" };
const IMPLEMENTATION_SLOT = "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";

const clients = new Map();
const client = (key) => { if (!clients.has(key)) clients.set(key, createPublicClient({ transport: http(CHAINS[key].rpc, { timeout: 10000 }) })); return clients.get(key); };
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const refuse = (status, error) => ({ ok: false, status, error });
const uint = (v) => (/^\d{1,40}$/.test(String(v)) ? BigInt(v) : null);

export function parseBridge(url, wallet) {
  const g = (k) => (url.searchParams.get(k) || "").trim();
  const token = g("token").toUpperCase(), from = g("from").toLowerCase(), to = g("to").toLowerCase(), a = g("amount"), swapTo = g("swapTo").toUpperCase();
  const asset = Object.hasOwn(ASSETS, token) ? ASSETS[token] : null;
  if (!asset) return { error: `token must be one of: ${Object.values(ASSETS).map((x) => x.symbol).join(", ")}` };
  if (!Object.hasOwn(CHAINS, from) || !Object.hasOwn(CHAINS, to) || from === to || (from !== "arc" && to !== "arc")) return { error: `from and to must be two different chains of: ${Object.keys(CHAINS).join(", ")}, and one of them must be arc` };
  const other = from === "arc" ? to : from;
  if (!asset.on[other]) return { error: `${asset.symbol} can't be moved between Arc and ${CHAINS[other].name}. Available: ${Object.keys(asset.on).filter((x) => x !== "arc").join(", ")}` };
  if (!/^\d{1,12}(\.\d+)?$/.test(a) || !(Number(a) > 0)) return { error: "amount must be a positive number, e.g. 100" };
  const [i, f = ""] = a.split(".");
  if (f.length > asset.decimals) return { error: "amount has too many decimals" };
  const m = g("maxFeeBps");
  if (m && (!/^\d{1,4}$/.test(m) || Number(m) > MAX_FEE_BPS)) return { error: `maxFeeBps must be a whole number from 0 to ${MAX_FEE_BPS} (100 = 1%)` };
  if (swapTo && (to !== "arc" || !Object.hasOwn(ASSETS, swapTo) || swapTo === token)) return { error: "swapTo works only when moving to arc, and must be another one of: USDC, EURC, cirBTC" };
  return { token, asset, from, to, a, amt: BigInt(i + f.padEnd(asset.decimals, "0")), wallet, maxFeeBps: m ? Number(m) : DEFAULT_FEE_BPS, swapTo: swapTo || null };
}

// ---------- the wallet ----------
// A normal wallet has the same owner on every chain. An EIP-7702 wallet is a normal wallet with code attached.
const isPlain = (code) => !code || code === "0x" || /^0xef0100[0-9a-f]{40}$/i.test(code);

// null if the wallet can receive on the other chain, or the reason why that isn't certain. Throws if a chain can't be read.
async function recipientProblem({ from, to, asset, wallet }) {
  const src = client(from), dst = client(to);
  const [here, there, blockedHere, blockedThere] = await Promise.all([
    src.getCode({ address: wallet }), dst.getCode({ address: wallet }),
    ...[[src, from], [dst, to]].map(([c, k]) => c.readContract({ address: asset.on[k], abi: BLOCKED_ABI, functionName: "isBlacklisted", args: [wallet] })), // not readable: no transfer is prepared
  ]);
  if (blockedHere || blockedThere) return { plain: isPlain(here), problem: `${asset.symbol} can't be moved from or to this wallet` };
  // A Circle agent wallet is opened on each chain by its first transaction there, so it can hold funds on a chain where it
  // has no code yet. One look at any chain where it is open settles who it is: the address belongs to one owner everywhere.
  const isCircle = async (key, code) => {
    if (isPlain(code) || keccak256(code) !== CIRCLE_WALLET.proxyHash) return false;
    const [impl, ...factories] = await Promise.all([client(key).getStorageAt({ address: wallet, slot: IMPLEMENTATION_SLOT }), ...[key, from, to].map((k) => client(k).getCode({ address: CIRCLE_WALLET.factory }))]);
    return same(`0x${String(impl).slice(26)}`, CIRCLE_WALLET.implementation) && !!factories[0] && factories.every((f) => f === factories[0]);
  };
  if (isPlain(here) && isPlain(there)) {
    if (here || there) return { plain: true, problem: null }; // EIP-7702: a normal wallet
    // No code on either side: a normal wallet, unless the address is a smart wallet on one of the other chains.
    for (const key of Object.keys(CHAINS).filter((k) => k !== from && k !== to)) {
      const code = await client(key).getCode({ address: wallet }).catch(() => null);
      if (isPlain(code)) continue;
      return (await isCircle(key, code)) ? { plain: false, problem: null } : { plain: false, problem: `this is a smart wallet that doesn't exist on ${CHAINS[to].name} yet. Open it there first, or the funds may be out of reach` };
    }
    return { plain: true, problem: null };
  }
  if ((isPlain(there) || isPlain(here) || here === there) && await isCircle(isPlain(here) ? to : from, isPlain(here) ? there : here)) return { plain: false, problem: null };
  if (isPlain(here)) return { plain: true, problem: `the address is a contract on ${CHAINS[to].name} but not on ${CHAINS[from].name}` };
  if (!isPlain(there)) {
    // The same code at the same address doesn't mean the same owner: every Safe has the same code, and somebody else may
    // have opened the one on the other chain (how 20M OP were lost in 2022). A Safe passes only with the same owners.
    const safe = (c) => Promise.all([c.readContract({ address: wallet, abi: SAFE_ABI, functionName: "getOwners" }), c.readContract({ address: wallet, abi: SAFE_ABI, functionName: "getThreshold" })])
      .then(([o, t]) => `${o.map((x) => x.toLowerCase()).sort().join()}|${t}`).catch(() => null);
    const [a, b] = here === there ? await Promise.all([safe(src), safe(dst)]) : [null, null];
    if (a && a === b) return { plain: false, problem: null };
    return { plain: false, problem: `this smart wallet could not be matched with the one at the same address on ${CHAINS[to].name}. They may have different owners` };
  }
  return { plain: false, problem: `this is a smart wallet that doesn't exist on ${CHAINS[to].name} yet. Open it there first, or the funds may be out of reach` };
}

// ---------- Circle's fees ----------
async function iris(path, body) {
  const r = await fetch(`${IRIS}${path}`, { signal: AbortSignal.timeout(10000), ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
// minimumFee is a rate in basis points and can be a fraction (0.325). Done in integers, rounded up.
function rateFee(amt, bps) {
  if (!/^\d{1,4}(\.\d{1,6})?$/.test(String(bps))) return null;
  const [i, f = ""] = String(bps).split("."), scaled = BigInt(i + f.padEnd(6, "0"));
  return (amt * scaled + 10n ** 10n - 1n) / 10n ** 10n;
}
// USDC: the fee comes out of the amount. Also used by the MCP server for its free estimate. Returns { maxFee, finality } or null.
export async function usdcFee({ from, to, amt }) {
  const [fees, allowance] = await Promise.all([
    iris(`/v2/burn/USDC/fees/${CHAINS[from].domain}/${CHAINS[to].domain}?forward=true`),
    from === "arc" ? null : iris("/v2/fastBurn/USDC/allowance").catch(() => null),
  ]);
  if (!Array.isArray(fees.json)) return null;
  const left = Number(allowance?.json?.allowance);
  const fast = from === "arc" || (Number.isFinite(left) && Number(amt) / 1e6 < left * 0.8);
  for (const finality of fast ? [FAST, STANDARD] : [STANDARD]) {
    const f = fees.json.find((x) => x?.finalityThreshold === finality), med = uint(f?.forwardFee?.med), high = uint(f?.forwardFee?.high), rate = f ? rateFee(amt, f.minimumFee) : null;
    if (med === null || high === null || rate === null) continue;
    // Circle spends all of maxFee, so a big margin is the user's loss; too little and the delivery slows down. The fee moves by
    // more than 10% within a minute, so: Circle's high tier, or 10% over its middle one, whichever is larger.
    const padded = (med * 11n + 9n) / 10n;
    return { maxFee: rate + (high > padded ? high : padded), finality };
  }
  return null;
}
// EURC, cirBTC: the fee is paid on top, in the source chain's gas coin or in USDC, against a quote signed by Circle.
async function signedQuote({ asset, from, to, amt, wallet }, feeToken) {
  const forward = { type: "FORWARD", params: { msgType: "TransferMessage", destinationAddress: wallet } };
  for (const requests of from === "arc" ? [[forward]] : [[{ type: "PRE_FINALITY" }, forward], [forward]]) {
    const { status, json: q } = await iris(`/v2/quote/cctpx/${asset.id}/${CHAINS[from].domain}/${CHAINS[to].domain}`, { amount: amt.toString(), feeToken, requests });
    const fee = uint(q?.feeTotalAmount);
    if (status >= 400 || fee === null || !/^0x[0-9a-f]{100,20000}$/i.test(String(q.signedQuote)) || !same(q.feeToken, feeToken)) continue;
    const e = q.expiry || {}, at = Number(e.mode === "TIMESTAMP" ? e.expiresAt : e.blockEstimatedAt);
    return { fee, data: q.signedQuote, finality: requests.length > 1 ? FAST : STANDARD, expiresAt: Number.isFinite(at) ? at : Math.floor(Date.now() / 1000) + 60 };
  }
  return null;
}

// ---------- dry run ----------
// All these tokens except Arc's USDC are Circle's FiatToken, where allowances live in storage slot 10.
const allowanceSlot = (owner, spender) => keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [spender, keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [owner, 10n]))]));

// Runs the exact transaction from the wallet, on the live chain, with the approvals in place. Nothing is signed or sent.
async function dryRun(from, wallet, tx, approvals) {
  const pc = client(from);
  try {
    if (from === "arc" && same(approvals[0].token, ASSETS.USDC.on.arc)) {
      // Arc's USDC keeps allowances elsewhere: run approve + burn from the wallet's address instead (see swap.mjs simulate).
      const r = await pc.call({ to: wallet, gas: 15000000n, stateOverride: [{ address: wallet, code: SIMULATOR_CODE }],
        data: encodeFunctionData({ abi: SIM_ABI, functionName: "run", args: [tx.to, approvals[0].token, ASSETS.EURC.on.arc, approvals[0].amount, tx.data] }) });
      const [ok, , before, after] = decodeFunctionResult({ abi: SIM_ABI, functionName: "run", data: r.data });
      return ok && before - after === approvals[0].amount ? "pass" : "fail";
    }
    const stateOverride = approvals.map((a) => ({ address: a.token, stateDiff: [{ slot: allowanceSlot(wallet, a.spender), value: pad(numberToHex(a.amount)) }] }));
    // Make sure the override really is the allowance, so a pass means what it says.
    const seen = await Promise.all(approvals.map((a, i) => pc.call({ to: a.token, data: encodeFunctionData({ abi: erc20Abi, functionName: "allowance", args: [wallet, a.spender] }), stateOverride: [stateOverride[i]] })));
    if (!seen.every((r, i) => r.data && BigInt(r.data) === approvals[i].amount)) return "unavailable";
    await pc.call({ account: wallet, to: tx.to, data: tx.data, value: tx.value, stateOverride });
    return "pass";
  } catch (e) {
    return /revert/i.test(`${e?.shortMessage} ${e?.details}`) ? "fail" : "unavailable";
  }
}

// ---------- build ----------
// usdOf(symbolKey, units) values an amount in USDC base units (null if unknown). feeDue: the API fee, if it is paid from
// this wallet on this chain. Returns { ok, result } or { ok: false, status, error }; nothing is paid for until the caller settles.
export async function buildBridge(q, usdOf, feeDue = 0n) {
  const { token, asset, from, to, a, amt, wallet } = q, src = CHAINS[from], dst = CHAINS[to], pc = client(from), usdc = ASSETS.USDC.on[from];
  const balance = (t) => pc.readContract({ address: t, abi: erc20Abi, functionName: "balanceOf", args: [wallet] });
  let who, held, heldUsdc, native, gasPrice;
  try {
    [who, held, heldUsdc, native, gasPrice] = await Promise.all([recipientProblem(q), balance(asset.on[from]), balance(usdc), pc.getBalance({ address: wallet }), pc.getGasPrice()]);
  } catch { return refuse(503, `Could not read ${src.name} or ${dst.name} right now. Try again.`); }
  if (who.problem) return refuse(400, `Not safe to move: ${who.problem}.`);
  const show = (v, d = asset.decimals) => formatUnits(v, d);
  if (held < amt) return refuse(400, `The wallet holds ${show(held)} ${asset.symbol} on ${src.name}, less than the amount to move.`);

  // Gas for the wallet's own transactions. Smart wallets usually have it sponsored, so only normal wallets are checked.
  const gas = who.plain ? gasPrice * 500000n : 0n;
  let tx, approvals, received, feeUsdc, finality, expiresAt = null, fee, needsNative = null;
  if (token === "USDC") {
    const f = await usdcFee(q).catch(() => null);
    if (!f) return refuse(503, "Circle's fee for this transfer could not be read right now. Try again.");
    if (f.maxFee >= amt) return refuse(400, `The amount is too small: delivery costs ${show(f.maxFee)} USDC.`);
    feeUsdc = f.maxFee; finality = f.finality; received = amt - f.maxFee;
    fee = { amount: show(f.maxFee), token: "USDC", paid: "taken from the amount" };
    tx = { to: TOKEN_MESSENGER, value: 0n, abi: BURN_ABI, functionName: "depositForBurnWithHook", args: [amt, dst.domain, pad(wallet), asset.on[from], ZERO32, f.maxFee, finality, FORWARD_HOOK] };
    approvals = [{ token: asset.on[from], symbol: "USDC", spender: TOKEN_MESSENGER, amount: amt }];
  } else {
    // The fee goes along with the transfer in the chain's gas coin (USDC on Arc, ETH elsewhere). A wallet without ETH,
    // as smart wallets often are, can pay it in USDC where Circle's contract takes that: the dry run decides, because
    // Circle quotes a USDC fee on chains whose contract refuses it (Ethereum, seen Dec 2026).
    const [inUsdc, inNative] = await Promise.all([signedQuote(q, usdc).catch(() => null), signedQuote(q, zeroAddress).catch(() => null)]);
    if (!inUsdc || !inNative) return refuse(503, "Circle's fee for this transfer could not be read right now. Try again.");
    feeUsdc = inUsdc.fee;
    const native_ = from === "arc" || native >= inNative.fee + gas, quote = native_ ? inNative : inUsdc;
    needsNative = `The wallet needs about ${Number(formatUnits(inNative.fee + gas, 18)).toPrecision(3)} ${src.gas} on ${src.name} for Circle's delivery fee.`;
    if (!native_ && heldUsdc < inUsdc.fee + feeDue) return refuse(400, needsNative);
    finality = quote.finality; expiresAt = quote.expiresAt; received = amt;
    fee = { amount: native_ ? formatUnits(quote.fee, 18) : show(quote.fee, 6), token: native_ ? src.gas : "USDC", paid: "on top of the amount" };
    tx = { to: TRANSFER_SERVICE, value: native_ ? quote.fee : 0n, abi: TRANSFER_ABI, functionName: "crossChainTransfer",
      args: [asset.id, amt, dst.domain, wallet, ZERO32, finality, { signedQuote: quote.data, refundAddress: wallet }, false, "0x"] };
    approvals = [{ token: asset.on[from], symbol: asset.symbol, spender: asset.manager, amount: amt }];
    if (!native_) approvals.push({ token: usdc, symbol: "USDC", spender: TRANSFER_SERVICE, amount: quote.fee });
  }
  if (from === "arc") {
    const need = (token === "USDC" ? amt : 0n) * 10n ** 12n + tx.value + feeDue * 10n ** 12n + gas;
    if (native < need) return refuse(400, `The wallet holds ${formatUnits(native, 18)} USDC on Arc but needs ${Number(formatUnits(need, 18)).toFixed(6)} (amount, fees and gas).`);
  } else {
    if (token === "USDC" && held < amt + feeDue) return refuse(400, `The wallet holds ${show(held)} USDC on ${src.name} but needs ${show(amt + feeDue)} (amount and the API fee).`);
    if (native < tx.value + gas) return refuse(400, `The wallet needs about ${Number(formatUnits(tx.value + gas, 18)).toPrecision(3)} ETH on ${src.name} for gas.`);
  }

  const worth = token === "USDC" ? amt : await usdOf(token, amt);
  if (worth === null) return refuse(503, "The value of this amount could not be checked right now. Try again.");
  const feeBps = worth > 0n ? Number((feeUsdc * 10000n) / worth) : MAX_FEE_BPS * 2;
  if (feeBps > q.maxFeeBps) return refuse(409, `Circle's delivery fee, about ${show(feeUsdc, 6)} USDC, would be ${(feeBps / 100).toFixed(1)}% of the amount (limit ${(q.maxFeeBps / 100).toFixed(1)}%). Move a larger amount.`);

  tx.data = encodeFunctionData(tx);
  const run = await dryRun(from, wallet, tx, approvals);
  if (run === "fail" && approvals.length > 1) return refuse(400, needsNative);
  if (run !== "pass") return refuse(run === "fail" ? 409 : 503, run === "fail" ? "The transfer did not pass the onchain dry run. Try again." : `The transfer could not be dry-run on ${src.name} right now. Try again.`);

  const open = await Promise.all(approvals.map((p) => pc.readContract({ address: p.token, abi: erc20Abi, functionName: "allowance", args: [wallet, p.spender] }).catch(() => 0n)));
  const steps = approvals.filter((p, i) => open[i] < p.amount).map((p) => ({
    step: "approve", token: p.symbol, amount: p.amount.toString(),
    tx: { from: wallet, to: getAddress(p.token), data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [p.spender, p.amount] }), value: "0", chainId: src.id, ...plainArgs(erc20Abi, "approve", [p.spender, p.amount]) },
  }));
  steps.push({ step: "transfer", tx: { from: wallet, to: tx.to, data: tx.data, value: tx.value.toString(), chainId: src.id, ...plainArgs(tx.abi, tx.functionName, tx.args) } });

  const seconds = finality === FAST || from === "arc" ? 60 : 1200; // Arc blocks are final at once
  return { ok: true, result: {
    from: src.name, to: dst.name, token: asset.symbol, amountIn: a, wallet,
    receiveAtLeast: show(received), fee, feeBps, estimatedSeconds: seconds,
    steps, // send in order from this wallet, on the source chain; wait for each to confirm before the next
    circleCli: steps.map((s) => circleCommand(s.tx.to, s.tx.function, s.tx.args, wallet, src.cli, s.tx.value === "0" ? null : formatUnits(BigInt(s.tx.value), 18))),
    status: { request: `/v1/bridge/status?from=${from}&wallet=${wallet}&tx=`, note: "Free. Add the hash of the transfer transaction." },
    ...(q.swapTo ? { next: { when: "delivered", request: `/v1/swap?from=${asset.symbol}&to=${ASSETS[q.swapTo].symbol}&amount=${show(received)}&taker=${wallet}`, note: "The swap is priced when the funds are on Arc, not now." } } : {}),
    simulated: true, ...(expiresAt ? { expiresAt } : {}), timestamp: new Date().toISOString(),
    note: "Send from this wallet only: it is also the recipient. Circle delivers on the other chain; nothing has to be signed there.",
  } };
}

// ---------- where is it? ----------
export function parseStatus(url) {
  const from = (url.searchParams.get("from") || "").toLowerCase(), tx = url.searchParams.get("tx") || "";
  if (!Object.hasOwn(CHAINS, from)) return { error: `from must be the chain the transfer was sent on: ${Object.keys(CHAINS).join(", ")}` };
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return { error: "tx must be the hash of the transfer transaction (0x + 64 characters)" };
  const wallet = url.searchParams.get("wallet");
  if (wallet !== null && !/^0x[0-9a-fA-F]{40}$/.test(wallet)) return { error: "wallet must be the address that receives the transfer (0x + 40 characters)" };
  return { from, tx: tx.toLowerCase(), wallet: wallet?.toLowerCase() ?? null };
}
// Only fixed words, hashes and calldata are returned, never text from outside.
// One transaction can carry several transfers: a smart wallet can batch its own, and its transactions are often sent
// together with other people's (ERC-4337). With `wallet`, only that wallet's transfers count.
export async function bridgeStatus({ from, tx, wallet = null }) {
  const base = { from: CHAINS[from].name, tx };
  const { status, json } = await iris(`/v2/messages/${CHAINS[from].domain}?transactionHash=${tx}`);
  if (status !== 200 && status !== 404) return null;
  const all = Array.isArray(json?.messages) ? json.messages.slice(0, 20) : [];
  if (!all.length) {
    const r = await client(from).getTransactionReceipt({ hash: tx }).catch(() => null);
    if (r?.status === "reverted") return { ...base, state: "failed", detail: "The transaction failed on the source chain. Nothing was moved." };
    return { ...base, state: "waiting", detail: r ? "Confirmed on the source chain. Circle has not picked it up yet." : "Not seen yet. Check the hash, or ask again in a moment." };
  }
  // The recipient is written into the message, so a transfer can be recognised as soon as Circle has read it.
  const unread = (m) => !isHex(m?.message, 20000);
  const mine = wallet ? all.filter((m) => !unread(m) && m.message.toLowerCase().includes(wallet.slice(2).toLowerCase())) : all;
  if (!mine.length) return all.some(unread) ? { ...base, state: "moving", detail: "Sent. Circle is confirming it." } : { ...base, state: "waiting", detail: "This transaction holds no transfer to this wallet. Check the hash and the wallet." };
  const states = await Promise.all(mine.map((m) => messageState(base, m)));
  // Several: the one that needs something comes first, then the one still on its way.
  const first = ["claim", "moving", "delivered"].map((x) => states.find((r) => r.state === x)).find(Boolean);
  return states.length === 1 ? first : { ...first, transfers: states.length, note: wallet ? "The least advanced of this wallet's transfers in the transaction." : "This transaction holds several transfers, and this is the least advanced one. Add wallet=0x... to follow yours." };
}
const isHex = (v, max) => typeof v === "string" && v.length <= max && /^0x([0-9a-f]{2})+$/i.test(v);
async function messageState(base, m) {
  const message = isHex(m.message, 20000) ? m.message : null, attestation = isHex(m.attestation, 2000) ? m.attestation : null;
  // CCTP V2 message: version(4) source(4) destination(4) nonce(32) ...
  const domain = message ? parseInt(message.slice(18, 26), 16) : Number(m.decodedMessage?.destinationDomain);
  const to = Object.keys(CHAINS).find((k) => CHAINS[k].domain === domain);
  if (!to) return { ...base, state: "moving" };
  const out = { ...base, to: CHAINS[to].name };
  if (message && attestation) {
    // The destination chain has the last word: a used nonce means the funds were delivered.
    const used = await client(to).readContract({ address: MESSAGE_TRANSMITTER, abi: NONCE_ABI, functionName: "usedNonces", args: [`0x${message.slice(26, 90)}`] }).catch(() => null);
    const hash = isHex(m.forwardTxHash, 66) && m.forwardTxHash.length === 66 ? m.forwardTxHash : null;
    if (used !== null && used > 0n) return { ...out, state: "delivered", ...(hash ? { deliveryTx: hash, explorer: CHAINS[to].explorer + hash } : {}) };
    if (String(m.forwardState).toUpperCase() === "FAILED") {
      // Circle's relayer gave up. The transfer is still valid: anybody can deliver it, and the funds go only to the recipient.
      return { ...out, state: "claim", detail: "Automatic delivery failed. The funds are safe: send this transaction on the destination chain to receive them.",
        claim: { to: MESSAGE_TRANSMITTER, data: encodeFunctionData({ abi: RECEIVE_ABI, functionName: "receiveMessage", args: [message, attestation] }), value: "0", chainId: CHAINS[to].id, ...plainArgs(RECEIVE_ABI, "receiveMessage", [message, attestation]) } };
    }
  }
  return { ...out, state: "moving", detail: "Sent. Circle is confirming and delivering it." };
}

