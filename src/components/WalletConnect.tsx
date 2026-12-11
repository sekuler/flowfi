import { useState, useEffect } from "react";
import type { EIP1193Provider } from "viem";

// Get a free project ID from https://cloud.reown.com and paste it below.
const WALLETCONNECT_PROJECT_ID: string = "4084fea887972a480fbc1b78b5599990";

type EIP6963ProviderInfo = { uuid: string; name: string; icon: string; rdns: string; };
type EIP6963ProviderDetail = { info: EIP6963ProviderInfo; provider: EIP1193Provider; };

declare global {
  interface Window { ethereum?: EIP1193Provider & { isMetaMask?: boolean; providers?: EIP1193Provider[] }; }
  interface WindowEventMap { "eip6963:announceProvider": CustomEvent<EIP6963ProviderDetail>; }
}

// The wallet standard requires icons to be embedded images. A remote URL would make the browser call
// whoever announced it, so it isn't loaded.
const safeIcon = (icon: unknown) => (typeof icon === "string" && /^data:image\//i.test(icon) ? icon : null);

export async function discoverWallets(): Promise<EIP6963ProviderDetail[]> {
  const providers = new Map<string, EIP6963ProviderDetail>();
  // First answer wins: a later announcement can't take over a wallet that is already listed.
  const handler = (e: CustomEvent<EIP6963ProviderDetail>) => {
    const d = e.detail;
    if (!d?.info?.uuid || typeof d.provider?.request !== "function" || providers.has(d.info.uuid)) return;
    providers.set(d.info.uuid, d);
  };
  window.addEventListener("eip6963:announceProvider", handler);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((r) => setTimeout(r, 700));
  window.removeEventListener("eip6963:announceProvider", handler);

  const found = [...providers.values()];
  if (found.length > 0) return found;

  if (typeof window.ethereum !== "undefined") {
    const injected = window.ethereum.providers && window.ethereum.providers.length > 0
      ? window.ethereum.providers
      : [window.ethereum];
    return injected.map((p, i) => ({
      info: { uuid: `legacy-${i}`, name: (p as any).isMetaMask ? "MetaMask" : "Injected Wallet", icon: "", rdns: "legacy" },
      provider: p,
    }));
  }

  return [];
}

// ---- WalletConnect (shared provider + session restore) ----
// The provider is created once and reused, so a session saved by WalletConnect
// can be restored after the page reloads (common on mobile after switching to the wallet app).
let wcPromise: Promise<any> | null = null;
async function getWcProvider() {
  if (!wcPromise) {
    wcPromise = (async () => {
      const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
      return EthereumProvider.init({
        projectId: WALLETCONNECT_PROJECT_ID,
        showQrModal: true,
        // Every chain the app can ask the wallet to switch to: Arc (mainnet + testnet), every source
        // chain of the native USDC/EURC bridges, Gateway's chains, and Sepolia (testnet bridge).
        // A chain missing here can't be switched to over WalletConnect. Keep in sync with
        // SOURCE_CHAINS in NativeCctpBridge.tsx.
        optionalChains: [
          5042, 5042002, 1, 43114, 10, 42161, 8453, 137, 130, 59144, 81224, 146, 480, 143, 1329, 50, 999, 57073, 98865, 2818,
          11155111,
        ],
        // Arc's real RPC has no CORS headers, so route reads through our own proxy (full URL required).
        rpcMap: {
          "5042": `${window.location.origin}/api/rpc-proxy?network=mainnet`,
          "5042002": `${window.location.origin}/api/rpc-proxy`,
        },
        qrModalOptions: { themeVariables: { "--wcm-z-index": "9999" } },
        metadata: {
          name: "FlowFi",
          description: "Bridge, swap and earn with USDC on Arc.",
          url: window.location.origin,
          icons: [`${window.location.origin}/favicon.svg`],
        },
      });
    })().catch((e) => { wcPromise = null; throw e; });
  }
  return wcPromise;
}

export async function restoreWalletConnect(): Promise<any | null> {
  if (WALLETCONNECT_PROJECT_ID === "PASTE_YOUR_PROJECT_ID_HERE") return null;
  const p = await getWcProvider();
  return p.session && p.accounts?.[0] ? p : null;
}

const IS_MOBILE = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

interface Props { onConnected: (provider: EIP1193Provider, address: string, walletName: string) => void; }

// Curated list of popular wallets, shown even when not installed — matches the
// pattern every major dapp uses (Uniswap, etc). Clicking an uninstalled one
// takes the user to that wallet's real download page instead of doing nothing.
const CURATED_WALLETS = [
  { match: ["io.metamask"], name: "MetaMask", color: "#F6851B", letter: "M", installUrl: "https://metamask.io/download/" },
  { match: ["io.rabby"], name: "Rabby Wallet", color: "#7084FF", letter: "R", installUrl: "https://rabby.io/" },
  { match: ["app.phantom"], name: "Phantom", color: "#AB9FF2", letter: "P", installUrl: "https://phantom.app/download" },
  { match: ["app.backpack"], name: "Backpack", color: "#E33E3E", letter: "B", installUrl: "https://backpack.app/downloads" },
  { match: ["io.magiceden.wallet", "app.magiceden"], name: "Magic Eden", color: "#111827", letter: "M", installUrl: "https://wallet.magiceden.io/download" },
  { match: ["app.keplr"], name: "Keplr", color: "#2E3148", letter: "K", installUrl: "https://www.keplr.app/download" },
];

export default function WalletConnect({ onConnected }: Props) {
  const [status, setStatus] = useState<"idle" | "detecting" | "list">("detecting");
  const [detected, setDetected] = useState<EIP6963ProviderDetail[]>([]);
  const [connectingUuid, setConnectingUuid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function startConnect() {
    setError(null);
    setStatus("detecting");
    const found = await discoverWallets();
    setDetected(found);
    setStatus("list");
  }

  // The wallet list opens right away: the user already pressed "Connect Wallet" to get here.
  useEffect(() => {
    let alive = true;
    discoverWallets().then((found) => { if (alive) { setDetected(found); setStatus("list"); } });
    return () => { alive = false; };
  }, []);

  async function connectWallet(wallet: EIP6963ProviderDetail) {
    setConnectingUuid(wallet.info.uuid); setError(null);
    try {
      await wallet.provider.request({ method: "eth_requestAccounts", params: undefined });
      const accounts = (await wallet.provider.request({ method: "eth_accounts", params: undefined })) as string[];
      if (!accounts[0]) throw new Error("No account found.");
      localStorage.setItem("flowfi-last-wallet-rdns", wallet.info.rdns);
      onConnected(wallet.provider, accounts[0], wallet.info.name);
    } catch (e: unknown) {
      const err = e as { message?: string; code?: number };
      if (err.code === -32002) {
        setError("Your wallet already has a connection request open. Open the extension and check for a pending popup.");
      } else if (err.code === 4001) {
        setError("Connection request was rejected.");
      } else {
        setError(err.message ?? "An error occurred.");
      }
      setConnectingUuid(null);
    }
  }

  const extraDetected = detected.filter((d) => !CURATED_WALLETS.some((c) => c.match.includes(d.info.rdns)));

  async function connectWithWalletConnect() {
    if (WALLETCONNECT_PROJECT_ID === "PASTE_YOUR_PROJECT_ID_HERE") {
      setError("WalletConnect isn't configured yet. Get a free Project ID at cloud.reown.com and add it to WalletConnect.tsx.");
      return;
    }
    setConnectingUuid("walletconnect"); setError(null);
    try {
      const wcProvider = await getWcProvider();
      await wcProvider.enable();
      const accounts = wcProvider.accounts as string[];
      if (!accounts?.[0]) throw new Error("No account found.");
      localStorage.setItem("flowfi-last-wallet-rdns", "walletconnect");
      onConnected(wcProvider as unknown as EIP1193Provider, accounts[0], "WalletConnect");
    } catch (e: unknown) {
      const err = e as { message?: string };
      setError(err.message ?? "WalletConnect failed to initialize.");
      setConnectingUuid(null);
    }
  }

  return (
    <div style={{ maxWidth: 420, width: "100%", display: "flex", flexDirection: "column", alignItems: "center", gap: "0.85rem" }}>
      {error && <div style={{ width: "100%", background: "rgba(239,68,68,0.12)", borderRadius: 12, padding: "0.75rem 1rem", color: "#DC2626", fontSize: 13, lineHeight: 1.5 }}>{error}</div>}

      {status !== "list" && (
        <button onClick={startConnect} disabled={status === "detecting"}
          style={{ width: "100%", padding: "1rem", borderRadius: 16, border: "none", background: "#3D5AF1", color: "#ffffff", fontSize: 16, fontWeight: 700, boxShadow: "0 8px 24px rgba(61,90,241,0.4)", cursor: status === "detecting" ? "not-allowed" : "pointer", opacity: status === "detecting" ? 0.7 : 1 }}>
          {status === "idle" && "Connect Wallet"}
          {status === "detecting" && "Detecting wallets..."}
        </button>
      )}

      {status === "list" && (
        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: 8 }}>
          <p style={{ fontSize: 13, color: "#4B5563", marginBottom: 2, textAlign: "center" }}>Select a wallet to connect:</p>

          <button
            disabled={connectingUuid !== null}
            onClick={connectWithWalletConnect}
            style={{
              width: "100%", padding: "0.85rem 1rem", borderRadius: 14, border: "1px solid #D4C9FA",
              background: "#ffffff", cursor: connectingUuid !== null ? "not-allowed" : "pointer",
              display: "flex", alignItems: "center", gap: 12,
              opacity: connectingUuid !== null && connectingUuid !== "walletconnect" ? 0.5 : 1,
              boxShadow: "0 1px 3px rgba(61,90,241,0.06)",
            }}>
            <div style={{ width: 28, height: 28, borderRadius: 8, background: "#3396FF", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <svg width="16" height="16" viewBox="0 0 32 20" fill="none"><path d="M6.5 7.5c5.2-5 13.6-5 18.8 0l.6.6c.3.2.3.7 0 .9l-2.1 2c-.1.1-.3.1-.4 0l-.8-.8c-3.6-3.5-9.4-3.5-13 0l-.9.8c-.1.1-.3.1-.4 0l-2.1-2c-.3-.2-.3-.7 0-.9l.3-.6zm23.2 4.3l1.9 1.8c.3.2.3.7 0 .9l-8.4 8.2c-.3.3-.7.3-1 0l-6-5.8c-.1 0-.1 0-.2 0l-6 5.8c-.3.3-.7.3-1 0L.6 14.5c-.3-.2-.3-.7 0-.9l1.9-1.8c.3-.3.7-.3 1 0l6 5.8c.1 0 .1 0 .2 0l6-5.8c.3-.3.7-.3 1 0l6 5.8c.1 0 .1 0 .2 0l6-5.8c.2-.3.6-.3.9 0z" fill="#fff"/></svg>
            </div>
            <div style={{ flex: 1, textAlign: "left" }}>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#111827" }}>WalletConnect</div>
              <div style={{ fontSize: 10.5, color: "#6B7280" }}>Best for mobile — scan with any wallet app</div>
            </div>
            {connectingUuid === "walletconnect" && <span style={{ fontSize: 12, color: "#3D5AF1", fontWeight: 600 }}>Connecting...</span>}
          </button>

          {CURATED_WALLETS.map((c) => {
            const found = detected.find((d) => c.match.includes(d.info.rdns));
            const isConnecting = found && connectingUuid === found.info.uuid;
            const isInstalled = !!found;

            return (
              <button
                key={c.name}
                disabled={connectingUuid !== null}
                onClick={() => {
                  if (found) connectWallet(found);
                  else if (IS_MOBILE) connectWithWalletConnect();
                  else window.open(c.installUrl, "_blank", "noopener,noreferrer");
                }}
                style={{
                  width: "100%", padding: "0.85rem 1rem", borderRadius: 14, border: "1px solid #D4C9FA",
                  background: "#ffffff", cursor: connectingUuid !== null ? "not-allowed" : "pointer",
                  display: "flex", alignItems: "center", gap: 12,
                  opacity: connectingUuid !== null && !isConnecting ? 0.5 : 1,
                  boxShadow: "0 1px 3px rgba(61,90,241,0.06)",
                }}>
                {safeIcon(found?.info.icon) ? (
                  <img src={safeIcon(found?.info.icon)!} alt="" width={28} height={28} style={{ borderRadius: 8, flexShrink: 0 }} />
                ) : (
                  <div style={{ width: 28, height: 28, borderRadius: 8, background: c.color, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 13, fontWeight: 800, flexShrink: 0 }}>
                    {c.letter}
                  </div>
                )}
                <span style={{ flex: 1, textAlign: "left", fontSize: 15, fontWeight: 700, color: "#111827" }}>{c.name}</span>
                {isConnecting ? (
                  <span style={{ fontSize: 12, color: "#3D5AF1", fontWeight: 600 }}>Connecting...</span>
                ) : !isInstalled ? (
                  <span style={{ fontSize: 11, color: "#3D5AF1", fontWeight: 700, background: "#EEF2FF", padding: "3px 9px", borderRadius: 999 }}>{IS_MOBILE ? "Open" : "Install"}</span>
                ) : null}
              </button>
            );
          })}

          {extraDetected.map((w) => (
            <button key={w.info.uuid} onClick={() => connectWallet(w)} disabled={connectingUuid !== null}
              style={{ width: "100%", padding: "0.85rem 1rem", borderRadius: 14, border: "1px solid #D4C9FA", background: "#ffffff", cursor: connectingUuid !== null ? "not-allowed" : "pointer", display: "flex", alignItems: "center", gap: 12, opacity: connectingUuid !== null && connectingUuid !== w.info.uuid ? 0.5 : 1, boxShadow: "0 1px 3px rgba(61,90,241,0.06)" }}>
              {safeIcon(w.info.icon) && <img src={safeIcon(w.info.icon)!} alt="" width={28} height={28} style={{ borderRadius: 8, flexShrink: 0 }} />}
              <span style={{ flex: 1, textAlign: "left", fontSize: 15, fontWeight: 700, color: "#111827" }}>{w.info.name}</span>
              {connectingUuid === w.info.uuid && <span style={{ fontSize: 12, color: "#3D5AF1", fontWeight: 600 }}>Connecting...</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
