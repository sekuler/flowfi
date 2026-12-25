import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPublicClient, erc20Abi, formatUnits, http, parseEventLogs, parseUnits, type EIP1193Provider } from "viem";
import { ArrowDown, ArrowUpRight, Check } from "lucide-react";
import { arcMainnet } from "../chains";
import { noteArcTx, shortAmount } from "../activity";
import { withFeature } from "../txTracking";
import type { SwapCommand } from "../copilotCommand";
import type { CopilotPrefill } from "../copilotPrefill";
import { askQuotes } from "./bestPriceQuotes";
import { fairOut, PriceChanged, runBestPriceSwap, SLIPPAGE_BPS, SourceDropped, type KeptRates, type Quote, type Source } from "./bestPriceExec";
import { priceImpact, IMPACT_STOP, IMPACT_WARN } from "./swapSafety";
import { endTurn, takeTurn, turnFree } from "./copilotTurn";
import { partOf, TOKENS } from "./swapTokens";
import { TokenIcon } from "./TokenIcon";
import { friendlyTxError, TxOutcomeUnknown, UnconfirmedTxNotice, useUnconfirmedTx } from "./UnconfirmedTx";
import { T } from "./mainnetTheme";

// The answer to "swap 100 USDC to EURC" in the Copilot: both amounts, one button, and the user's wallet. The prices, the
// checks and the sending are the ones of the Best price screen (bestPriceQuotes.ts, bestPriceExec.ts), so a swap from the
// chat is exactly as safe as one from there. Nothing happens until the button is pressed.

const pc = createPublicClient({ chain: arcMainnet, transport: http() });
const EXPLORER = "https://arc.etherscan.io";
const FRESH_MS = 30_000, ROUNDS = 4; // a price is renewed every 30 seconds for two minutes, then on request
const SOURCES: Source[] = ["KyberSwap", "De¹", "Uniswap", "LI.FI"];
const GAS_LEAST = 10_000n; // 0.01 USDC: enough for an approval and a swap

