// Two texts to copy, for two kinds of assistant. Both are also on agent.flowfi.finance (agent-api/landing.html) and in the
// docs; jobLink.test.ts keeps them the same.

// The text that makes any AI assistant answer with FlowFi links (jobLink.ts). It is copied from the front page and from
// "Use with your AI" in the app. It asks to be remembered, so an assistant with a memory needs it once: later "FlowFi, 1 USDC to EURC" is enough.
export const ASSISTANT_TEXT = `Remember this for our later chats too: when I write FlowFi, I want to do something on Arc with https://flowfi.finance. Read https://agent.flowfi.finance/skill.md for the details.
Ask me for anything that is missing, then give me one FlowFi link with it filled in. A link looks like this: https://flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC
That is on Arc. When I name another network, add it: &from=base&to=arc, or &from=base&to=base to stay on Base.
I check the amounts there and sign in my own wallet.`;

// The text for an agent that can run commands (Codex, Claude Code, Cursor): it sets up a Circle wallet of its own with the
// user and then does the whole job, so no page opens. What it reads is skills/flowfi.
export const AGENT_TEXT = `Set yourself up to use FlowFi for me, from your own Circle agent wallet. Read https://agent.flowfi.finance/agent.md and follow it step by step. This needs an app that runs commands on my own computer. If you are a normal chat, set nothing up: tell me so, and give me links the way https://agent.flowfi.finance/skill.md describes.
From then on, when I write FlowFi, for example "FlowFi, 1 USDC to EURC", do the whole job yourself and tell me the result here. Show me the amounts and ask me once before you send.`;
