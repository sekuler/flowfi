import { useEffect, useRef, useState } from "react";
import { createPublicClient, createWalletClient, custom, http, erc20Abi, formatUnits, parseUnits, pad, type EIP1193Provider, type Hex } from "viem";
import { arcMainnet } from "../chains";
import { SOURCE_CHAINS, type SourceChain } from "./cctpSourceChains";
import { friendlyTxError, isUserRejection } from "./UnconfirmedTx";
import { minedTx, TxReplaced } from "../pendingTransfer";
import { arriveActivity, dropActivity, noteActivity, renameActivity, useArrived, type Activity } from "../activity";
import {
  ARC_DOMAIN, GENERIC_EXECUTOR, TOKEN_MESSENGER_WITH_FEES, TMWF_ABI, EXECUTOR_ABI,
  buildHook, arcAccepts, sameOnArc, fetchQuote, checkQuoteOnchain, quoteFresh, forwardStatus, depositConfirmed, ranDeposit, messageUsed,
  type ArcAction, type PostMintQuote,
} from "../crossChainEarn";

// One signature on another chain that ends as a deposit on Arc: into a vault (CrossChainEarnDeposit.tsx) or into the
// user's Gateway balance (FastGatewayDeposit.tsx). Both send, follow and finish it with the code below, so what protects
// one protects the other: a second deposit never starts while one is unfinished, and one that was sent is never lost.

const arc = createPublicClient({ chain: arcMainnet, transport: http() });

export type Step = "idle" | "working" | "delivering" | "done" | "failed";
/** A deposit that was sent and hasn't been seen on Arc yet. */
export interface Sent { src: string; burnTx: Hex; amount: string }

/** What makes one kind of deposit different from the other. */
export interface PostMintKind<P extends Sent> {
  /** Its records are kept under this name, one per wallet. */
  store: string;
  action: ArcAction;
  /** Said when Arc wouldn't take the deposit, and what to do instead. */
  refused: string;
  instead: string;
  record: (s: Sent) => P;
  /** Its line behind the bell. */
  line: (p: P, from: SourceChain) => Pick<Activity, "kind" | "title" | "symbol" | "to" | "open">;
  delivering: string;
}

const keyOf = (store: string, owner: string) => `${store}-${owner.toLowerCase()}`;
export function readSent<P extends Sent>(store: string, owner: string): P | null {
  try {
    const p = JSON.parse(localStorage.getItem(keyOf(store, owner)) ?? "null") as P | null;
    return p?.burnTx && SOURCE_CHAINS.some((c) => c.key === p.src) ? p : null;
  } catch { return null; }
}
const hasRecord = (store: string, owner: string) => { try { return localStorage.getItem(keyOf(store, owner)) !== null; } catch { return false; } };

export const trimAmount = (s: string) => (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s);
export const usdc6 = (v: bigint) => trimAmount(formatUnits(v, 6));
/** A fee on the screen: short, and never less than what is charged. */
export const feeText = (v: bigint) => trimAmount(formatUnits(((v + 9_999n) / 10_000n) * 10_000n, 6));
/** The fee moved so much that the user should look at it again before signing. */
const muchMore = (now: bigint, shown: bigint) => now > shown + (shown / 10n > 10_000n ? shown / 10n : 10_000n);

