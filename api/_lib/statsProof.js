// What shows that a transaction was made in FlowFi, for the private volume counter (flowStats.js).
//
// The counter's address is public, so anyone can report a hash to it, and LI.FI lets anyone put "flowfi" on their own
// transfers. So a transaction is counted only when FlowFi's server knew about it before it was signed:
//   - any EVM transaction: the app sends its fingerprint (a hash of chain, sender, recipient, amount and data; nothing
//     readable) right before the wallet is asked. A mined transaction counts when its fingerprint was there first;
//   - LI.FI routes: FlowFi's proxy keeps for which address, on which chain, LI.FI prepared a transaction;
//   - direct Relay routes: the number of the quote that is being sent, with its dollar amount.
// Anything else isn't lost: the stats page lists it, and the owner can add it.
//
// What this does and doesn't stop. Every counted transaction is real and is read from the chain, LI.FI or Relay: no amount
// can be made up. What can't be told for sure is where it was signed. FlowFi has no accounts, so whatever the app can say
// to these addresses before a transaction, somebody else's script can say too, a word handed out by the server included.
// That is accepted for a private figure that nobody is paid from. Anything that gives value for volume must not be built
// on it. ('x-flowfi-send' only tells the quote that is sent from the ones that are looked at; it isn't a secret.)
const DAY = 86400;
const PRINT_KEEP = 3 * DAY;
const LIFI_KEEP = 60 * DAY; // LI.FI's own list is only read when the stats page is opened
const RELAY_KEEP = 2 * DAY;
const ID = /^0x[0-9a-fA-F]{64}$/;
const norm = (v) => (/^0x/i.test(v) ? v.toLowerCase() : v); // EVM and Sui are hex; Solana and Bitcoin are case-sensitive
const printKey = (print) => `stats:proof:tx:${String(print).toLowerCase()}`;
const lifiKey = (chainId, address) => `stats:proof:lifi:${chainId}:${norm(String(address))}`;
const relayKey = (id) => `stats:proof:relay:${String(id).toLowerCase()}`;

// Relay's numbers for the chains that LI.FI, and so the counter, numbers differently.
const LIFI_ID = { 792703809: 1151111081099710, 8253038: 20000000000001 };
const chainOf = (relayId) => LIFI_ID[relayId] ?? Number(relayId);
const symbol = (c) => (typeof c?.currency?.symbol === 'string' ? c.currency.symbol.slice(0, 16) : null);

/** The counter must never get in the way of a transfer: whatever happens here, the answer goes out within a second. */
const quietly = (work) => Promise.race([Promise.resolve().then(work).catch(() => {}), new Promise((done) => setTimeout(done, 800))]);

/** `text`: LI.FI's answer with a transaction it just prepared for FlowFi's proxy. */
const noteLifi = (redis, text) => quietly(async () => {
  const { action, transactionRequest } = JSON.parse(text);
  const chainId = Number(action?.fromChainId), from = action?.fromAddress;
  if (redis && transactionRequest && Number.isInteger(chainId) && /^[0-9a-zA-Z]{25,128}$/.test(String(from))) await redis.set(lifiKey(chainId, from), '1', { ex: LIFI_KEEP });
});

/** `text`: Relay's quote that is about to be sent. Kept: whose it is, what moves, and its dollar amount right now. */
const noteRelay = (redis, text, now = Date.now()) => quietly(async () => {
  const { requestId, details: d } = JSON.parse(text);
  const usd = Number(d?.currencyIn?.amountUsd), c = chainOf(d?.currencyIn?.currency?.chainId), tc = chainOf(d?.currencyOut?.currency?.chainId);
  if (!redis || !ID.test(String(requestId)) || !(usd > 0) || typeof d.sender !== 'string' || !Number.isInteger(c) || !Number.isInteger(tc)) return;
  await redis.set(relayKey(requestId), JSON.stringify({ f: norm(d.sender), c, tc, v: Math.round(usd * 100) / 100, a: symbol(d.currencyIn), b: symbol(d.currencyOut), t: Math.floor(now / 1000) }), { ex: RELAY_KEEP });
});

module.exports = { ID, PRINT_KEEP, norm, lifiKey, relayKey, printKey, noteLifi, noteRelay };
