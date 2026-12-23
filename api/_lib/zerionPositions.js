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
const alreadyCounted = (app, symbol, chain) => /circle\s*gateway/i.test(app ?? '') && !!COUNTED[String(symbol).toUpperCase()]?.test(chain);

function summarize(data) {
  const byChain = {};
  for (const p of Array.isArray(data) ? data : []) {
    const a = p?.attributes || {};
    const chain = p?.relationships?.chain?.data?.id;
    const raw = a.value;
    if (!chain || chain === 'arc' || typeof raw !== 'number' || !Number.isFinite(raw) || !(Math.abs(raw) >= 0.01)) continue;
    // Spam, and positions Zerion leaves out of its own totals (share tokens that would double count).
    if (a.flags?.displayable === false || a.flags?.is_trash || a.fungible_info?.flags?.is_trash) continue;
    const symbol = String(a.fungible_info?.symbol || '?').slice(0, 20);
    const app = a.application_metadata?.name || a.protocol || null;
    if (alreadyCounted(app, symbol, chain)) continue;
    const value = a.position_type === 'loan' ? -Math.abs(raw) : raw;
    const c = (byChain[chain] ||= { chain, value: 0, items: [] });
    c.value += value;
    c.items.push({ symbol, app: app ? String(app).slice(0, 30) : null, type: a.position_type || null, value });
  }
  const chains = Object.values(byChain).filter((c) => Math.abs(c.value) >= 0.01).sort((x, y) => y.value - x.value).slice(0, 40);
  for (const c of chains) c.items = c.items.sort((x, y) => Math.abs(y.value) - Math.abs(x.value)).slice(0, 12);
  return { other: chains.reduce((sum, c) => sum + c.value, 0), chains };
}

module.exports = { summarize };
