# Agent API threat model

This page lists what could go wrong between an AI agent and the [FlowFi Agent API](/developers/agent-api), and what stops it. Every rule here is enforced in code, and the payment and swap rules are covered by automated tests that run on every change.

## What is protected

| Asset | Where it lives | Who can move it |
|---|---|---|
| The agent's funds | The agent's own wallet | Only the agent, by signing |
| The agent's payment | A signed USDC authorization for exactly 0.001 USDC | Only toward FlowFi's published pay-to address |
| The swap transaction | Built by FlowFi, signed by the agent | Only the agent, by signing |

The API is non-custodial by design. It never asks for a private key, never signs for an agent and holds no key that can move user funds.

## Where trust begins and ends

```mermaid
flowchart LR
    A["Agent wallet"] -->|"request + signed payment"| F["FlowFi Agent API"]
    F -->|"settle, transfer fees"| C["Circle"]
    F -->|"quotes"| D["Swap sources"]
    F <-->|"verify"| R["Arc"]
    F -->|"unsigned transaction"| A
    A -->|"signed transaction"| R
```

Answers from outside services are treated as untrusted input. A quote, a route or a settlement result is checked against Arc before the agent relies on it.

## Payment threats

| Threat | What stops it |
|---|---|
| A forged or altered payment | The EIP-712 signature is verified against the payer, including smart contract wallets. Amount, asset, network, recipient and time window must match exactly |
| Using one payment twice | Each authorization buys one answer. Used payments are recorded on disk, survive a restart, and are also checked against the USDC contract onchain |
| Sending the same payment many times at once | One authorization is processed once at a time. The other copies are refused |
| Pointing many payments at one settled charge | The settlement identifier is derived by FlowFi from the network, payer and nonce. An identifier sent by the payer is ignored |
| A settlement result that is wrong | A reported success must name the same payer, and the authorization must be spent onchain |
| Paying, but losing the answer | When a result is unclear, FlowFi looks for the transfer onchain. If the USDC arrived, the agent gets its answer by repeating the same request |
| Claiming a payment that went elsewhere | The USDC transfer itself must match: same payer, FlowFi's address, full amount. A spent or cancelled nonce alone is not accepted |
| Being charged without an answer | The route is found first and the payment is settled after. If there is no route, nothing is settled |

## Swap transaction threats

| Threat | What stops it |
|---|---|
| A route that sends tokens to someone else | The receiver inside the transaction must be the agent's `taker` address |
| An agent tricked into a swap that pays someone else | `taker` must be the wallet that signed the payment, and every transaction names it as `from` |
| A route to an unknown contract | The transaction may only call the known router of its source |
| A price that drops after the quote | The minimum output is read back from the transaction itself and must be within 0.5% of the quote. The router reverts below it |
| An extra zero, or a pool too thin for the amount | The price is compared with that of a small swap. Above 3% impact the swap is refused, unless the agent raises the limit |
| A source that promises more than it pays | The exact transaction is dry-run onchain from the taker's address, and the real output is what is returned |
| A transaction that can't be read | It is dropped, and the next source is used |
| Hidden instructions in a response | Outside text never reaches the agent. A swap answer holds only numbers, addresses, calldata and fixed words |
| An open-ended approval | Approvals are for the exact amount, never unlimited |

## Transfer threats

| Threat | What stops it |
|---|---|
| Funds sent to an address the agent can't reach | A smart wallet must exist on the destination chain, or be a Circle agent wallet, whose address is the same on every chain. Anything else is refused |
| Somebody else owning the same address on the other chain | Two smart wallets at one address pass only if they are shown to have the same owners |
| A transfer to another recipient | The recipient is always the sending wallet, written into the transaction |
| A look-alike bridge | Only Circle's CCTP contracts are called. The addresses are fixed in the code, and the calldata is built by FlowFi |
| A delivery fee that eats the amount | Above 10% the transfer is refused, unless the agent raises the limit |
| Losing track of funds on the way | Status is free, and delivery is confirmed on the destination chain itself. If automatic delivery fails, the agent gets the transaction that claims the funds |

## Vault threats

A deposit stays in a vault, so these rules are about getting it back. FlowFi can't prevent a loss inside a vault, and every answer says so.

| Threat | What stops it |
|---|---|
| A fake vault | Only three contracts, fixed in the code, are ever called. What they hold is checked onchain every time |
| A deposit or a withdrawal that goes to somebody else | The owner and the receiver are always the wallet that signs, written into the transaction |
| Not knowing how a vault is doing | What a share is worth is compared with a week ago, on the contract itself, and shown before the deposit, whether it rose or fell |
| Money that can't get out again | Before a deposit, a withdrawal of ten times the amount is tried on the live vault. One deposit can be at most 10% of the vault |
| A deposit that is worth less than what went in | The dry run compares both, and stops the deposit |
| Numbers that can't be read | They are reported as unknown, and deposits wait. Unknown is never shown as zero |
| An assistant that promises a return or picks a vault | There is no ranking and no "best" in the answers, the warning is part of each one, and assistants are told to leave the choice to the user |
| A loan that is liquidated while nobody watches | There is no borrowing |
| FlowFi being offline | It isn't needed: the vault's contract and flowfi.finance give the deposit back |

## AI assistant threats

These apply to the [MCP server](/developers/mcp), where a language model chooses the calls.

