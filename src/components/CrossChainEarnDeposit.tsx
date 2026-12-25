import { useEffect, useRef, useState } from "react";
import { createPublicClient, createWalletClient, custom, http, erc20Abi, formatUnits, parseUnits, pad, type EIP1193Provider, type Hex } from "viem";
import { ExternalLink } from "lucide-react";
import { arcMainnet } from "../chains";
import { SOURCE_CHAINS, type SourceChain } from "./cctpSourceChains";
import { friendlyTxError, isUserRejection } from "./UnconfirmedTx";
import { minedTx, TxReplaced } from "../pendingTransfer";
import { arriveActivity, dropActivity, noteActivity, renameActivity, shortAmount, useArrived } from "../activity";
import { useMoveNews, type OnMove } from "./flowmap/watchSends";
import {
  ARC_DOMAIN, GENERIC_EXECUTOR, TOKEN_MESSENGER_WITH_FEES, TMWF_ABI, EXECUTOR_ABI,
  buildEarnHook, vaultAccepts, fetchEarnQuote, checkQuoteOnchain, quoteFresh, forwardStatus, depositConfirmed, ranDeposit, messageUsed,
  type EarnQuote,
} from "../crossChainEarn";

const BLUE = "#3D5AF1";
const INK = "#16151C";
const MUTED = "#5E5B6B";
const LINE = "#DCE2F7";
const arc = createPublicClient({ chain: arcMainnet, transport: http() });
const pendingKey = (a: string) => `flowfi-xearn-${a.toLowerCase()}`;
const hasPending = (a: string) => { try { return localStorage.getItem(pendingKey(a)) !== null; } catch { return false; } };
type Pending = { src: string; burnTx: Hex; amount: string; vault: string; vaultName: string };
const readPending = (a: string): Pending | null => { try { return JSON.parse(localStorage.getItem(pendingKey(a)) ?? "null"); } catch { return null; } };
type Step = "idle" | "working" | "delivering" | "done" | "failed";

const trim = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
const fmt6 = (v: bigint) => trim(formatUnits(v, 6));

async function switchTo(provider: EIP1193Provider, c: SourceChain["chain"] | typeof arcMainnet) {
  const want = `0x${c.id.toString(16)}`;
  // arcMainnet's own RPC is FlowFi's relative proxy path, which a wallet can't use.
  const add = c.id === arcMainnet.id
    ? { chainId: want, chainName: "Arc", nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.arc.io"], blockExplorerUrls: ["https://arc.etherscan.io"] }
    : { chainId: want, chainName: c.name, nativeCurrency: c.nativeCurrency, rpcUrls: [c.rpcUrls.default.http[0]], blockExplorerUrls: c.blockExplorers ? [c.blockExplorers.default.url] : [] };
  const cur = (await provider.request({ method: "eth_chainId" })) as string;
  if (cur.toLowerCase() === want.toLowerCase()) return;
  try {
    await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: want }] });
  } catch (e: unknown) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await provider.request({ method: "wallet_addEthereumChain", params: [add] });
  }
}

