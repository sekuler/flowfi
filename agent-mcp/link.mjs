// A link that opens FlowFi with a swap, a transfer, a deposit or a withdrawal filled in. This is how an assistant without
// a wallet of its own (ChatGPT, Claude) gets something done: the user opens the link, looks at the amounts and signs.
// The site reads the same parameters in src/jobLink.ts and checks them again; src/jobLink.test.ts holds the two together.
//  - it never contains an address, so a link can only move the assets of whoever opens it, within their own wallet
//  - sending to somebody else is left out on purpose: an assistant can be talked into a wrong address
export const SITE = "https://flowfi.finance/";
export const ACTIONS = ["swap", "bridge", "deposit", "withdraw"];
export const COINS = ["USDC", "EURC", "cirBTC", "USYC", "ETH", "AVAX", "POL", "S", "MON", "SEI", "HYPE", "USDG", "NVDA"];
export const NETWORKS = ["arc", "ethereum", "base", "arbitrum", "optimism", "polygon", "avalanche", "unichain", "linea", "codex", "sonic", "worldchain", "monad", "sei", "xdc", "hyperevm", "ink", "plume", "morph", "robinhood", "solana", "sui", "bitcoin"];
// The vaults on Earn by the name of who runs them, and the Gateway balance. What each vault takes.
export const PLACES = { galaxy: "USDC", keyrock: "USDC", bitwise: "USDC", aave: "USDC", steakhouse: "EURC", gauntlet: "EURC", gateway: null };
export const AMOUNT = /^(all|half|\d{1,12}(\.\d{1,18})?)$/;

/** { url } or { error }: what the assistant has to ask the user or correct. */
export function createLink({ action, amount, token, buy, from, to, place }) {
  const bad = (error) => ({ error });
  if (!ACTIONS.includes(action)) return bad(`action must be one of: ${ACTIONS.join(", ")}.`);
  if (!AMOUNT.test(amount ?? "") || (/^\d/.test(amount) && !/[1-9]/.test(amount))) return bad('amount must be a number such as "100" or "0.5", or "all" or "half".');
  if (from === "gateway" && action !== "deposit") return bad("from=gateway is only for a deposit into a vault. To take a coin out of Gateway: withdraw, place gateway.");
  const job = { do: action, amount };
  if (action === "swap" || action === "bridge") {
    if (!token) return bad("token is missing: which coin is it now?");
    if (place) return bad("place is only for a deposit or a withdrawal.");
    job.token = token;
  }
  if (action === "swap") {
    if (!buy) return bad("buy is missing: which coin should it become?");
    if ((from ?? "arc") === (to ?? from ?? "arc") && buy === token) return bad("token and buy must be different.");
    if (from && !to) return bad("to is missing: on which network should it arrive?");
    job.buy = buy;
    if ((from ?? "arc") !== "arc" || (to ?? "arc") !== "arc") Object.assign(job, { from: from ?? "arc", to: to ?? "arc" });
  }
  if (action === "bridge") {
    if (buy && buy !== token) return bad("To arrive as another coin, use the action swap with from and to.");
    if (!from || !to || from === to) return bad("from and to must be two different networks.");
    Object.assign(job, { from, to });
  }
  if (action === "deposit" || action === "withdraw") {
    if (!Object.hasOwn(PLACES, place ?? "")) return bad(`place is missing. Let the user choose: ${Object.keys(PLACES).join(", ")}.`);
    if (buy) return bad("buy is only for a swap.");
    const takes = PLACES[place], coin = token ?? takes;
    if (!coin) return bad("token is missing: which coin?");
    if (takes && coin !== takes) return bad(`The ${place} vault holds ${takes}.`);
    if (!takes && !["USDC", "EURC", "cirBTC"].includes(coin)) return bad("Gateway holds USDC, EURC and cirBTC.");
    Object.assign(job, { token: coin, place });
    if (action === "deposit") {
      if (to && to !== "arc") return bad("to isn't used for a deposit.");
      if (!takes && !from) return bad("from is missing: on which network is the coin now?");
      if (!takes && from === "gateway") return bad("It is in Gateway already.");
      if (from && from !== "arc" && takes === "EURC") return bad("The EURC vaults take a deposit from the wallet on Arc only. Bring it to Arc first.");
      if (from && (from !== "arc" || !takes)) job.from = from;
    } else {
      if (takes && ((from && from !== "arc") || (to && to !== "arc"))) return bad("A vault pays out to the wallet on Arc. Make a second link to move it on.");
      if (!takes) { if (from) job.from = from; if (to) job.to = to; }
    }
  }
  return { url: `${SITE}?${new URLSearchParams(job)}` };
}
