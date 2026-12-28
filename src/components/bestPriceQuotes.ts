import { flowfiRouteQuote, type KnownQuote, type LegSource } from "./flowfiRoute";
import { byOut, de1Quote, kyberQuote, lifiQuote, uniQuote, QUOTE_ADDRESS, type Quote, type Source, type SwapTok } from "./bestPriceExec";

// Asks every source for a price and puts the best first. Used by the Best price screen and by the Copilot, so both show
// the same prices. `off`: sources left out because their real output was worse than their quote.

const FLOWFI_WAIT_MS = 8000;
// The list waits for every source, so none may take longer than this. Only the list: a swap being prepared isn't cut off.
const QUOTE_WAIT_MS = 6000;

export async function askQuotes({ from, to, amountIn, who, off = [], wanted = () => true, onDe1 }: {
  from: SwapTok; to: SwapTok; amountIn: bigint; who?: string; off?: readonly Source[]; wanted?: () => boolean;
  /** De¹'s answer also carries dollar prices of both tokens. */
  onDe1?: (raw: unknown) => void;
}): Promise<Quote[]> {
  const me = who ?? QUOTE_ADDRESS;
  const res = await Promise.all([
    off.includes("KyberSwap") ? null : kyberQuote(from, to, amountIn),
    off.includes("De¹") ? null : de1Quote(from, to, amountIn),
    off.includes("Uniswap") ? null : uniQuote(from, to, amountIn, me, AbortSignal.timeout(QUOTE_WAIT_MS)),
    off.includes("LI.FI") ? null : lifiQuote(from, to, amountIn, me, undefined, AbortSignal.timeout(QUOTE_WAIT_MS)),
  ]);
  if (!wanted()) return [];
  if (res[1]) onDe1?.(res[1].raw);
  const singles = res.filter((q): q is Quote => !!q).sort(byOut);
  // FlowFi builds on the single-source quotes. The list is given back once, with FlowFi already in it, so it doesn't jump.
  // FlowFi runs its route onchain before showing it (see flowfiRoute.ts), which takes a few seconds; if it takes longer
  // than 8s the list is shown without it.
  // Full-amount quotes already in hand are reused by the FlowFi route instead of asking those sources again.
  const known: Partial<Record<LegSource, KnownQuote>> = {};
  for (const q of singles) if (q.source === "KyberSwap" || q.source === "De¹" || q.source === "Uniswap") known[q.source] = { out: q.out, raw: q.raw };
  const ff = off.includes("FlowFi") ? null : await Promise.race([
    flowfiRouteQuote(from, to, amountIn, known, wanted).catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), FLOWFI_WAIT_MS)),
  ]);
  if (!ff) return singles;
  // A source whose quote is higher than what it really paid onchain (e.g. a token with a transfer tax) is shown
  // at the real amount, so no row promises more than arrives.
  for (const q of singles) {
    const real = ff.verified?.[q.source as LegSource];
    if (real !== undefined && real < q.out) q.out = real;
  }
  singles.sort(byOut);
  // When FlowFi runs on a single source, that source's own row would show the same route twice, so it is left out.
  const rest = ff.legs.length === 1 ? singles.filter((q) => q.source !== ff.legs[0].src) : singles;
  return [...rest, { source: "FlowFi" as const, out: ff.out, raw: ff }].sort(byOut);
}
