import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { formatUnits, type EIP1193Provider } from "viem";
import { ExternalLink } from "lucide-react";
import { shortAmount } from "../activity";
import { intoGateway } from "../crossChainEarn";
import { feeText, usePostMint, type Sent } from "./usePostMint";

// USDC from another chain into the user's Gateway balance in under a minute: burned there, and on Arc Circle mints it and
// deposits it with depositFor in the same transaction (crossChainEarn.ts). The balance opens on Arc, so this runs only when
// the user picks Arc: a deposit normally stays on its own chain, and waits about 20 minutes until that chain is final.

export const FAST_STORE = "flowfi-xgateway";
/** The chains of GatewayMainnet.tsx that Circle's Unified Balance Kit allows this from. Avalanche is final in seconds anyway. */
export const FAST_FROM = ["base", "ethereum", "arbitrum", "worldchain"];

const BLUE = "#3D5AF1", INK = "#16151C", MUTED = "#5E5B6B";
type Field = (value: string, set: (v: string) => void, disabled: boolean, onMax: () => void) => ReactNode;

export default function FastGatewayDeposit({ owner, provider, chain, setChain, gas, field, button, onState, onDone, onStay }: {
  owner: `0x${string}`; provider: EIP1193Provider; chain: string; setChain: (k: string) => void; gas: string;
  field: Field; button: (on: boolean) => CSSProperties;
  /** `working`: the wallet is being asked. `arriving`: on its way to the balance on Arc. */
  onState: (s: { working: boolean; arriving: number }) => void;
  onDone: () => void;
  /** Keep the balance on the chain itself instead. */
  onStay: () => void;
}) {
  const [amount, setAmount] = useState("");
  const m = usePostMint<Sent>({
    owner, provider, srcKey: chain, setSrcKey: setChain, amount, setAmount, onDone,
    kind: {
      store: FAST_STORE, action: intoGateway(owner),
      refused: "Gateway isn't taking this deposit right now.", instead: "Please try again in a few minutes.",
      record: (p) => p,
      line: (p) => ({ kind: "gateway-in", title: `${shortAmount(p.amount)} USDC`, symbol: "USDC", to: "your Gateway balance", open: { tab: "gatewaymainnet" } }),
      delivering: "Circle is delivering your USDC into your Gateway balance on Arc...",
    },
  });
  const { src, amt, balance, quote, step, pending } = m;

  const working = step === "working", arriving = step === "delivering" ? Number(pending?.amount ?? 0) : 0;
  useEffect(() => { onState({ working, arriving }); }, [working, arriving]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onState({ working: false, arriving: 0 }), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Circle's fee comes on top. MAX asks for a quote on the whole balance, then leaves room for the fee and a little more,
  // because the fee moves between two quotes.
  const [max, setMax] = useState<string | null>(null);
  const floor2 = (v: bigint) => (v < 10_000n ? "" : formatUnits(v - (v % 10_000n), 6));
  const fillMax = () => { const all = floor2(balance ?? 0n); setMax(all || null); setAmount(all); };
  useEffect(() => {
    if (!quote || balance === null || max === null || amount !== max) return;
    setMax(null);
    const room = balance - (quote.fee * 5n) / 4n;
    if (amt > room) setAmount(floor2(room > 0n ? room : 0n));
  }, [quote, balance, amount, amt, max]);

  const row = (k: string, v: string) => (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 13 }}>
      <span style={{ color: MUTED }}>{k}</span><span style={{ color: INK, fontWeight: 600, textAlign: "right" }}>{v}</span>
    </div>
  );
  const box = (kind: "ok" | "bad" | "info", text: string) => (
    <div style={{ padding: "10px 12px", borderRadius: 10, fontSize: 13, lineHeight: 1.5, background: kind === "ok" ? "#E7F7EF" : kind === "bad" ? "#FDECEC" : "rgba(61,90,241,0.08)", color: kind === "ok" ? "#0B7A53" : kind === "bad" ? "#B91C1C" : INK }}>{text}</div>
  );
  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noopener noreferrer" style={{ color: BLUE, fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 4, textDecoration: "none", fontSize: 13 }}>{text}<ExternalLink size={13} /></a>
  );
  const explorer = src.chain.blockExplorers?.default.url.replace(/\/+$/, "");
  const links = (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
      {m.burnTx && explorer && step !== "idle" && link(`${explorer}/tx/${m.burnTx}`, `View on ${src.name}`)}
      {m.arcTx && link(`https://arc.etherscan.io/tx/${m.arcTx}`, "View on Arc")}
    </div>
  );

  if (step === "done") return (
    <>
      {box("ok", `${shortAmount(amount)} USDC from ${src.name} is now in your Gateway balance on Arc.`)}
      {links}
      <button type="button" onClick={m.startOver} style={button(true)}>New deposit</button>
    </>
  );

  return (
    <>
      {field(amount, setAmount, m.busy || !!pending, fillMax)}
      {pending || m.quoteErr ? null : amt > 0n ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, padding: "12px 14px", borderRadius: 12, background: "rgba(61,90,241,0.07)" }}>
          {row("Added to your balance", `${shortAmount(amount)} USDC on Arc`)}
          {row("Circle fee, on top", quote ? `${feeText(quote.fee)} USDC` : m.quoting ? "…" : "—")}
          {row("Arrives in", "under a minute")}
        </div>
      ) : (
        <div style={{ padding: "12px 14px", borderRadius: 12, background: "rgba(61,90,241,0.07)", fontSize: 12.5, color: MUTED, lineHeight: 1.5 }}>
          Your USDC from {src.name} is added to your Gateway balance <strong style={{ color: INK }}>on Arc</strong> in under a minute. From there you can spend it on any of these chains.
        </div>
      )}
      {m.short && box("bad", `Not enough USDC on ${src.name}. Circle's fee is paid on top of the amount.`)}
      {m.quoteErr && !pending && (
        <div style={{ padding: "12px 14px", borderRadius: 12, background: "#FFF4E0", color: "#6A4308", fontSize: 12.5, lineHeight: 1.5 }}>
          {m.quoteErr}{" "}
          <button type="button" onClick={onStay} style={{ border: "none", background: "none", padding: 0, color: BLUE, fontWeight: 700, fontSize: 12.5, cursor: "pointer", textDecoration: "underline" }}>
            Keep it on {src.name} instead (about 20 min)
          </button>
        </div>
      )}
      {m.msg && box(step === "failed" ? "bad" : "info", m.msg)}
      {links}
      {step === "failed" && m.relay ? <button type="button" onClick={m.finishOnArc} style={button(true)}>Finish on Arc</button>
        : step === "failed" && pending ? <button type="button" onClick={() => m.track(pending)} style={button(true)}>Check again</button>
        : <button type="button" onClick={m.go} disabled={!m.canGo} style={button(m.canGo)}>{step === "delivering" ? "On its way..." : working ? "Depositing..." : !amount ? "Enter an amount" : `Deposit ${amount} USDC`}</button>}
      <p style={{ margin: 0, fontSize: 12, color: MUTED, lineHeight: 1.5 }}>
        Sent with Circle CCTP. Needs a little {gas} on {src.name} for the network fee. You can leave this page once it's sent: the bell follows it.
      </p>
    </>
  );
}
