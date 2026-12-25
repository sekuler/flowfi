// KyberSwap's public API, asked from the visitor's browser. It answers 20 requests per 10 seconds to one visitor, and
// the browser's own permission request (OPTIONS) in front of each of ours counts too, so changing the amount a few
// times used it up: quotes went missing and a chosen KyberSwap swap couldn't be prepared (measured Dec 2026).
// When it stops answering, the same request goes through FlowFi's server instead (/api/kyber -> api/lifi-proxy.js),
// which needs no permission request, and KyberSwap is left alone from the browser until its 10 seconds are over.
const API = "https://aggregator-api.kyberswap.com/arc/api/v1";
const OURS = "/api/kyber";
const REST_MS = 10_000;
const TIMEOUT_MS = 8_000;

export interface KyberInit { method?: "GET" | "POST"; body?: string }
let restUntil = 0;
export const forgetKyberRest = () => { restUntil = 0; }; // tests

/** path: "/routes?..." or "/route/build". Throws only when neither way answers. */
export async function kyberFetch(path: string, { method = "GET", body }: KyberInit = {}): Promise<Response> {
  const init = () => ({ method, body, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { ...(body ? { "Content-Type": "application/json" } : {}), "x-client-id": "flowfi" } });
  if (Date.now() >= restUntil) {
    try {
      const r = await fetch(API + path, init());
      if (r.status !== 429) return r;
    } catch (e) {
      // "Too many requests" comes without the header that lets a page read it, so the browser reports it as a network
      // error (TypeError). Anything else, such as a timeout, isn't asked twice.
      if (!(e instanceof TypeError)) throw e;
    }
    restUntil = Date.now() + REST_MS;
  }
  return fetch(OURS + path, init());
}
