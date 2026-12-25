# Copilot

Type what you want to do and Copilot does it in the chat: a swap, a move to another network, a vault, your Gateway balance or a payment to someone. You see both amounts first, press one button and confirm in your own wallet. It also answers questions.

Prefer to stay in ChatGPT or Claude? They can [open the same card with a link](/use/ai-assistant).

Copilot needs a connected wallet. It is in the corner of every screen, and a card on Home. You can write in English or Turkish.

## What you can type

| To do | For example |
|---|---|
| Swap on Arc | "Swap 100 USDC to EURC", "Swap half my USDC to cirBTC" |
| Move between networks | "Bring 50 USDC from Base to Arc", "Arc'tan Base'e 20 USDC gönder" |
| Swap across networks | "Swap 0.01 ETH on Base to USDC on Arc" |
| Deposit into a vault | "Deposit 20 USDC into Galaxy", "Galaxy'ye 20 USDC yatır" |
| Deposit from another network | "Deposit 50 USDC from Base into Galaxy" |
| Take it out again | "Withdraw 20 USDC from Galaxy", "Withdraw all from Aave" |
| Fill your Gateway balance | "Deposit 50 USDC from Base to Gateway" |
| Send to someone | "Send 5 USDC to ali.eth", "0x… adresine Base'den 5 USDC gönder" |
| Spend your Gateway balance | "Withdraw 10 USDC from Gateway to Base", "Gateway'den Galaxy'ye 10 USDC yatır" |

If something is missing, Copilot asks: which network, which vault, how much. It shows what you have on each, and you tap one or type it. When it can't read a sentence, it shows ones that work.

## The card

1. Check what leaves, what arrives, the fee and how long it takes.
2. Press the button and confirm in your wallet. The first time, your wallet may also ask you to approve the exact amount.
3. The card shows when it is done. You can leave the page while a transfer is on its way: the bell at the top follows it. For a withdrawal from Gateway, keep the page open until it arrives.

Copilot uses the same routes, prices and checks as the [Swap](/use/swap), [Bridge](/use/bridge), [Earn](/use/earn) and [Gateway](/use/gateway) screens. If fees would take a large part of a small amount, it says so instead of offering the button.

## Send to someone

Write the wallet name (such as ali.eth) or paste the address. The card shows the full address the name stands for: check it, because what is sent can't be taken back.

- Names are looked up in the Ethereum Name Service, at two independent nodes that have to agree. If a name has its own address for the network you send on, that one is used.
- It is sent on Arc unless you name another network: Ethereum, Base, Arbitrum, Avalanche, World Chain or Ink. From your Gateway balance it can arrive on any network Gateway supports.
- If you write a first name only, Copilot asks for the wallet name or the address.

## Good to know

- Coins between networks: USDC, EURC, cirBTC and the network's own coin such as ETH, plus USDG and NVDA on Robinhood Chain. On Arc also USYC. For any other coin, open Bridge or Swap.
- USDC from another network or from Gateway goes straight into the Morpho vaults for USDC. For Aave and the EURC vaults, bring it to Arc first.
- A deposit into Gateway stays on the network it comes from. What leaves Gateway arrives on the network it leaves from, unless you name another one or pick it on the card.
- Solana, Sui and Bitcoin need their own wallet, so Copilot sends you to the Bridge page for those.
- "1.000 USDC" is a thousand in some countries and one in others, so you pick the one you mean.

## What Copilot can and can't do

| Copilot can | Copilot can't |
|---|---|
| Prepare a swap, a move, a vault or Gateway transfer or a payment, and send it after you press the button and confirm in your wallet | Send or sign anything on its own |
| Move your assets between your own wallet, vaults and Gateway balance, or send to a wallet name or address you typed | Pay several people at once. Use Batch payment in Send |
| Answer questions about your balances, your activity and FlowFi | Tell you what to buy or sell, or which vault to choose |
| Do one thing now | Do it later, at a price you name, or again and again |

## Ask your wallet

On Home, Copilot also answers questions about tokens and the market, such as "How much USDC do I have?" or "Find my last transaction". The numbers come from real data sources (live market data, technical indicators computed from real price history, and token unlock schedules), never from the AI itself. The AI only writes the plain-language summary on top.
