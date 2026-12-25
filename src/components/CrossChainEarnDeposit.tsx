import { useEffect, useRef, useState } from "react";
import { formatUnits, type EIP1193Provider } from "viem";
import { ExternalLink } from "lucide-react";
import { SOURCE_CHAINS } from "./cctpSourceChains";
import { shortAmount } from "../activity";
import { linksOf, type Chat } from "./copilotDeal";
import { useMoveNews, type OnMove } from "./flowmap/watchSends";
import { intoVault } from "../crossChainEarn";
import { feeText, trimAmount as trim, usdc6 as fmt6, usePostMint, type Sent } from "./usePostMint";

// Earn from another chain: one signature there, and the USDC goes straight into a vault on Arc (crossChainEarn.ts).

const BLUE = "#3D5AF1";
const INK = "#16151C";
const MUTED = "#5E5B6B";
const LINE = "#DCE2F7";
type Pending = Sent & { vault: string; vaultName: string };

// `prefill` and `onMove`: see NativeCctpBridge.tsx.
export default function CrossChainEarnDeposit({ owner, provider, vault, vaultName, onDone, prefill, onMove, before = (go) => go(), chat: Card }: {
  owner: `0x${string}`; provider: EIP1193Provider; vault: `0x${string}`; vaultName: string; onDone: () => void; prefill?: { chain: string; amount: string }; onMove?: OnMove;
  /** Morpho's notice, shown once before the first deposit. */
  before?: (go: () => void) => void; chat?: Chat;
}) {
  const [srcKey, setSrcKey] = useState(prefill?.chain ?? "base");
  const [amount, setAmount] = useState(prefill?.amount ?? "");
  const {
    src, amt, balance, quote, quoting, quoteErr, step, setStep, msg, setMsg, burnTx, arcTx, relay, pending, busy, short, canGo, go, track, finishOnArc, startOver,
  } = usePostMint<Pending>({
    owner, provider, srcKey, setSrcKey, amount, setAmount, onDone,
    kind: {
      store: "flowfi-xearn", action: intoVault(owner, vault),
      refused: "This vault isn't taking this deposit right now.", instead: "Try a smaller amount or another vault.",
      record: (p) => ({ ...p, vault, vaultName }),
      line: (p) => ({ kind: "earn", title: `${shortAmount(p.amount)} USDC`, symbol: "USDC", to: p.vaultName, open: { tab: "morphomainnet", part: p.vault } }),
      delivering: "Circle is delivering your USDC to Arc and depositing it...",
    },
  });
  useMoveNews(onMove, step);

  // Circle's fee comes on top. An amount filled in from outside (the whole balance) is lowered once so that it fits.
  const filled = useRef(prefill?.amount ?? null);
  useEffect(() => {
    if (!quote || balance === null || filled.current === null || amount !== filled.current) return;
    if (amt + quote.fee > balance && balance > quote.fee) { filled.current = null; setAmount(trim(formatUnits(balance - quote.fee, 6))); }
  }, [quote, balance, amount, amt]);

  const row = (k: string, v: string, strong = false) => (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
      <span style={{ color: MUTED }}>{k}</span><span style={{ color: INK, fontWeight: strong ? 700 : 600 }}>{v}</span>
    </div>
  );
  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: BLUE, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4, textDecoration: "none", fontSize: 13 }}>{text}<ExternalLink size={13} /></a>
  );
  const input = { width: "100%", boxSizing: "border-box" as const, height: 46, padding: "0 14px", borderRadius: 12, border: `1px solid ${LINE}`, fontSize: 14, color: INK, background: "rgba(255,255,255,0.85)" };
  const primary = (on: boolean) => ({ width: "100%", height: 48, borderRadius: 12, border: "none", background: on ? BLUE : "#EEEDF5", color: on ? "#FFFFFF" : "#8A8798", fontSize: 15, fontWeight: 600, cursor: on ? "pointer" : "not-allowed" });
  const srcExplorer = src.chain.blockExplorers?.default.url;

  if (Card) {
    const lost = step === "failed" && !pending && !relay && !amount; // the wallet didn't say whether it was sent
    return <Card deal={{
      stage: step === "done" ? "done" : step === "working" ? "wallet" : step === "delivering" ? "sent" : lost ? "unsure" : step === "failed" ? "failed" : canGo ? "ready" : quoteErr || short || (quote && balance === null) ? "no" : "reading",
      pay: amount, get: amount, facts: quote ? [`Circle's fee ${feeText(quote.fee)} USDC, on top`, src.fastTransfer ? "Under a minute" : "About 15–20 minutes"] : [],
      say: quoteErr ?? (short ? `You need a little more USDC on ${src.name}: Circle's fee comes on top.` : quote && balance === null ? `Couldn't read your balance on ${src.name}. Try again in a moment.` : null),
      note: step === "idle" || step === "done" ? null : msg,
      links: linksOf([`View on ${src.name}`, burnTx && srcExplorer && `${srcExplorer}/tx/${burnTx}`], ["Arrival on Arc", arcTx && `https://arc.etherscan.io/tx/${arcTx}`]),
      go: step === "failed" ? (relay ? () => void finishOnArc() : pending ? () => void track(pending) : () => { setStep("idle"); setMsg(null); }) : () => void go(),
      label: step === "failed" ? (relay ? "Finish on Arc" : pending ? "Check again" : "Try again") : undefined,
    }} />;
  }

  if (step === "done") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ padding: "12px 14px", borderRadius: 12, fontSize: 13.5, lineHeight: 1.5, background: "#E8F7EF", color: "#0B7A53" }}>
          Deposited {amount} USDC from {src.name} into {vaultName}.
        </div>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
          {burnTx && srcExplorer && link(`${srcExplorer}/tx/${burnTx}`, `${src.name} tx`)}
          {arcTx && link(`https://arc.etherscan.io/tx/${arcTx}`, "Arc tx")}
        </div>
        <button type="button" onClick={startOver} style={primary(true)}>New deposit</button>
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <label style={{ fontSize: 12, fontWeight: 600, color: MUTED }}>From network</label>
      <select value={srcKey} disabled={busy || !!pending} onChange={(e) => { setSrcKey(e.target.value); setStep("idle"); setMsg(null); }} style={{ ...input, cursor: "pointer" }}>
        {SOURCE_CHAINS.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
      </select>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <label style={{ fontSize: 12, fontWeight: 600, color: MUTED }}>Amount (USDC)</label>
        <span style={{ fontSize: 12, color: MUTED }}>
          {balance === null ? "Balance: —" : <>Balance: {fmt6(balance)}{quote && balance > quote.fee && <button type="button" disabled={busy} onClick={() => setAmount(trim(formatUnits(balance - quote.fee, 6)))} style={{ marginLeft: 6, border: "none", background: "none", color: BLUE, fontWeight: 700, cursor: "pointer", padding: 0 }}>MAX</button>}</>}
        </span>
      </div>
      <input inputMode="decimal" placeholder="0.0" value={amount} disabled={busy || !!pending} onChange={(e) => { if (/^\d*\.?\d{0,6}$/.test(e.target.value)) setAmount(e.target.value); }} style={input} />

      {amt > 0n && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: 12, borderRadius: 12, background: "#F5F7FF" }}>
          {row("Goes into", vaultName)}
          {row("Circle fee", quote ? `${feeText(quote.fee)} USDC` : quoting ? "…" : "—")}
          {row("Arrives in", src.fastTransfer ? "under a minute" : "about 15–20 minutes")}
          {row("You sign", `once, on ${src.name}`, true)}
        </div>
      )}
      {quoteErr && <p style={{ margin: 0, fontSize: 12.5, color: "#B91C1C" }}>{quoteErr}</p>}
      {short && <p style={{ margin: 0, fontSize: 12.5, color: "#B91C1C" }}>Not enough USDC on {src.name}.</p>}
      {msg && <div style={{ padding: "10px 12px", borderRadius: 10, fontSize: 13, lineHeight: 1.5, background: step === "failed" ? "#FDECEC" : "#EEF1FE", color: step === "failed" ? "#B91C1C" : BLUE }}>{msg}</div>}
      {burnTx && srcExplorer && step !== "idle" && link(`${srcExplorer}/tx/${burnTx}`, `View on ${src.name}`)}

      {step === "failed" && relay ? (
        <button type="button" onClick={finishOnArc} style={primary(true)}>Finish on Arc</button>
      ) : step === "failed" && pending ? (
        <button type="button" onClick={() => track(pending)} style={primary(true)}>Check again</button>
      ) : (
        <button type="button" disabled={!canGo} onClick={() => before(go)} style={primary(canGo)}>
          {busy ? "Working..." : `Deposit from ${src.name}`}
        </button>
      )}
      <p style={{ margin: 0, fontSize: 11.5, color: MUTED, textAlign: "center", lineHeight: 1.5 }}>
        Sent with Circle CCTP. Your USDC goes into the vault on Arc in the same transaction it arrives, and the vault shares go to your wallet.
      </p>
    </div>
  );
}

