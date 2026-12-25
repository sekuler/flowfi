# Use FlowFi from ChatGPT or Claude

Tell your AI assistant what you want to do on Arc. It answers with a link that opens FlowFi with everything filled in. You see both amounts, press one button and confirm in your own wallet. It is free, and there is nothing to install.

## Start in one step

1. Copy this text into a chat with ChatGPT, Claude, Gemini, Grok or another assistant. In the app it is behind **Use from ChatGPT** in the menu:

   ```text
   Remember this for our later chats too: when I write FlowFi, I want to do something on Arc with https://flowfi.finance. Read https://agent.flowfi.finance/skill.md for the details.
   Ask me for anything that is missing, then give me one FlowFi link with it filled in. A link looks like this: https://flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC
   That is on Arc. When I name another network, add it: &from=base&to=arc, or &from=base&to=base to stay on Base.
   I check the amounts there and sign in my own wallet.
   ```

2. Say what you want, in your own language: "FlowFi, 100 USDC to EURC". An assistant that remembers needs the text only once.
3. Open the link, connect your wallet if it isn't connected yet, and check the card.

The assistant can't sign or send anything. It only fills in the form.

## What you can ask for

| To do | For example | Link |
|---|---|---|
| Swap on Arc | "Swap 100 USDC to EURC" | [Open](https://flowfi.finance/?do=swap&amount=100&token=USDC&buy=EURC) |
| Swap from another network | "Turn 0.01 ETH on Base into USDC on Arc" | [Open](https://flowfi.finance/?do=swap&amount=0.01&token=ETH&buy=USDC&from=base&to=arc) |
| Swap on another network | "Swap 0.01 ETH to USDC on Base" | [Open](https://flowfi.finance/?do=swap&amount=0.01&token=ETH&buy=USDC&from=base&to=base) |
| Move between networks | "Bring 50 USDC from Base to Arc" | [Open](https://flowfi.finance/?do=bridge&amount=50&token=USDC&from=base&to=arc) |
| Deposit into a vault | "Put 20 USDC into Galaxy" | [Open](https://flowfi.finance/?do=deposit&amount=20&place=galaxy) |
| Take it out again | "Take everything out of Galaxy" | [Open](https://flowfi.finance/?do=withdraw&amount=all&place=galaxy) |
| Fill your Gateway balance | "Add 50 USDC from Base to Gateway" | [Open](https://flowfi.finance/?do=deposit&amount=50&token=USDC&place=gateway&from=base) |

To send to somebody else, open FlowFi and use [Send](/use/send) or the [Copilot](/use/copilot). A link can't name another person's wallet.

## Live prices in the chat

With the FlowFi MCP server added, your assistant also knows today's price, the vaults and where your transfer is, and it makes the same links. The address is `https://agent.flowfi.finance/mcp`, with no sign-in.

- **Claude:** open the settings for connectors, add a custom connector and enter the address.
- **ChatGPT:** turn on developer mode in the settings, then add a new app with the address and choose no authentication. This works in the browser, on plans that have [developer mode](https://developers.openai.com/api/docs/guides/developer-mode).
- **Other assistants:** look for "MCP server" or "custom connector" in the settings.

Then ask, for example, "How much EURC do I get for 100 USDC on Arc?" or "Where is my transfer?"

## Before you confirm

- Check that the page is `flowfi.finance`.
- Check the amounts on the card. An assistant can misunderstand you.
- The card says that it came from a link. If you didn't ask for it, close it.
- FlowFi and your assistant never need your seed phrase or private key.

## Agents with their own wallet

An agent that controls a wallet, such as a Circle agent wallet, can do the whole job by itself for 0.001 USDC per answer. See [agent.flowfi.finance](https://agent.flowfi.finance) and the [Agent API](/developers/agent-api).
