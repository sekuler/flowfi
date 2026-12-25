# FlowFi Backend API

Internal reference for FlowFi's serverless backend endpoints (Vercel functions under `/api`). All secrets (Anthropic, LI.FI, Alchemy, Etherscan, DropsTab and other API keys) live server-side only — none of them are exposed to the browser.

---

## `GET /api/market-analysis`

Real-time market data and technical analysis for any coin, computed server-side from CoinGecko data. The numbers are pure data and math; a short AI-written summary (`insight`) is added on top.

**Query params:**
| Param | Required | Description |
|---|---|---|
| `coinId` | Yes | CoinGecko coin id, e.g. `bitcoin`, `morpho` |

**Caching:** 90 seconds per coin (in-memory). Repeated requests for the same coin within that window return the cached result instantly, regardless of how many users ask.

**Rate limit:** 10 requests/minute per IP via Upstash Redis. `coinId` must be a CoinGecko-style id (lowercase letters, digits, dashes).

**Response shape:**
```json
{
  "coinId": "bitcoin",
  "assetType": "crypto_asset",
  "name": "Bitcoin",
  "symbol": "BTC",
  "price": 63590,
  "marketCap": 1267000000000,
  "volume24h": 21900000000,
  "change": { "h24": 1.04, "d7": -2.09, "d30": -0.61 },
  "supply": { "circulating": 20071453, "total": 20071453, "max": 21000000 },
  "timeframes": {
    "1H": { "rsi": 75.0, "structure": "downtrend", "candleCount": 168 },
    "4H": { "rsi": 69.7, "structure": "downtrend", "candleCount": 42 },
    "1D": { "rsi": 51.2, "structure": "downtrend", "candleCount": 181 },
    "1W": { "rsi": 29.4, "structure": "downtrend", "candleCount": 26 },
    "1M": null
  },
  "technicals": {
    "ema20": 64100.5,
    "ema50": 64500.2,
    "macd": { "value": -227.46, "signal": -112.33, "bullish": false }
  },
  "pivotLevels": { "r1": 65810, "r2": 68020, "r3": 69520, "pivot": 64100, "s1": 62090, "s2": 60590, "s3": 58370 },
  "fetchedAt": "2026-08-17T12:00:00Z",
  "cached": false
}
```

`assetType` is either `"crypto_asset"` (normal technical analysis applies) or `"stablecoin"` (detected via CoinGecko category tags or low 30-day volatility — the frontend renders a different, stability-focused view instead of RSI/MACD/support-resistance, which would be misleading for a pegged asset).

A `timeframes` entry is `null` when there isn't enough real historical data to compute it honestly (e.g. `1M` for most coins on the free tier) — never filled with a guess.

---

## `GET /api/dropstab`

Live token unlock/vesting data via the DropsTab Builders Program API.

**Query params:**
| Param | Required | Description |
|---|---|---|
| `coinSlug` | Yes | Coin identifier — matched against DropsTab's own `coinSlug` or `coinSymbol` fields (not necessarily the same as a CoinGecko id) |

**How it works:** Our Builders Program tier only includes the general overview endpoint (`/tokenUnlocks`), not per-coin lookups. This endpoint fetches that overview in parallel batches of pages (up to ~101 pages) and searches for a match. No reliance on in-memory state persisting between requests — Vercel serverless instances aren't guaranteed to be warm/shared, so every request re-searches from scratch via parallel batches rather than a slow sequential crawl.

**Rate limit:** 10 requests/minute per IP, via Upstash Redis — shared across every serverless instance, not an in-memory approximation. Skipped entirely (not approximated) if `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` aren't set.

**Response:** DropsTab's raw item for the matched coin (allocations array with `tokenUnlockProgress` per allocation), or a 404 if not found in their tracked list. Not every project — especially fully-vested ones — is tracked.

---

## `POST /api/claude`

Proxy for all Claude API calls. The Anthropic key lives only here (`ANTHROPIC_API_KEY` env var).

**Body:** `{ task, text, context? }`. `task` is one of `coin-detect`, `mainnet-intent`, `mainnet-general`, `wallet-assistant`; `text` is the user's message (up to 1,000 characters); `context` carries the wallet assistant's USDC balance and up to 30 recent transactions, each field validated and shortened. The system prompt, the model and the token limit of every task are fixed on the server, so the endpoint can't be used as a general-purpose model.

**Rate limit:** 20 requests/minute and 15 requests/day per IP, and a daily ceiling for the whole site (`CLAUDE_GLOBAL_DAILY_LIMIT`, default 150), via Upstash Redis. If the limits can't be checked, the request is refused. Production doesn't serve without Redis.

**Response:** `{ content: [{ type: "text", text }] }`, the answer's text only. The model is set in `api/_lib/ai.js`.

---

## `GET /api/print`

The data behind a Flow Print (`/print`): what one wallet did on Arc, reduced to what the drawing needs.

**Query params:** `address` (a wallet address).

