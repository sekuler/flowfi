// api/claude.js
//
// Proxy for all Claude API calls. The real Anthropic key lives ONLY here, as a server-side env var
// (ANTHROPIC_API_KEY, no VITE_ prefix so Vite never bundles it into client-side JS).
//
// The frontend no longer sends a system prompt, model or max_tokens. It sends only:
//   { task: "<one of TASKS below>", text: "<the user's message>", context?: { ...small, validated data } }
// and every prompt and token limit is fixed here on the server, the model in _lib/ai.js. Before this, any website or
// script could POST its own system prompt and use FlowFi's key as a free general-purpose LLM.
// The response keeps Anthropic's shape ({ content: [{ text }] }), so callers read it the same way.
//
// Limits (Upstash Redis, shared across every serverless instance):
//  - per IP: 20 requests/minute and 15/day
//  - global: CLAUDE_GLOBAL_DAILY_LIMIT requests/day across all users (default 150), a hard ceiling on
//    the daily bill even if many IPs are used. With the longest possible questions and answers, 150 a day and the
//    25 market insights of api/market-analysis.js stay under $5 a month (Haiku 5.5, see _lib/ai.js).
// Production refuses to serve without Redis; local dev without it runs unprotected.

const { Ratelimit } = require("@upstash/ratelimit");
const { Redis } = require("@upstash/redis");
const { allowStrict } = require('./_lib/allow');
const { askClaude } = require('./_lib/ai');

const MAX_TEXT_CHARS = 1000;

// ---- small validators for `context` (everything that ends up inside a prompt) ----
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);
const amountStr = (v) => { const n = num(v); return n === null ? "unknown" : String(n); };
const shortText = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

// Recent transactions for the wallet assistant: at most 30, only these fields, each value short.
function cleanTxs(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 30).map((t) => ({
    hash: shortText(t?.hash, 70),
    method: shortText(t?.method, 12),
    timestamp: shortText(String(t?.timestamp ?? ""), 12),
    value: shortText(String(t?.value ?? ""), 40),
  }));
}

// What FlowFi can do today, in one place, so both assistants describe the same product. Update it with every new feature.
const FEATURES = `Home (a map of the wallet's tokens on every network around Arc: click or drag one to Arc, into a vault or to another network, Robinhood Chain included, and the right screen opens filled in), \
Bridge (USDC onto Arc from 18 EVM chains and from Sui, and EURC, cirBTC and WETH from the chains Circle supports, all 1:1 over Circle CCTP; or any token from any chain with routes from LI.FI, Relay and Eco compared in one list), \
Swap (tokens on Arc; Best price compares KyberSwap, De¹, Uniswap and LI.FI, and can split one swap across them; FlowFi charges no fee), \
Earn (deposit USDC into Morpho vaults by Galaxy, Keyrock and Bitwise or into Aave V4, or EURC into Morpho vaults by Steakhouse and Gauntlet; USDC can also be deposited into a Morpho vault straight from another chain, or from the Gateway balance with one signature), \
Borrow (USDC or EURC against cirBTC on Morpho, or USDC against EURC on Aave V4 Forex), \
Gateway (one balance for USDC, EURC and cirBTC across Arc, Base, Ethereum, Arbitrum, Avalanche and World Chain, powered by Circle Gateway; it can also send to Solana), \
Send (to one address or .eth name, to up to 200 addresses in one transaction, or as a payment request link), \
Use with your AI (in the menu: copy one text into ChatGPT, Claude, Gemini or Grok, say what you want, and it gives a link that opens FlowFi with everything filled in, free; or copy another text into an agent that can run commands, such as Codex, Claude Code or Cursor, and it finishes the job in the chat from a Circle wallet of its own, 0.001 USDC per request), \
Live map (USDC moving between Arc and other chains), Flow Print (a drawing of a wallet's first 100 days on Arc), Dashboard/History, the Copilot (type what to do and confirm it right in the chat with one button: a swap such as 'swap 100 USDC to EURC', a move or swap between networks such as 'bring 50 USDC from Base to Arc', a vault deposit or withdrawal such as 'deposit 20 USDC into Galaxy', Gateway such as 'withdraw 10 USDC from Gateway to Base', or a payment such as 'send 5 USDC to name.eth'), and the bell at the top (follows every transfer, swap and deposit made in FlowFi step by step until it has arrived, also after leaving the page)`;