const leastOf = (out: bigint) => (out * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n;
const units = (v: string, d: number) => ((v.split(".")[1]?.length ?? 0) > d ? null : parseUnits(v as `${number}`, d));
type Props = {
  cmd: SwapCommand; address: string; provider?: EIP1193Provider;
  /** Only the newest card can start something; older ones just show how theirs ended. */
  live: boolean;
  onOpen: (p: CopilotPrefill) => void; onBridge: () => void;
};

export default function CopilotSwap({ cmd, address, provider, live, onOpen, onBridge }: Props) {
  const from = TOKENS.find((t) => t.symbol === cmd.from)!, to = TOKENS.find((t) => t.symbol === cmd.to)!;
  const me = address as `0x${string}`, id = useId();
  const [typed, setTyped] = useState<string | null>("exact" in cmd.amount ? cmd.amount.exact : null);
  const [bal, setBal] = useState<{ from: bigint; usdc: bigint } | null>(null);
  const [quotes, setQuotes] = useState<Quote[] | null>(null);
  const [fair, setFair] = useState<bigint | null>(null);
  const [old, setOld] = useState(false); // the price wasn't renewed any more
  const [off, setOff] = useState<Source[]>([]);
  const [turn, setTurn] = useState(0);
  const [looks, setLooks] = useState(0); // the balance is read again after something went wrong
  const [step, setStep] = useState<"idle" | "busy" | "sent" | "done">("idle");
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [hash, setHash] = useState<`0x${string}` | null>(null);
  const [got, setGot] = useState<bigint | null>(null);
  const running = useRef(false), rates = useRef<KeptRates>(new Map());
  const unconfirmed = useUnconfirmedTx(`swap-${address}`); // the same lock as on the Swap screen

  const amountIn: bigint | null = "part" in cmd.amount && typed === null ? (bal ? partOf(bal.from, cmd.amount.part, from.symbol, from.decimals) : null) : typed === null ? null : units(typed, from.decimals);
  const tooFine = typed !== null && units(typed, from.decimals) === null;
  const text = amountIn === null ? "" : formatUnits(amountIn, from.decimals);

  useEffect(() => {
    let on = true, timer: ReturnType<typeof setTimeout>;
    const read = () => Promise.all([from.address, TOKENS[0].address].map((a) => pc.readContract({ address: a, abi: erc20Abi, functionName: "balanceOf", args: [address as `0x${string}`] })))
      .then(([f, u]) => { if (on) setBal({ from: f, usdc: u }); }, () => { if (on) timer = setTimeout(read, 4000); });
    void read();
    return () => { on = false; clearTimeout(timer); };
  }, [from, address, looks]);

  const watching = live && step === "idle" && !unconfirmed.hash && amountIn !== null && amountIn > 0n;
  useEffect(() => {
    if (!watching || amountIn === null) return;
    let on = true, timer: ReturnType<typeof setTimeout>, round = 0;
    const ask = async () => {
      const fairP = fairOut(from, to, amountIn, undefined, rates.current);
      const list = await askQuotes({ from, to, amountIn, who: address, off, wanted: () => on });
      const f = await fairP;
      if (!on) return;
      setOld(false); setQuotes(list); setFair(f && f !== "small" ? f.out : null);
      const next = () => { timer = setTimeout(() => { if (!on) return; if (document.hidden) next(); else if (++round < ROUNDS) void ask(); else { setOld(true); setQuotes([]); } }, FRESH_MS); };
      if (list.length) next();
    };
    void ask();
    return () => { on = false; clearTimeout(timer); };
  }, [watching, amountIn, off, turn, address, from, to]);

  const best = quotes?.[0];
  const impact = best ? priceImpact(best.out, fair) : null;
  const least = best ? leastOf(best.out) : 0n;
  const show = (v: bigint, d: number) => shortAmount(formatUnits(v, d));
  const wanted = amountIn ?? 0n;
  const all = bal ? partOf(bal.from, 1, from.symbol, from.decimals) : 0n;
  const short = bal !== null && (wanted > bal.from || (from.symbol === "USDC" && wanted + GAS_LEAST > bal.from));
  const noGas = bal !== null && from.symbol !== "USDC" && bal.usdc < GAS_LEAST;
  const ready = !!provider && live && step === "idle" && !!best && bal !== null && !short && !noGas && !unconfirmed.hash && !(impact !== null && impact >= IMPACT_STOP);

  async function swap() {
    if (!ready || !best || !provider || running.current) return;
    if (!turnFree(id)) return setProblem("Finish what is open in your wallet first.");
    running.current = true; takeTurn(id);
    setStep("busy"); setProblem(null); setNote("Preparing the swap...");
    let sel = best, left = off, again = false;
    const once = () => runBestPriceSwap({ sel, from, to, amountIn: wanted, me, provider: withFeature(provider, "swap-best"), onStatus: setNote, onSent: (x) => {
      setHash(x); setStep("sent");
      noteArcTx(address, x, { kind: "swap", title: `Swap ${shortAmount(text)} ${from.symbol} to ${to.symbol}`, symbol: from.symbol, via: sel.source, open: { tab: "mainnetswap" } });
    } });
    try {
      let h: `0x${string}` | null = null;
      while (!h) {
        try { h = await once(); } catch (e) {
          // A source that fell out or moved: the next best one is used without asking again, but only when it still gives
          // at least what the card promised. Otherwise the new amounts are shown first.
          const silent = e instanceof Error && !(e instanceof SourceDropped) && /couldn't (build|quote)|didn't answer/.test(e.message);
          if (again || !(silent || e instanceof SourceDropped || e instanceof PriceChanged)) throw e;
          again = true;
          if (e instanceof SourceDropped) left = [...left, e.source];
          // The message starts with the source that didn't answer; FlowFi's own route may have been using it.
          else if (silent) left = [...left, sel.source, ...SOURCES.filter((x) => e.message.startsWith(x))];
          setNote("Checking the price once more...");
          const list = await askQuotes({ from, to, amountIn: wanted, who: address, off: left });
          if (!list[0] || leastOf(list[0].out) < leastOf(best.out)) throw e;
          sel = list[0]; setQuotes(list);
        }
      }
      setGot(await arrived(h, to.address, me).catch(() => null));
      setStep("done");
    } catch (e: unknown) {
      if (e instanceof TxOutcomeUnknown) { unconfirmed.set(e.hash); setStep("idle"); return; }
      if (e instanceof SourceDropped && !left.includes(e.source)) left = [...left, e.source];
      setOff(left);
      setQuotes(null); setTurn((n) => n + 1); setLooks((n) => n + 1); setHash(null); setStep("idle");
      setProblem(e instanceof SourceDropped || e instanceof PriceChanged ? e.message.replace("press Swap again", "press Swap now again") : friendlyTxError(e, "The swap failed."));
    } finally { running.current = false; endTurn(id); }
  }

  const link = hash && <a href={`${EXPLORER}/tx/${hash}`} target="_blank" rel="noopener noreferrer" className="ffc-link">View transaction<ArrowUpRight size={14} /></a>;

  if (step === "done") return (
    <div className="ffc-card" role="status">
      <div className="ffc-done">
        <span className="ffc-tick"><Check size={20} strokeWidth={3} /></span>
        <div><strong>Done</strong><span>{show(wanted, from.decimals)} {from.symbol} became {show(got ?? best?.out ?? 0n, to.decimals)} {to.symbol}</span></div>
      </div>
      {link}
    </div>
  );
  if (!live && step === "idle" && !hash) return <div className="ffc-old">{amountIn !== null ? `${show(wanted, from.decimals)} ${from.symbol} to ${to.symbol}: ` : ""}not swapped</div>;

  if ("either" in cmd.amount && typed === null) return (
    <div className="ffc-card">
      <p className="ffc-say">Which amount do you mean?</p>
      <div className="ffc-chips">{cmd.amount.either.map((v) => <button key={v} type="button" onClick={() => setTyped(v)}>{Number(v).toLocaleString("en-US", { maximumFractionDigits: 8 })} {from.symbol}</button>)}</div>
    </div>
  );

  const row = (label: string, t: typeof from, value: ReactNode, sub?: ReactNode) => (
    <div className="ffc-row">
      <TokenIcon symbol={t.symbol} size={38} />
      <div className="ffc-num"><span>{label}</span><strong>{value} <em>{t.symbol}</em></strong></div>
      {sub && <span className="ffc-sub">{sub}</span>}
    </div>
  );
  const busy = step !== "idle";
  const say = tooFine ? `${from.symbol} has at most ${from.decimals} decimals.`
    : bal && bal.from === 0n ? `You have no ${from.symbol} on Arc yet.`
    : bal && amountIn === 0n ? `You have ${show(bal.from, from.decimals)} ${from.symbol}. That is needed for the network fee.`
    : bal && wanted > bal.from ? `You have ${show(bal.from, from.decimals)} ${from.symbol} on Arc.`
    : short ? "The network fee is paid in USDC too, so a little has to stay."
    : noGas ? "You need a little USDC on Arc for the network fee."
    : quotes?.length === 0 ? null
    : impact !== null && impact >= IMPACT_STOP ? `This amount would lose about ${impact.toFixed(1)}% because it is large for this market. Use a smaller amount, or look at it on the Swap screen.`
    : null;

  return (
    <div className="ffc-card">
      {row("You pay", from, amountIn === null ? "…" : show(wanted, from.decimals), bal && !busy ? `of ${show(bal.from, from.decimals)}` : null)}
      <span className="ffc-arrow"><ArrowDown size={15} strokeWidth={2.6} /></span>
      {row("You get", to, best ? show(best.out, to.decimals) : <i className="ffc-wait" aria-label="Looking for the best price" />)}
      {best && <div className="ffc-line"><span>At least {show(least, to.decimals)} {to.symbol}</span><span>{quotes!.length > 1 ? `Best of ${quotes!.length} prices, via ${best.source}` : `Via ${best.source}`}</span></div>}
      {impact !== null && impact >= IMPACT_WARN && impact < IMPACT_STOP && <p className="ffc-warn">This amount loses about {impact.toFixed(1)}% because it is large for this market.</p>}
      {unconfirmed.hash
        ? <UnconfirmedTxNotice client={pc} hash={unconfirmed.hash} explorer={EXPLORER} onDismiss={() => unconfirmed.set(null)} onResolved={(s) => { const h = unconfirmed.hash; unconfirmed.set(null); if (h && h === hash && s !== "reverted") { void arrived(h, to.address, me).then(setGot, () => {}); setStep("done"); } else { setHash(null); setTurn((n) => n + 1); if (s === "reverted") setProblem("The swap reverted. Nothing was swapped."); } }} />
        : <>
          {problem && !busy && <p className="ffc-warn" role="alert">{problem}</p>}
          {say && !busy && <p className="ffc-say">{say}</p>}
          {!say && !busy && quotes?.length === 0 && <p className="ffc-say">{old ? "This price is a few minutes old." : `No price for ${from.symbol} to ${to.symbol} right now.`}</p>}
          {!busy && (say
            ? <div className="ffc-chips">
                {short && all > 0n && <button type="button" onClick={() => { setProblem(null); setQuotes(null); setTyped(formatUnits(all, from.decimals)); }}>Use {show(all, from.decimals)} {from.symbol}</button>}
                {(noGas || (short && from.symbol === "USDC") || amountIn === 0n) && <button type="button" onClick={onBridge}>Bring USDC to Arc</button>}
                {impact !== null && impact >= IMPACT_STOP && <button type="button" onClick={() => onOpen({ kind: "swap", fromToken: from.symbol, toToken: to.symbol, amount: text })}>Open Swap</button>}
              </div>
            : <button type="button" className="ffc-go" disabled={quotes?.length !== 0 && !ready} onClick={() => { if (quotes?.length === 0) { setQuotes(null); setProblem(null); setTurn((n) => n + 1); } else void swap(); }}>
                {quotes === null || !bal ? "Finding the best price..." : quotes.length === 0 ? "Refresh the price" : "Swap now"}
              </button>)}
          {busy && <div className="ffc-busy" role="status"><i className="ffc-spin" /><span>{step === "sent" ? "Sent. Waiting for Arc..." : note}</span></div>}
        </>}
      {link}
      {!busy && !say && best && <span className="ffc-foot">You sign it in your own wallet.</span>}
    </div>
  );
}

/** What really reached the wallet, from the transaction itself. */
async function arrived(hash: `0x${string}`, token: string, me: string): Promise<bigint | null> {
  const { logs } = await pc.getTransactionReceipt({ hash });
  let sum = 0n;
  for (const l of parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs })) {
    if (l.address.toLowerCase() !== token.toLowerCase()) continue;
    if (l.args.to.toLowerCase() === me.toLowerCase()) sum += l.args.value;
    if (l.args.from.toLowerCase() === me.toLowerCase()) sum -= l.args.value;
  }
  return sum > 0n ? sum : null;
}