**Response:** `{ v, address, at, sent, partial, moves }`. `moves` has one row per transaction: `[time in seconds, kind, size 0-20, CCTP domain of the other chain or -1]`. Kinds, by index: arrived, received, swap, earn, borrow, gateway, sent, left, other. Amounts and counterparties are never returned; `size` is a logarithmic scale for the length of a mark. `partial` is `true` for a wallet with more than 3,000 movements in one direction.

**Source:** Alchemy's transfer list for Arc plus the receipts of up to 40 cross-chain transactions. Only official token contracts and the vaults FlowFi lists count, so airdropped tokens don't show up.

**Rate limit:** 40 requests/minute per IP, 6 new wallets/minute per IP, 5 new wallets/day per person (IP and browser together), 30 new wallets/day per IP, and for the whole site `PRINT_DAILY_LIMIT` new wallets/day (default 1000) and `PRINT_MONTHLY_LIMIT` per 30 days (default 10000). A wallet is read again at most every 2 hours (10 minutes if it has no activity yet); the last copy is kept for a day and shown when a limit is reached or the source doesn't answer. If the spending limits can't be checked, nothing is read.

**Env vars:** `ALCHEMY_API_KEY`; optional `PRINT_DAILY_LIMIT`, `PRINT_MONTHLY_LIMIT`.

---

## `GET /api/arcscan-proxy`

Proxy for Arcscan's (Blockscout-style) explorer API — used for transaction history everywhere the app shows it (Home, Dashboard, History, Swap activity, etc.). Calling `testnet.arcscan.app/api` directly from the browser is unreliable (CORS), so this proxies it server-side.

**Query params:** `network=mainnet` routes to Etherscan's V2 API for Arc Mainnet (uses `ETHERSCAN_API_KEY`); otherwise testnet Arcscan. Only allowlisted queries pass: `module=account` with `txlist`, `tokentx`, `txlistinternal`, `balance`, `tokenbalance`, and `module=logs` with `getLogs`. Unknown params are dropped.

**Rate limit:** 60 requests/minute per IP. Successful responses are cached for 30 seconds in Upstash Redis.

**Env vars:** `ALCHEMY_API_KEY` — Arc Mainnet account history (`txlist`, `tokentx`) is read from Alchemy's Transfers API and returned in the same shape. `ETHERSCAN_API_KEY` — the other Arc Mainnet queries.

**Response:** Arcscan's raw response body and status code, passed through unmodified.

---

## `POST /api/rpc-proxy`

JSON-RPC proxy for Arc Testnet, Arc Mainnet with `?network=mainnet`, and Solana with `?network=solana`. Two reasons this exists rather than calling an RPC directly from the browser: Arc's own public RPC (`rpc.testnet.arc.io`) doesn't return CORS headers, so direct browser calls to it fail; and a keyed provider (e.g. Alchemy) would otherwise require exposing that key in client-side source. This keeps any such key server-side only.

**Body:** a JSON-RPC 2.0 call or a batch of up to 64 calls. Methods must be on the allowlist in the file; `eth_getLogs` must be scoped to 1–5 contract addresses and explicit numeric ranges are capped at 100,000 blocks. For Solana: one call per request, only the methods the bridge needs, and `getBlock` without transactions.

**Rate limit:** 300 calls/minute per IP (each call in a batch counts), counted separately for Solana. Refuses to serve in production without Upstash Redis.

**Env vars:** `ALCHEMY_API_KEY` (optional) — when set, Arc Mainnet calls go to Alchemy first and fall back to the public RPC if Alchemy is unavailable. `ARC_MAINNET_RPC_URL` (optional) — replaces the public mainnet RPC (`https://rpc.mainnet.arc.io`). `ARC_RPC_URL` (optional) — a keyed provider URL for Arc Testnet; falls back to the public `https://rpc.testnet.arc.io` if unset. Solana calls use the same `ALCHEMY_API_KEY`, up to 30,000 a day; without it, past that or when it fails, Solana's public RPCs are used.

**Response:** the upstream RPC's raw response body and status code, passed through unmodified.

---

## `GET|POST /api/lifi-proxy/<path>`

Proxies the routing APIs behind FlowFi's bridge and swap (LI.FI, plus Relay, Eco and Uniswap via `?provider=`) and the portfolio data API, adding FlowFi's API keys server-side so they are never in the browser bundle. Only allowlisted endpoints are reachable.

**Rate limit:** per IP, via Upstash Redis.

**Env vars:** `LIFI_API_KEY`, `RELAY_API_KEY`, `ECO_API_KEY`, `UNISWAP_API_KEY`, `ZERION_API_KEY`.

---

## Shared conventions

- All secrets are read from `process.env.*` with **no `VITE_` prefix** — Vite bundles `VITE_`-prefixed env vars into client-side JS, so anything with that prefix is effectively public. Server-only secrets must never use it.
- Endpoints backed by a shared, metered secret (Claude, market analysis, DropsTab, explorer, RPC, routing, prices) apply a per-IP rate limit via Upstash Redis. If Redis can't be reached, read-only endpoints keep serving and the AI endpoints refuse, so an outage never takes the site down or runs up the AI bill.
- Errors return a JSON body `{ error: string }` with an appropriate HTTP status — never a bare crash or an HTML error page.