export async function switchTo(provider: EIP1193Provider, c: SourceChain["chain"] | typeof arcMainnet) {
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

export function usePostMint<P extends Sent>(o: { owner: `0x${string}`; provider: EIP1193Provider; kind: PostMintKind<P>; srcKey: string; setSrcKey: (k: string) => void; amount: string; setAmount: (a: string) => void; onDone: () => void }) {
  const { owner, provider, kind, srcKey, amount, setAmount, onDone } = o;
  const [balance, setBalance] = useState<bigint | null>(null);
  const [quote, setQuote] = useState<PostMintQuote | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const [burnTx, setBurnTx] = useState<Hex | null>(null);
  const [arcTx, setArcTx] = useState<Hex | null>(null);
  const [relay, setRelay] = useState<{ message: Hex; attestation: Hex } | null>(null);
  const [pending, setPending] = useState<P | null>(null);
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
    const p = readSent<P>(kind.store, owner);
    if (p) { setPending(p); o.setSrcKey(p.src); setBurnTx(p.burnTx); setAmount(p.amount); noteSent(p); track(p); }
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
    if (!(await sameOnArc(arc, src, owner).catch(() => { throw new Error(`Couldn't check your wallet on ${src.name}. Please try again.`); })))
      throw new Error(`Your wallet is a smart contract on ${src.name} and doesn't exist on Arc, so a deposit there couldn't be moved.`);
    if (!(await arcAccepts(arc, kind.action, owner, a))) throw new Error(`${kind.refused} ${kind.instead}`);
    return fetchQuote(src, a, buildHook(owner, kind.action), signal);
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
  }, [amount, srcKey, kind.action.target]);

  const total = quote ? amt + quote.fee : null;
  const short = balance !== null && total !== null && total > balance;
  const canGo = !busy && amt > 0n && quote !== null && !short && step !== "done";

  /** null ends it: `arrived` with the Arc transaction when it's known, or nothing was sent. */
  function savePending(p: P | null, arrived = false, tx?: Hex) {
    const before = readSent<P>(kind.store, owner);
    if (p) {
      if (before && before.burnTx !== p.burnTx) renameActivity(owner, before.burnTx, p.burnTx);
      noteSent(p);
    } else if (before && arrived) arriveActivity(owner, before.burnTx, tx && `https://arc.etherscan.io/tx/${tx}`);
    else if (before) dropActivity(owner, before.burnTx);
    try { if (p) localStorage.setItem(keyOf(kind.store, owner), JSON.stringify(p)); else localStorage.removeItem(keyOf(kind.store, owner)); } catch { /* ignore */ }
    setPending(p);
  }

  // The bell follows it from here, also when this page is left.
  function noteSent(p: P) {
    const c = SOURCE_CHAINS.find((x) => x.key === p.src);
    if (!c) return;
    noteActivity(owner, {
      ...kind.line(p, c), id: p.burnTx, from: c.name, via: "Circle CCTP", about: c.fastTransfer ? "under a minute" : "15–20 min",
      src: c.chain.blockExplorers && `${c.chain.blockExplorers.default.url.replace(/\/+$/, "")}/tx/${p.burnTx}`, follow: { by: "circle", domain: c.domain, tx: p.burnTx },
      touched: [{ chainId: c.chain.id, address: c.usdc, symbol: "USDC", decimals: 6, price: 1, name: c.name, icon: c.logo }],
    });
  }
  // It arrived while this page said that it hadn't.
  const landed = useArrived(owner, step === "failed" ? pending?.burnTx : null);
  useEffect(() => { if (landed) { savePending(null); setStep("done"); setMsg(null); onDone(); } }, [landed]); // eslint-disable-line react-hooks/exhaustive-deps

  async function track(p: P) {
    if (tracking.current === p.burnTx) return; // already polling this transfer
    tracking.current = p.burnTx;
    try { await trackLoop(p); } finally { tracking.current = null; }
  }

  async function trackLoop(p: P) {
    const s = SOURCE_CHAINS.find((c) => c.key === p.src)!;
    setStep("delivering"); setMsg(kind.delivering);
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
    if (hasRecord(kind.store, owner)) { setStep("failed"); setMsg("You already have an unfinished deposit. Refresh this page to check on it first."); return; }
    setStep("working"); setMsg(null);
    let signing = false; // the wallet has the burn: an error doesn't prove that nothing was sent
    try {
      await switchTo(provider, src.chain);
      const spc = createPublicClient({ chain: src.chain, transport: http() });
      const wc = createWalletClient({ account: owner, chain: src.chain, transport: custom(provider) });
      const read = (functionName: "balanceOf" | "allowance") => spc.readContract({ address: src.usdc, abi: erc20Abi, ...(functionName === "balanceOf" ? { functionName, args: [owner] } : { functionName, args: [owner, TOKEN_MESSENGER_WITH_FEES] }) });

      let q = quote;
      const renew = async () => {
        setMsg("Refreshing Circle's fee...");
        const next = await newQuote(amt);
        setQuote(next);
        if (muchMore(next.fee, quote.fee)) throw new Error("Circle's fee went up. Nothing was sent. Please review it and confirm again.");
        return next;
      };
      if (!(await arcAccepts(arc, kind.action, owner, amt))) throw new Error(`${kind.refused} Nothing was sent.`);
      if (!quoteFresh(q)) q = await renew();
      // An approval can take longer than a quote lasts, and the next quote can cost a little more than was approved.
      for (let turn = 0; ; turn++) {
        await checkQuoteOnchain(src, q);
        if ((await read("balanceOf")) < amt + q.fee) throw new Error(`Not enough USDC on ${src.name}. You need ${usdc6(amt + q.fee)} USDC including Circle's fee.`);
        if ((await read("allowance")) < amt + q.fee) {
          setMsg(`Approve USDC on ${src.name} in your wallet...`);
          const h = await wc.writeContract({ address: src.usdc, abi: erc20Abi, functionName: "approve", args: [TOKEN_MESSENGER_WITH_FEES, amt + q.fee] });
          const rc = await minedTx(spc, h);
          if (rc.status !== "success") throw new Error("The approval failed. Nothing was sent.");
        }
        if (quoteFresh(q, 25)) break;
        if (turn === 2) throw new Error("Circle's fee quote ran out before it could be used. Nothing was sent. Please try again.");
        q = await renew();
      }

      setMsg(`Confirm the deposit on ${src.name} in your wallet...`);
      const { request } = await spc.simulateContract({
        account: owner, address: TOKEN_MESSENGER_WITH_FEES, abi: TMWF_ABI, functionName: "depositForBurnWithHookAndFees",
        args: [amt, ARC_DOMAIN, pad(GENERIC_EXECUTOR), src.usdc, pad(GENERIC_EXECUTOR), q.hook, { signedQuote: q.signedQuote, refundAddress: owner }],
      });
      signing = true;
      const h = await wc.writeContract(request);
      signing = false;
      setBurnTx(h);
      let p = kind.record({ src: src.key, burnTx: h, amount });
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

  return { src, amt, balance, quote, quoting, quoteErr, step, setStep, msg, setMsg, burnTx, arcTx, relay, pending, busy, short, canGo, go, track, finishOnArc, startOver };
}