const NO_ADVICE = "Never recommend buying, selling, or holding anything. Always respond in the same language the user wrote in.";

// Every AI feature in the app. Each builds its own system prompt and user message from validated input.
const TASKS = {
  // Market analysis: which coin is the user asking about?
  "coin-detect": {
    max_tokens: 20,
    build: (text) => ({
      system: "The user's message may be in any language and may mention a cryptocurrency (by name or ticker, e.g. 'BTC', 'dogecoin', 'ETH'). Respond with ONLY the coin's common English name or ticker, nothing else, no punctuation, no explanation. If no specific coin is mentioned, respond with exactly: NONE",
      user: text,
    }),
  },

  // Mainnet Copilot: does the user want to bridge, swap, or neither? It never executes anything.
  "mainnet-intent": {
    max_tokens: 300,
    build: (text) => ({
      system: `You are FlowFi Copilot on the MAINNET side of the app (real funds). You do not execute anything yourself -- your only job is to recognize whether the user wants to (a) bridge/move USDC onto or off Arc mainnet from another chain, or (b) swap tokens on Arc mainnet itself, or (c) neither. Respond with STRICT JSON only, no markdown:
{"action": "bridge" | "swap" | "unknown", "summary": "one short plain-English sentence describing what they want, in the same language they wrote in", "amount": "the number they typed as a plain decimal string like \"2\" or \"0.5\", or null if none", "fromToken": "USDC" | "EURC" | "cirBTC" | "USYC" | null, "toToken": "USDC" | "EURC" | "cirBTC" | "USYC" | null, "fromChain": "ethereum" | "avalanche" | "optimism" | "arbitrum" | "base" | "polygon" | "unichain" | "linea" | "codex" | "sonic" | "worldchain" | "monad" | "sei" | "xdc" | "hyperevm" | "ink" | "plume" | "morph" | "sui" | null}
Only fill amount, tokens and fromChain with what the user actually wrote; use null for anything they did not say. fromChain is the chain the funds come from (bridge only).
Use "bridge" for anything crossing chains (e.g. "bring my USDC from Base to Arc", "move 50 USDC to Arc"). Use "swap" for same-chain token exchange on Arc (e.g. "swap USDC for EURC on Arc"). Use "unknown" for anything else, including general questions -- do not force a bridge/swap interpretation onto unrelated requests.`,
      user: text,
    }),
  },

  // Mainnet Copilot: short general answer when the message isn't a bridge/swap request.
  "mainnet-general": {
    max_tokens: 250,
    build: (text) => ({
      system: `You are FlowFi Copilot (Arc Mainnet). The user's message isn't a bridge/swap request and isn't about a specific coin -- answer briefly and factually. What FlowFi offers on Arc Mainnet: ${FEATURES}. Every transaction is signed by the user's own browser wallet. Only describe features from this list. ${NO_ADVICE}`,
      user: text,
    }),
  },

  // Mainnet Home: questions about the user's own wallet, grounded in their balance + recent txs.
  "wallet-assistant": {
    max_tokens: 300,
    build: (text, ctx) => ({
      system: `You are FlowFi's wallet assistant for Arc MAINNET (real funds). You are given the user's current USDC balance (${amountStr(ctx.usdc)}) and their recent raw transaction list (method IDs, timestamps, values) from Arc Mainnet. For questions about the user's wallet, answer grounded ONLY in the data given; if the data doesn't contain enough information, say so honestly rather than guessing. For questions about how to use FlowFi, explain briefly, using only this list: ${FEATURES}. All of these are signed by the user's own browser wallet. Never give financial advice. Always respond in the same language the user's question is written in. Keep answers under 4 sentences.`,
      user: `Transaction data: ${JSON.stringify(cleanTxs(ctx.txs))}\n\nQuestion: ${text}`,
    }),
  },
};

