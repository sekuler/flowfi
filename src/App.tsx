import { withTxTracking } from "./txTracking";
import CircleAllianceCard from "./components/CircleAllianceCard";
import EcosystemStrip from "./components/EcosystemStrip";
import FeatureCards from "./components/FeatureCards";
import HeroVisual from "./components/HeroVisual";
import LandingReveal from "./components/LandingReveal";
import LandingFx, { RollText } from "./components/LandingFx";
import { HowItWorks, SecuritySection, Faq } from "./components/LandingSections";
import { AgentSection } from "./components/LandingAgents";
import { WhyFlowFi, ClosingCta } from "./components/LandingExtras";
import ProductShowcase from "./components/ProductShowcase";
import SiteFooter from "./components/SiteFooter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import LiveBlock from "./components/LiveBlock";
import { useState, useCallback, useEffect, useId, useRef, Component, lazy, Suspense, type ReactNode } from "react";
import type { EIP1193Provider } from "viem";
import { formatUnits } from "viem";
import { formatUsdcErc20 } from "./chains";
import { loadWalletAmounts } from "./components/positions";
import { everyWhileUsed } from "./components/whileUsed";
import { GUEST_TABS, ROUTES, pathOf, placeOf, type Tab } from "./routes";
import { discoverWallets, restoreWalletConnect } from "./components/WalletConnect";
import ConnectModal from "./components/ConnectModal";
import OnboardingModal, { hasSeenOnboarding } from "./components/OnboardingModal";
import ToastContainer from "./components/ToastContainer";
import MarketTicker from "./components/MarketTicker";
import ActivityCenter, { useActivityWatch } from "./components/ActivityCenter";
import { askOpen, type Where } from "./activity";
import DelegationGuard from "./components/DelegationGuard";
// Page components load on demand: the first screen no longer downloads every
// page up front (the main chunk was ~2.4 MB).
const CopilotHomeMainnet = lazy(() => import("./components/CopilotHomeMainnet"));
const GatewayMainnet = lazy(() => import("./components/GatewayMainnet"));
const MorphoMainnet = lazy(() => import("./components/MorphoMainnet"));
const TxHistoryMainnet = lazy(() => import("./components/TxHistoryMainnet"));
const DashboardMainnet = lazy(() => import("./components/DashboardMainnet"));
const MainnetSwap = lazy(() => import("./components/MainnetSwap"));
const AiCopilotMainnet = lazy(() => import("./components/AiCopilotMainnet"));
const MainnetBridge = lazy(() => import("./components/MainnetBridge"));
const AssistantModal = lazy(() => import("./components/AssistantModal"));
const FlowFiLive = lazy(() => import("./components/live/FlowFiLive"));
const FlowPrint = lazy(() => import("./components/print/FlowPrint"));
const SampleMap = lazy(() => import("./components/flowmap/SampleMap"));
const PrintTeaser = lazy(() => import("./components/print/PrintTeaser"));
import { getNickname, setNickname as saveNickname, clearNickname } from "./nickname";
import { showToast } from "./toast";
import { capturePayLink, hasPayLink } from "./payLink";
import { captureJobLink, dropJobLink, seeJobLink } from "./jobLinkStore";
import { setCopilotPrefill } from "./copilotPrefill";
import {
  Home, Repeat,
  Rocket, Hexagon, Layers, LayoutDashboard, History as HistoryIcon,
  Sparkles, PiggyBank, Power, HelpCircle, Check, Lock, Mail, Zap, ShieldCheck as ShieldCheckIcon,
  ArrowLeftRight,
  BarChart3,
  BookOpen, ArrowUpRight, MessageSquareText, Radio, Fingerprint, Menu,
} from "lucide-react";
import HelpMenu from "./components/HelpMenu";
import DocsHint from "./components/DocsHint";
import { docsLink } from "./docsLinks";

interface WalletInfo {
  provider: EIP1193Provider;
  address: string;
  walletName: string;
}

interface Balances {
  usdc: string | null;
  eurc: string | null;
  usyc: string | null;
  cirbtc: string | null;
  /** The last read didn't answer (fully). A null balance is then "unknown", not "loading" and never 0. */
  failed: boolean;
}
const NO_BALANCES: Balances = { usdc: null, eurc: null, usyc: null, cirbtc: null, failed: false };

const queryClient = new QueryClient();
// Payment request link (?pay=…): stored for Home's Send screen, URL cleaned right away.
const PAY_LINK_STATUS = capturePayLink();
// A link with something to do filled in (?do=swap…, see jobLink.ts): kept for the Copilot on Home.
const JOB_LINK = captureJobLink();

// The screen this visit was opened on (see routes.ts). Anything but the front page opens straight away, without a wallet.
const OPENED = placeOf(typeof window === "undefined" ? "/" : window.location.pathname);

const TAB_GROUPS: { group: string; tabs: { id: Tab; label: string; Icon: any }[] }[] = [
 {
  group: "Mainnet",
  tabs: [
    { id: "home", label: "Home", Icon: Home },
    { id: "mainnetbridge", label: "Bridge", Icon: Zap },
    { id: "mainnetswap", label: "Swap", Icon: Repeat },
    { id: "morphomainnet", label: "Earn & Borrow", Icon: PiggyBank },
  ],
},
{
  group: "Wallet",
  tabs: [
    { id: "gatewaymainnet", label: "Gateway", Icon: Layers },
  ],
},
{
  group: "Activity",
  tabs: [
    { id: "dashboardmainnet", label: "Dashboard", Icon: LayoutDashboard },
    { id: "mainnethistory", label: "History", Icon: HistoryIcon },
  ],
},
{
  // To look at, not to do something with: kept apart from the trading screens.
  group: "Explore",
  tabs: [
    { id: "live", label: "Live map", Icon: Radio },
    { id: "print", label: "Flow Print", Icon: Fingerprint },
  ],
},
];

const LANDING_FEATURE_ICONS = [Mail, Zap, Sparkles, Hexagon, Rocket, Repeat];

// Every card below describes what's actually live on Arc Mainnet today,
// nothing from the Testnet showcase.
// Set to true to bring back the six small feature cards on the landing page.
const SHOW_SMALL_FEATURE_CARDS = false;

const LANDING_FEATURES = [
  { title: "Self-Custody", desc: "Your keys, your assets." },
  { title: "Circle CCTP V2", desc: "Move native USDC across chains." },
  { title: "LI.FI Aggregation", desc: "Bridge and swap across chains." },
  { title: "AI Copilot", desc: "Ask in plain language." },
  { title: "Native USDC on Arc", desc: "USDC pays for gas on Arc." },
  { title: "Real-Time Activity", desc: "Track your balances and activity." },
];

/* ---------- Soft pastel blob background ---------- */
function FlowFiMark({ size = 32, loading = false }: { size?: number; loading?: boolean }) {
  // Unique gradient ids per instance (several marks can be on screen at once).
  const id = "ffm" + useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <svg className={loading ? "ffm ffm-loading" : "ffm"} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" style={{ flexShrink: 0, display: "block", overflow: "visible" }}>
      <defs>
        <linearGradient id={`${id}t`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#5B78FF" /><stop offset="1" stopColor="#2238C9" /></linearGradient>
        <linearGradient id={`${id}h`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#FFFFFF" stopOpacity="0.28" /><stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0" /></linearGradient>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FFFFFF" /><stop offset="1" stopColor="#E4EAFF" /></linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#EEF2FF" /><stop offset="1" stopColor="#C9D5FF" /></linearGradient>
        <filter id={`${id}s`} x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="2" stdDeviation="2" floodColor="#0B1680" floodOpacity="0.35" /></filter>
      </defs>
      <rect width="100" height="100" rx="26" fill={`url(#${id}t)`} />
      <rect width="100" height="100" rx="26" fill={`url(#${id}h)`} />
      <g filter={`url(#${id}s)`} transform="translate(-4.5 -1)">
        <path className="ffm-top" fill={`url(#${id}a)`} d="M24 30C24 22 30 16 38 16H80C84 16 85.5 20 83 23C77 32 68 38 56 38H41C33 38 27 41 24 47Z" />
        <path className="ffm-bot" fill={`url(#${id}b)`} d="M24 60C24 51 30 45 39 45H68C72 45 73.5 49 71 52C66 59 58 63 49 63H46C38 63 33 67 31 74L28.8 83C28 86 24 86 24 82Z" />
      </g>
    </svg>
  );
}

// Mainnet pages sit on a soft white -> lilac-blue wash; testnet and the landing page keep the plain background.
const MAINNET_BG = [
  "radial-gradient(60% 55% at 0% 0%, #FFFFFF 0%, rgba(255,255,255,0) 100%)",
  "radial-gradient(55% 60% at 100% 15%, rgba(176,194,247,0.85) 0%, rgba(176,194,247,0) 100%)",
  "radial-gradient(50% 45% at 40% 100%, rgba(198,188,244,0.75) 0%, rgba(198,188,244,0) 100%)",
  "radial-gradient(45% 45% at 100% 100%, rgba(150,172,245,0.8) 0%, rgba(150,172,245,0) 100%)",
  "linear-gradient(160deg, #F7F8FD 0%, #E6EBFA 100%)",
].join(", ");

function PastelBackground({ mainnet = false }: { mainnet?: boolean }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 0, overflow: "hidden", background: mainnet ? MAINNET_BG : "#F6F5F2" }}>
    </div>
  );
}

