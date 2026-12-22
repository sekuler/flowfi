// Read-only check of everything /v1/bridge relies on, on every chain. Run it on the server after a deploy:
//   node --env-file=/etc/flowfi-agent/agent.env ops/check-chains.mjs
import { createPublicClient, http, parseAbi } from "viem";
import { CHAINS, ASSETS, TOKEN_MESSENGER, MESSAGE_TRANSMITTER, TRANSFER_SERVICE } from "../bridge.mjs";

const ABI = parseAbi(["function symbol() view returns (string)", "function decimals() view returns (uint8)", "function paused() view returns (bool)", "function localDomain() view returns (uint32)",
  "function resolveTokenManager(bytes32) view returns (address)", "function resolveTokenAddress(bytes32) view returns (address)", "function isTrustedDomain(uint32) view returns (bool)"]);
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
let bad = 0;
for (const [key, c] of Object.entries(CHAINS)) {
  const pc = createPublicClient({ transport: http(c.rpc, { timeout: 15000 }) }), wrong = [];
  const read = (address, functionName, args = []) => pc.readContract({ address, abi: ABI, functionName, args });
  const check = async (what, fn) => { try { if (!(await fn())) wrong.push(what); } catch (e) { wrong.push(`${what} (${e.shortMessage || e.message})`); } };
  await check("chain id", async () => (await pc.getChainId()) === c.id);
  await check("CCTP domain", async () => Number(await read(MESSAGE_TRANSMITTER, "localDomain")) === c.domain);
  await check("TokenMessenger", async () => !!(await pc.getCode({ address: TOKEN_MESSENGER })));
  for (const a of Object.values(ASSETS)) {
    if (!a.on[key]) continue;
    await check(`${a.symbol} token`, async () => Number(await read(a.on[key], "decimals")) === a.decimals);
    if (!a.id) continue;
    await check(`${a.symbol} manager`, async () => same(await read(TRANSFER_SERVICE, "resolveTokenManager", [a.id]), a.manager));
    await check(`${a.symbol} address`, async () => same(await read(TRANSFER_SERVICE, "resolveTokenAddress", [a.id]), a.on[key]));
    if (key !== "arc") await check("route to Arc", () => read(TRANSFER_SERVICE, "isTrustedDomain", [CHAINS.arc.domain]));
  }
  if (key !== "arc") for (const [x, y] of [[c.domain, 26], [26, c.domain]]) await check(`fee ${x}->${y}`, async () => (await (await fetch(`https://iris-api.circle.com/v2/burn/USDC/fees/${x}/${y}?forward=true`)).json()).every((f) => f.forwardFee?.high > 0));
  if (wrong.length) bad++;
  console.log(`${wrong.length ? "PROBLEM" : "OK     "} ${c.name}${wrong.length ? `: ${wrong.join(", ")}` : ""}`);
}
process.exitCode = bad ? 1 : 0;
