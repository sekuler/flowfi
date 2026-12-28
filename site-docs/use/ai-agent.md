# Let your AI agent do the whole job

Write "FlowFi, 1 USDC to EURC" to an agent such as Codex, Claude Code or Cursor. It shows you both amounts, you say yes, and the result comes back into the chat. No page opens, because the agent signs with a small wallet of its own.

This needs an app that runs on your own computer: Codex, Claude Code, Cursor or a similar one. A normal chat, such as ChatGPT, Claude or Grok in the browser or on the phone, has no place to keep a wallet, so it gives you [a link](/use/ai-assistant) instead.

## Start in one step

Open the app and paste this text. In the app it is behind **Use with your AI** in the menu, under **Let it do the job**:

```text
Set yourself up to use FlowFi for me, from your own Circle agent wallet. Read https://agent.flowfi.finance/agent.md and follow it step by step. This needs an app that runs commands on my own computer. If you are a normal chat, set nothing up: tell me so, and give me links the way https://agent.flowfi.finance/skill.md describes.
From then on, when I write FlowFi, for example "FlowFi, 1 USDC to EURC", do the whole job yourself and tell me the result here. Show me the amounts and ask me once before you send.
```

The agent takes it from there. Once, it needs you for this:

1. **Circle's terms.** The wallet is made by Circle. The agent shows you the links, and you say yes or no.
2. **Your email address**, and the code Circle sends there.
3. **Some USDC.** Send it to the address the agent gives you, on Arc, for example with [Send](/use/send). Put in only what the agent may use.

It also keeps the instructions, so that later chats need only the word FlowFi.

## What you can ask for

| You write | The agent does |
|---|---|
| "FlowFi, 1 USDC to EURC" | A swap on Arc at the best checked price: USDC, EURC, cirBTC, USYC |
| "FlowFi, bring 10 USDC from Base to Arc" | A transfer over Circle's CCTP: USDC with Base, Ethereum and Arbitrum, EURC with Base and Ethereum, cirBTC with Ethereum |
| "FlowFi, put 20 USDC into Galaxy" | A deposit into the vault you name: Aave, Galaxy or Keyrock |
| "FlowFi, take everything out of Galaxy" | A withdrawal, back into the agent's wallet |
| "FlowFi, what's in your wallet?" | The balance, the deposits and what is left of the limit |

Every request costs 0.001 USDC, paid from the agent's wallet. If you take longer than 40 seconds to say yes, the price is asked for again, which is a second request. One that can't be prepared is not charged. For anything else FlowFi can do, the agent gives you a link to sign in your own wallet.

## You stay in charge

- **One question before every job.** The agent shows the amounts and waits for your yes. You can tell it to go ahead without asking up to an amount you name.
- **What you were shown is what you get, or better.** If the price has moved too far by the time you say yes, nothing is sent and you see the new amounts.
- **A limit that the agent can't change.** A new wallet can spend 100 USDC a month, which is Circle's default. To change it you confirm with a code from your email, in a terminal of your own. Never give that code to the agent, and don't give an agent access to your mail.
- **Your assets come back whenever you like.** Tell the agent your address, check it when it repeats it, and say yes.

A deposit can lose value, and an AI can misunderstand you. Read the amounts before you say yes.

## What runs on your computer

Two things: the [Circle CLI](https://developers.circle.com/agent-stack/circle-cli/command-reference), which holds the login of the agent's wallet, and [one script from FlowFi](https://github.com/sekuler/flowfi/blob/main/skills/flowfi/scripts/flowfi.mjs) without any packages. The script checks every transaction field by field before the wallet signs it: the contract, the amount, the approval and the receiver. It refuses everything else, also when the answer comes from FlowFi itself. FlowFi never holds funds or keys.

You can use the script without an AI too:

```bash
node flowfi.mjs status
node flowfi.mjs swap 1 USDC EURC
```

More: [what could go wrong and what stops it](/technical/agent-api-security)