/* ---------- Error boundary: prevents a full blank white screen on a render crash ---------- */
class AppErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message: string }> {
  state = { hasError: false, message: "" };
  static getDerivedStateFromError(err: unknown) {
    return { hasError: true, message: err instanceof Error ? err.message : "Something went wrong." };
  }
  componentDidCatch(err: unknown) {
    console.error("FlowFi render error:", err);
    // After a new deploy, a tab opened on the old version asks for page chunks that no longer
    // exist. That isn't a real crash: reload once to get the new version (at most once a minute,
    // so a genuine failure can't cause a reload loop).
    const msg = err instanceof Error ? err.message : String(err);
    if (/dynamically imported module|Importing a module script failed|Failed to fetch dynamically/i.test(msg)) {
      try {
        const last = Number(sessionStorage.getItem("flowfi-chunk-reload") || 0);
        if (Date.now() - last > 60000) {
          sessionStorage.setItem("flowfi-chunk-reload", String(Date.now()));
          window.location.reload();
        }
      } catch { /* storage blocked: show the normal error screen */ }
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, background: MAINNET_BG, padding: "2rem", textAlign: "center", fontFamily: "'Geist', system-ui, sans-serif" }}>
          <FlowFiMark size={64} />
          <h1 style={{ fontFamily: "'Bricolage Grotesque', 'Geist', sans-serif", fontSize: 32, fontWeight: 700, letterSpacing: "-0.03em", color: "#0F1B3D", marginTop: 10 }}>Something went wrong</h1>
          <p style={{ fontSize: 16, lineHeight: 1.6, color: "#4C5677", maxWidth: 440 }}>This page stopped working. Your assets stay in your wallet, and a transfer that is already on its way continues.</p>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10, marginTop: 8 }}>
            <button onClick={() => window.location.reload()} style={{ font: "inherit", padding: "14px 28px", borderRadius: 999, border: "none", background: "#3D5AF1", color: "#fff", fontSize: 15, fontWeight: 600, cursor: "pointer" }}>Reload page</button>
            <a href="/" style={{ padding: "13px 26px", borderRadius: 999, border: "1px solid #DCE3FB", background: "rgba(255,255,255,0.75)", color: "#0F1B3D", fontSize: 15, fontWeight: 600, textDecoration: "none" }}>Go to Home</a>
          </div>
          <code style={{ marginTop: 14, maxWidth: 520, fontSize: 12, color: "#7A83A3", overflowWrap: "anywhere" }}>{this.state.message.slice(0, 200)}</code>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppInner() {
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [guestMode, setGuestMode] = useState(OPENED.tab !== "home");
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [showAssistant, setShowAssistant] = useState(false); // "Use from ChatGPT"
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [isMobile, setIsMobile] = useState(() => typeof window !== "undefined" && window.innerWidth <= 860);
  // Short screens (laptops): tighter page header so the main action fits without scrolling.
  const [isShort, setIsShort] = useState(() => typeof window !== "undefined" && window.innerHeight <= 820);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    function onResize() { setIsMobile(window.innerWidth <= 860); setIsShort(window.innerHeight <= 820); }
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  const [tab, setTab] = useState<Tab>(OPENED.tab);
  // Whose print is on screen (/print/0x…); null = the page's own default.
  const [printOf, setPrintOf] = useState<string | null>(OPENED.address);
  useEffect(() => {
    if (PAY_LINK_STATUS === "invalid") showToast("This payment link isn't valid. Ask the sender for a new one.", "error");
    else if (PAY_LINK_STATUS === "ok") showToast("Payment request received. It opens in Send once your wallet is connected.", "info");
  }, []);
  // What an opened ?do= link asks for, in words, until it is on screen. Without a wallet the connect window opens with it;
  // a wallet from the last visit gets a moment to come back by itself first.
  const [linkSays, setLinkSays] = useState<string | null>(null);
  useEffect(() => {
    if (!JOB_LINK) return;
    let timer: ReturnType<typeof setTimeout> | undefined, on = true;
    import("./jobLink").then(({ readJob }) => {
      const kept = seeJobLink(), job = kept && readJob(kept);
      if (!on || !job) return;
      if (job === "invalid") { dropJobLink(); showToast("This link isn't complete or has a mistake in it. You can tell the Copilot what you want instead.", "error"); return; }
      setLinkSays(job.says);
      timer = setTimeout(() => { if (!walletAddressRef.current) askToConnect(); }, localStorage.getItem("flowfi-last-wallet-rdns") ? 2500 : 300);
    }).catch(() => { /* the page still works; the Copilot opens the link when a wallet is connected */ });
    return () => { on = false; clearTimeout(timer); };
  }, []);
  // The address bar always names the screen: opening one adds a step to the browser's history, and Back returns to it.
  const onLanding = !wallet && !guestMode;
  useEffect(() => {
    const wanted = onLanding ? "/" : pathOf({ tab, address: printOf });
    if (pathOf(placeOf(window.location.pathname)) !== wanted) {
      window.history.pushState(null, "", wanted);
      window.scrollTo(0, 0);
    }
    document.title = ROUTES[onLanding ? "home" : tab].title;
  }, [tab, printOf, onLanding]);
  useEffect(() => {
    const onPop = () => {
      const place = placeOf(window.location.pathname);
      setTab(place.tab);
      setPrintOf(place.address);
      setGuestMode(place.tab !== "home"); // only matters without a wallet: "/" is then the front page
      setMobileMenuOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const [mainnetBalances, setMainnetBalances] = useState<Balances>(NO_BALANCES);
  // Goes up when a different account takes over, so nothing typed or shown for the old one stays on the page.
  const [accountTurn, setAccountTurn] = useState(0);
  const [copied, setCopied] = useState(false);
  const [nickname, setNicknameState] = useState<string | null>(null);

  // The connected address, for code that runs later than the render it was written in.
  const walletAddressRef = useRef<string | undefined>(undefined);
  useEffect(() => { walletAddressRef.current = wallet?.address; }, [wallet?.address]);

  // Where connecting leads: a locked page that was asked for, else the page the user is on. Whatever they typed there stays.
  const wantedTab = useRef<Tab | null>(null);
  const tabRef = useRef(tab);
  useEffect(() => { tabRef.current = tab; }, [tab]);
  function askToConnect(next: Tab | null = null) {
    wantedTab.current = next;
    setShowConnectModal(true);
  }
  const closeAssistant = useCallback(() => setShowAssistant(false), []);
  function closeConnect() {
    wantedTab.current = null;
    setShowConnectModal(false);
  }

  /** `silent`: the wallet of the last visit came back by itself, which is nothing to announce. */
  function handleConnected(provider: EIP1193Provider, address: string, walletName: string, silent = false) {
    const before = walletAddressRef.current;
    if (before && before.toLowerCase() !== address.toLowerCase()) {
      setMainnetBalances(NO_BALANCES);
      setAccountTurn((n) => n + 1);
    }
    // A payment request opens in Home's Send screen and a link with something to do in the Copilot there, so those come first.
    const linked = seeJobLink() !== null, next = hasPayLink() || linked ? "home" : wantedTab.current ?? tabRef.current;
    wantedTab.current = null;
    setWallet({ provider: withTxTracking(provider), address, walletName });
    setGuestMode(false);
    setShowConnectModal(false);
    setLinkSays(null);
    setTab(next);
    if (!silent) showToast("Wallet connected", "success");
    // The welcome is for people who arrive at Home. In the middle of a swap or a bridge it would only be in the way.
    if (next === "home" && !linked && !hasSeenOnboarding()) setShowOnboarding(true);
  }

  // Silently check whether the wallet from a previous session is still authorized —
  // no popup, just a background eth_accounts check. Runs on load regardless of
  // whether the connect modal is open, so a page refresh doesn't drop the session.
  useEffect(() => {
    const lastRdns = localStorage.getItem("flowfi-last-wallet-rdns");
    if (!lastRdns) return;
    if (lastRdns === "walletconnect") {
      restoreWalletConnect()
        .then((p) => { if (p) handleConnected(p as unknown as EIP1193Provider, p.accounts[0], "WalletConnect", true); })
        .catch(() => {});
      return;
    }
    (async () => {
      const found = await discoverWallets();
      // Reconnect silently only when exactly one wallet claims this name. Names are self-reported,
      // so with two claimants the user picks in the connect window instead.
      const matches = found.filter((w) => w.info.rdns === lastRdns);
      if (matches.length !== 1) return;
      const match = matches[0];
      try {
        const accounts = (await match.provider.request({ method: "eth_accounts", params: undefined })) as string[];
        if (accounts[0]) handleConnected(match.provider, accounts[0], match.info.name, true);
      } catch {
        // Silent check failed — just show the normal connect screen.
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Circle Wallet was removed: clear its old sign-in record (email + address) from this browser.
  useEffect(() => {
    // The bell used to store every message it had shown.
    try { localStorage.removeItem("flowfi_circle_wallet_live"); localStorage.removeItem("flowfi-notifications"); } catch { /* ignore */ }
  }, []);

  useActivityWatch(wallet?.address, () => { if (wallet) loadMainnetBalances(wallet.address); });
  function openFromBell(w: Where) { askOpen(w); setTab(w.tab); }

  // No wallet any more: back to the front page. Connecting again starts from Home.
  function leave() {
    setWallet(null);
    setGuestMode(false);
    setTab("home");
  }

  // Follow account switches in the wallet (MetaMask, Rabby, WalletConnect...). Without this the
  // app kept showing balances for, and building transactions from, the old address.
  // The nickname belongs to one address: reload it whenever the connected address changes.
  useEffect(() => {
    try { setNicknameState(wallet?.address ? getNickname(wallet.address) : null); } catch { setNicknameState(null); }
  }, [wallet?.address]);
  useEffect(() => {
    type Listener = (accounts: string[]) => void;
    const p = wallet?.provider as unknown as { on?: (e: string, f: Listener) => void; removeListener?: (e: string, f: Listener) => void } | undefined;
    if (!p?.on) return;
    let active = true;
    const onAccounts: Listener = (accounts) => {
      if (!active) return; // an old wallet's event can't touch the wallet connected now
      if (!Array.isArray(accounts)) return;
      const next = accounts[0];
      if (next !== undefined && !(typeof next === "string" && /^0x[0-9a-fA-F]{40}$/.test(next))) return;
      if (!next) { localStorage.removeItem("flowfi-last-wallet-rdns"); leave(); return; }
      if (walletAddressRef.current && walletAddressRef.current.toLowerCase() !== next.toLowerCase()) {
        // Never show the old account's balances under the new address, even for a moment.
        setMainnetBalances(NO_BALANCES);
        setAccountTurn((n) => n + 1);
      }
      setWallet((w) => (w && w.address.toLowerCase() !== next.toLowerCase() ? { ...w, address: next } : w));
    };
    p.on("accountsChanged", onAccounts);
    return () => { active = false; p.removeListener?.("accountsChanged", onAccounts); };
  }, [wallet?.provider]);

  // MetaMask only exposes accounts the user connected to this site: switching to an unconnected
  // account in the extension keeps the site on the old one. This opens the wallet's own account
  // picker so the user can choose which account FlowFi uses.
  async function switchAccount() {
    const p = wallet?.provider;
    if (!p) return;
    try {
      await p.request({ method: "wallet_requestPermissions", params: [{ eth_accounts: {} }] } as never);
      const accounts = (await p.request({ method: "eth_accounts" })) as string[];
      const next = accounts?.[0];
      if (!next || !/^0x[0-9a-fA-F]{40}$/.test(next)) return;
      if (wallet && wallet.address.toLowerCase() !== next.toLowerCase()) {
        setMainnetBalances(NO_BALANCES);
        setAccountTurn((n) => n + 1);
        setWallet((w) => (w ? { ...w, address: next } : w));
        showToast("Account switched", "success");
      }
    } catch {
      // User closed the picker, or this wallet doesn't support it — nothing changes.
    }
  }

  function disconnectWallet() {
    localStorage.removeItem("flowfi-last-wallet-rdns");
    const p = wallet?.provider as unknown as { disconnect?: () => Promise<void> } | undefined;
    if (wallet?.walletName === "WalletConnect" && p?.disconnect) p.disconnect().catch(() => {});
    leave();
  }

  function goToTab(id: Tab) {
    if (isMobile) setMobileMenuOpen(false);
    if (!wallet && !GUEST_TABS.includes(id)) {
      // This page needs a browser wallet. Offer to connect one in place instead of
      // dropping guest mode, which used to throw guests all the way back to the landing page.
      askToConnect(id);
      return;
    }
    if (id === "print") setPrintOf(null);
    setTab(id);
  }

  /** The logo: Home with a wallet, the front page without one. */
  function goHome() {
    setMobileMenuOpen(false);
    setTab("home");
    if (!wallet) setGuestMode(false);
  }

  // From the live map to the Bridge, with the chain already chosen when the Bridge supports it as a source.
  function bringFrom(chain?: { bridgeKey?: string }) {
    if (chain?.bridgeKey === "sui") { try { sessionStorage.setItem("flowfi-bridge-mode", "sui"); } catch { /* ignore */ } }
    else if (chain?.bridgeKey) setCopilotPrefill({ kind: "bridge", fromChain: chain.bridgeKey, amount: "" });
    if (!wallet) setGuestMode(true);
    setTab("mainnetbridge");
  }

  // Only the newest balance request may show: an old account's slow answer must not overwrite the new one.
  const mainnetBalanceReq = useRef(0);
  // A balance that couldn't be read keeps its last known value; without one it stays unknown (null + failed), so a funded
  // wallet is never shown as empty because the network didn't answer.
  // On Arc, native USDC (18 decimals, the gas token) and the ERC-20 USDC contract at 0x3600… (6 decimals) are two views of
  // ONE underlying balance, not separate money (per Arc's docs), so only the ERC-20 figure is read.
  async function loadMainnetBalances(address: string) {
    const req = ++mainnetBalanceReq.current;
    const got = await loadWalletAmounts(address as `0x${string}`);
    if (req !== mainnetBalanceReq.current) return;
    const two = (v: bigint | null) => (v === null ? null : formatUsdcErc20(v).toFixed(2));
    setMainnetBalances((old) => ({
      usdc: two(got.usdc) ?? old.usdc,
      eurc: two(got.eurc) ?? old.eurc,
      usyc: two(got.usyc) ?? old.usyc,
      cirbtc: got.cirbtc === null ? old.cirbtc : formatUnits(got.cirbtc, 8),
      failed: Object.values(got).some((v) => v === null),
    }));
  }

  useEffect(() => {
    if (wallet) {
      loadMainnetBalances(wallet.address);
    }
  }, [wallet]);

  // Refresh mainnet balances when landing on Home/Dashboard and every 30s while the page is in use,
  // so a swap or bridge made elsewhere shows up without a page reload.
  useEffect(() => {
    if (!wallet || (tab !== "home" && tab !== "dashboardmainnet")) return;
    loadMainnetBalances(wallet.address);
    return everyWhileUsed(() => loadMainnetBalances(wallet.address), 30_000);
  }, [wallet, tab]);

  function copyAddress() {
    if (!wallet) return;
    navigator.clipboard.writeText(wallet.address);
    setCopied(true);
    showToast("Address copied", "success");
    setTimeout(() => setCopied(false), 1500);
  }

  const shortAddr = wallet ? wallet.address.slice(0, 6) + "..." + wallet.address.slice(-4) : "";

  const sharedStyle = (
    <style>{`
      :root {
        --text-primary: #111827;
        --text-secondary: #374151;
        --text-body: #4B5563;
        --text-muted: #6B7280;
        --text-placeholder: #9CA3AF;
        --primary: #3D5AF1;
      }
      * { font-family: 'Geist', system-ui, -apple-system, 'Segoe UI', sans-serif; }
      .flowfi-display, .flowfi-display * { font-family: 'Bricolage Grotesque', 'Geist', sans-serif !important; }
      .flowfi-mono { font-family: 'Geist Mono', ui-monospace, monospace !important; }
      button:not(:disabled) { transition: transform 0.12s ease, opacity 0.12s ease, box-shadow 0.12s ease; }
      button:not(:disabled):hover { transform: translateY(-1px); }
      button:not(:disabled):active { transform: translateY(0px) scale(0.98); }
      a { transition: transform 0.12s ease, opacity 0.12s ease; }
      input, select { transition: border-color 0.15s ease, box-shadow 0.15s ease; }
      input:focus, select:focus { box-shadow: 0 0 0 3px rgba(61,90,241,0.15); }
      input[type="number"]::-webkit-outer-spin-button,
      input[type="number"]::-webkit-inner-spin-button {
        -webkit-appearance: none;
        margin: 0;
      }
      input[type="number"] {
        -moz-appearance: textfield;
      }
      input::placeholder { color: #9CA3AF; }
      @media (max-width: 860px) {
        html, body, #root { overflow-x: auto; max-width: 100vw; }
      }
      @keyframes flowfi-fade-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
      .flowfi-page { animation: flowfi-fade-in 0.25s ease-out; }
      @keyframes flowfi-skeleton-pulse { 0%, 100% { opacity: 0.4; } 50% { opacity: 0.8; } }
      .flowfi-skeleton { display: inline-block; background: rgba(139,92,246,0.1); border-radius: 4px; animation: flowfi-skeleton-pulse 1.4s ease-in-out infinite; }
      @keyframes flowfi-drift-a { 0% { transform: translate(0%, 0%) scale(1); } 50% { transform: translate(6%, 8%) scale(1.1); } 100% { transform: translate(0%, 0%) scale(1); } }
      @keyframes flowfi-drift-b { 0% { transform: translate(0%, 0%) scale(1); } 50% { transform: translate(-7%, 5%) scale(0.95); } 100% { transform: translate(0%, 0%) scale(1); } }
      .flowfi-blob-a { animation: flowfi-drift-a 20s ease-in-out infinite; }
      .flowfi-blob-b { animation: flowfi-drift-b 24s ease-in-out infinite; }
      @keyframes flowfi-ticker-scroll { from { transform: translateX(0); } to { transform: translateX(-50%); } }
      .flowfi-ticker-track { animation: flowfi-ticker-scroll 20s linear infinite; }
      .ffm { transition: transform .35s cubic-bezier(.2,.8,.2,1); }
      .ffm .ffm-top, .ffm .ffm-bot { transform-box: fill-box; transform-origin: left center; transition: transform .35s cubic-bezier(.2,.8,.2,1); }
      .ffm .ffm-top { animation: ffm-in-top .7s cubic-bezier(.2,.8,.2,1) both; }
      .ffm .ffm-bot { animation: ffm-in-bot .7s cubic-bezier(.2,.8,.2,1) .12s both; }
      .ffm:hover { transform: scale(1.06); }
      .ffm:hover .ffm-top { transform: translate(4px, -3px); }
      .ffm:hover .ffm-bot { transform: translate(-2px, 3px); }
      .ffm-loading .ffm-top { animation: ffm-load-top 1.2s ease-in-out infinite; }
      .ffm-loading .ffm-bot { animation: ffm-load-bot 1.2s ease-in-out infinite; }
      @keyframes ffm-in-top { from { opacity: 0; transform: translateX(-30%) scaleX(.6); } to { opacity: 1; transform: none; } }
      @keyframes ffm-in-bot { from { opacity: 0; transform: translateX(-30%) scaleX(.6); } to { opacity: 1; transform: none; } }
      @keyframes ffm-load-top { 0%, 100% { transform: scaleX(.35); opacity: .5; } 50% { transform: none; opacity: 1; } }
      @keyframes ffm-load-bot { 0%, 100% { transform: none; opacity: 1; } 50% { transform: scaleX(.35); opacity: .5; } }
      @media (prefers-reduced-motion: reduce) { .ffm, .ffm .ffm-top, .ffm .ffm-bot { animation: none !important; transition: none !important; } }
      @keyframes flowfi-dot-pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.35; } }
      .flowfi-live-dot { animation: flowfi-dot-pulse 1.6s ease-in-out infinite; }
      @keyframes flowfi-shimmer { 0% { background-position: 200% center; } 100% { background-position: -200% center; } }
      @keyframes flowfi-ribbon { 0% { background-position: 0% center; } 100% { background-position: 200% center; } }
      .flowfi-shimmer-title { position: relative; display: inline-block; font-size: clamp(32px, 6vw, 46px); font-weight: 900; letter-spacing: -1px; line-height: 1.1; padding-bottom: 6px; background: linear-gradient(100deg, #5B21B6 0%, #6D5EF7 30%, #B7A6FF 45%, #6D5EF7 60%, #5B21B6 100%); background-size: 250% 100%; -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; color: transparent; animation: flowfi-shimmer 3.5s linear infinite; }
      .flowfi-shimmer-title::after { content: ""; position: absolute; left: 0; bottom: 0; width: 100%; height: 3px; border-radius: 999px; background: linear-gradient(90deg, rgba(109,94,247,0) 0%, #6D5EF7 25%, #B7A6FF 50%, #6D5EF7 75%, rgba(109,94,247,0) 100%); background-size: 200% 100%; animation: flowfi-ribbon 2.8s linear infinite; }
      @media (prefers-reduced-motion: reduce) { .flowfi-shimmer-title, .flowfi-shimmer-title::after { animation: none; } }
      /* Short laptop screens: the front page's buttons fit without scrolling. */
      @media (min-width: 861px) and (max-height: 720px) {
        .ff-land-top { padding-block: 0.75rem !important; }
        .ff-land-hero { padding-top: 0.5rem !important; }
        .ff-land-hero h1, .ff-land-hero .ff-land-badge { margin-bottom: 16px !important; }
        .ff-land-hero h1 + p { margin-bottom: 24px !important; }
        .ff-land-actions { gap: 16px !important; }
      }
      @media (max-height: 820px) { .flowfi-shimmer-title { font-size: 26px; padding-bottom: 4px; } }
      @keyframes flowfi-float { 0%, 100% { transform: translateY(0) rotate(0deg); } 50% { transform: translateY(-14px) rotate(0.8deg); } }
      .flowfi-float { animation: flowfi-float 7s ease-in-out infinite; will-change: transform; }
      @keyframes flowfi-chip { 0%, 30% { background-color: #6D5EF7; color: #ffffff; border-color: #6D5EF7; box-shadow: 0 6px 16px rgba(109,94,247,0.35); } 36%, 100% { background-color: #ffffff; color: #4B5563; border-color: #E5DEFA; box-shadow: none; } }
      .flowfi-chip { animation: flowfi-chip 6s ease-in-out infinite; }
      @media (prefers-reduced-motion: reduce) { .flowfi-float, .flowfi-chip { animation: none; } }
      .flowfi-glow-card { transition: box-shadow 0.2s ease, transform 0.2s ease; }
      .flowfi-glow-card:hover { box-shadow: 0 8px 30px rgba(139,92,246,0.15); transform: translateY(-2px); }
      .flowfi-shimmer-title { background-image: linear-gradient(100deg, #2B45C9 0%, #3D5AF1 30%, #9DB1FF 45%, #3D5AF1 60%, #2B45C9 100%) !important; }
      .flowfi-shimmer-title::after { background-image: linear-gradient(90deg, rgba(61,90,241,0) 0%, #3D5AF1 25%, #9DB1FF 50%, #3D5AF1 75%, rgba(61,90,241,0) 100%) !important; }
    `}</style>
  );

 if (!wallet && !guestMode) {
  const exploreAs = (t: Tab) => { if (t === "print") setPrintOf(null); setGuestMode(true); setTab(t); };
  return (
    <div style={{ minHeight: "100vh", color: "#111827", position: "relative" }}>
      {sharedStyle}
      <PastelBackground />

      <header className="ff-land-top" style={{ position: "relative", zIndex: 1, display: "flex", justifyContent: "space-between", alignItems: "center", padding: isMobile ? "1.25rem 1rem" : "1.5rem 3rem", maxWidth: 1320, margin: "0 auto" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <FlowFiMark size={34} />
          <div className="flowfi-display" style={{ fontSize: 19, fontWeight: 700, lineHeight: 1.1, color: "#111827" }}>Flow<span style={{ color: "#3D5AF1" }}>Fi</span></div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
          <div style={{ display: isMobile ? "none" : "inline-flex", alignItems: "center", gap: 7, padding: "6px 14px", borderRadius: 999, border: "1px solid #E5DEFA", fontSize: 11.5, fontWeight: 700, whiteSpace: "nowrap", color: "#374151" }}>
            <span className="flowfi-live-dot" style={{ width: 6, height: 6, borderRadius: "50%", background: "#22C55E" }} />
            ARC MAINNET LIVE
          </div>
          <a href={docsLink("/")} target="_blank" rel="noopener noreferrer" style={{ color: "#3D5AF1", fontSize: 14, textDecoration: "none", fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 6 }}><BookOpen size={15} strokeWidth={2} />Docs</a>
          <a href="https://github.com/sekuler/flowfi" target="_blank" rel="noopener noreferrer" style={{ color: "#4B5563", fontSize: 14, textDecoration: "none", fontWeight: 600 }}>Explore</a>
        </div>
      </header>

      <div className="ff-land-hero" style={{ position: "relative", zIndex: 1, maxWidth: 1320, margin: "0 auto", padding: isMobile ? "1.5rem 1rem 2rem" : "1rem 3rem 3rem", display: "flex", alignItems: "center", gap: "2.5rem", flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 520px", minWidth: isMobile ? 0 : 320 }}>
          <div className="ff-land-badge" style={{ display: "inline-flex", alignItems: "center", padding: "9px 20px", borderRadius: 30, background: "rgba(255,255,255,0.75)", border: "1px solid rgba(61,90,241,0.2)", fontSize: 12.5, fontWeight: 600, color: "#3D5AF1", marginBottom: 24, letterSpacing: "2.5px" }}>
            <img src="/logos/arc.jpg" alt="Arc" style={{ width: 24, height: 24, borderRadius: "50%", objectFit: "cover", marginRight: 10 }} />
            ON ARC MAINNET
          </div>
          <h1 className="flowfi-display" style={{ fontSize: isMobile ? "clamp(38px, 11vw, 56px)" : "clamp(44px, 4.5vw, 68px)", whiteSpace: isMobile ? "normal" : "nowrap", fontWeight: 800, lineHeight: 1.06, letterSpacing: "-2px", marginBottom: 24, color: "#111827" }}>
            Do more with USDC.<br />
            <span style={{ background: "linear-gradient(90deg, #7C3AED, #3B82F6)", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", backgroundClip: "text" }}>All in one flow.</span>
          </h1>
          <p style={{ fontSize: isMobile ? 18 : 20, color: "#4B5563", lineHeight: 1.65, maxWidth: 520, marginBottom: 30 }}>
            Bring your assets to Arc from Ethereum, Base, Solana, Sui and more, and put them to work there. You sign every step in your own wallet.
          </p>
          <div className="ff-land-actions" style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 20, marginBottom: 28 }}>
            <button className="ff-magnet" onClick={() => askToConnect()}
              style={{ padding: "1.25rem 2.6rem", borderRadius: 18, border: "none", background: "linear-gradient(90deg, #7C3AED, #3B82F6)", color: "#ffffff", fontSize: 19, fontWeight: 700, boxShadow: "0 8px 24px rgba(109,94,247,0.4)", cursor: "pointer", display: "flex", alignItems: "center", gap: 10 }}>
              <RollText text="Connect Wallet" /> <span>→</span>
            </button>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              {([
                { w: "Bridge", t: "mainnetbridge", Icon: Zap },
                { w: "Swap", t: "mainnetswap", Icon: ArrowLeftRight },
                { w: "Earn", t: "morphomainnet", Icon: BarChart3 },
              ] as const).map(({ w, t, Icon }, i) => (
                <button key={w} type="button" className="flowfi-chip" onClick={() => exploreAs(t)} style={{ animationDelay: `${i * 2}s`, display: "inline-flex", alignItems: "center", gap: 8, padding: "12px 20px", borderRadius: 14, border: "1px solid #E5DEFA", backgroundColor: "#ffffff", color: "#4B5563", fontSize: 16, fontWeight: 700, cursor: "pointer" }}>
                  <Icon size={18} /> {w}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              <button onClick={() => { setGuestMode(true); setTab("mainnetbridge"); }}
                style={{ background: "none", border: "none", color: "#6D5EF7", fontSize: 14, fontWeight: 600, cursor: "pointer", padding: 0 }}>
                Try it without a wallet →
              </button>
              <a href="https://youtu.be/ECRQsVKIiNM" target="_blank" rel="noopener noreferrer"
                style={{ display: "flex", alignItems: "center", gap: 6, color: "#6D5EF7", fontSize: 14, fontWeight: 600, textDecoration: "none" }}>
                <span style={{ fontSize: 11 }}>▶</span> Watch Demo
              </a>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "6px 10px", fontSize: 13, fontWeight: 600, color: "#4B5563" }}>
              {["Circle Alliance Member", "Live on Arc Mainnet", "Self-custody by default"].map((t, i) => (
                <span key={t} style={{ display: "inline-flex", alignItems: "center", gap: 10 }}>
                  {i > 0 && <span style={{ width: 4, height: 4, borderRadius: "50%", background: "#C3CCEA" }} />}{t}
                </span>
              ))}
            </div>
            <LiveBlock />
          </div>
        </div>

        <div style={{ flex: "1 1 520px", minWidth: isMobile ? 0 : 320, display: "flex", justifyContent: "center" }}>
          <HeroVisual onOpen={(d) => exploreAs(d === "swap" ? "mainnetswap" : d === "earn" ? "morphomainnet" : "mainnetbridge")} />
        </div>
      </div>

      <div style={{ position: "relative", zIndex: 1, maxWidth: 1320, margin: "0 auto", padding: isMobile ? "0 1rem 2rem" : "0 3rem 2.5rem" }}>
        <CircleAllianceCard variant="landing" isMobile={isMobile} />
      </div>

      <EcosystemStrip />

      <div style={{ position: "relative", zIndex: 1, maxWidth: 1200, margin: "0 auto", padding: "0 3rem 3.5rem" }}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: "2.5rem 3rem", paddingTop: 24, borderTop: "1px solid #E5DEFA" }}>
          {[
            { title: "Fast Transactions", sub: "Seconds, not minutes", Icon: Zap },
            { title: "Routes compared for you", sub: "LI.FI, Relay, Eco and Circle CCTP", Icon: Repeat },
            { title: "Secure & Transparent", sub: "Self-custody by default", Icon: ShieldCheckIcon },
            { title: "Easy to Use", sub: "DeFi for everyone", Icon: Sparkles },
          ].map((f) => (
            <div key={f.title} style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <div style={{ width: 44, height: 44, borderRadius: 12, background: "rgba(109,94,247,0.08)", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <f.Icon size={19} color="#6D5EF7" />
              </div>
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700, color: "#111827" }}>{f.title}</div>
                <div style={{ fontSize: 12, color: "#6B7280" }}>{f.sub}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <LandingMap onConnect={() => askToConnect()} onBridge={() => exploreAs("mainnetbridge")} />
      <LandingPrint onOpen={() => exploreAs("print")} />
      <LandingLive onBring={bringFrom} onOpen={() => exploreAs("live")} />
      <WhyFlowFi />
      <HowItWorks />
      {SHOW_SMALL_FEATURE_CARDS && (
      <FeatureCards items={LANDING_FEATURES} icons={LANDING_FEATURE_ICONS} onOpen={(title) => {
        if (title === "Circle CCTP V2") { try { sessionStorage.setItem("flowfi-bridge-mode", "cctp"); } catch { /* ignore */ } exploreAs("mainnetbridge"); }
        else if (title === "LI.FI Aggregation") exploreAs("mainnetbridge");
        else if (title === "Native USDC on Arc") exploreAs("mainnetswap");
        else setShowConnectModal(true);
      }} />
      )}
      <ProductShowcase onOpen={() => exploreAs("mainnetbridge")} />
      <SecuritySection />
      <AgentSection />
      <Faq />
      <ClosingCta onConnect={() => askToConnect()} onExplore={() => exploreAs("mainnetbridge")} />
      <LandingReveal />
      <LandingFx />

      <div style={{ position: "relative", zIndex: 1 }}>
        <SiteFooter mark={<FlowFiMark size={106} />} product={[
          { label: "Live App", href: "#top" },
          { label: "Watch Demo", href: "https://youtu.be/ECRQsVKIiNM" },
        ]} />
      </div>
      <ToastContainer />
      {showConnectModal && <ConnectModal onClose={closeConnect} onConnected={handleConnected} todo={linkSays} />}
    </div>
  );
}

  const connectButton = (
    <button onClick={() => askToConnect()}
      style={{ padding: "8px 16px", borderRadius: 999, border: "none", background: "#3D5AF1", color: "#fff", fontSize: 12.5, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}>
      Connect Wallet
    </button>
  );

  return (
    <div style={{ minHeight: "calc(100vh / var(--ff-zoom, 1))", display: "flex", color: "#111827", position: "relative" }}>
      {sharedStyle}
      {/* Laptop-sized screens show the app at 85%, so it looks as roomy as on a large monitor. */}
      <style>{"@media (min-width: 861px) and (max-width: 1599px) { :root { zoom: 0.85; --ff-zoom: 0.85; } }"}</style>
      <PastelBackground mainnet />
      <ToastContainer />
      {isMobile && mobileMenuOpen && (
        <div onClick={() => setMobileMenuOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(17,24,39,0.4)", zIndex: 3 }} />
      )}
      <aside style={{
        width: 252, height: "calc(100vh / var(--ff-zoom, 1))", background: "rgba(255,255,255,0.98)", backdropFilter: "blur(24px)",
        boxShadow: isMobile ? "0 0 32px rgba(17,24,39,0.2)" : "1px 0 0 rgba(109,94,247,0.08)",
        display: "flex", flexDirection: "column", padding: "1.4rem 0 0.8rem", overflow: "hidden",
        position: isMobile ? "fixed" : "sticky", top: 0, left: isMobile && !mobileMenuOpen ? -272 : 0, zIndex: 4,
        transition: "left 0.2s ease", flexShrink: 0,
      }}>
        <style>{SIDEBAR_CSS}</style>
        <button type="button" className="ff-side-brand" onClick={goHome} aria-label="FlowFi home">
          <span className="ff-side-mark"><FlowFiMark size={42} /></span>
          <span className="flowfi-display ff-side-name">Flow<span style={{ color: "#3D5AF1" }}>Fi</span></span>
        </button>
        <div style={{ flex: 1, padding: "0 0.75rem", display: "flex", flexDirection: "column", overflowY: "auto" }}>
          {(() => {
            const renderGroup = ({ group, tabs }: (typeof TAB_GROUPS)[number]) => (
            <div key={group} style={{ marginBottom: 4 }}>
              {group !== "Mainnet" && <div className="ff-side-group">{group}</div>}
              {tabs.map(({ id, label, Icon }) => {
                const active = tab === id;
                const locked = !wallet && !GUEST_TABS.includes(id);
                return (
                  <button key={id} onClick={() => goToTab(id)} aria-current={active ? "page" : undefined}
                    className={`ff-side-row${active ? " on" : ""}${locked ? " locked" : ""}`}>
                    <i><Icon size={17} strokeWidth={1.8} /></i>
                    <span style={{ flex: 1 }}>{label}</span>
                    {locked && <Lock size={11} />}
                  </button>
                );
              })}
            </div>
            );
            return (
              <>
                {TAB_GROUPS.map(renderGroup)}
                <div style={{ marginBottom: 4 }}>
                  <div className="ff-side-group">Resources</div>
                  <button type="button" className="ff-side-row" onClick={() => { setMobileMenuOpen(false); setShowAssistant(true); }}>
                    <i><MessageSquareText size={17} strokeWidth={1.8} /></i>
                    <span style={{ flex: 1 }}>Use from ChatGPT</span>
                  </button>
                  <a href={docsLink("/")} target="_blank" rel="noopener noreferrer" className="ff-side-row ff-side-docs">
                    <i><BookOpen size={17} strokeWidth={1.8} /></i>
                    <span style={{ flex: 1 }}>Docs</span>
                    <ArrowUpRight size={14} className="ff-side-ext" />
                  </a>
                </div>
              </>
            );
          })()}
        </div>
        <div style={{ padding: "0.5rem 0.75rem", marginTop: "auto" }}>
          <a href={docsLink("/help/faq")} target="_blank" rel="noopener noreferrer" className="ff-side-row">
            <i><HelpCircle size={17} strokeWidth={1.8} /></i> Help center
          </a>
          {wallet ? (
            <div className="ff-side-card">
              <div className="ff-side-card-title"><ShieldCheckIcon size={15} /> Self-custody wallet
                <a href={`https://arc.etherscan.io/address/${wallet.address}`} target="_blank" rel="noopener noreferrer" title="View on Arc's explorer" aria-label="View on Arc's explorer" style={{ marginLeft: "auto", display: "flex", padding: 2, color: "#FFFFFF" }}><ArrowUpRight size={15} /></a>
              </div>
              <div className="ff-side-card-sub">You sign every transaction</div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, padding: 7, borderRadius: 12, background: "rgba(255,255,255,0.15)" }}>
              <button onClick={copyAddress} title="Copy address" aria-label="Copy address"
                style={{ width: 32, height: 32, borderRadius: 9, border: "none", background: copied ? "#0E9F6E" : "#FFFFFF", color: copied ? "#FFFFFF" : "#3D5AF1", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14, fontWeight: 600, flexShrink: 0, cursor: "pointer" }}>
                {copied ? <Check size={16} /> : (nickname || wallet.address.slice(2)).charAt(0).toUpperCase()}
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <button onClick={() => {
                  const next = window.prompt("Set a local nickname (only visible to you, this browser only):", nickname ?? "");
                  if (next === null) return;
                  if (next.trim()) { setNicknameState(next.trim()); saveNickname(wallet.address, next.trim()); }
                  else { setNicknameState(null); clearNickname(wallet.address); }
                }} title="Click to set a nickname"
                  style={{ display: "block", maxWidth: "100%", padding: 0, background: "none", border: "none", cursor: "pointer", fontSize: 13, fontWeight: 600, color: "#FFFFFF", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textAlign: "left" }}>
                  {nickname || shortAddr.replace("...", "…")}
                </button>
              </div>
              {wallet.walletName !== "WalletConnect" && (
                <button onClick={switchAccount} title="Switch account" aria-label="Switch account"
                  style={{ width: 24, height: 30, padding: 0, borderRadius: 8, border: "none", background: "transparent", color: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                  <ArrowLeftRight size={14} />
                </button>
              )}
              <button onClick={disconnectWallet} title="Disconnect" aria-label="Disconnect"
                style={{ width: 24, height: 30, padding: 0, borderRadius: 8, border: "none", background: "transparent", color: "#FFFFFF", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", flexShrink: 0 }}>
                <Power size={14} />
              </button>
              </div>
            </div>
          ) : (
            <>
              <div style={{ fontSize: 10, color: "#8B7CF9", fontWeight: 700, letterSpacing: "1px", marginBottom: 4 }}>GUEST MODE</div>
              <p style={{ fontSize: 11.5, color: "#6B7280", margin: "0 0 10px 0", lineHeight: 1.5 }}>Browsing read-only. Connect a wallet to swap, bridge, and manage your own funds.</p>
              <button onClick={() => askToConnect()} style={{ fontSize: 12, color: "#fff", background: "#3D5AF1", border: "none", borderRadius: 999, padding: "7px 12px", cursor: "pointer", width: "100%", fontWeight: 700 }}>Connect Wallet</button>
            </>
          )}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 10px", padding: "0.6rem 0.9rem 0", justifyContent: "center" }}>
          {[
            { label: "Terms", file: "TERMS.md" },
            { label: "Privacy", file: "PRIVACY.md" },
            { label: "Risk", file: "RISK.md" },
            { label: "Security", file: "SECURITY.md" },
          ].map((doc) => (
            <a key={doc.file} href={`https://github.com/sekuler/flowfi/blob/main/${doc.file}`} target="_blank" rel="noopener noreferrer"
              style={{ fontSize: 9.5, color: "#9CA3AF", textDecoration: "none" }}>
              {doc.label}
            </a>
          ))}
        </div>
      </aside>

      <main style={{ flex: 1, minHeight: "calc(100vh / var(--ff-zoom, 1))", position: "relative", zIndex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
        <div style={{ flex: 1 }}>
        {isMobile && (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.85rem 1rem", background: "rgba(255,255,255,0.9)", backdropFilter: "blur(12px)", position: "sticky", top: 0, zIndex: 3, boxShadow: "0 1px 0 rgba(109,94,247,0.08)" }}>
            <button onClick={() => setMobileMenuOpen(true)} aria-label="Open menu" aria-expanded={mobileMenuOpen}
              style={{ display: "flex", alignItems: "center", justifyContent: "center", width: 40, height: 40, background: "none", border: "none", color: "#3D5AF1", cursor: "pointer", padding: 0 }}>
              <Menu size={22} />
            </button>
            <button type="button" onClick={goHome} aria-label="FlowFi home" style={{ display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", cursor: "pointer", padding: 4 }}>
              <FlowFiMark size={26} />
              <span className="flowfi-display" style={{ fontSize: 14, fontWeight: 700, color: "#111827" }}>Flow<span style={{ color: "#3D5AF1" }}>Fi</span></span>
            </button>
            <div style={{ minWidth: 40, display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
              {!wallet && connectButton}
              <ActivityCenter owner={wallet?.address} slim onOpen={openFromBell} onHistory={() => setTab("mainnethistory")} />
            </div>
          </div>
        )}
        {/* One slim strip: live prices, and what has no other place. The wallet itself lives in the side menu. */}
        <header style={{ display: "flex", alignItems: "center", gap: 8, minHeight: isMobile ? 36 : 48, paddingRight: isMobile ? 0 : 16, background: "#ffffff", borderBottom: "1px solid #E3E8FD", position: "relative", zIndex: 2 }}>
          <MarketTicker />
          {!isMobile && <>
            <HelpMenu tab={tab} />
            <ActivityCenter owner={wallet?.address} onOpen={openFromBell} onHistory={() => setTab("mainnethistory")} />
            {!wallet && connectButton}
          </>}
        </header>

        {wallet && <div style={{ padding: isMobile ? "0 1rem" : "0 2.5rem" }}><DelegationGuard address={wallet.address} provider={wallet.provider} /></div>}
        <div style={{ padding: isMobile ? "1rem" : isShort ? "1.25rem 2.5rem" : "2.5rem" }}>
          <div key={`${tab}-${accountTurn}`} className="flowfi-page" style={{ maxWidth: isMobile ? "100%" : (tab === "home" ? 1200 : tab === "dashboardmainnet" || tab === "mainnethistory" ? 1120 : tab === "gatewaymainnet" ? 1040 : tab === "live" || tab === "print" ? 1240 : 900), margin: "0 auto" }}>
            {/* Bridge and Swap open straight on the action box (no page title), like Relay. */}
            {tab !== "home" && !(["mainnetbridge", "mainnetswap", "morphomainnet", "live", "print"] as string[]).includes(tab) && <div style={{ marginBottom: isShort ? "1rem" : "2rem" }}>
              <h1 className="flowfi-display" style={{ fontSize: isShort ? 24 : 32, fontWeight: 600, color: "#16151C", marginBottom: isShort ? 2 : 6, letterSpacing: "-0.02em" }}>
                <span className="flowfi-shimmer-title">{tab === "gatewaymainnet" ? "Gateway" : tab === "dashboardmainnet" ? "Dashboard" : "History"}</span>
              </h1>
              <p style={{ fontSize: 13, color: "#6B7280" }}>
               {tab === "gatewaymainnet" ? "One balance for USDC, EURC and cirBTC across chains, powered by Circle Gateway" : tab === "dashboardmainnet" ? "Balances and activity on Arc and other chains" : "Recent transactions on Arc and other chains"}
              </p>
            </div>}
<DocsHint tab={tab} />
<Suspense fallback={<div role="status" aria-label="Loading" style={{ padding: "3rem 0", display: "flex", justifyContent: "center" }}><FlowFiMark size={44} loading /></div>}>
{tab === "home" && wallet && <CopilotHomeMainnet key={wallet.address} address={wallet.address} balances={mainnetBalances} onAssistant={() => setShowAssistant(true)} onRetry={() => loadMainnetBalances(wallet.address)} onNavigate={(t) => (t === "print" ? goToTab(t) : setTab(t))} provider={wallet.provider} />}

            {tab === "mainnetbridge" && <MainnetBridge address={wallet?.address} provider={wallet?.provider} onConnect={() => askToConnect()} />}
            {tab === "mainnetswap" && <MainnetSwap address={wallet?.address} provider={wallet?.provider} onConnect={() => askToConnect()} />}
            {tab === "live" && <FlowFiLive onBring={bringFrom} />}
            {tab === "print" && <FlowPrint of={printOf} wallet={wallet?.address ?? null} onOpen={setPrintOf} onConnect={() => { setPrintOf(null); askToConnect(); }} onBring={() => goToTab("mainnetbridge")} />}
            {!wallet && !GUEST_TABS.includes(tab) && <NeedsWallet what={tab === "mainnethistory" ? "history" : "dashboard"} onConnect={() => askToConnect(tab)} />}
            {tab === "mainnethistory" && wallet && <TxHistoryMainnet address={wallet.address} />}
            {tab === "morphomainnet" && <MorphoMainnet browserAddress={wallet?.address} provider={wallet?.provider} onConnect={() => askToConnect()} onOpenGateway={() => goToTab("gatewaymainnet")} />}
            {tab === "gatewaymainnet" && <GatewayMainnet browserAddress={wallet?.address} provider={wallet?.provider} onConnect={() => askToConnect()} onOpenNativeBridge={() => { try { sessionStorage.setItem("flowfi-bridge-mode", "cctp"); } catch { /* ignore */ } goToTab("mainnetbridge"); }} />}
            {tab === "dashboardmainnet" && wallet && <DashboardMainnet address={wallet.address} balances={mainnetBalances} onRetry={() => loadMainnetBalances(wallet.address)} provider={wallet.provider} onNavigate={(t) => setTab(t as Tab)} />}
          </Suspense>
          </div>
        </div>
        </div>

        <SiteFooter mark={<FlowFiMark size={106} />} product={[
          { label: "Swap", onClick: () => setTab("mainnetswap") },
          { label: "Bridge", onClick: () => setTab("mainnetbridge") },
          { label: "Earn", onClick: () => setTab("morphomainnet") },
          { label: "Live map", onClick: () => setTab("live") },
          { label: "Flow Print", onClick: () => goToTab("print") },
        ]} />
      </main>

      <Suspense fallback={null}>
      {wallet && tab !== "home" && <AiCopilotMainnet key={wallet.address} address={wallet.address} provider={wallet.provider} onNavigate={(t) => setTab(t)} />}
      </Suspense>
      {showOnboarding && <OnboardingModal onClose={() => setShowOnboarding(false)} />}
      {showAssistant && <Suspense fallback={null}><AssistantModal onClose={closeAssistant} /></Suspense>}
      {showConnectModal && <ConnectModal onClose={closeConnect} onConnected={handleConnected} todo={linkSays} />}
    </div>
  );
}

// A link to a page that needs a wallet (/dashboard, /history), opened without one.
function NeedsWallet({ what, onConnect }: { what: string; onConnect: () => void }) {
  return (
    <div style={{ maxWidth: 460, margin: "6vh auto", padding: "2.25rem 2rem", borderRadius: 24, background: "rgba(255,255,255,0.85)", border: "1px solid rgba(255,255,255,0.95)", boxShadow: "0 24px 50px -30px rgba(36,58,150,0.45)", textAlign: "center" }}>
      <span style={{ width: 52, height: 52, borderRadius: 16, background: "#EEF1FE", color: "#3D5AF1", display: "inline-flex", alignItems: "center", justifyContent: "center", marginBottom: 16 }}><Lock size={22} /></span>
      <h2 className="flowfi-display" style={{ fontSize: 23, fontWeight: 700, color: "#0F1B3D", letterSpacing: "-0.02em", marginBottom: 8 }}>Connect to see your {what}</h2>
      <p style={{ fontSize: 14, lineHeight: 1.6, color: "#5E6787", marginBottom: 20 }}>It is read from your wallet address. Connecting doesn't sign or send anything.</p>
      <button type="button" onClick={onConnect} style={{ height: 48, padding: "0 28px", borderRadius: 999, border: "none", background: "#3D5AF1", color: "#fff", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>Connect Wallet</button>
    </div>
  );
}

/** True once the visitor has scrolled near the returned box; heavy front-page sections load only then. */
function useNear() {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!box.current) return;
    const watch = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); watch.disconnect(); } }, { rootMargin: "400px" });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  return [box, near] as const;
}
const LANDING_WIDE = { position: "relative", zIndex: 1, maxWidth: 1320, margin: "0 auto", padding: "0 clamp(1rem, 4vw, 3rem) 4rem" } as const;

// The map of Home with a sample wallet, to try without connecting one.
function LandingMap({ onConnect, onBridge }: { onConnect: () => void; onBridge: () => void }) {
  const [box, near] = useNear();
  return (
    <div ref={box} style={LANDING_WIDE}>
      <h2 className="flowfi-display" style={{ fontSize: "clamp(28px, 4vw, 46px)", fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.1, color: "#0F1B3D", textAlign: "center", marginBottom: 10 }}>All your assets on one map</h2>
      <p style={{ fontSize: 16, color: "#4B5563", textAlign: "center", marginBottom: 26 }}>Pick a network, bring your assets to Arc or put them in a vault. Try it with a sample wallet.</p>
      <div style={{ minHeight: 600 }}>{near && <Suspense fallback={null}><SampleMap onConnect={onConnect} onBridge={onBridge} /></Suspense>}</div>
    </div>
  );
}

function LandingPrint({ onOpen }: { onOpen: () => void }) {
  const [box, near] = useNear();
  return (
    <div ref={box} style={LANDING_WIDE}>
      <div style={{ minHeight: 500 }}>{near && <Suspense fallback={null}><PrintTeaser onOpen={onOpen} /></Suspense>}</div>
    </div>
  );
}

// The live map on the front page.
function LandingLive({ onBring, onOpen }: { onBring: (chain?: { bridgeKey?: string }) => void; onOpen: () => void }) {
  const [box, near] = useNear();
  return (
    <div ref={box} style={LANDING_WIDE}>
      <h2 className="flowfi-display" style={{ fontSize: "clamp(28px, 4vw, 46px)", fontWeight: 700, letterSpacing: "-0.03em", lineHeight: 1.1, color: "#0F1B3D", textAlign: "center", marginBottom: 10 }}>Watch USDC move to Arc</h2>
      <p style={{ fontSize: 16, color: "#4B5563", textAlign: "center", marginBottom: 26 }}>The last 24 hours of real transfers, replayed in a minute.</p>
      <div style={{ minHeight: 500 }}>
        {near && <Suspense fallback={null}><FlowFiLive variant="landing" onBring={onBring} onOpen={onOpen} /></Suspense>}
      </div>
    </div>
  );
}

const SIDEBAR_CSS = `
.ff-side-brand { display: flex; align-items: center; gap: 12px; padding: 0 20px 20px; border: none; background: none; cursor: pointer; text-align: left; }
.ff-side-name { font-size: 25px; font-weight: 800; color: #0F1B3D; letter-spacing: -0.03em; }
.ff-side-mark { display: flex; filter: drop-shadow(0 8px 10px rgba(61,90,241,0.3)); }
.ff-side-group { font-size: 10.5px; color: #9AA1BF; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; padding: 12px 12px 5px; }
.ff-side-row { position: relative; width: 100%; box-sizing: border-box; flex-shrink: 0; display: flex; align-items: center; gap: 12px; padding: 6px 10px; margin-bottom: 3px; border: none; border-radius: 13px; background: transparent; color: #3C456E; font-family: inherit; font-size: 14.5px; font-weight: 500; text-align: left; text-decoration: none; cursor: pointer; transition: background 0.15s ease; }
.ff-side-row i { width: 32px; height: 32px; border-radius: 10px; background: #F3F5FD; color: #6772A0; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
.ff-side-row:hover { background: #F6F8FF; }
.ff-side-docs i { background: linear-gradient(160deg, rgba(91,120,255,0.18), rgba(61,90,241,0.08)); color: #3D5AF1; }
.ff-side-docs .ff-side-ext { color: #9AA3C7; transition: color 0.15s, transform 0.15s; }
.ff-side-docs:hover .ff-side-ext { color: #3D5AF1; transform: translate(1px, -1px); }
.ff-side-row.on { background: linear-gradient(90deg, #E9EDFF, #F4F6FF); color: #2C46D8; font-weight: 700; }
.ff-side-row.on i { background: #3D5AF1; color: #fff; box-shadow: 0 8px 14px -6px rgba(61,90,241,0.7); }
.ff-side-row.on::before { content: ""; position: absolute; left: -12px; top: 9px; bottom: 9px; width: 4px; border-radius: 0 4px 4px 0; background: #3D5AF1; }
.ff-side-row.locked { color: #B5B0C4; }
.ff-side-card { padding: 12px; border-radius: 17px; color: #fff; background: radial-gradient(130% 150% at 0% 0%, #5B78FF, #3D5AF1 45%, #2035BE); box-shadow: 0 14px 24px -16px rgba(36,56,190,0.8); }
.ff-side-card-title { display: flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 700; margin-bottom: 3px; }
.ff-side-card-sub { font-size: 11.5px; opacity: 0.82; margin-bottom: 9px; }
/* Large but not tall screens (no 85% zoom there): slightly tighter rows, so the menu never needs a scrollbar. */
@media (min-width: 1600px) and (min-height: 761px) and (max-height: 900px), (min-height: 761px) and (max-height: 799px) {
  .ff-side-brand { padding-bottom: 14px; }
  .ff-side-group { padding: 6px 12px 2px; }
  .ff-side-row { padding-block: 2px; margin-bottom: 1px; }
}
/* Short laptop screens: tighten so the whole menu stays visible. */
@media (max-height: 760px) {
  .ff-side-brand { padding-bottom: 8px; }
  .ff-side-name { font-size: 21px; }
  .ff-side-mark svg, .ff-side-mark img { width: 34px; height: 34px; }
  .ff-side-group { padding: 6px 12px 2px; }
  .ff-side-row { padding: 3px 10px; margin-bottom: 1px; font-size: 13.5px; }
  .ff-side-row i { width: 27px; height: 27px; border-radius: 8px; }
  .ff-side-row.on::before { top: 6px; bottom: 6px; }
  .ff-side-card { padding: 8px; }
  .ff-side-card-title, .ff-side-card-sub { display: none; }
}
`;

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AppErrorBoundary>
        <AppInner />
      </AppErrorBoundary>
    </QueryClientProvider>
  );
}
