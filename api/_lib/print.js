// Flow Print: what one wallet did on Arc, reduced to the few facts the drawing needs.
//
// Reads only public chain data (Alchemy's transfer list for Arc plus the receipts of bridge transactions) and answers with
// one short row per transaction: when, what kind, how big on a 0-20 scale, and which chain it came from or went to.
// Amounts and counterparties never leave this file: a print can be shared without showing what anyone holds.

const { knownPool } = require('./printContracts');

const ALCHEMY_ARC_URL = 'https://arc-mainnet.g.alchemy.com/v2/';
const PAGE = 1000; // Alchemy's own maximum per page
const MAX_PAGES = 3; // per list, so one print never costs more than 9 list calls
const MAX_RECEIPTS = 40;
const CALL_TIMEOUT_MS = 9000;

const ZERO = '0x0000000000000000000000000000000000000000';
// Official contracts only (ADDRESSES.md). Anything else a wallet received is ignored: airdropped spam must not draw on it.
// `usd` is a rough weight for the size of a mark, never shown to anyone.
const TOKENS = {
  '0x3600000000000000000000000000000000000000': { sym: 'USDC', dec: 6, usd: 1 },
  '0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1': { sym: 'EURC', dec: 6, usd: 1.15 },
  '0x8a5d989bbb96929f689b0200f435f53da42bf490': { sym: 'USYC', dec: 6, usd: 1.1 },
  '0x171a4217b86a807a64eb94757db6849fb4bdbaa0': { sym: 'cirBTC', dec: 8, usd: 90000 },
  '0x128cc466b61f542da60c70e3aa11c10e19b84edb': { sym: 'WETH', dec: 18, usd: 3000 },
};
const TOKEN_MESSENGER = '0x28b5a0e9c621a5badaa536219b3a228c8168cf5d';
const MESSAGE_TRANSMITTER = '0x81d40f21f12a8f0e3252bccb954d722d4c464b64';
const GATEWAY_MINTER = '0x2222222d7164433c4c09b0b0d809a9b52c04c205';
// MessageReceived(address indexed caller, uint32 sourceDomain, ...): data word 0 is the chain it came from.
const RECEIVED = '0xff48c13eda96b1cceacc6b9edeedc9e9db9d6226afbc30146b720c19d3addb1c';
// DepositForBurn(..., bytes32 mintRecipient, uint32 destinationDomain, ...): data word 2 is the chain it goes to.
const BURNED = '0x0c8c1cbdc5190613ebd485511d4e2812cfa45eecb79d845893331fedad5130a5';
const ARC_DOMAIN = 26;

const KINDS = ['arrived', 'received', 'swap', 'earn', 'borrow', 'gateway', 'sent', 'left', 'other'];
const K = Object.fromEntries(KINDS.map((k, i) => [k, i]));

const low = (a) => String(a ?? '').toLowerCase();
const big = (h) => { try { return BigInt(h || '0x0'); } catch { return 0n; } };
const word = (data, i) => String(data ?? '').slice(2 + i * 64, 2 + (i + 1) * 64);
const domainAt = (data, i) => {
  const d = parseInt(word(data, i), 16);
  return Number.isInteger(d) && d >= 0 && d < 1000 ? d : null;
};
/** 0-20, logarithmic: $1 is about 1, $1M and more is 20. */
const sizeOf = (usd) => Math.round(Math.min(1, Math.log10(1 + Math.max(0, usd)) / 6) * 20);

/** Groups transfer rows by transaction. `sent` = the wallet's own transactions (also those that moved no token). */
function group(me, erc20, sent) {
  const txs = new Map();
  const at = (r) => {
    const hash = low(r.hash);
    let g = txs.get(hash);
    if (!g) {
      const t = Math.floor(new Date(r.metadata?.blockTimestamp ?? NaN).getTime() / 1000);
      if (!/^0x[0-9a-f]{64}$/.test(hash) || !Number.isFinite(t)) return null;
      txs.set(hash, (g = { hash, t, mine: false, to: '', legs: [], ids: new Set() }));
    }
    return g;
  };
  for (const r of sent) {
    if (low(r.from) !== me) continue;
    const g = at(r);
    if (g) { g.mine = true; g.to = low(r.to); }
  }
  for (const r of erc20) {
    const from = low(r.from), to = low(r.to), token = low(r.rawContract?.address);
    const out = from === me;
    if ((!out && to !== me) || from === to) continue;
    const info = TOKENS[token];
    const pool = info ? null : knownPool(token); // shares of a vault count as the vault
    if (!info && !pool) continue;
    const raw = big(r.rawContract?.value);
    if (raw === 0n) continue; // zero-value transfers are the address-poisoning trick
    const usd = info ? (Number(raw) / 10 ** info.dec) * info.usd : 0;
    const mineAlready = txs.get(low(r.hash))?.mine;
    if (!mineAlready && info && usd < 0.001) continue; // dust someone else sent here
    const g = at(r);
    if (!g || g.ids.has(r.uniqueId)) continue;
    g.ids.add(r.uniqueId);
    g.legs.push({ out, sym: info?.sym ?? null, pool: pool?.kind ?? null, usd, other: out ? to : from });
  }
  return [...txs.values()].sort((a, b) => a.t - b.t);
}

/** Which transactions need their receipt to know the other chain. */
const crossesChains = (g) => g.to === MESSAGE_TRANSMITTER || g.to === TOKEN_MESSENGER || ['bridge', 'deposit'].includes(knownPool(g.to)?.kind)
  || g.legs.some((l) => l.sym && l.other === ZERO)
  // Vault shares that appear in a transaction the wallet didn't sign on Arc: a deposit sent straight from another chain.
  || (!g.mine && g.legs.some((l) => l.pool && !l.out && l.other === ZERO));

