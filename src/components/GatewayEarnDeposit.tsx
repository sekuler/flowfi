import { useEffect, useRef, useState } from "react";
import { createPublicClient, createWalletClient, custom, formatUnits, http, isAddressEqual, parseUnits, recoverTypedDataAddress, type EIP1193Provider, type Hex } from "viem";
import { ExternalLink } from "lucide-react";
import { arcMainnet } from "../chains";
import { ChainLogo, type ChainKey } from "./AssetLogos";
import { linksOf, type Chat } from "./copilotDeal";
import { friendlyTxError, isUserRejection } from "./UnconfirmedTx";
import { arriveActivity, dropActivity, moveActivity, noteActivity, shortAmount, useArrived } from "../activity";
import { arcAccepts, intoVault, sameOnArc } from "../crossChainEarn";
import {
  GATEWAY_FROM, INTENT_DOMAIN, INTENT_TYPES, depositStatus, depositUsed, gatewayBalances, gotShares, intentOf, quoteDeposit, signedBody, submitDeposit, type GatewayQuote,
} from "../gatewayEarn";
import { feeText, usdc6 } from "./usePostMint";

// Earn from the Gateway balance: one signature, no network fee, and the USDC goes straight into a vault on Arc
// (gatewayEarn.ts). The user picks which chain's balance it comes from.
//
// A deposit is written down before it is handed to Circle and stays until its end is known. Without an answer the same
// signed deposit is handed over again, never a new one: Arc uses each of them once, so nothing can be deposited twice.

const BLUE = "#3D5AF1", INK = "#16151C", MUTED = "#5E5B6B", LINE = "#DCE2F7";
const arc = createPublicClient({ chain: arcMainnet, transport: http() });
const STORE = "flowfi-gwearn";
const QUOTE_MS = 60_000;
// A signed deposit is only handed over in the first minutes, so it never goes in later than the user expects. Circle's
// approval for the mint is good for 10 minutes: what Arc hasn't used well after that can't happen any more.
const SUBMIT_MS = 5 * 60_000, OVER_MS = 20 * 60_000;

interface Sent { src: string; amount: string; vault: string; vaultName: string; hash: Hex; at: number; /** Circle's id, once it has taken it. */ id?: string; /** Until then: what was signed, to hand over again. */ signed?: string }
const keyOf = (owner: string) => `${STORE}-${owner.toLowerCase()}`;
export function readGatewayEarn(owner: string): Sent | null {
  try {
    const p = JSON.parse(localStorage.getItem(keyOf(owner)) ?? "null") as Sent | null;
    return p?.hash && (p.id || p.signed) && GATEWAY_FROM.some((c) => c.key === p.src) ? p : null;
  } catch { return null; }
}
const hasRecord = (owner: string) => { try { return localStorage.getItem(keyOf(owner)) !== null; } catch { return false; } };
const store = (owner: string, p: Sent | null) => { try { if (p) localStorage.setItem(keyOf(owner), JSON.stringify(p)); else localStorage.removeItem(keyOf(owner)); } catch { /* ignore */ } };
const floor2 = (v: bigint) => (v < 10_000n ? "" : formatUnits(v - (v % 10_000n), 6));
/** The fee moved so much that the user should look at it again before signing. */
const muchMore = (now: bigint, shown: bigint) => now > shown + (shown / 10n > 10_000n ? shown / 10n : 10_000n);

