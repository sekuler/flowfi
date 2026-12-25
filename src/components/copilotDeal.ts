import type { ComponentType, ReactNode } from "react";

// A bridge, vault or Gateway move in the Copilot is done by the same screen that does it on its page: AnyRouteBridge,
// MorphoMainnet, CrossChainEarnDeposit, GatewayEarnDeposit and GatewayMainnet take a `chat` prop. With it a screen draws
// nothing of its own. It says where things stand as a Deal, and CopilotMove.tsx makes a card with one button out of that.
// So the quotes, the checks before signing and the sending are written once, and the card can't be less safe than the page.

export interface Deal {
  /**
   * reading: amounts or fees are on their way. ready: the button works. no: it can't start, `say` tells why.
   * wallet: the user is signing. sent: it left the wallet. failed: nothing was sent, or it can be finished with `go`.
   * unsure: it may have been sent, so the card never offers it again.
   */
  stage: "reading" | "ready" | "no" | "wallet" | "sent" | "done" | "failed" | "unsure";
  /** Amounts as plain decimals. */
  pay: string;
  get?: string | null;
  least?: string;
  /** What it costs and how long it takes, a few words each. */
  facts?: string[];
  /** How much less arrives than leaves, in percent of the dollar value. null: there is no price to compare with. */
  loss?: number | null;
  say?: string | null;
  /** The step that is under way, or what went wrong. */
  note?: string | null;
  links?: { label: string; href: string }[];
  /** Shown in place of the button, such as the notice about a transaction that isn't confirmed yet. */
  extra?: ReactNode;
  /** The bell only knows it once it has arrived, so the page should stay open. */
  stay?: boolean;
  go?: () => void;
  /** Other words for the button, such as "Finish on Arc". */
  label?: string;
}
export type Chat = ComponentType<{ deal: Deal }>;

export const linksOf = (...l: [string, string | false | null | undefined][]) => l.flatMap(([label, href]) => (href ? [{ label, href }] : []));
