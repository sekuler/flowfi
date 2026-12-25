// One thing at a time in the Copilot: while the wallet is asked about one card, no other card can ask it something too.
let by: string | null = null;
export const turnFree = (id: string) => by === null || by === id;
export const takeTurn = (id: string) => { by ??= id; };
export const endTurn = (id: string) => { if (by === id) by = null; };