export default function GatewayEarnDeposit({ owner, provider, vault, vaultName, onDone, onOpenGateway, before = (go) => go(), prefill, chat: Card }: {
  owner: `0x${string}`; provider: EIP1193Provider; vault: `0x${string}`; vaultName: string; onDone: () => void; onOpenGateway?: () => void;
  /** Morpho's notice, shown once before the first deposit. */
  before?: (go: () => void) => void; prefill?: { chain: string; amount: string }; chat?: Chat;
}) {
  const [bal, setBal] = useState<Record<string, bigint> | null>(null);
  const [balErr, setBalErr] = useState(false);
  const [srcKey, setSrcKey] = useState<string | null>(prefill?.chain ?? null);
  const [amount, setAmount] = useState(prefill?.amount ?? "");
  const [quote, setQuote] = useState<GatewayQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [again, askAgain] = useState(0); // a deposit ended without going in: its quote is used up
  const [step, setStep] = useState<"idle" | "working" | "delivering" | "done" | "failed">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState<Sent | null>(null);
  const [done, setDone] = useState<{ amount: string; vaultName: string; tx?: Hex } | null>(null);
  const alive = useRef(true), tracking = useRef<string | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const funded = GATEWAY_FROM.filter((c) => (bal?.[c.key] ?? 0n) >= 10_000n);
  const src = GATEWAY_FROM.find((c) => c.key === (pending?.src ?? srcKey)) ?? funded[0] ?? GATEWAY_FROM[0];
  const have = bal?.[src.key] ?? 0n;
  const amt = (() => { try { return amount ? parseUnits(amount, 6) : 0n; } catch { return 0n; } })();
  const busy = step === "working" || step === "delivering";
  const short = !!quote && bal !== null && amt + quote.maxFee > have;
  const canGo = !busy && !pending && amt > 0n && !!quote && bal !== null && !short;

  async function loadBalances() {
    try { const b = await gatewayBalances(owner); if (alive.current) { setBal(b); setBalErr(false); } return b; }
    catch { if (alive.current) setBalErr(true); return null; }
  }
  useEffect(() => { void loadBalances(); }, [owner]); // eslint-disable-line react-hooks/exhaustive-deps

  // A deposit from an earlier visit whose end we haven't seen: pick it up again.
  useEffect(() => {
    const p = readGatewayEarn(owner);
    if (!p) store(owner, null); // unreadable: it can't be followed, and mustn't block the next one
    else { setAmount(p.amount); void track(p, false); }
  }, [owner]); // eslint-disable-line react-hooks/exhaustive-deps

  async function newQuote(value: bigint, signal?: AbortSignal) {
    if (src.src && !(await sameOnArc(arc, src.src, owner).catch(() => { throw new Error(`Couldn't check your wallet on ${src.name}. Please try again.`); })))
      throw new Error(`Your wallet is a smart contract on ${src.name} and doesn't exist on Arc, so a deposit there couldn't be moved.`);
    if (!(await arcAccepts(arc, intoVault(owner, vault), owner, value))) throw new Error("This vault isn't taking this deposit right now. Try a smaller amount or another vault.");
    return quoteDeposit(src, owner, intoVault(owner, vault), value, signal);
  }
  useEffect(() => {
    setQuote(null); setQuoteErr(null);
    if (amt <= 0n || busy || pending) return;
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setQuoting(true);
      try { const q = await newQuote(amt, ac.signal); if (!ac.signal.aborted) setQuote(q); }
      catch (e) { if (!ac.signal.aborted) setQuoteErr(e instanceof Error ? e.message : "Couldn't get a fee quote."); }
      finally { if (!ac.signal.aborted) setQuoting(false); }
    }, 500);
    return () => { ac.abort(); clearTimeout(t); setQuoting(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, src.key, vault, pending?.hash, again]);

  // MAX asks for a quote on the whole balance, then leaves room for the fee.
  const [max, setMax] = useState<string | null>(prefill?.amount ?? null);
  useEffect(() => {
    if (!quote || max === null || amount !== max) return;
    setMax(null);
    if (amt + quote.maxFee > have) setAmount(floor2(have > quote.maxFee ? have - quote.maxFee : 0n));
  }, [quote, max, amount, amt, have]);

  function save(p: Sent | null) { store(owner, p); setPending(p); }
  function note(p: Sent) {
    noteActivity(owner, {
      id: p.hash, kind: "earn", title: `${shortAmount(p.amount)} USDC`, symbol: "USDC", from: "Gateway", to: p.vaultName, via: "Circle Gateway", about: "under a minute",
      ...(p.id ? { follow: { by: "gateway" as const, id: p.id } } : {}), open: { tab: "morphomainnet", part: `${p.vault}:gateway` },
    });
  }
  function finish(p: Sent, tx?: Hex) {
    arriveActivity(owner, p.hash, tx && `https://arc.etherscan.io/tx/${tx}`);
    save(null); setDone({ amount: p.amount, vaultName: p.vaultName, tx }); setStep("done"); setMsg(null); onDone(); void loadBalances();
  }
  function nothingWent(p: Sent, text: string) {
    moveActivity(owner, p.hash, { stage: "ended", note: "It didn't go through. Your Gateway balance wasn't spent." });
    save(null); askAgain((n) => n + 1); setStep("failed"); setMsg(text); void loadBalances();
  }
  const landed = useArrived(owner, step === "failed" ? pending?.hash : null);
  useEffect(() => { if (landed && pending) finish(pending); }, [landed]); // eslint-disable-line react-hooks/exhaustive-deps

  /** `fresh`: just signed, so a clear no from Circle means that nothing was sent. */
  async function track(start: Sent, fresh: boolean) {
    if (tracking.current === start.hash) return;
    tracking.current = start.hash;
    let p = start, first = fresh;
    save(p); note(p); setStep("delivering"); setMsg("Circle is moving your USDC into the vault...");
    try {
      const until = Date.now() + 25 * 60_000;
      // Signed while the page was being left: still handed over once, the bell follows it from there.
      while ((alive.current || (first && !p.id)) && Date.now() < until) {
        try {
          if (!p.id && Date.now() - p.at < SUBMIT_MS) {
            const sure = first; first = false;
            const r = await submitDeposit(p.signed!).catch(() => null);
            if (r && "id" in r) { p = { ...p, id: r.id, signed: undefined }; if (alive.current) save(p); else store(owner, p); note(p); }
            else if (r && sure) {
              dropActivity(owner, p.hash); save(null); askAgain((n) => n + 1); setStep("failed"); void loadBalances();
              setMsg(/fee/i.test(r.refused) ? "Circle's fee changed. Nothing was sent. Please confirm again." : /balance|insufficient/i.test(r.refused) ? `Not enough USDC in your Gateway balance on ${src.name}. Nothing was sent.` : "Circle didn't take this deposit. Nothing was sent. Please try again.");
              return;
            } else setMsg("Circle hasn't given a clear answer yet. We keep checking, for up to 20 minutes. Nothing is sent twice.");
          }
          const st = p.id ? await depositStatus(p.id) : { state: "pending" as const };
          if (st.state === "done") {
            if (!st.tx) { if (await depositUsed(arc, p.hash)) return finish(p); }
            else {
              const rc = await arc.getTransactionReceipt({ hash: st.tx }); // throws while Arc's node is a moment behind
              if (rc.status === "success" && gotShares(rc.logs, p.vault, owner, parseUnits(p.amount, 6))) return finish(p, st.tx);
              // Over for Circle, but not what was signed: said as it is, without holding up the next deposit.
              moveActivity(owner, p.hash, { stage: "ended", note: "Circle reports it as done, but we couldn't see your vault shares. Check your position.", dst: `https://arc.etherscan.io/tx/${st.tx}` });
              save(null); setStep("failed"); setMsg(`Circle reports this deposit as done, but we couldn't see your vault shares in it. Check your position in ${p.vaultName}, and the transaction behind the bell.`); onDone(); void loadBalances();
              return;
            }
          } else if (st.state === "ended" || Date.now() - p.at > OVER_MS) {
            if (await depositUsed(arc, p.hash)) return finish(p);
            return nothingWent(p, st.state === "ended"
              ? "Circle couldn't complete the deposit. Nothing went into the vault. Your USDC is back in your Gateway balance at the latest about 10 minutes after you signed."
              : "Circle never completed this deposit, and it can't happen any more. Nothing went into the vault.");
          } else if (await depositUsed(arc, p.hash)) return finish(p);
        } catch { /* no answer: ask again */ }
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (alive.current) { setStep("failed"); setMsg("This is taking longer than usual. Your deposit is saved: come back to this page to check on it."); }
    } finally { tracking.current = null; }
  }

  async function go() {
    if (!quote) return;
    // A second deposit must not replace the record of one that isn't finished (another tab, say).
    if (hasRecord(owner)) { setStep("failed"); setMsg("You already have an unfinished deposit. Refresh this page to check on it first."); return; }
    setStep("working"); setMsg(null); setDone(null);
    try {
      let q = quote;
      if (Date.now() - q.at > QUOTE_MS) {
        setMsg("Refreshing Circle's fee...");
        q = await newQuote(amt); setQuote(q);
        if (muchMore(q.fee, quote.fee)) throw new Error("Circle's fee went up. Nothing was sent. Please review it and confirm again.");
      } else if (!(await arcAccepts(arc, intoVault(owner, vault), owner, amt))) throw new Error("This vault isn't taking this deposit right now. Nothing was sent.");
      const now = await gatewayBalances(owner); setBal(now);
      if (amt + q.maxFee > now[src.key]) throw new Error(`Not enough USDC in your Gateway balance on ${src.name}. You need up to ${usdc6(amt + q.maxFee)} USDC including Circle's fee.`);

      setMsg("Sign the deposit in your wallet. It's a signature, so there is no network fee.");
      const typed = { domain: INTENT_DOMAIN, types: INTENT_TYPES, primaryType: "BurnIntent" as const, message: intentOf(q) };
      const signature = await createWalletClient({ account: owner, transport: custom(provider) }).signTypedData(typed);
      // Circle only takes the signature of the balance's own wallet. A smart contract wallet signs in another way.
      const signer = await recoverTypedDataAddress({ ...typed, signature }).catch(() => null);
      if (!signer || !isAddressEqual(signer, owner)) throw new Error("This wallet can't sign for a Gateway balance. Nothing was sent.");
      if (hasRecord(owner)) throw new Error("You already have an unfinished deposit in another tab. Nothing was sent.");
      await track({ src: src.key, amount, vault, vaultName, hash: q.hash, at: Date.now(), signed: signedBody(q, signature) }, true);
    } catch (e) {
      if (!alive.current) return;
      setStep(isUserRejection(e) ? "idle" : "failed");
      setMsg(isUserRejection(e) ? null : friendlyTxError(e, "The deposit didn't go through. Nothing was sent."));
    }
  }

  const row = (k: string, v: string, strong = false) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
      <span style={{ color: MUTED }}>{k}</span><span style={{ color: INK, fontWeight: strong ? 700 : 600, textAlign: "right" }}>{v}</span>
    </div>
  );
  const primary = (on: boolean) => ({ width: "100%", height: 48, borderRadius: 12, border: "none", background: on ? BLUE : "#EEEDF5", color: on ? "#FFFFFF" : "#8A8798", fontSize: 15, fontWeight: 600, cursor: on ? "pointer" : "not-allowed" });

  if (Card) return <Card deal={{
    stage: step === "done" ? "done" : step === "working" ? "wallet" : step === "delivering" ? "sent" : step === "failed" ? "failed" : canGo ? "ready" : quoteErr || short || (balErr && !bal) ? "no" : "reading",
    pay: done?.amount ?? amount, get: done?.amount ?? amount, facts: quote ? [`Circle's fee ${feeText(quote.fee)} USDC, on top`, "Under a minute", "No network fee"] : [],
    say: quoteErr ?? (balErr && !bal ? "Couldn't read your Gateway balance. Try again in a moment." : short && quote ? `Not enough on ${src.name}. Leave up to ${feeText(quote.maxFee)} USDC for Circle's fee.` : null),
    note: step === "idle" || step === "done" ? null : msg, links: linksOf(["View transaction", done?.tx && `https://arc.etherscan.io/tx/${done.tx}`]),
    go: step === "failed" ? (pending ? () => void track(pending, false) : () => { setStep("idle"); setMsg(null); }) : () => void go(), label: step === "failed" ? (pending ? "Check again" : "Try again") : undefined,
  }} />;

  if (step === "done" && done) return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ padding: "12px 14px", borderRadius: 12, fontSize: 13.5, lineHeight: 1.5, background: "#E8F7EF", color: "#0B7A53" }}>
        Deposited {shortAmount(done.amount)} USDC from your Gateway balance into {done.vaultName}.
      </div>
      {done.tx && <a href={`https://arc.etherscan.io/tx/${done.tx}`} target="_blank" rel="noopener noreferrer" style={{ color: BLUE, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4, textDecoration: "none", fontSize: 13 }}>View on Arc<ExternalLink size={13} /></a>}
      <button type="button" onClick={() => { setStep("idle"); setDone(null); setAmount(""); setSrcKey(null); }} style={primary(true)}>New deposit</button>
    </div>
  );

  if (bal && funded.length === 0 && !pending && step !== "failed") return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: 14, borderRadius: 12, background: "#F5F7FF", fontSize: 13, color: MUTED, lineHeight: 1.5 }}>
      You have no USDC in your Gateway balance yet. Add some once, and you can deposit from it with one signature.
      {onOpenGateway && <button type="button" onClick={onOpenGateway} style={primary(true)}>Open Gateway</button>}
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: MUTED }}>From your Gateway balance on</span>
      {balErr && !bal && (
        <p style={{ margin: 0, fontSize: 12.5, color: "#B91C1C" }}>Couldn't read your Gateway balance. <button type="button" onClick={() => void loadBalances()} style={{ border: "none", background: "none", padding: 0, color: BLUE, fontWeight: 700, fontSize: 12.5, cursor: "pointer", textDecoration: "underline" }}>Try again</button></p>
      )}
      <div role="radiogroup" aria-label="From your Gateway balance on" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(118px, 1fr))", gap: 8 }}>
        {(pending ? [src] : funded).map((c) => {
          const on = c.key === src.key;
          return (
            <button key={c.key} type="button" role="radio" aria-checked={on} disabled={busy || !!pending} onClick={() => { setSrcKey(c.key); setStep("idle"); setMsg(null); }}
              style={{ display: "flex", alignItems: "center", gap: 8, minHeight: 48, padding: "6px 10px", borderRadius: 12, textAlign: "left", border: on ? `1.5px solid ${BLUE}` : `1px solid ${LINE}`, background: on ? "rgba(61,90,241,0.08)" : "#FFFFFF", cursor: busy || pending ? "default" : "pointer" }}>
              <ChainLogo chain={c.key as ChainKey} size={22} />
              <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: INK }}>{c.name}</span>
                <span style={{ fontSize: 12, color: MUTED }}>{bal ? floor2(bal[c.key] ?? 0n) || "0" : "…"}</span>
              </span>
            </button>
          );
        })}
      </div>
      <div style={{ position: "relative" }}>
        <input aria-label="Amount in USDC" inputMode="decimal" placeholder="0.0" value={amount} disabled={busy || !!pending} onChange={(e) => { const v = e.target.value.replace(",", "."); if (/^\d*\.?\d{0,6}$/.test(v)) setAmount(v); }}
          style={{ width: "100%", boxSizing: "border-box", height: 46, padding: "0 70px 0 14px", borderRadius: 12, border: `1px solid ${LINE}`, fontSize: 14, color: INK, background: "rgba(255,255,255,0.85)" }} />
        <button type="button" disabled={busy || !!pending || have === 0n} onClick={() => { const all = floor2(have); setMax(all || null); setAmount(all); }}
          style={{ position: "absolute", right: 8, top: 9, height: 28, padding: "0 10px", borderRadius: 8, border: "none", background: "rgba(61,90,241,0.10)", color: BLUE, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>MAX</button>
      </div>

      {amt > 0n && !quoteErr && !pending && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 12, borderRadius: 12, background: "#F5F7FF" }}>
          {row("Goes into", vaultName)}
          {row("Circle fee, on top", quote ? `${feeText(quote.fee)} USDC` : quoting ? "…" : "—")}
          {row("Arrives in", "under a minute")}
          {row("You sign", "once, no network fee", true)}
        </div>
      )}
      {quoteErr && !pending && <p style={{ margin: 0, fontSize: 12.5, color: "#B91C1C" }}>{quoteErr}</p>}
      {short && !pending && quote && <p style={{ margin: 0, fontSize: 12.5, color: "#B91C1C" }}>Not enough on {src.name}. Leave up to {feeText(quote.maxFee)} USDC for Circle's fee.</p>}
      {msg && <div style={{ padding: "10px 12px", borderRadius: 10, fontSize: 13, lineHeight: 1.5, background: step === "failed" ? "#FDECEC" : "#EEF1FE", color: step === "failed" ? "#B91C1C" : BLUE }}>{msg}</div>}

      {step === "failed" && pending
        ? <button type="button" onClick={() => void track(pending, false)} style={primary(true)}>Check again</button>
        : <button type="button" onClick={() => before(go)} disabled={!canGo} style={primary(canGo)}>{step === "delivering" ? "On its way..." : step === "working" ? "Waiting for your signature..." : !amount ? "Enter an amount" : `Deposit ${amount} USDC from Gateway`}</button>}
      {quote && !pending && <p style={{ margin: 0, fontSize: 12, color: MUTED, lineHeight: 1.5 }}>What you sign limits Circle's fee to {feeText(quote.maxFee)} USDC at most.</p>}
    </div>
  );
}