function chainsIn(receipt) {
  let from = null, to = null, gateway = false;
  for (const l of receipt?.logs ?? []) {
    const a = low(l.address), topic = low(l.topics?.[0]);
    if (a === MESSAGE_TRANSMITTER && topic === RECEIVED) from = domainAt(l.data, 0);
    else if (a === TOKEN_MESSENGER && topic === BURNED) to = domainAt(l.data, 2);
    // Gateway Minter's AttestationUsed(token, recipient, transferSpecHash, uint32 sourceDomain, ...).
    else if (a === GATEWAY_MINTER && from === null) { from = domainAt(l.data, 0); gateway = true; }
  }
  return { from, to, gateway };
}

function kindOf(g, chains) {
  const ins = g.legs.filter((l) => !l.out), outs = g.legs.filter((l) => l.out);
  const kinds = new Set([knownPool(g.to)?.kind, ...g.legs.map((l) => l.pool), ...g.legs.map((l) => knownPool(l.other)?.kind)]);
  if (!g.legs.length && !g.mine) return null;
  if (g.legs.length) {
    if (kinds.has('earn')) return { k: K.earn, d: chains?.from ?? null };
    if (kinds.has('borrow')) return { k: K.borrow, d: null };
    if (chains?.from === ARC_DOMAIN || (outs.length && kinds.has('gateway'))) return { k: K.gateway, d: null }; // Arc balance <-> Gateway
    if (chains?.from !== null && chains?.from !== undefined) return { k: K.arrived, d: chains.from };
    if (chains?.to !== null && chains?.to !== undefined) return { k: K.left, d: chains.to };
    if (outs.length && kinds.has('bridge')) return { k: K.left, d: null };
    if (ins.length && outs.length) return { k: K.swap, d: null };
    if (outs.length && kinds.has('swap')) return { k: K.swap, d: null }; // the other side was a token outside the list above
    if (ins.some((l) => l.other === ZERO)) return { k: K.arrived, d: null };
    if (ins.length) return { k: K.received, d: null };
    return { k: K.sent, d: null };
  }
  return { k: K.other, d: null };
}

/** `call` = one JSON-RPC request, `callAll` = the same method for many inputs in one go (missing answers are null). */
function createPrint({ call, callAll, now = () => Date.now() }) {
  async function list(filter) {
    const rows = [];
    let pageKey;
    for (let i = 0; i < MAX_PAGES; i++) {
      const r = await call('alchemy_getAssetTransfers', [{
        fromBlock: '0x0', toBlock: 'latest', order: 'asc', withMetadata: true, maxCount: '0x' + PAGE.toString(16), ...filter, ...(pageKey ? { pageKey } : {}),
      }]);
      if (!Array.isArray(r?.transfers)) throw new Error('Unexpected transfer list');
      rows.push(...r.transfers);
      pageKey = r.pageKey;
      if (!pageKey) return { rows, cut: false };
    }
    return { rows, cut: true };
  }

  return async function print(address) {
    const me = low(address);
    const [sent, out, inn, nonce] = await Promise.all([
      list({ fromAddress: me, category: ['external'], excludeZeroValue: false }),
      list({ fromAddress: me, category: ['erc20'] }),
      list({ toAddress: me, category: ['erc20'] }),
      call('eth_getTransactionCount', [me, 'latest']),
    ]);
    const txs = group(me, [...out.rows, ...inn.rows], sent.rows);

    // The other chain is written in the transaction's own receipt. Earliest first: the first arrivals tell the story.
    const cross = txs.filter(crossesChains).slice(0, MAX_RECEIPTS);
    const chains = new Map();
    // A receipt that doesn't come leaves that one mark without a chain name; the print still draws.
    const receipts = cross.length ? await callAll('eth_getTransactionReceipt', cross.map((g) => [g.hash])).catch(() => []) : [];
    cross.forEach((g, i) => { if (receipts[i]) chains.set(g.hash, chainsIn(receipts[i])); });

    const moves = [];
    for (const g of txs) {
      const is = kindOf(g, chains.get(g.hash));
      if (is) moves.push([g.t, is.k, sizeOf(Math.max(0, ...g.legs.map((l) => l.usd))), is.d ?? -1]);
    }
    return { v: 1, address: me, at: Math.floor(now() / 1000), sent: Number(big(nonce)), partial: sent.cut || out.cut || inn.cut, moves };
  };
}

function alchemyCaller(key, get = (...a) => fetch(...a)) {
  const post = async (body) => {
    let r;
    try {
      r = await get(ALCHEMY_ARC_URL + key, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch { throw new Error('Alchemy unreachable'); } // the key is part of the address, so the original error is never passed on
    if (!r.ok) throw new Error(`Alchemy ${r.status}`);
    return r.json();
  };
  return {
    async call(method, params) {
      const d = await post({ jsonrpc: '2.0', id: 1, method, params });
      if (!d || d.error) throw new Error('Alchemy refused the request');
      return d.result;
    },
    async callAll(method, inputs) {
      const d = await post(inputs.map((params, id) => ({ jsonrpc: '2.0', id, method, params })));
      const byId = new Map((Array.isArray(d) ? d : []).map((r) => [r.id, r.result]));
      return inputs.map((_, i) => byId.get(i) ?? null);
    },
  };
}

module.exports = { createPrint, alchemyCaller, group, kindOf, chainsIn, sizeOf, KINDS };
