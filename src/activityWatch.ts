import { createPublicClient, http, type Chain, type Hex } from "viem";
import { arcMainnet, ARC_MAINNET_CHAIN_ID } from "./chains";
import { messageUsed } from "./crossChainEarn";
import { SOURCE_CHAINS } from "./components/cctpSourceChains";
import type { Activity, Follow, Stage } from "./activity";

// Finds out where a transfer is, by asking whoever carries it. It only reads. "Arrived" is said only when the chain or the
// carrier says so; no answer means no news (null), and the caller asks again later.

const IRIS_API = "https://iris-api.circle.com";
const GATEWAY_API = "https://gateway-api.circle.com";
const HASH = /^0x[0-9a-fA-F]{64}$/;
export interface News { stage: Stage; note?: string; dst?: string }

const arcTx = (h: string) => `https://arc.etherscan.io/tx/${h}`;

const json = async (url: string, init?: RequestInit) => {
  const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(12_000), ...init });
  return r.ok ? r.json() : null;
};
const arc = () => createPublicClient({ chain: arcMainnet, transport: http() });

async function circle(f: Extract<Follow, { by: "circle" }>): Promise<News | null> {
  const d = await json(`${IRIS_API}/v2/messages/${f.domain}?transactionHash=${encodeURIComponent(f.tx)}`);
  const m = d?.messages?.[0] as { status?: string; message?: string; forwardTxHash?: string; forwardState?: string } | undefined;
  if (!m) return null; // Circle hasn't seen it yet
  const signed = m.status === "complete" && typeof m.message === "string" && /^0x[0-9a-fA-F]{300,}$/.test(m.message);
  if (!signed) return null;
  // Arc itself says whether this message has been used. A delivery hash alone isn't an arrival yet.
  if (await messageUsed(arc(), m.message as Hex)) return { stage: "arrived", dst: HASH.test(m.forwardTxHash ?? "") ? arcTx(m.forwardTxHash!) : undefined };
  if (String(m.forwardState ?? "").toUpperCase() === "FAILED") return { stage: "stuck", note: "Circle has confirmed it, but couldn't deliver it yet. You can finish it yourself." };
  return { stage: f.sign ? "sign" : "confirmed" };
}

async function relay(f: Extract<Follow, { by: "relay" }>): Promise<News | null> {
  if (!/^\/intents\/status(\/v3)?\?requestId=[0-9a-zA-Z]+$/.test(f.path)) return null;
  const st = String((await json(`/api/relay${f.path}`))?.status ?? "").toLowerCase();
  if (st === "success") return { stage: "arrived" };
  if (st === "refund" || st === "refunded") return { stage: "ended", note: "Relay refunded it to your wallet." };
  if (st === "failure") return { stage: "stuck", note: "Relay couldn't complete it. Check your wallet." };
  return null;
}

async function eco(f: Extract<Follow, { by: "eco" }>): Promise<News | null> {
  const st = String((await json(`/api/eco/v1/intents/status?intentHash=${encodeURIComponent(f.intent)}`))?.results?.[0]?.status ?? "").toLowerCase();
  if (st === "filled" || st === "settled") return { stage: "arrived" };
  if (st === "refunded") return { stage: "ended", note: "Eco refunded it to your wallet." };
  if (st === "failed" || st === "expired" || st === "refundable") return { stage: "stuck", note: "Eco couldn't complete it. It can be refunded to your wallet." };
  return null;
}

