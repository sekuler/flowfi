import { createContext, createElement, lazy, Suspense, useContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import type { EIP1193Provider } from "viem";
import { ArrowDown, ArrowUpRight, Check } from "lucide-react";
import { shortAddress, shortAmount } from "../activity";
import { crossChainEarnReady } from "../crossChainEarn";
import { withFeature } from "../txTracking";
import { isWalletName, useWalletName } from "../walletName";
import { ARC, coinIn, coinOn, netOf, vaultOf, type Draft, type Move, type Read } from "../copilotMoves";
import type { CopilotPrefill } from "../copilotPrefill";
import type { Deal } from "./copilotDeal";
import { amountIn, fundsFor, plain, roomIn, shorten, type Funds } from "./copilotFunds";
import { endTurn, takeTurn, turnFree } from "./copilotTurn";
import type { GToken } from "./gatewayChains";
import { Coin } from "./CopilotCoin";
import { RoundImg } from "./flowmap/MapIcon";
import CrossChainEarnDeposit from "./CrossChainEarnDeposit";
import GatewayEarnDeposit, { readGatewayEarn } from "./GatewayEarnDeposit";
import MorphoAck from "./MorphoAck";
import { loadMorphoBadge, readAck, saveAck } from "./morphoNotice";
import { IMPACT_STOP, IMPACT_WARN } from "./swapSafety";
import { readSent, type Sent } from "./usePostMint";
import { VAULTS } from "./morpho";

// The answer to "bring 50 USDC from Base to Arc", "put 20 USDC into Galaxy" or "withdraw 10 USDC from Gateway to Base" in
// the Copilot: where it leaves, where it arrives, both amounts and one button. The work is done by the screens of those
// pages (copilotDeal.ts), opened behind the card with everything filled in. Nothing happens until the button is pressed.

const AnyRouteBridge = lazy(() => import("./AnyRouteBridge"));
const MorphoMainnet = lazy(() => import("./MorphoMainnet"));
const GatewayMainnet = lazy(() => import("./GatewayMainnet"));
const SendOnArc = lazy(() => import("./SendOnArc"));

const NATIVE = "0x0000000000000000000000000000000000000000";
const FRESH_MS = 3 * 60_000; // prices renew by themselves this long, then on request
export type CopilotTab = "mainnetbridge" | "mainnetswap" | "morphomainnet" | "gatewaymainnet" | "home";

// ---------- how a move is described ----------

interface Side { label: string; icon: ReactNode; symbol: string }
interface View { pay: Side; get: Side; button: string; reading: string; page: CopilotTab; pageName: string; done: (pay: string, get: string) => string }

function viewOf(m: Move): View {
  if (m.do === "bridge") {
    const from = netOf(m.from).name, to = netOf(m.to).name, same = m.token === m.as;
    return {
      pay: { label: `From ${from}`, icon: <Coin symbol={m.token} net={m.from} />, symbol: m.token }, get: { label: `To ${to}`, icon: <Coin symbol={m.as} net={m.to} />, symbol: m.as },
      button: same ? "Bridge now" : "Swap now", reading: "Finding the best route...", page: "mainnetbridge", pageName: "Bridge",
      done: (p, g) => `${p} ${m.token} from ${from} arrived as ${g} ${m.as} on ${to}`,
    };
  }
  if (m.do === "send") {
    const on = netOf(m.on).name, who = isWalletName(m.who) ? m.who : shortAddress(m.who);
    return {
      pay: { label: m.balance ? `From your Gateway balance on ${netOf(m.balance).name}` : `From your wallet on ${on}`, icon: <Coin symbol={m.token} net={m.balance ?? m.on} />, symbol: m.token }, get: { label: `To ${who} on ${on}`, icon: <Coin symbol={m.token} net={m.on} />, symbol: m.token },
      button: "Send now", reading: m.balance ? "Getting Circle's fee..." : "Reading your balance...", page: m.balance ? "gatewaymainnet" : "home", pageName: m.balance ? "Gateway" : "Send", done: (p) => `${p} ${m.token} was sent to ${who} on ${on}`,
    };
  }
  if (m.place === "earn") {
    const v = vaultOf(m.vault), a = v.asset, logo = <RoundImg src={v.logo} name={v.curator} size={38} />;
    if (m.do === "out") return {
      pay: { label: `Out of ${v.name}`, icon: logo, symbol: a }, get: { label: "To your wallet on Arc", icon: <Coin symbol={a} net="arc" />, symbol: a },
      button: "Withdraw now", reading: "Reading the vault...", page: "morphomainnet", pageName: "Earn", done: (p) => `${p} ${a} is back in your wallet on Arc`,
    };
    const at = m.from === "gateway" ? m.balance! : m.from;
    return {
      pay: { label: m.from === "gateway" ? `From your Gateway balance on ${netOf(at).name}` : `From ${netOf(at).name}`, icon: <Coin symbol={a} net={at} />, symbol: a }, get: { label: `Into ${v.name}`, icon: logo, symbol: a },
      button: "Deposit now", reading: m.from === "arc" ? "Reading the vault..." : "Getting Circle's fee...", page: "morphomainnet", pageName: "Earn", done: (p) => `${p} ${a} is in ${v.name} now`,
    };
  }
  if (m.do === "in") {
    const n = netOf(m.from).name;
    return {
      pay: { label: `From your wallet on ${n}`, icon: <Coin symbol={m.token} net={m.from} />, symbol: m.token }, get: { label: `Into your Gateway balance on ${n}`, icon: <Coin symbol={m.token} net={m.from} />, symbol: m.token },
      button: "Deposit now", reading: "Reading your balance...", page: "gatewaymainnet", pageName: "Gateway", done: (p) => `${p} ${m.token} is in your Gateway balance on ${n}`,
    };
  }
  return {
    pay: { label: `From your Gateway balance on ${netOf(m.balance).name}`, icon: <Coin symbol={m.token} net={m.balance} />, symbol: m.token }, get: { label: `To your wallet on ${netOf(m.to).name}`, icon: <Coin symbol={m.token} net={m.to} />, symbol: m.token },
    button: "Withdraw now", reading: "Getting Circle's fee...", page: "gatewaymainnet", pageName: "Gateway", done: (p) => `${p} ${m.token} arrived in your wallet on ${netOf(m.to).name}`,
  };
}

/** 7.23 USDC, 0.001285 ETH: dollars and euros with two decimals, unless there is less than a cent. */
function show(x: string, symbol: string): string {
  const n = Number(x);
  return /USD|EUR/.test(symbol) && n >= 0.01 && n < 1 ? String(Math.floor(n * 100 + 1e-6) / 100) : shortAmount(x);
}
const vaultIn = (m: Move) => (m.do !== "bridge" && m.do !== "send" && m.place === "earn" ? vaultOf(m.vault) : null);
/** A deposit of the same kind that was sent earlier and isn't finished: it comes first, so it can't be lost or sent twice. */
function earlier(m: Move, owner: string): Move | null {
  if (m.do !== "in" || m.place !== "earn" || m.from === "arc") return null;
  const viaGateway = m.from === "gateway", p = viaGateway ? readGatewayEarn(owner) : readSent<Sent & { vault: string }>("flowfi-xearn", owner);
  const vault = p && VAULTS.find((v) => v.address.toLowerCase() === p.vault?.toLowerCase());
  return p && vault ? { do: "in", place: "earn", vault: vault.key, from: viaGateway ? "gateway" : p.src, ...(viaGateway ? { balance: p.src } : {}), amount: { exact: p.amount } } : null;
}

// ---------- the card ----------

interface Chip { label: string; go: () => void }
interface Around { id: string; view: View; live: boolean; /** Someone else's address, shown in full. */ to?: string; /** The amount as it was read from the sentence. */ pay: string; have: string | null; dry?: string; chips: Chip[]; /** The network wasn't named, so it can still be changed. */ other?: Chip; resuming: boolean; onStage: (s: Deal["stage"]) => void; first: (go: () => void) => void; onOpen: () => void; onNew: () => void }
const About = createContext<Around | null>(null);

function DealCard({ deal: d }: { deal: Deal }) {
  const c = useContext(About)!, v = c.view;
  const [kept, keep] = useState<{ pay: string; get: string } | null>(null); // the screens empty their form when they are done
  const [problem, setProblem] = useState<string | null>(null);
  const { id, onStage } = c;
  useEffect(() => { onStage(d.stage); if (d.stage === "wallet") takeTurn(id); else endTurn(id); }, [d.stage, id, onStage]);
  useEffect(() => () => endTurn(id), [id]);

  const pay = d.pay || kept?.pay || c.pay, get = d.get || kept?.get || "", links = d.links ?? [];
  const link = links.map((l) => <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer" className="ffc-link">{l.label}<ArrowUpRight size={14} /></a>);

  if (d.stage === "done") return (
    <div className="ffc-card" role="status">
      <div className="ffc-done">
        <span className="ffc-tick"><Check size={20} strokeWidth={3} /></span>
        <div><strong>{d.note ? "Sent" : "Done"}</strong><span>{d.note ? `${show(pay, v.pay.symbol)} ${v.pay.symbol} is on its way. The bell tells you when it arrives.` : v.done(show(pay, v.pay.symbol), show(get, v.get.symbol))}</span></div>
      </div>
      {link}
      {c.resuming && c.live && <button type="button" className="ffc-go" onClick={c.onNew}>Continue with the new one</button>}
    </div>
  );

  // On a small amount the fixed fees can eat a large part. That isn't something to do with one tap.
  const dear = d.stage === "ready" && d.loss !== undefined && (d.loss === null || d.loss >= IMPACT_STOP);
  const stage = dear ? "no" : d.stage, busy = stage === "wallet" || stage === "sent";
  const say = !dear ? d.say : d.loss === null ? "There is no price to compare this with, so have a look at it on the Bridge page." : `About ${Math.round(d.loss!)}% of this would be lost to fees and price. Use a larger amount, or look at it on the Bridge page.`;
  const chips = dear ? [{ label: `Open ${v.pageName}`, go: c.onOpen }] : c.chips;
  const press = () => {
    if (!turnFree(id)) return setProblem("Finish what is open in your wallet first.");
    setProblem(null);
    c.first(() => { keep({ pay: d.pay, get: d.get ?? "" }); d.go?.(); });
  };
  const row = (s: Side, value: ReactNode, sub?: ReactNode) => (
    <div className="ffc-row">{s.icon}<div className="ffc-num"><span>{s.label}</span><strong>{value} <em>{s.symbol}</em></strong></div>{sub && <span className="ffc-sub">{sub}</span>}</div>
  );
  const wait = <i className="ffc-wait" aria-label="Loading" />;
  return (
    <div className="ffc-card">
      {c.resuming && <p className="ffc-say">An earlier deposit isn't finished yet. That one comes first.</p>}
      {row(v.pay, pay ? show(pay, v.pay.symbol) : wait, c.have !== null && !busy && stage !== "unsure" ? `of ${c.have}` : null)}
      <span className="ffc-arrow"><ArrowDown size={15} strokeWidth={2.6} /></span>
      {row(v.get, get ? show(get, v.get.symbol) : stage === "no" ? "…" : wait)}
      {c.to && <p className="ffc-to">{c.to.slice(0, 22)}<wbr />{c.to.slice(22)}</p>}
      {(d.least || !!d.facts?.length) && !busy && <div className="ffc-line">{d.least && <span>At least {show(d.least, v.get.symbol)} {v.get.symbol}</span>}{d.facts?.map((f) => <span key={f}>{f}</span>)}</div>}
      {stage === "ready" && (d.loss ?? 0) >= IMPACT_WARN && <p className="ffc-warn">About {d.loss!.toFixed(1)}% of this goes to fees and price. A larger amount loses less.</p>}
      {stage === "ready" && c.dry && <p className="ffc-say">You'll need a little {c.dry} there to move it again.</p>}
      {(problem || ((stage === "failed" || stage === "unsure") && !d.extra && d.note)) && <p className="ffc-warn" role="alert">{problem ?? d.note}</p>}
      {say && !busy && <p className="ffc-say">{say}</p>}
      {d.extra}
      {busy ? <div className="ffc-busy" role="status"><i className="ffc-spin" /><span>{d.note ?? (stage === "sent" ? "Sent. It's on its way..." : "Confirm in your wallet...")}</span></div>
        : d.extra || stage === "unsure" ? null
        : stage === "no" ? <div className="ffc-chips">{chips.map((x) => <button key={x.label} type="button" onClick={x.go}>{x.label}</button>)}</div>
        : (stage !== "failed" || c.live || d.label !== "Try again") && <button type="button" className="ffc-go" disabled={stage === "reading"} onClick={press}>{stage === "reading" ? d.label ?? v.reading : d.label ?? v.button}</button>}
      {link}
      {stage === "ready" && c.other && <button type="button" className="ffc-more" onClick={c.other.go}>{c.other.label}</button>}
      {stage === "ready" && <span className="ffc-foot">{c.to ? "Check the address. What is sent can't be taken back." : "You sign it in your own wallet."}</span>}
      {stage === "sent" && <span className="ffc-foot">{d.stay ? "Keep this page open until it arrives." : "You can go on using FlowFi. The bell follows it too."}</span>}
    </div>
  );
}

// ---------- the move ----------

export default function CopilotMove({ move, address, provider, live, onOpen, onNext }: {
  move: Move; address: string; provider?: EIP1193Provider;
  /** Only the newest card can start something; older ones just show how theirs ended. */
  live: boolean;
  onOpen: (tab: CopilotTab, prefill: CopilotPrefill | null) => void;
  /** Goes on with another question or card. */
  onNext: (r: Read, said: string) => void;
}) {
  const me = address as `0x${string}`, id = useId();
  const [resume, setResume] = useState(() => earlier(move, address)), resuming = resume !== null, m = resume ?? move;
  const view = useMemo(() => viewOf(m), [m]), vault = vaultIn(m), morpho = vault?.kind === "morpho";
  const [typed, setTyped] = useState<string | null>(null); // another amount, chosen on the card
  const [funds, setFunds] = useState<Funds | "failed" | null>(null);
  const [looks, setLooks] = useState(0);
  const [started, setStarted] = useState(false);
  const [stage, setStage] = useState<Deal["stage"]>("reading");
  const [old, setOld] = useState(false);
  const [noRoute, setNoRoute] = useState(false);
  const [consent, setConsent] = useState<(() => void) | null>(null);
  const wallet = useMemo(() => provider && withFeature(provider, m.do === "bridge" ? "any-bridge" : m.do === "send" ? (m.balance ? "gateway" : "send") : m.place === "earn" ? "earn-borrow" : "gateway"), [provider, m]);

  // Someone else's address: found by the name, or typed. The card shows it in full, and it is the one that is sent to.
  const target = m.do === "send" ? netOf(m.on) : ARC, byName = m.do === "send" && isWalletName(m.who);
  const person = useWalletName(byName ? m.who : null, { id: target.chainId, name: target.name });
  const to = m.do === "send" ? (byName ? person?.address : m.who) : undefined;

  useEffect(() => {
    let on = true;
    fundsFor(m, me).then((f) => { if (on) setFunds(f); }, () => { if (on) setFunds("failed"); });
    return () => { on = false; };
  }, [m, me, looks]);
  useEffect(() => { if (morpho) loadMorphoBadge(); }, [morpho]);

  const working = live && !started && !old && !resuming && funds !== null;
  useEffect(() => {
    if (!working) return;
    const t = setTimeout(() => setOld(true), FRESH_MS);
    return () => clearTimeout(t);
  }, [working, looks]);

  const again = () => { setOld(false); setFunds(null); setLooks((n) => n + 1); };
  const symbol = view.pay.symbol, f = funds && funds !== "failed" ? funds : null;
  const want = "either" in m.amount && typed === null ? null : typed !== null ? { exact: typed } : (m.amount as Exclude<typeof m.amount, { either: unknown }>);
  const raw = f && want ? amountIn(want, f, symbol, m.do === "out" && m.place === "earn") : null;
  const room = f ? roomIn(f) : 0n, most = f ? shorten(room, symbol, f.decimals) : 0n;
  const say = (v: bigint) => show(plain(v, f!.decimals), symbol);
  /** The network whose wallet pays: it needs the network fee too. */
  const wallets = m.do === "send" ? (m.balance ? null : m.on) : m.do === "bridge" || (m.do === "in" && m.from !== "gateway") ? m.from : null;
  const where = wallets ? `on ${netOf(wallets).name}` : m.do === "out" && m.place === "earn" ? `in ${vault!.name}` : `in Gateway on ${netOf((m as { balance: string }).balance).name}`;

  // Out of Gateway it arrives on the network it leaves from, unless the user names another.
  const other: Chip | undefined = (m.do === "send" || m.do === "out") && "here" in m && m.here ? {
    label: "Let it arrive on another network",
    go: () => onNext({ ask: "to", draft: m.do === "send" ? { do: "send", via: "gateway", token: m.token, who: m.who, balance: m.balance, amount: m.amount } : { do: "out", place: "gateway", token: m.token, balance: m.balance, amount: m.amount } }, "Another network"),
  } : undefined;
  const elsewhere = (): Chip[] => {
    // Another network, another vault: the same request with that part open again.
    const d: Draft = m.do === "send" ? { do: "send", token: m.token, who: m.who, amount: m.amount, ...(m.balance ? { via: "gateway", ...(m.here ? {} : { to: m.on }) } : {}) } : m.do === "bridge" ? { do: "bridge", token: m.token, as: m.as, to: m.to, amount: m.amount } : m.do === "in" && m.place === "gateway" ? { do: "in", place: "gateway", token: m.token, amount: m.amount } : m.do === "out" && m.place === "gateway" ? { do: "out", place: "gateway", token: m.token, ...(m.here ? {} : { to: m.to }), amount: m.amount } : { do: "out", place: "earn", amount: m.amount };
    if (m.do === "in" && m.place === "earn") return [];
    const need = m.do === "out" ? (m.place === "earn" ? "vault" : "balance") : m.do === "send" && m.balance ? "balance" : "from";
    return [{ label: need === "vault" ? "Another vault" : "Another network", go: () => onNext({ ask: need, draft: d }, need === "vault" ? "Another vault" : "Another network") }];
  };
  const prefill: CopilotPrefill | null = m.do === "bridge" && m.token === "USDC" && m.to === "arc" && m.as === "USDC" && typeof raw === "bigint" && f ? { kind: "bridge", fromChain: m.from, amount: plain(raw, f.decimals) } : null;
  const open = () => onOpen(view.page, prefill);

  let stop: { say: string; chips: Chip[] } | null = null;
  if (funds === "failed") stop = { say: "Couldn't read your balance just now.", chips: [{ label: "Try again", go: again }] };
  else if (!provider) stop = { say: "Connect your wallet first.", chips: [] };
  else if (person?.state === "failed") stop = { say: person.problem ?? "This name wasn't found.", chips: [] };
  else if (to && to.toLowerCase() === address.toLowerCase() && !(m.do === "send" && m.balance)) stop = { say: `${byName ? `${(m as { who: string }).who} is` : "This is"} your own address.`, chips: [] };
  else if (to && (/^0x0{40}$/.test(to) || (m.do === "send" && coinIn(m.on, m.token)?.address?.toLowerCase() === to.toLowerCase()))) stop = { say: "This address can't receive it: it isn't a wallet, and what is sent there is lost.", chips: [] };
  else if (noRoute) stop = { say: "There's no route for this pair right now.", chips: [{ label: `Open ${view.pageName}`, go: open }] };
  else if (m.do === "in" && m.place === "earn" && m.from !== "arc" && !crossChainEarnReady()) stop = { say: "Deposits straight into a vault from another network are paused right now.", chips: [] };
  else if (f?.bad) stop = { say: "This vault didn't pass FlowFi's safety check, so deposits are paused.", chips: [] };
  else if (f && raw === "fine") stop = { say: `${symbol} has at most ${f.decimals} decimals.`, chips: [] };
  else if (f && f.have === 0n) stop = { say: `You have no ${symbol} ${where}.`, chips: elsewhere() };
  else if (f && !f.gas) stop = { say: wallets ? `You need a little ${netOf(wallets).gasCoin} on ${netOf(wallets).name} for the network fee.` : "You need a little USDC on Arc for the network fee.", chips: elsewhere() };
  else if (f && typeof raw === "bigint" && (raw > room || raw === 0n)) stop = {
    say: room === 0n || raw === 0n ? `You have ${say(f.have)} ${symbol} ${where}. That is needed for the network fee.` : raw > f.have ? `You have ${say(f.have)} ${symbol} ${where}.` : `You have ${say(f.have)} ${symbol} ${where}, and a little has to stay for the network fee.`,
    chips: [...(most > 0n && raw > 0n ? [{ label: `Use ${say(most)} ${symbol}`, go: () => setTyped(plain(m.do === "out" && m.place === "earn" ? room : most, f.decimals)) }] : []), ...elsewhere()],
  };

  const pay = typeof raw === "bigint" && f ? plain(raw, f.decimals) : want && "exact" in want ? want.exact : "";
  const around: Around = {
    id, view, live, pay, to, have: f && !resuming ? say(f.have) : null, dry: f?.dry, chips: stop?.chips ?? [{ label: `Open ${view.pageName}`, go: open }], other, resuming, onOpen: open,
    onStage: (s) => { setStage(s); if (s === "wallet" || s === "sent") setStarted(true); },
    // Morpho asks every app to show its terms once before the first action (morphoNotice.ts).
    first: (go) => { if (!morpho || readAck(address)) go(); else setConsent(() => go); },
    onNew: () => { setResume(null); setStarted(false); again(); },
  };

  if (!live && !started && !resuming) return <div className="ffc-old">{pay ? `${show(pay, symbol)} ${symbol}: ` : ""}not sent</div>;
  if (want === null && !resuming) return (
    <div className="ffc-card">
      <p className="ffc-say">Which amount do you mean?</p>
      <div className="ffc-chips">{(m.amount as { either: [string, string] }).either.map((x) => <button key={x} type="button" onClick={() => setTyped(x)}>{Number(x).toLocaleString("en-US", { maximumFractionDigits: 8 })} {symbol}</button>)}</div>
    </div>
  );

  const looking = byName && !to;
  const reading: Deal = { stage: "reading", pay, ...(looking ? { label: `Looking up ${(m as { who: string }).who}...` } : {}) };
  const engine = () => {
    const key = `${resuming}-${looks}-${pay}`;
    if (m.do === "bridge") {
      const a = { chainId: netOf(m.from).chainId, address: coinOn(m.from, m.token)!.address ?? NATIVE }, b = { chainId: netOf(m.to).chainId, address: coinOn(m.to, m.as)!.address ?? NATIVE };
      return <AnyRouteBridge key={key} address={address} provider={wallet} chat={DealCard} onNoToken={() => setNoRoute(true)}
        defaults={{ fromChainId: a.chainId, fromToken: a.address, toChainId: b.chainId, toToken: b.address }} prefill={{ fromChainId: a.chainId, fromToken: a.address, toChainId: b.chainId, toToken: b.address, amount: pay, n: 0 }} />;
    }
    if (m.do === "send") return m.balance
      ? <GatewayMainnet key={key} browserAddress={address} provider={wallet} chat={DealCard} start={{ action: "send", token: m.token as GToken, chain: m.balance, to: m.on, recipient: to!, amount: pay }} />
      : <SendOnArc key={key} address={address} provider={wallet} chat={DealCard} start={{ chain: m.on, token: { address: (coinIn(m.on, m.token)!.address ?? NATIVE) as `0x${string}`, symbol: m.token, decimals: f!.decimals }, have: f!.have, to: to!, name: byName ? m.who : undefined, amount: pay }} />;
    if (m.place === "gateway") return <GatewayMainnet key={key} browserAddress={address} provider={wallet} chat={DealCard} start={{ action: m.do === "in" ? "deposit" : "withdraw", token: m.token, chain: m.do === "in" ? m.from : m.balance, to: m.do === "in" ? "arc" : m.to, amount: pay }} />;
    const v = vault!, into = v.address as `0x${string}`;
    if (m.do === "in" && m.from === "gateway") return <GatewayEarnDeposit key={key} owner={me} provider={wallet!} vault={into} vaultName={v.name} onDone={noop} prefill={{ chain: m.balance!, amount: pay }} chat={DealCard} />;
    if (m.do === "in" && m.from !== ARC.key) return <CrossChainEarnDeposit key={key} owner={me} provider={wallet!} vault={into} vaultName={v.name} onDone={noop} prefill={{ chain: m.from, amount: pay }} chat={DealCard} />;
    return <MorphoMainnet key={key} browserAddress={address} provider={wallet} chat={DealCard} start={{ action: m.do === "in" ? "deposit" : "withdraw", asset: v.asset, chain: null, amount: pay, vault: v.key }} />;
  };

  return (
    <About.Provider value={around}>
      {!started && stop && !resuming ? <DealCard deal={{ stage: "no", pay, get: null, say: stop.say }} />
        : !started && old && !resuming && stage !== "failed" ? <DealCard deal={{ stage: "failed", pay, say: "This price is a few minutes old.", go: again, label: "Refresh" }} />
        : (typeof raw === "bigint" || resuming) && wallet && !looking ? <Suspense fallback={<DealCard deal={reading} />}>{engine()}</Suspense>
        : <DealCard deal={reading} />}
      {morpho && live && !started && <div className="ffc-badge">{createElement("powered-by-morpho", { theme: "light" })}</div>}
      {consent && <MorphoAck onCancel={() => setConsent(null)} onAccept={() => { saveAck(address); const go = consent; setConsent(null); go(); }} />}
    </About.Provider>
  );
}
const noop = () => {};
