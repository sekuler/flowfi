import { useEffect } from "react";
import { keccak256, stringToHex, type EIP1193Provider } from "viem";

// Reports every transaction signed through FlowFi to /api/stats, which verifies it onchain and
// adds it to FlowFi's own volume counter (see api/_lib/flowStats.js). Fire-and-forget: it never
// blocks, delays or changes a transaction, and any failure is silently ignored.
// Only what was signed in FlowFi is counted: right before the wallet is asked, a fingerprint of the
// transaction goes to the server, and a mined transaction counts when its fingerprint was there first.

const RETRY_DELAYS_MS = [4000, 10000, 20000, 40000, 80000];

type Source = "wallet" | "lifi" | "relay";

// Which FlowFi screen the user is signing from ("native", "any-bridge", "swap-best", "send", ...).
// It only labels the tx in the private stats (volume per feature); the amount is still verified
// by the server, never taken from here.
let currentFeature = "other";
/** null: the screen isn't on a page of its own (it runs behind a card of the Copilot), so the page keeps its label. */
export function useTxFeature(feature: string | null) {
  useEffect(() => {
    if (!feature) return;
    currentFeature = feature;
    return () => { currentFeature = "other"; };
  }, [feature]);
}

const labels = new WeakMap<object, string>(); // a request of the Copilot's cards and its label
/** The wallet for something signed outside its own page, such as a swap from the Copilot while Gateway is open. */
export function withFeature(provider: EIP1193Provider, feature: string): EIP1193Provider {
  const target = provider as unknown as Record<string | symbol, unknown> & { request: (a: Req) => Promise<unknown> };
  const own = Object.getOwnPropertyDescriptor(target, "request");
  if (own && !own.configurable && !own.writable) return provider;
  const request = (args: Req) => { labels.set(args, feature); return target.request(args); };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === "request") return request;
      const v = Reflect.get(t, prop, t);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  }) as unknown as EIP1193Provider;
}

