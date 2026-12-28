import { createClient, getTokenBalances, type SDKClient, type Token } from "@lifi/sdk";
import { EthereumProvider } from "@lifi/sdk-provider-ethereum";
import { SolanaProvider } from "@lifi/sdk-provider-solana";
import { BitcoinProvider } from "@lifi/sdk-provider-bitcoin";
import { lifiRpcUrls } from "./bridgeExec";

// Read-only LI.FI SDK client for wallet balances: the same method the LI.FI widget uses.
// One multicall per chain (not one call per token), over every RPC LI.FI lists for that chain
// with automatic fallback. Arc and Solana go through FlowFi's own rpc-proxy, like everywhere else in the app.
// Solana and Bitcoin balances go through LI.FI's Solana/Bitcoin providers the same way.

let client: SDKClient | null = null;
function readClient(): SDKClient {
  client ??= createClient({
    integrator: "flowfi",
    apiUrl: `${window.location.origin}/api/lifi-proxy`,
    rpcUrls: lifiRpcUrls(),
    providers: [EthereumProvider(), SolanaProvider(), BitcoinProvider()],
  });
  return client;
}

type Tok = { address: string; chainId: number; decimals: number; symbol: string };

/** Like balancesOf, but a zero is in it too, and what couldn't be read is not. */
export async function knownBalances(address: string, tokens: Tok[]): Promise<Record<string, bigint>> {
  if (!tokens.length) return {};
  const res = await getTokenBalances(readClient(), address, tokens as unknown as Token[]);
  return Object.fromEntries(res.flatMap((t) => (typeof t.amount === "bigint" ? [[t.address.toLowerCase(), t.amount]] : [])));
}

// Non-zero balances, keyed by lowercase token address.
export async function balancesOf(address: string, tokens: Tok[]): Promise<Record<string, bigint>> {
  if (!tokens.length) return {};
  const res = await getTokenBalances(readClient(), address, tokens as unknown as Token[]);
  const out: Record<string, bigint> = {};
  for (const t of res) if (t.amount && t.amount > 0n) out[t.address.toLowerCase()] = t.amount;
  return out;
}
