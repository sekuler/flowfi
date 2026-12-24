// What a wallet has on chains other than Arc, from Zerion's position list: one row per chain, largest first.
//
// Circle Gateway is left out where FlowFi already counts it. The app reads the whole Gateway balance from Circle (every
// token and chain of the Gateway screen), so the same deposit coming in again from here would be added twice.

// Zerion's chain names for the Gateway chains FlowFi reads itself (GATEWAY_SOURCES in src/components/positions.ts).
const COUNTED = {
  USDC: /^(base|ethereum|arbitrum|avalanche|world.*)$/,
  EURC: /^(base|ethereum|avalanche|world.*)$/,
  CIRBTC: /^ethereum$/,
};
// Tokens the map on Home can pick up: what lies free in the wallet, verified by Zerion, more than dust.
const MOVE_MIN_USD = 0.1;
// Shown whatever Zerion says about them: USDG and Robinhood's NVIDIA token on Robinhood Chain (RH_COINS in mapModel.ts).
const KNOWN = new Set(['0x5fc5360d0400a0fd4f2af552add042d716f1d168', '0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec']);
/** "12.3400" -> "12.34"; anything that isn't a plain decimal number -> null. */
function plainAmount(q) {
  const s = String(q?.numeric ?? '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const t = s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  return t === '0' ? null : t.slice(0, 60);
}
const httpsUrl = (u) => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 300) : null);

const alreadyCounted = (app, symbol, chain) => /circle\s*gateway/i.test(app ?? '') && !!COUNTED[String(symbol).toUpperCase()]?.test(chain);

/** `info`: Zerion's chain list by id ({ chainId, name, icon }). Without it the chains still go out, only without those three. */
function summarize(data, info = {}) {
  const byChain = {};
  const gas = {}; // the chain's own coin, however little of it: sending anything needs some
  for (const p of Array.isArray(data) ? data : []) {
    const a = p?.attributes || {};
    const chain = p?.relationships?.chain?.data?.id;
    const raw = a.value;
    const here = (Array.isArray(a.fungible_info?.implementations) ? a.fungible_info.implementations : []).find((i) => i?.chain_id === chain);
    const free = a.position_type === 'wallet' && !a.protocol && !a.application_metadata?.name;
    const amount = free && here ? plainAmount(a.quantity) : null;
    if (chain && amount && !here.address) gas[chain] = true;
    if (!chain || chain === 'arc' || typeof raw !== 'number' || !Number.isFinite(raw) || !(Math.abs(raw) >= 0.01)) continue;
    // Spam, and positions Zerion leaves out of its own totals (share tokens that would double count).
    if (a.flags?.displayable === false || a.flags?.is_trash || a.fungible_info?.flags?.is_trash) continue;
    const symbol = String(a.fungible_info?.symbol || '?').slice(0, 20);
    const app = a.application_metadata?.name || a.protocol || null;
    if (alreadyCounted(app, symbol, chain)) continue;
    const value = a.position_type === 'loan' ? -Math.abs(raw) : raw;
    const c = (byChain[chain] ||= { chain, chainId: info[chain]?.chainId ?? null, name: info[chain]?.name ?? null, icon: httpsUrl(info[chain]?.icon), value: 0, items: [], tokens: [] });
    c.value += value;
    c.items.push({ symbol, app: app ? String(app).slice(0, 30) : null, type: a.position_type || null, value });
    if (amount && raw >= MOVE_MIN_USD && (!here.address || ((a.fungible_info?.flags?.verified || KNOWN.has(String(here.address).toLowerCase())) && /^0x[0-9a-fA-F]{40}$/.test(here.address)))) {
      c.tokens.push({ symbol, address: here.address || null, amount, value: raw, icon: httpsUrl(a.fungible_info?.icon?.url) });
    }
  }
  const chains = Object.values(byChain).filter((c) => Math.abs(c.value) >= 0.01).sort((x, y) => y.value - x.value).slice(0, 40);
  for (const c of chains) {
    c.items = c.items.sort((x, y) => Math.abs(y.value) - Math.abs(x.value)).slice(0, 12);
    c.tokens = c.tokens.sort((x, y) => y.value - x.value).slice(0, 8);
    c.gas = !!gas[c.chain];
  }
  return { other: chains.reduce((sum, c) => sum + c.value, 0), chains };
}

module.exports = { summarize };
