import { useSyncExternalStore } from "react";
import { getWallets } from "@wallet-standard/app";
import type { Wallet } from "@wallet-standard/base";
import { connect as bigmiConnect, disconnect as bigmiDisconnect, getAccount, getConnectorClient, reconnect, watchAccount, type Connector } from "@bigmi/client";
import { createDefaultBigmiConfig } from "@lifi/widget-provider-bitcoin";

// Solana and Bitcoin wallets for FlowFi's own bridge form, connected the same way the LI.FI widget does it:
// Solana through the Wallet Standard (Phantom, Backpack, Solflare...), Bitcoin through Bigmi (Xverse, UniSat, Leather...).
// The EVM wallet stays the app's main wallet; these two are only used when a route starts or ends on Solana/Bitcoin.

export type WalletOption = { id: string; name: string; icon?: string };

// ---------- Solana ----------

type SolState = { wallet: Wallet | null; address: string | null };
let sol: SolState = { wallet: null, address: null };
const solSubs = new Set<() => void>();
const SOL_KEY = "flowfi-solana-wallet";
let solEventsOff: (() => void) | null = null;

function setSol(next: SolState) { sol = next; solSubs.forEach((f) => f()); }

function solanaWallets(): Wallet[] {
  if (typeof window === "undefined") return [];
  const seen = new Set<string>();
  return getWallets().get().filter((w) =>
    w.chains?.some((c) => c.includes("solana")) && "standard:connect" in w.features && !seen.has(w.name) && !!seen.add(w.name));
}

export function listSolanaWallets(): WalletOption[] {
  return solanaWallets().map((w) => ({ id: w.name, name: w.name, icon: w.icon }));
}

type ConnectFeature = { connect: (o?: { silent?: boolean }) => Promise<{ accounts: readonly { address: string }[] }> };
type EventsFeature = { on: (e: "change", cb: (p: { accounts?: readonly { address: string }[] }) => void) => () => void };
type DisconnectFeature = { disconnect: () => Promise<void> };

export async function connectSolana(name: string, silent = false) {
  const w = solanaWallets().find((x) => x.name === name);
  if (!w) throw new Error(`${name} is not installed.`);
  const res = await (w.features["standard:connect"] as ConnectFeature).connect({ silent });
  const address = res.accounts[0]?.address ?? w.accounts[0]?.address ?? null;
  if (!address) { if (!silent) throw new Error("No Solana account was shared."); return; }
  solEventsOff?.();
  const events = w.features["standard:events"] as EventsFeature | undefined;
  solEventsOff = events?.on("change", ({ accounts }) => {
    if (accounts && accounts.length === 0) { void disconnectSolana(); return; }
    if (accounts?.[0]) setSol({ wallet: w, address: accounts[0].address });
  }) ?? null;
  try { localStorage.setItem(SOL_KEY, name); } catch { /* ignore */ }
  setSol({ wallet: w, address });
}

export async function disconnectSolana() {
  solEventsOff?.(); solEventsOff = null;
  const d = sol.wallet?.features["standard:disconnect"] as DisconnectFeature | undefined;
  try { await d?.disconnect(); } catch { /* ignore */ }
  try { localStorage.removeItem(SOL_KEY); } catch { /* ignore */ }
  setSol({ wallet: null, address: null });
}

export function getSolanaWallet(): Wallet {
  if (!sol.wallet) throw new Error("Connect your Solana wallet first.");
  return sol.wallet;
}

export function useSolanaWallet() {
  return useSyncExternalStore((f) => { solSubs.add(f); return () => solSubs.delete(f); }, () => sol);
}

// ---------- Bitcoin ----------

let btcCfg: ReturnType<typeof createDefaultBigmiConfig> | null = null;
function bigmi() {
  if (!btcCfg) {
    btcCfg = createDefaultBigmiConfig({ bigmiConfig: { multiInjectedProviderDiscovery: false } });
    void reconnect(btcCfg.config).catch(() => {});
    watchAccount(btcCfg.config, { onChange: () => setBtc(readBtc()) });
  }
  return btcCfg;
}

type BtcState = { address: string | null; connector: string | null };
let btc: BtcState = { address: null, connector: null };
const btcSubs = new Set<() => void>();
function setBtc(next: BtcState) {
  if (next.address === btc.address && next.connector === btc.connector) return;
  btc = next; btcSubs.forEach((f) => f());
}
function readBtc(): BtcState {
  const a = getAccount(bigmi().config);
  return a.isConnected && a.account ? { address: a.account.address, connector: a.connector?.name ?? null } : { address: null, connector: null };
}

// The config's own list: `connectors` next to it holds the functions these are made from.
const btcConnectors = () => bigmi().config.connectors as readonly Connector[];

// Only the Bitcoin wallets actually installed in this browser.
export async function listBitcoinWallets(): Promise<WalletOption[]> {
  const out: WalletOption[] = [];
  const seen = new Set<string>();
  for (const c of btcConnectors()) {
    try {
      if (!(await c.getProvider())) continue;
      const id = (c as { id?: string }).id ?? c.name;
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: c.name, icon: (c as { icon?: string }).icon });
    } catch { /* not installed */ }
  }
  return out;
}

export async function connectBitcoin(id: string) {
  const c = btcConnectors().find((x) => ((x as { id?: string }).id ?? x.name) === id);
  if (!c) throw new Error("Wallet not found.");
  await bigmiConnect(bigmi().config, { connector: c });
  setBtc(readBtc());
}

export async function disconnectBitcoin() {
  const cfg = bigmi().config;
  for (const conn of cfg.state.connections.values()) {
    try { await bigmiDisconnect(cfg, { connector: conn.connector }); } catch { /* ignore */ }
  }
  setBtc({ address: null, connector: null });
}

export function bitcoinWalletClient() {
  return getConnectorClient(bigmi().config);
}

export function useBitcoinWallet() {
  bigmi();
  return useSyncExternalStore((f) => { btcSubs.add(f); return () => btcSubs.delete(f); }, () => btc);
}

// Reconnect a previously used Solana wallet without a popup (once wallets have registered).
if (typeof window !== "undefined") {
  setTimeout(() => {
    let name: string | null = null;
    try { name = localStorage.getItem(SOL_KEY); } catch { /* ignore */ }
    if (name) void connectSolana(name, true).catch(() => {});
  }, 600);
}
