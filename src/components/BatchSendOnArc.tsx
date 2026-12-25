import { useState, useEffect, useRef } from "react";
import { useTxFeature } from "../txTracking";
import { createPublicClient, http, erc20Abi, formatUnits } from "viem";
import type { EIP1193Provider } from "viem";
import { Check, AlertTriangle, Upload } from "lucide-react";
import { arcMainnet } from "../chains";
import { TokenIcon } from "./TokenIcon";
import { noteArcTx, shortAmount } from "../activity";
import { friendlyTxError, TxOutcomeUnknown, useUnconfirmedTx, UnconfirmedTxNotice } from "./UnconfirmedTx";
import { MAX_RECIPIENTS, MULTISEND, TOKENS, parse, parseAmount, parseEqual, hasAmounts, runBatch, type Row, type Tok } from "./batchPayment";

// Batch payment on Arc Mainnet: send USDC, EURC or cirBTC to up to 200 addresses in one transaction.
// Uses FlowFiMultiSend (contracts/mainnet/FlowFiMultiSend.sol): tokens move straight from the user's wallet
// to each recipient, the contract never holds funds, has no owner and charges no fee. The user approves
// exactly the batch total, so no allowance is left behind.

const USDC_GAS_BUFFER = 0.05; // USDC also pays gas on Arc; a large batch costs more gas than a single transfer
const LINE = "#E7E4DD";
const MUTED = "#6B7280";
const INK = "#111827";
const BLUE = "#3D5AF1";

const pc = createPublicClient({ chain: arcMainnet, transport: http() });

type Step = "idle" | "confirm" | "approving" | "sending" | "done" | "error";

