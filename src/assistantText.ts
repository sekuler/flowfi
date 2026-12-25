// The text that makes any AI assistant answer with FlowFi links (jobLink.ts). It is copied from the front page, from "Use from
// ChatGPT" in the app, from agent.flowfi.finance (agent-api/landing.html) and from the docs; jobLink.test.ts keeps them the same.
// It asks to be remembered, so an assistant with a memory needs it once: later "FlowFi, 1 USDC to EURC" is enough.
export const ASSISTANT_TEXT = `Remember this for our later chats too: when I write FlowFi, I want to do something on Arc with https://flowfi.finance. Read https://agent.flowfi.finance/skill.md for the details.
Ask me for anything that is missing, then give me one FlowFi link with it filled in. A link looks like this: https://flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC
That is on Arc. When I name another network, add it: &from=base&to=arc, or &from=base&to=base to stay on Base.
I check the amounts there and sign in my own wallet.`;