async function lifi(f: Extract<Follow, { by: "lifi" }>): Promise<News | null> {
  const d = await json(`/api/lifi-proxy/status?txHash=${encodeURIComponent(f.tx)}`);
  const st = String(d?.status ?? "").toUpperCase(), sub = String(d?.substatus ?? "").toUpperCase();
  if (st === "DONE" && sub === "REFUNDED") return { stage: "ended", note: "It was refunded to your wallet." };
  if (st === "DONE" && f.more) return { stage: "stuck", note: "The first part of the route is done. Open it to send the rest." };
  const link = d?.receiving?.txLink;
  if (st === "DONE") return { stage: "arrived", dst: typeof link === "string" && /^https:\/\//.test(link) ? link : undefined };
  if (st === "FAILED") return { stage: "stuck", note: "The route couldn't complete it. Check your wallet." };
  return null;
}

async function gateway(f: Extract<Follow, { by: "gateway" }>): Promise<News | null> {
  const st = String((await json(`${GATEWAY_API}/v1/transfer/${encodeURIComponent(f.id)}`))?.status ?? "").toLowerCase();
  if (st === "confirmed" || st === "finalized") return { stage: "arrived" };
  if (st === "failed" || st === "expired") return { stage: "ended", note: "It didn't go through. Your Gateway balance wasn't spent." };
  return null;
}

async function gatewayIn(f: Extract<Follow, { by: "gateway-in" }>, owner: string, now: number): Promise<News | null> {
  const d = await json(`${GATEWAY_API}/v1/balances`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: f.token, sources: [{ domain: f.domain, depositor: owner }] }),
  });
  const e = (d?.balances ?? []).find((b: { domain: number }) => Number(b.domain) === f.domain);
  if (e && (Number(e.balance) || 0) - (Number(e.pendingBatch) || 0) >= f.want) return { stage: "arrived" };
  return now > f.until ? { stage: "stuck", note: "Gateway hasn't shown it yet. Check your Gateway balance." } : null;
}

// Replaced or cancelled in the wallet: its hash never lands, so after half an hour the user is asked to look.
const LOST = 30 * 60_000;
async function onChain(f: Extract<Follow, { by: "chain" }>, age: number): Promise<News | null> {
  const chain: Chain | undefined = f.chainId === ARC_MAINNET_CHAIN_ID ? arcMainnet : SOURCE_CHAINS.find((c) => c.chain.id === f.chainId)?.chain;
  const lost: News | null = age > LOST ? { stage: "ended", note: "We couldn't find it on the network. Check your wallet's activity." } : null;
  if (!chain || !HASH.test(f.tx)) return lost;
  const r = await createPublicClient({ chain, transport: http() }).getTransactionReceipt({ hash: f.tx as Hex })
    .catch((e: unknown) => { if ((e as Error)?.name === "TransactionReceiptNotFoundError") return null; throw e; });
  if (!r) return lost;
  return r.status === "success" ? { stage: "arrived" } : { stage: "ended", note: "It failed on the network. Nothing was moved." };
}

const HOUR = 3600_000;
/** Said when nobody had any news for long. Even the slowest Circle route (Linea) takes 32 hours at most. */
function quiet(a: Activity, now: number): News | null {
  if (!a.follow) return now - a.at > HOUR ? { stage: "ended", note: `Sent. Check your wallet${a.to ? ` on ${a.to}` : ""}.` } : null; // the route gave nothing to follow
  return a.stage === "sent" && now - a.at > 72 * HOUR ? { stage: "stuck", note: "We haven't seen it arrive yet. Check the transaction." } : null;
}

export async function whereIs(a: Activity, owner: string, now = Date.now()): Promise<News | null> {
  return (await ask(a, owner, now)) ?? quiet(a, now);
}
async function ask(a: Activity, owner: string, now: number): Promise<News | null> {
  const f = a.follow;
  if (!f) return null;
  try {
    switch (f.by) {
      case "circle": return await circle(f);
      case "relay": return await relay(f);
      case "eco": return await eco(f);
      case "lifi": return await lifi(f);
      case "gateway": return await gateway(f);
      case "gateway-in": return await gatewayIn(f, owner, now);
      case "chain": return await onChain(f, now - a.at);
    }
  } catch { /* no answer */ }
  return null;
}

/** How long to wait before asking about it again: often while it should be arriving, rarely when it takes hours. */
export function askEvery(a: Activity, now = Date.now()): number {
  const age = now - a.at;
  if (a.stage === "sign" || a.stage === "stuck") return 30_000;
  if (a.follow?.by === "chain") return age < 60_000 ? 2_000 : 30_000;
  return age < 3 * 60_000 ? 6_000 : age < 30 * 60_000 ? 15_000 : age < 3 * 3600_000 ? 60_000 : 5 * 60_000;
}