let ratelimit = null;
let dailyLimit = null;
let globalLimit = null;
if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
  const redis = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
  ratelimit = new Ratelimit({ redis, limiter: Ratelimit.slidingWindow(20, "60 s"), prefix: "ratelimit:claude" });
  // Per-person daily budget: 15 AI calls per IP (one question uses 1-3 calls, so roughly 5 questions).
  // api/market-analysis.js shares this same counter for its AI insight.
  dailyLimit = new Ratelimit({ redis, limiter: Ratelimit.fixedWindow(15, "86400 s"), prefix: "ratelimit:claude-daily" });
  const globalPerDay = Number(process.env.CLAUDE_GLOBAL_DAILY_LIMIT);
  globalLimit = new Ratelimit({
    redis,
    limiter: Ratelimit.fixedWindow(Number.isFinite(globalPerDay) && globalPerDay > 0 ? Math.floor(globalPerDay) : 150, "86400 s"),
    prefix: "ratelimit:claude-global",
  });
} else if (process.env.NODE_ENV === "production") {
  console.error("api/claude.js: UPSTASH_REDIS_REST_URL/TOKEN not set in production — refusing to serve unprotected.");
} else {
  console.warn("api/claude.js: UPSTASH_REDIS_REST_URL/TOKEN not set — rate limiting is OFF (dev only).");
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!ratelimit && process.env.NODE_ENV === "production") {
    return res.status(503).json({ error: "The AI assistant is unavailable right now. Please try again later." });
  }

  const { task: taskName, text, context } = req.body ?? {};
  const task = Object.prototype.hasOwnProperty.call(TASKS, taskName) ? TASKS[taskName] : null;
  if (!task) return res.status(400).json({ error: "Unknown AI task." });
  const userText = typeof text === "string" ? text.trim() : "";
  if (task.needsText !== false && !userText) return res.status(400).json({ error: "Please type a message." });
  if (userText.length > MAX_TEXT_CHARS) return res.status(400).json({ error: `Messages are limited to ${MAX_TEXT_CHARS} characters.` });
  const ctx = context && typeof context === "object" && !Array.isArray(context) ? context : {};

  if (ratelimit) {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0]?.trim() || req.socket?.remoteAddress || "unknown";
    if (!(await allowStrict(ratelimit, ip))) return res.status(429).json({ error: "Too many requests — please wait a moment and try again." });
    if (!(await allowStrict(dailyLimit, ip))) return res.status(429).json({ error: "You've used today's free AI questions. Please come back tomorrow." });
    if (!(await allowStrict(globalLimit, "all"))) return res.status(429).json({ error: "The AI assistant is busy today. Please try again tomorrow." });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("api/claude.js: ANTHROPIC_API_KEY is not set");
    return res.status(503).json({ error: "The AI assistant is unavailable right now. Please try again later." });
  }

  try {
    const { system, user } = task.build(userText, ctx);
    const answer = await askClaude({ apiKey, system, user, maxTokens: task.max_tokens });
    if (!answer.ok) {
      // Never pass Anthropic's own errors (e.g. "credit balance is too low") through to users.
      console.error("api/claude.js upstream error:", answer.status, answer.error);
      return res.status(503).json({ error: "The AI assistant is unavailable right now. Please try again later." });
    }
    return res.status(200).json({ content: [{ type: "text", text: answer.text }] });
  } catch (err) {
    console.error("api/claude.js error:", err?.message);
    return res.status(500).json({ error: "AI service error. Please try again." });
  }
};