export default function BatchSendOnArc({ address, provider }: { address: string; provider?: EIP1193Provider }) {
  useTxFeature("batch-send");
  const [token, setToken] = useState<Tok>(TOKENS[0]);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<"equal" | "custom">("equal");
  const [each, setEach] = useState("");
  const [balance, setBalance] = useState<bigint | undefined>(undefined);
  const [step, setStep] = useState<Step>("idle");
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const unconfirmed = useUnconfirmedTx(address ? `batch-${address}` : null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setBalance(undefined);
    pc.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [address as `0x${string}`] })
      .then((v) => { if (!cancelled) setBalance(v); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [token, address, refresh]);

  const eachRaw = parseAmount(each, token.decimals);
  const pairsInEqual = mode === "equal" && hasAmounts(text);
  const rows = pairsInEqual ? [] : mode === "equal" ? parseEqual(text, eachRaw, address) : parse(text, token, address);
  const good = rows.filter((r) => !r.error && r.amount !== undefined) as Required<Pick<Row, "line" | "address" | "amount">>[];
  const bad = rows.filter((r) => r.error);
  const validCount = rows.length - bad.length;
  const total = good.reduce((s, r) => s + r.amount, 0n);
  const dupeSet = new Set<string>(); const seenSet = new Set<string>();
  good.forEach((r) => { const k = r.address.toLowerCase(); if (seenSet.has(k)) dupeSet.add(k); seenSet.add(k); });
  const dupes = dupeSet.size;

  const fmt = (v: bigint) => Number(formatUnits(v, token.decimals)).toLocaleString("en-US", { maximumFractionDigits: Math.min(token.decimals, 6) });
  const tooMany = good.length > MAX_RECIPIENTS;
  const tooMuch = balance !== undefined && total > balance;
  const gasLow = token.symbol === "USDC" && balance !== undefined && !tooMuch && good.length > 0 && Number(formatUnits(balance - total, 6)) < USDC_GAS_BUFFER;

  let problem: string | null = null;
  if (mode === "equal" && rows.length > 0 && (eachRaw === null || eachRaw <= 0n)) problem = "Enter the amount each person gets.";
  else if (bad.length) problem = `Fix ${bad.length} ${mode === "equal" ? "address" : "line"}${bad.length > 1 ? (mode === "equal" ? "es" : "s") : ""} below before sending.`;
  else if (tooMany) problem = `Up to ${MAX_RECIPIENTS} recipients per batch. You have ${good.length}.`;
  else if (tooMuch) problem = `Not enough ${token.symbol}. You need ${fmt(total)}, you have ${fmt(balance!)}.`;
  const ready = good.length > 0 && !bad.length && !tooMany && !tooMuch && !unconfirmed.hash;
  const busy = step === "approving" || step === "sending";

  function downloadSample() {
    const sample = "0x1111111111111111111111111111111111111111, 25\n0x2222222222222222222222222222222222222222, 10.5\n0x3333333333333333333333333333333333333333, 3\n";
    const url = URL.createObjectURL(new Blob([sample], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url; a.download = "flowfi-batch-sample.csv"; a.click();
    URL.revokeObjectURL(url);
  }

  function onFile(f: File | undefined) {
    if (!f) return;
    f.text().then((t) => { setText(t.trim()); if (hasAmounts(t)) setMode("custom"); setStep("idle"); }).catch(() => setError("Could not read that file."));
  }

  async function send() {
    if (!provider || !ready) return;
    setError(null); setTxHash(null);
    try {
      await runBatch({ provider, me: address as `0x${string}`, token, rows: good, onStep: setStep, onSent: (h) => {
        setTxHash(h);
        noteArcTx(address, h, { kind: "send", title: `Send ${shortAmount(formatUnits(total, token.decimals))} ${token.symbol} to ${good.length} wallet${good.length === 1 ? "" : "s"}`, symbol: token.symbol, open: { tab: "home" } });
      } });
      setStep("done");
      setRefresh((n) => n + 1);
    } catch (e: unknown) {
      if (e instanceof TxOutcomeUnknown) { unconfirmed.set(e.hash); setStep("idle"); return; }
      const raw = `${(e as { shortMessage?: string; message?: string })?.shortMessage ?? ""} ${(e as { message?: string })?.message ?? ""}`;
      const msg = friendlyTxError(e, "Something went wrong.");
      setError(/blacklist|blocked/i.test(raw) ? "One of the recipients can't receive this token. Remove it and try again. Nothing was sent." : msg);
      setStep("error");
    }
  }

  function onUnconfirmedResolved(status: string) {
    unconfirmed.set(null);
    setRefresh((n) => n + 1);
    if (status === "reverted") { setError("The batch reverted onchain. Nothing was sent."); setStep("error"); }
    else if (good.length > 0) setStep("done");
    else reset();
  }

  function reset() { setStep("idle"); setText(""); setEach(""); setTxHash(null); setError(null); }

  const card: React.CSSProperties = { maxWidth: 480, margin: "0 auto", background: "#fff", border: `1px solid ${LINE}`, borderRadius: 28, padding: "1.25rem", boxShadow: "0 24px 60px -16px rgba(61,90,241,0.18)" };
  const box: React.CSSProperties = { background: "#F7F8FF", border: `1px solid ${LINE}`, borderRadius: 18, padding: "0.85rem 1rem" };

  if (step === "done") {
    return (
      <div style={{ ...card, textAlign: "center", padding: "2rem 1.25rem" }}>
        <div style={{ width: 52, height: 52, borderRadius: "50%", background: "#DCFCE7", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 12px" }}><Check size={26} color="#16A34A" /></div>
        <div style={{ fontSize: 18, fontWeight: 800, color: INK }}>Batch sent</div>
        <div style={{ fontSize: 13.5, color: MUTED, margin: "6px 0 16px" }}>{fmt(total)} {token.symbol} to {good.length} recipient{good.length > 1 ? "s" : ""} in one transaction</div>
        {txHash && <a href={`https://arc.etherscan.io/tx/${txHash}`} target="_blank" rel="noreferrer" style={{ fontSize: 13, color: BLUE, fontWeight: 700 }}>View on ArcScan ↗</a>}
        <button onClick={reset} style={{ display: "block", width: "100%", marginTop: 18, padding: "0.85rem", borderRadius: 16, border: "none", background: BLUE, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>New batch</button>
      </div>
    );
  }

  return (
    <div style={card}>
      <style>{`.ff-batch-in, .ff-batch-in:focus { outline: none !important; box-shadow: none !important; border: none !important; background: transparent !important; }`}</style>
      <div style={{ fontSize: 16, fontWeight: 800, color: INK, marginBottom: 2 }}>Batch payment</div>
      <div style={{ fontSize: 12.5, color: MUTED, marginBottom: 14 }}>Pay up to {MAX_RECIPIENTS} people in one transaction. Great for payroll, rewards and giveaway winners.</div>

      {/* Token */}
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        {TOKENS.map((t) => (
          <button key={t.symbol} onClick={() => { setToken(t); setStep("idle"); }} disabled={busy}
            style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: "0.6rem", borderRadius: 14, cursor: "pointer", fontWeight: 800, fontSize: 13.5,
              border: `1px solid ${token.symbol === t.symbol ? BLUE : LINE}`, background: token.symbol === t.symbol ? "#EEF1FE" : "#fff", color: INK }}>
            <TokenIcon symbol={t.symbol} size={18} /> {t.symbol}
          </button>
        ))}
      </div>

      {/* Mode */}
      <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        {(["equal", "custom"] as const).map((m) => (
          <button key={m} onClick={() => { setMode(m); setStep("idle"); }} disabled={busy}
            style={{ flex: 1, padding: "0.5rem", borderRadius: 12, cursor: "pointer", fontWeight: 700, fontSize: 12.5,
              border: `1px solid ${mode === m ? BLUE : LINE}`, background: mode === m ? "#EEF1FE" : "#fff", color: INK }}>
            {m === "equal" ? "Same amount for everyone" : "Custom amounts"}
          </button>
        ))}
      </div>

      {mode === "equal" && (
        <div style={{ ...box, marginBottom: 10 }}>
          <div style={{ fontSize: 11.5, color: MUTED, fontWeight: 700, marginBottom: 6 }}>Amount per person ({token.symbol})</div>
          <input className="ff-batch-in" value={each} inputMode="decimal" disabled={busy} placeholder="0.00"
            onChange={(e) => { setEach(e.target.value.replace(",", ".").replace(/[^0-9.]/g, "")); if (step === "confirm" || step === "error") setStep("idle"); }}
            style={{ width: "100%", fontSize: 22, fontWeight: 800, color: INK }} />
        </div>
      )}

      {/* Recipients */}
      <div style={{ ...box, marginBottom: 10 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11.5, color: MUTED, fontWeight: 700, marginBottom: 6 }}>
          <span>{mode === "equal" ? "Wallet addresses" : "Recipients (address, amount)"}</span>
          {mode === "custom" && <button onClick={() => fileRef.current?.click()} disabled={busy} style={{ display: "flex", alignItems: "center", gap: 4, background: "transparent", border: "none", color: BLUE, fontWeight: 700, fontSize: 11.5, cursor: "pointer", padding: 0 }}>
            <Upload size={13} /> Upload CSV
          </button>}
          <input ref={fileRef} type="file" accept=".csv,.txt,text/csv,text/plain" style={{ display: "none" }} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
        </div>
        <textarea className="ff-batch-in" value={text} onChange={(e) => { setText(e.target.value); if (hasAmounts(e.target.value)) setMode("custom"); if (step === "confirm" || step === "error") setStep("idle"); }} disabled={busy} spellCheck={false} rows={6}
          placeholder={mode === "equal" ? "Paste wallet addresses, one per line or separated by commas" : "0x1234…abcd, 25\n0x5678…ef01, 10.5\n0x9abc…2345, 3"}
          style={{ width: "100%", resize: "vertical", fontSize: 13, lineHeight: 1.6, color: INK, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" }} />
        {mode === "custom" && (
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, marginTop: 6, fontSize: 11, color: MUTED }}>
            <span>CSV format: address, amount (one per line)</span>
            <button onClick={downloadSample} disabled={busy} style={{ background: "transparent", border: "none", color: BLUE, fontWeight: 700, fontSize: 11, cursor: "pointer", padding: 0, whiteSpace: "nowrap" }}>Download sample</button>
          </div>
        )}
      </div>

      {/* Summary */}
      {rows.length > 0 && (
        <div style={{ ...box, background: "#fff", marginBottom: 10, fontSize: 13, color: INK }}>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}><span style={{ color: MUTED }}>Recipients</span><b>{validCount}{bad.length ? ` (+${bad.length} with errors)` : ""}</b></div>
          <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}><span style={{ color: MUTED }}>Total</span><b>{fmt(total)} {token.symbol}</b></div>
          <div style={{ display: "flex", justifyContent: "space-between" }}><span style={{ color: MUTED }}>Your balance</span><b>{balance === undefined ? "…" : `${fmt(balance)} ${token.symbol}`}</b></div>
          {bad.length > 0 && (
            <div style={{ marginTop: 8, borderTop: `1px solid ${LINE}`, paddingTop: 8, maxHeight: 110, overflowY: "auto" }}>
              {bad.slice(0, 20).map((r) => <div key={r.line} style={{ fontSize: 12, color: "#B91C1C" }}>{mode === "equal" ? r.error : `Line ${r.line}: ${r.error}`}</div>)}
              {bad.length > 20 && <div style={{ fontSize: 12, color: "#B91C1C" }}>…and {bad.length - 20} more</div>}
            </div>
          )}
        </div>
      )}

      {pairsInEqual && (
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, background: "#EEF1FE", border: `1px solid ${BLUE}`, color: INK, borderRadius: 12, padding: "0.6rem 0.8rem", fontSize: 12.5, lineHeight: 1.45, marginBottom: 12 }}>
          <span>This list includes an amount for each address.</span>
          <button onClick={() => { setMode("custom"); setStep("idle"); }} style={{ background: "transparent", border: "none", color: BLUE, fontWeight: 800, fontSize: 12.5, cursor: "pointer", padding: 0, whiteSpace: "nowrap" }}>Use Custom amounts</button>
        </div>
      )}
      {problem && <Notice tone="error">{problem}</Notice>}
      {!problem && dupes > 0 && <Notice tone="warn">{dupes} address{dupes > 1 ? "es appear" : " appears"} more than once. Each line will be paid separately.</Notice>}
      {!problem && gasLow && <Notice tone="warn">USDC also pays gas on Arc. Keep a little USDC after the batch so the transaction can go through.</Notice>}

      {step === "confirm" && (
        <div style={{ border: `1px solid ${BLUE}`, background: "#EEF1FE", borderRadius: 16, padding: "0.85rem 1rem", marginBottom: 12, fontSize: 13.5, color: INK, lineHeight: 1.5 }}>
          <b>{fmt(total)} {token.symbol}</b> will be sent to <b>{good.length}</b> recipient{good.length > 1 ? "s" : ""}.
          <div style={{ fontSize: 12, color: MUTED, marginTop: 6 }}>Your wallet will ask for two confirmations: first to approve exactly {fmt(total)} {token.symbol}, then to send the batch. Transfers can't be reversed. Check the list before you confirm.</div>
        </div>
      )}

      {step === "error" && error && <Notice tone="error">{error}</Notice>}
      {unconfirmed.hash && <div style={{ marginBottom: 10 }}><UnconfirmedTxNotice client={pc} hash={unconfirmed.hash} explorer="https://arc.etherscan.io" onResolved={onUnconfirmedResolved} onDismiss={() => unconfirmed.set(null)} /></div>}

      {step === "confirm" ? (
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setStep("idle")} style={{ flex: 1, padding: "0.85rem", borderRadius: 16, border: `1px solid ${LINE}`, background: "#fff", color: INK, fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Back</button>
          <button onClick={send} disabled={!ready || !provider} style={{ flex: 2, padding: "0.85rem", borderRadius: 16, border: "none", background: BLUE, color: "#fff", fontWeight: 800, fontSize: 14, cursor: "pointer" }}>Confirm & send</button>
        </div>
      ) : (
        <button onClick={() => { setError(null); setStep("confirm"); }} disabled={!ready || busy || !provider}
          style={{ width: "100%", padding: "0.85rem", borderRadius: 16, border: "none", background: ready && !busy ? BLUE : "#C7CEF9", color: "#fff", fontWeight: 800, fontSize: 14, cursor: ready && !busy ? "pointer" : "not-allowed" }}>
          {step === "approving" ? "Step 1 of 2: approving…" : step === "sending" ? "Step 2 of 2: sending…" : "Review"}
        </button>
      )}
      {step === "sending" && txHash && (
        <div style={{ textAlign: "center", marginTop: 10 }}><a href={`https://arc.etherscan.io/tx/${txHash}`} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, color: BLUE, fontWeight: 700 }}>View on ArcScan ↗</a></div>
      )}
      <div style={{ fontSize: 11, color: MUTED, marginTop: 10, textAlign: "center" }}>
        Sent from your own wallet. FlowFi never holds your funds and charges no fee.{" "}
        <a href={`https://explorer.arc.io/address/${MULTISEND}`} target="_blank" rel="noreferrer" style={{ color: BLUE, whiteSpace: "nowrap" }}>Contract ↗</a>
      </div>
    </div>
  );
}

function Notice({ tone, children }: { tone: "error" | "warn"; children: React.ReactNode }) {
  const c = tone === "error" ? { bg: "#FEF2F2", bd: "#FECACA", fg: "#B91C1C" } : { bg: "#FFFBEB", bd: "#FDE68A", fg: "#92400E" };
  return (
    <div style={{ display: "flex", gap: 8, alignItems: "flex-start", background: c.bg, border: `1px solid ${c.bd}`, color: c.fg, borderRadius: 12, padding: "0.6rem 0.8rem", fontSize: 12.5, lineHeight: 1.45, marginBottom: 12 }}>
      <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
      <span>{children}</span>
    </div>
  );
}