// `prefill` and `onMove`: see NativeCctpBridge.tsx.
export default function CrossChainEarnDeposit({ owner, provider, vault, vaultName, onDone, prefill, onMove }: {
  owner: `0x${string}`; provider: EIP1193Provider; vault: `0x${string}`; vaultName: string; onDone: () => void; prefill?: { chain: string; amount: string }; onMove?: OnMove;
}) {
  const [srcKey, setSrcKey] = useState(prefill?.chain ?? "base");
  const [amount, setAmount] = useState(prefill?.amount ?? "");
  const [balance, setBalance] = useState<bigint | null>(null);
  const [quote, setQuote] = useState<EarnQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("idle");
  useMoveNews(onMove, step);
  const [msg, setMsg] = useState<string | null>(null);
  const [burnTx, setBurnTx] = useState<Hex | null>(null);
  const [arcTx, setArcTx] = useState<Hex | null>(null);
  const [relay, setRelay] = useState<{ message: Hex; attestation: Hex } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const alive = useRef(true);
  const tracking = useRef<string | null>(null);
  // Set back to true on (re)mount: React's dev StrictMode unmounts and remounts once, which would otherwise
  // leave this false and stop the delivery polling right away.
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const src = SOURCE_CHAINS.find((c) => c.key === srcKey) ?? SOURCE_CHAINS[0];
  const amt = (() => { try { return amount ? parseUnits(amount, 6) : 0n; } catch { return 0n; } })();
  const busy = step === "working" || step === "delivering";
  const isDone = step === "done";

  // A deposit sent earlier whose delivery on Arc we haven't seen yet: pick it up again.
  useEffect(() => {
    try {
      const p = JSON.parse(localStorage.getItem(pendingKey(owner)) ?? "null") as Pending | null;
      if (p?.burnTx && SOURCE_CHAINS.some((c) => c.key === p.src)) { setPending(p); setSrcKey(p.src); setBurnTx(p.burnTx); setAmount(p.amount); noteSent(p); track(p); }
    } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner]);

  useEffect(() => {
    let off = false;
    setBalance(null);
    createPublicClient({ chain: src.chain, transport: http() })
      .readContract({ address: src.usdc, abi: erc20Abi, functionName: "balanceOf", args: [owner] })
      .then((b) => { if (!off) setBalance(b); }).catch(() => { if (!off) setBalance(null); });
    return () => { off = true; };
  }, [src, owner, isDone]);

  async function newQuote(a: bigint, signal?: AbortSignal) {
    if (!(await vaultAccepts(arc, vault, owner, a))) throw new Error("This vault isn't taking this deposit right now. Try a smaller amount or another vault.");
    return fetchEarnQuote(src, a, buildEarnHook(owner, vault), signal);
  }

  // Circle's fee for this amount and route (debounced).
  useEffect(() => {
    setQuote(null); setQuoteErr(null);
    if (amt <= 0n || busy) return;
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setQuoting(true);
      try { const q = await newQuote(amt, ac.signal); if (!ac.signal.aborted) setQuote(q); }
      catch (e) { if (!ac.signal.aborted) setQuoteErr(e instanceof Error ? e.message : "Couldn't get a fee quote."); }
      finally { if (!ac.signal.aborted) setQuoting(false); }
    }, 500);
    return () => { ac.abort(); clearTimeout(t); setQuoting(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amount, srcKey, vault]);

  // Circle's fee comes on top. An amount filled in from outside (the whole balance) is lowered once so that it fits.
  const filled = useRef(prefill?.amount ?? null);
  useEffect(() => {
    if (!quote || balance === null || filled.current === null || amount !== filled.current) return;
    if (amt + quote.fee > balance && balance > quote.fee) { filled.current = null; setAmount(trim(formatUnits(balance - quote.fee, 6))); }
  }, [quote, balance, amount, amt]);

  const total = quote ? amt + quote.fee : null;
  const short = balance !== null && total !== null && total > balance;
  const canGo = !busy && amt > 0n && quote !== null && !short && step !== "done";

  /** null ends it: `inVault` with the Arc transaction when it's known, or nothing was sent. */
  function savePending(p: Pending | null, inVault = false, tx?: Hex) {
    const before = readPending(owner);
    if (p) {
      if (before && before.burnTx !== p.burnTx) renameActivity(owner, before.burnTx, p.burnTx);
      noteSent(p);
    } else if (before && inVault) arriveActivity(owner, before.burnTx, tx && `https://arc.etherscan.io/tx/${tx}`);
    else if (before) dropActivity(owner, before.burnTx);
    try { if (p) localStorage.setItem(pendingKey(owner), JSON.stringify(p)); else localStorage.removeItem(pendingKey(owner)); } catch { /* ignore */ }
    setPending(p);
  }

  // The bell follows it from here, also when this page is left.
  function noteSent(p: Pending) {
    const c = SOURCE_CHAINS.find((x) => x.key === p.src);
    if (!c) return;
    noteActivity(owner, {
      id: p.burnTx, kind: "earn", title: `${shortAmount(p.amount)} USDC`, symbol: "USDC", from: c.name, to: p.vaultName, via: "Circle CCTP",
      about: c.fastTransfer ? "under a minute" : "15–20 min", src: c.chain.blockExplorers && `${c.chain.blockExplorers.default.url.replace(/\/+$/, "")}/tx/${p.burnTx}`,
      follow: { by: "circle", domain: c.domain, tx: p.burnTx }, open: { tab: "morphomainnet", part: p.vault },
    });
  }
  // It arrived while this page said that it hadn't.
  const landed = useArrived(owner, step === "failed" ? pending?.burnTx : null);
  useEffect(() => { if (landed) { savePending(null); setStep("done"); setMsg(null); onDone(); } }, [landed]); // eslint-disable-line react-hooks/exhaustive-deps

  async function track(p: Pending) {
    if (tracking.current === p.burnTx) return; // already polling this transfer
    tracking.current = p.burnTx;
    try { await trackLoop(p); } finally { tracking.current = null; }
  }

  async function trackLoop(p: Pending) {
    const s = SOURCE_CHAINS.find((c) => c.key === p.src)!;
    setStep("delivering"); setMsg("Circle is delivering your USDC to Arc and depositing it...");
    const until = Date.now() + 45 * 60_000;
    while (alive.current && Date.now() < until) {
      try {
        const st = await forwardStatus(s, p.burnTx);
        if (st.state === "complete") {
          setArcTx(st.arcTx);
          if (await depositConfirmed(arc, st.arcTx).catch(() => true)) { savePending(null, true, st.arcTx); setStep("done"); setMsg(null); onDone(); return; }
          setStep("failed"); setMsg("Circle's transaction on Arc didn't go through. Your transfer is saved and can be completed on Arc.");
          return;
        }
        if (st.state === "failed") {
          // Already finished by hand on an earlier visit: only Circle's executor can use this message, and it deposits.
          if (st.message && (await messageUsed(arc, st.message))) { savePending(null, true); setStep("done"); setMsg(null); onDone(); return; }
          setRelay(st.message && st.attestation ? { message: st.message, attestation: st.attestation } : null);
          setStep("failed");
          setMsg("Circle couldn't finish the deposit on Arc yet. Your USDC isn't lost: the transfer is signed by Circle and can be completed on Arc.");
          return;
        }
      } catch { /* keep polling */ }
      await new Promise((r) => setTimeout(r, 4000));
    }
    if (alive.current) { setStep("failed"); setMsg("This is taking longer than usual. Your transfer is saved: come back to this page to check on it."); }
  }

  async function go() {
    if (!quote) return;
    setBurnTx(null); setArcTx(null); setRelay(null);
    // A second deposit must not replace the recovery record of one that isn't finished (another tab, say).
    if (hasPending(owner)) { setStep("failed"); setMsg("You already have an unfinished deposit. Refresh this page to check on it first."); return; }
    setStep("working"); setMsg(null);
    let signing = false; // the wallet has the burn: an error doesn't prove that nothing was sent
    try {
      await switchTo(provider, src.chain);
      const spc = createPublicClient({ chain: src.chain, transport: http() });
      const wc = createWalletClient({ account: owner, chain: src.chain, transport: custom(provider) });

      let q = quote;
      if (!(await vaultAccepts(arc, vault, owner, amt))) throw new Error("This vault isn't taking this deposit right now. Nothing was sent.");
      if (!quoteFresh(q)) { setMsg("Refreshing Circle's fee..."); q = await newQuote(amt); setQuote(q); }
      await checkQuoteOnchain(src, q);
      const bal = await spc.readContract({ address: src.usdc, abi: erc20Abi, functionName: "balanceOf", args: [owner] });
      if (bal < amt + q.fee) throw new Error(`Not enough USDC on ${src.name}. You need ${fmt6(amt + q.fee)} USDC including Circle's fee.`);

      const allowance = await spc.readContract({ address: src.usdc, abi: erc20Abi, functionName: "allowance", args: [owner, TOKEN_MESSENGER_WITH_FEES] });
      if (allowance < amt + q.fee) {
        setMsg(`Approve USDC on ${src.name} in your wallet...`);
        const h = await wc.writeContract({ address: src.usdc, abi: erc20Abi, functionName: "approve", args: [TOKEN_MESSENGER_WITH_FEES, amt + q.fee] });
        const rc = await minedTx(spc, h);
        if (rc.status !== "success") throw new Error("The approval failed. Nothing was sent.");
      }
      if (!quoteFresh(q, 25)) { setMsg("Refreshing Circle's fee..."); q = await newQuote(amt); setQuote(q); await checkQuoteOnchain(src, q); }

      setMsg(`Confirm the deposit on ${src.name} in your wallet...`);
      const { request } = await spc.simulateContract({
        account: owner, address: TOKEN_MESSENGER_WITH_FEES, abi: TMWF_ABI, functionName: "depositForBurnWithHookAndFees",
        args: [amt, ARC_DOMAIN, pad(GENERIC_EXECUTOR), src.usdc, pad(GENERIC_EXECUTOR), q.hook, { signedQuote: q.signedQuote, refundAddress: owner }],
      });
      signing = true;
      const h = await wc.writeContract(request);
      signing = false;
      setBurnTx(h);
      let p: Pending = { src: src.key, burnTx: h, amount, vault, vaultName };
      savePending(p);
      const rc = await minedTx(spc, h).catch((e: unknown) => {
        if (e instanceof TxReplaced) { savePending(null); setBurnTx(null); }
        throw e;
      });
      // If the wallet sped it up, it landed under a new hash, and Circle only knows that one.
      if (rc.transactionHash !== h) { p = { ...p, burnTx: rc.transactionHash }; setBurnTx(p.burnTx); savePending(p); }
      if (rc.status !== "success") { savePending(null); throw new Error("The transaction reverted on the source chain. Nothing was sent."); }
      await track(p);
    } catch (e) {
      if (!alive.current) return;
      if (signing && !isUserRejection(e)) {
        setStep("failed"); setMsg("We couldn't confirm whether your deposit went through. Check your wallet's activity before trying again.");
        setAmount(""); // so one more tap can't deposit twice
        return;
      }
      setStep(isUserRejection(e) ? "idle" : "failed");
      setMsg(isUserRejection(e) ? null : friendlyTxError(e, "The deposit didn't go through."));
    }
  }

  // Fallback if Circle's delivery failed: the user submits Circle's signed message on Arc themselves.
  async function finishOnArc() {
    if (!relay) return;
    setStep("working"); setMsg("Confirm on Arc in your wallet...");
    try {
      await switchTo(provider, arcMainnet);
      const wc = createWalletClient({ account: owner, chain: arcMainnet, transport: custom(provider) });
      const { request } = await arc.simulateContract({ account: owner, address: GENERIC_EXECUTOR, abi: EXECUTOR_ABI, functionName: "execute", args: [relay.message, relay.attestation] });
      const h = await wc.writeContract(request);
      const rc = await minedTx(arc, h);
      if (rc.status !== "success") throw new Error("The transaction reverted on Arc.");
      if (!ranDeposit(rc.logs)) throw new Error("We couldn't confirm the deposit on Arc yet. Try again in a few minutes.");
      setArcTx(rc.transactionHash); savePending(null, true, rc.transactionHash); setStep("done"); setMsg(null); onDone();
    } catch (e) {
      setStep("failed"); setMsg(isUserRejection(e) ? "Cancelled. You can finish it anytime from this page." : friendlyTxError(e, "Couldn't finish on Arc yet. Try again in a few minutes."));
    }
  }

  function startOver() { setStep("idle"); setMsg(null); setBurnTx(null); setArcTx(null); setRelay(null); setAmount(""); }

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
          {row("Circle fee", quote ? `${fmt6(quote.fee)} USDC` : quoting ? "…" : "—")}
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
        <button type="button" disabled={!canGo} onClick={go} style={primary(canGo)}>
          {busy ? "Working..." : `Deposit from ${src.name}`}
        </button>
      )}
      <p style={{ margin: 0, fontSize: 11.5, color: MUTED, textAlign: "center", lineHeight: 1.5 }}>
        Sent with Circle CCTP. Your USDC goes into the vault on Arc in the same transaction it arrives, and the vault shares go to your wallet.
      </p>
    </div>
  );
}