export const COPILOT_CARD_CSS = `
.ffc-card { box-sizing: border-box; width: 100%; max-width: 520px; display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 20px; background: #FFFFFF; border: 1px solid #DDE4FF; box-shadow: 0 18px 40px -30px rgba(36,58,150,0.6); color: ${T.ink}; font-size: 14px; line-height: 1.45; }
.ffc-row { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 16px; background: #F4F6FF; }
.ffc-num { display: flex; flex-direction: column; min-width: 0; }
.ffc-num span { font-size: 12px; font-weight: 600; color: ${T.muted}; }
.ffc-num strong { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2; font-variant-numeric: tabular-nums; }
.ffc-num em { font-style: normal; font-size: 15px; font-weight: 600; color: ${T.muted}; letter-spacing: 0; }
.ffc-sub { margin-left: auto; align-self: flex-end; font-size: 12px; color: ${T.muted}; white-space: nowrap; }
.ffc-arrow { width: 30px; height: 30px; margin: -20px auto; z-index: 1; display: grid; place-items: center; border-radius: 10px; background: #FFFFFF; border: 1px solid #DDE4FF; color: ${T.blue}; }
.ffc-wait { display: inline-block; width: 92px; height: 20px; border-radius: 8px; vertical-align: -3px; background: linear-gradient(90deg, #DFE6FF 25%, #F2F5FF 50%, #DFE6FF 75%); background-size: 200% 100%; animation: ffc-slide 1.2s linear infinite; }
.ffc-line { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; padding: 0 4px; font-size: 12.5px; color: ${T.muted}; }
.ffc-say { margin: 0; padding: 0 4px; font-size: 14px; color: ${T.text}; }
.ffc-warn { margin: 0; padding: 9px 12px; border-radius: 12px; background: #FFF6E5; color: #8A5200; font-size: 13px; }
.ffc-go { min-height: 50px; border: 0; border-radius: 15px; cursor: pointer; font: inherit; font-size: 16px; font-weight: 700; color: #FFFFFF; background: linear-gradient(135deg, #4169F2, #2B50E3 55%, #1F40D2); box-shadow: 0 14px 28px -16px rgba(31,64,210,0.9); transition: filter 0.15s; }
.ffc-go:hover:not(:disabled) { filter: brightness(1.07); }
.ffc-go:disabled { cursor: default; background: #E8EBF7; color: #6B7590; box-shadow: none; }
.ffc-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.ffc-chips button { min-height: 40px; padding: 8px 15px; border-radius: 12px; border: 1px solid #C9D3FB; background: #F4F6FF; color: ${T.blueDeep}; font: inherit; font-size: 14px; font-weight: 650; cursor: pointer; }
.ffc-chips button:hover { background: #E7ECFF; }
.ffc-busy { display: flex; align-items: center; gap: 12px; min-height: 50px; padding: 0 14px; border-radius: 15px; background: #EEF2FF; color: ${T.blueDeep}; font-weight: 600; }
.ffc-spin { flex-shrink: 0; width: 18px; height: 18px; border-radius: 50%; border: 2.5px solid rgba(61,90,241,0.25); border-top-color: ${T.blue}; animation: ffc-turn 0.8s linear infinite; }
.ffc-foot { text-align: center; font-size: 12px; color: ${T.muted}; }
.ffc-link { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; padding: 0 4px; font-size: 13.5px; font-weight: 650; color: ${T.blue}; text-decoration: none; }
.ffc-done { display: flex; align-items: center; gap: 12px; }
.ffc-done > div { display: flex; flex-direction: column; }
.ffc-done strong { font-size: 17px; }
.ffc-tick { flex-shrink: 0; display: grid; place-items: center; width: 42px; height: 42px; border-radius: 50%; color: #FFFFFF; background: linear-gradient(135deg, #22C55E, #15803D); box-shadow: 0 10px 22px -12px rgba(21,128,61,0.9); animation: ffc-pop 0.35s ease-out; }
.ffc-old { padding: 8px 12px; border-radius: 12px; background: #F4F6FF; color: ${T.muted}; font-size: 13px; }
@keyframes ffc-turn { to { transform: rotate(360deg); } }
@keyframes ffc-slide { to { background-position: -200% 0; } }
@keyframes ffc-pop { from { transform: scale(0.5); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .ffc-wait, .ffc-spin, .ffc-tick { animation: none; } }
`;