const post = (body: object) => fetch("/api/stats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true });

/** One transaction's fingerprint. The server computes the same from the mined transaction (api/_lib/statsProof.js). */
export function txFingerprint(t: { chainId: number; from: string; to?: string | null; value?: string | bigint; data?: string }) {
  return keccak256(stringToHex([t.chainId, t.from, t.to ?? "", BigInt(t.value || 0), t.data || "0x"].join("|").toLowerCase()));
}

const SUI = 9270000000000000; // LI.FI's number for it, which the counter uses for chains that aren't EVM
/** USDC from Sui that Circle delivers on Arc: `to` signs nothing there, so this is said right before the Sui wallet is
 *  asked. The server finds the same in Circle's message (suiDelivery in api/_lib/flowStats.js). */
export const announceSui = (to: string, amount: bigint) =>
  void post({ fingerprint: txFingerprint({ chainId: SUI, from: to, to, value: amount }) }).catch(() => {});
/** ...and this once Circle has delivered it, with Circle's transaction on Arc. */
export const trackSuiDelivery = (arcTx: string, to: string) => trackTx(arcTx, 5042, to, "wallet", "native-sui");

/** A direct Relay transfer from any chain. The server knows the quote it belongs to and asks Relay how it ended. */
export const trackRelay = (hash: string, chainId: number, from: string, requestId: string, feature = currentFeature) => trackTx(hash, chainId, from, "relay", feature, requestId);

export function trackTx(hash: string, chainId: number, from: string, source: Source = "wallet", feature: string = currentFeature, requestId?: string) {
  // LI.FI and Relay routes can start on Solana, Sui or Bitcoin, whose hashes aren't 0x + 64 hex.
  const okHash = source !== "wallet" ? /^[0-9a-zA-Z]{32,128}$/.test(hash) : /^0x[0-9a-fA-F]{64}$/.test(hash);
  if (!okHash || !Number.isInteger(chainId) || !from) return;
  let attempt = 0;
  const run = () => {
    post({ hash, chainId, from, source, feature, requestId })
      .then((r) => (r.ok ? r.json() : { status: "pending" }))
      .then((d: { status?: string }) => {
        if (d?.status === "pending" && attempt < RETRY_DELAYS_MS.length) setTimeout(run, RETRY_DELAYS_MS[attempt++]);
      })
      .catch(() => { if (attempt < RETRY_DELAYS_MS.length) setTimeout(run, RETRY_DELAYS_MS[attempt++]); });
  };
  // Relay's own status decides there, so the server can be told right away, before the tab may be closed.
  if (source === "relay") run();
  else setTimeout(run, RETRY_DELAYS_MS[attempt++]);
}

type Req = { method: string; params?: unknown };

type SentTx = { from?: string; to?: string; value?: string; data?: string; input?: string; chainId?: string };

// Wraps the connected wallet's provider so every eth_sendTransaction that succeeds is reported.
// Everything else (events, other methods, wallet-specific fields) passes straight through.
export function withTxTracking(provider: EIP1193Provider): EIP1193Provider {
  const target = provider as unknown as Record<string | symbol, unknown> & { request: (a: Req) => Promise<unknown> };
  if ((target as { __flowfiTracked?: boolean }).__flowfiTracked) return provider;
  // A frozen `request` can't be wrapped by a Proxy; leave such a provider untouched.
  const own = Object.getOwnPropertyDescriptor(target, "request");
  if (own && !own.configurable && !own.writable) return provider;

  /** Before the wallet is asked, and never waited for. */
  const announce = async (args: Req) => {
    try {
      const tx = (Array.isArray(args.params) ? args.params[0] : undefined) as SentTx | undefined;
      if (!tx?.from) return;
      const chainId = Number(tx.chainId ?? ((await target.request({ method: "eth_chainId" })) as string));
      await post({ fingerprint: txFingerprint({ chainId, from: tx.from, to: tx.to, value: tx.value, data: tx.data ?? tx.input }) });
    } catch { /* tracking must never affect the user's transaction */ }
  };

  const request = async (args: Req) => {
    if (args?.method === "eth_sendTransaction") void announce(args);
    const result = await target.request(args);
    if (args?.method === "eth_sendTransaction" && typeof result === "string") {
      const feature = labels.get(args) ?? currentFeature; // the screen it was signed from, before the user moves on
      // Detached so the caller gets the hash back immediately.
      void (async () => {
        try {
          const tx = (Array.isArray(args.params) ? args.params[0] : undefined) as SentTx | undefined;
          const chainHex = tx?.chainId ?? ((await target.request({ method: "eth_chainId" })) as string);
          const from = tx?.from ?? ((await target.request({ method: "eth_accounts" })) as string[])?.[0];
          if (from) trackTx(result, Number(chainHex), from, "wallet", feature);
        } catch { /* tracking must never affect the user's transaction */ }
      })();
    }
    return result;
  };

  return new Proxy(target, {
    get(t, prop) {
      if (prop === "request") return request;
      if (prop === "__flowfiTracked") return true;
      const v = Reflect.get(t, prop, t);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  }) as unknown as EIP1193Provider;
}

// LI.FI widget routes are signed through the widget's own wallet connection, so they are reported
// from the widget's "route completed" event instead. The server also pulls FlowFi's transfers
// straight from LI.FI, so a route still counts if the tab is closed before it completes.
type LifiRoute = { fromAddress?: string; steps?: { execution?: { actions?: { type?: string; txHash?: string; chainId?: number }[] } }[] };
export function trackLifiRoute(data: unknown, feature = currentFeature) {
  const route = data as LifiRoute;
  const from = route?.fromAddress;
  if (!from) return; // any chain: the server checks the route against LI.FI's own records
  for (const step of route.steps ?? []) {
    for (const a of step.execution?.actions ?? []) {
      if ((a.type === "SWAP" || a.type === "CROSS_CHAIN") && a.txHash && a.chainId) trackTx(a.txHash, a.chainId, from, "lifi", feature);
    }
  }
}
