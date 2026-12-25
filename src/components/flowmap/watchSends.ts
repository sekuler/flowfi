import { useEffect } from "react";
import type { EIP1193Provider } from "viem";

// Tells the map when the wallet has sent something, so the light can start travelling. It only listens: requests, answers
// and errors pass through unchanged, and nothing here can delay or alter a transaction.

type Req = { method: string; params?: unknown };
// approve(address,uint256) and Permit2's approve(address,address,uint160,uint48) only give permission; nothing moves yet.
const PERMISSION = /^0x(095ea7b3|87517c45)/i;

export function movesSomething(a: Req): boolean {
  if (a?.method !== "eth_sendTransaction") return false;
  const tx = (Array.isArray(a.params) ? a.params[0] : undefined) as { data?: unknown; input?: unknown } | undefined;
  const data = tx?.data ?? tx?.input;
  return !(typeof data === "string" && PERMISSION.test(data));
}

/** `onSigned`: a typed message was signed, which is all a transfer out of Gateway needs. */
export function watchSends(provider: EIP1193Provider, onSent: () => void, onSigned?: () => void): EIP1193Provider {
  const target = provider as unknown as Record<string | symbol, unknown> & { request: (a: Req) => Promise<unknown> };
  // A frozen `request` can't be wrapped by a Proxy; the map then simply shows no light.
  const own = Object.getOwnPropertyDescriptor(target, "request");
  if (own && !own.configurable && !own.writable) return provider;
  const request = async (args: Req) => {
    const result = await target.request(args);
    if (typeof result === "string" && movesSomething(args)) { try { onSent(); } catch { /* only a picture */ } }
    if (onSigned && typeof result === "string" && /^eth_signTypedData/.test(args.method)) { try { onSigned(); } catch { /* only a text */ } }
    return result;
  };
  return new Proxy(target, {
    get(t, prop) {
      if (prop === "request") return request;
      const v = Reflect.get(t, prop, t);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  }) as unknown as EIP1193Provider;
}

/** What a transfer screen reports back to the map. */
export interface MoveNews {
  /** busy = waiting for the wallet or the network, idle = back at the form without having sent anything. */
  state: "idle" | "busy" | "done" | "failed";
  /** What arrived, when the screen knows it. */
  got?: string;
  /** false = sent and on its way, but arrival wasn't seen. */
  arrived?: boolean;
}
export type OnMove = (n: MoveNews) => void;

/** For the transfer screens: passes on where `step` is. Without `onMove` (every normal page) it does nothing. */
export function useMoveNews(onMove: OnMove | undefined, step: string, more?: () => Partial<MoveNews>) {
  useEffect(() => {
    if (!onMove) return;
    if (step === "done") onMove({ state: "done", ...more?.() });
    else onMove({ state: step === "idle" ? "idle" : step === "error" || step === "failed" ? "failed" : "busy" });
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps
}