| Threat | What stops it |
|---|---|
| An assistant tricked by a web page or a message | The tools can't send anything. They return unsigned transactions, and the user's wallet asks for the final yes |
| An assistant talked into paying out to another wallet | The funds return only to the wallet that signed the payment. The API's option for a second wallet doesn't exist here |
| An assistant talked into raising a safety limit | The options that raise the price impact or fee limit don't exist here either |
| Hidden instructions inside a tool's answer | Text from outside services is never passed on |
| A link from an assistant, or from a stranger, that isn't what the user wanted | A link can only name coins, networks and FlowFi's vaults from a fixed list. It never contains an address, so it can't pay anybody. FlowFi says that it came from a link, shows both amounts, and waits for the button and the wallet |
| Tool descriptions that change quietly | The texts are locked by a test, and a change shows up in the public code |
| Paying twice after a lost answer | The assistant is told to repeat the call with the same payment, which is never charged again |
| Using up the free prices | They are limited per caller and for everybody together, and the answers are cached. The paid tools don't depend on them |
| An attack on the MCP server | It runs apart from the paid API, as its own user, with no key, no secret and no stored data. If it stops, the API goes on |
| A fake FlowFi server | There is one official address: `https://agent.flowfi.finance/mcp` |

## Agents with their own wallet

These apply to the [skill for agents](/use/ai-agent), where an AI signs with a Circle wallet of its own.

| Threat | What stops it |
|---|---|
| FlowFi's server being taken over | The agent's script checks every transaction itself, against contract addresses fixed in its code: receiver, coins, amount, approval and guaranteed minimum. All that is left to take is the 0.001 USDC for an answer |
| An agent tricked by a web page or a message | Every job is shown before it is sent, and the script can't name another receiver. The wallet holds only what the user put there, and Circle's limit caps what can leave it |
| An agent raising its own limit | Circle asks for a code by email. The agent is told never to see it, and users are told not to give an agent access to their mail |
| A price that moved while the user was thinking | An answer older than 40 seconds is asked for again, and sent only if it keeps the minimum that was shown |
| Sending twice after a lost connection | A job can be sent once. If its end is unknown it stays closed, and the agent is sent to the wallet's history |
| A command built from odd input | Amounts, coins, networks and vaults come from fixed lists, and nothing passes through a shell |

## Service threats

| Threat | What stops it |
|---|---|
| Flooding the API | Limits per IP address or IPv6 network, per wallet, and on requests running at once |
| Free work through payments that never settle | Each wallet has a limited number of unpaid attempts |
| Access to the server | The API has no private key to steal. It runs as its own unprivileged user with read-only code, reachable only through HTTPS |
| A changed payment address | The published pay-to address is checked continuously, from the server and from outside it |
| An outage or unusual payments | Automatic monitoring alerts the team, and a second check runs from outside the server |
| Losing payment records | The payment ledger is backed up daily, stored off the server, and each copy is verified |
| A vulnerable dependency | Exact versions are locked, install scripts are disabled, and Dependabot and CodeQL scan the repository |

## Check it yourself

An agent doesn't have to take FlowFi's word for any of this. Before signing:

1. **Payment:** `payTo` matches the address on [`/health`](https://agent.flowfi.finance/health), and the amount is `1000` (0.001 USDC).
2. **Approval, if there is one:** `approval.amount` equals the amount being swapped, and `approval.spender` equals `tx.to`.
3. **Transfer:** every step comes from the agent's own wallet, and the last one calls Circle's [`TokenMessengerV2`](https://developers.circle.com/cctp/references/contract-addresses) (USDC) or [`CrossChainTokenService`](https://developers.circle.com/cctp/expanded-assets/references/contract-addresses) (EURC, cirBTC) with that wallet as recipient.
4. **Vault:** the last step calls one of the vaults below, with the agent's own wallet as owner and receiver. An approval, if there is one, is for exactly the deposited amount.
5. **Swap:** `taker` and `tx.from` are the agent's own wallet, `tx.to` is one of the routers below, `tx.value` is `0` and `chainId` is `5042`.

| Source | Router on Arc |
|---|---|
| FlowFi | [`0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6`](https://arc.etherscan.io/address/0x053bd67670f6c85FaCBdff65721EcfB5A3eF50A6) |
| KyberSwap | [`0x6131B5fae19EA4f9D964eAc0408E4408b66337b5`](https://arc.etherscan.io/address/0x6131B5fae19EA4f9D964eAc0408E4408b66337b5) |
| LI.FI | [`0xA4072583658Fae592A3506A42431cb6316a8d40b`](https://arc.etherscan.io/address/0xA4072583658Fae592A3506A42431cb6316a8d40b) |

| Vault on Arc | Contract |
|---|---|
| Aave USDC (Main Spoke) | [`0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d`](https://arc.etherscan.io/address/0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d) |
| Galaxy USDC | [`0x8E357432CC12ff425c36432F312968aEb16112AF`](https://arc.etherscan.io/address/0x8E357432CC12ff425c36432F312968aEb16112AF) |
| Keyrock Prime USDC | [`0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123`](https://arc.etherscan.io/address/0x5bEfAb92a5A3D60F578Cb51EEb4e4FD50a1e3123) |

The server and its tests are open source: [`agent-api/`](https://github.com/sekuler/flowfi/tree/main/agent-api) and [`agent-mcp/`](https://github.com/sekuler/flowfi/tree/main/agent-mcp).

## Reporting a vulnerability

Email [contact@flowfi.finance](mailto:contact@flowfi.finance). See [Security](/technical/security#reporting-a-vulnerability) for details.
