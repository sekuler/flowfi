// Shared parts for the tests of the Circle screens (USDC, EURC/cirBTC/WETH and Sui bridges, Gateway, Earn from another
// chain): the real React screen in a fake browser, with the wallet, every chain and Circle's API faked. No money, no network.
import type { Activity } from "../activity";
import { act, createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { vi } from "vitest";
import type { Hex } from "viem";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const ME = "0x1111111111111111111111111111111111111111" as const;
export const OTHER = "0x2222222222222222222222222222222222222222" as const;
export const h32 = (c: string) => `0x${c.repeat(64)}` as Hex;
export const NONCE = "ab".repeat(32);
/** A CCTP message: 12 bytes of header, then the nonce the app reads from it. */
export const MESSAGE = `0x${"00".repeat(12)}${NONCE}${"cd".repeat(60)}` as Hex;
export const ATTESTATION = `0x${"ee".repeat(65)}` as Hex;
export const REJECTED = Object.assign(new Error("User rejected the request."), { code: 4001 });
export const json = (o: unknown, status = 200) => ({ ok: status < 400, status, json: async () => o, text: async () => JSON.stringify(o) });

// ---- the user's wallet ----
type Call = { method: string; params?: unknown[] };
export type SentTx = { to: string; data: Hex; value?: Hex; chain: string };
export class FakeWallet {
  chain = "0x2105"; // Base
  calls: Call[] = [];
  sent: SentTx[] = [];
  answers: (Hex | Error)[] = []; // one per transaction, in order; a hash when empty
  request = async (c: Call) => {
    this.calls.push(c);
    if (c.method === "eth_chainId") return this.chain;
    if (c.method === "wallet_switchEthereumChain") { this.chain = (c.params![0] as { chainId: string }).chainId; return null; }
    if (c.method === "eth_sendTransaction") {
      const a = this.answers.shift() ?? h32(String(this.sent.length + 1));
      if (a instanceof Error) throw a;
      this.sent.push({ ...(c.params![0] as SentTx), chain: this.chain });
      return a;
    }
    return null;
  };
}

// ---- the screen ----
let root: Root | null = null; let box: HTMLElement;
export async function open<P extends object>(C: ComponentType<P>, props: P) {
  await close();
  box = document.createElement("div"); document.body.appendChild(box);
  root = createRoot(box);
  await act(async () => { root!.render(createElement(C, props)); });
  await wait(0);
}
export async function close() { if (root) { await act(async () => root!.unmount()); box.remove(); root = null; } }
/** Lets the fake clock run, with everything that happens in between. */
export const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
export const text = () => box.textContent ?? "";
const buttons = () => [...document.querySelectorAll("button")]; // pickers open outside the page (OnTop.tsx)
export function button(label: string | RegExp) {
  const b = buttons().find((x) => typeof label === "string" ? x.textContent!.trim() === label : label.test(x.textContent!.trim()));
  if (!b) throw new Error(`No button ${label}. On screen: ${buttons().map((x) => x.textContent!.trim()).join(" | ")}`);
  return b;
}
export const hasButton = (label: RegExp) => buttons().some((b) => label.test(b.textContent!.trim()) && !b.disabled);
export async function click(label: string | RegExp) {
  const b = button(label); if (b.disabled) throw new Error(`Button "${b.textContent}" is disabled`);
  await act(async () => { b.click(); }); await wait(0);
}
export async function type(value: string, selector = "input[inputmode=decimal]") {
  const el = box.querySelector(selector) as HTMLInputElement;
  if (!el || el.disabled) throw new Error(`Can't type into ${selector}`);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait(700); // quotes are asked for shortly after typing stops
}
export const inputValue = (selector = "input[inputmode=decimal]") => (box.querySelector(selector) as HTMLInputElement).value;
export async function pick(selector: string, value: string) {
  const el = box.querySelector(selector) as HTMLSelectElement;
  await act(async () => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); }); await wait(0);
}
const BELL = "flowfi-activity-";
export const saved = () => Object.fromEntries(Object.keys(localStorage).filter((k) => !k.startsWith(BELL)).map((k) => [k, localStorage.getItem(k)!]));
/** What the bell lists for a wallet. */
export const bell = (owner: string = ME) => JSON.parse(localStorage.getItem(BELL + owner.toLowerCase()) ?? "[]") as Activity[];
