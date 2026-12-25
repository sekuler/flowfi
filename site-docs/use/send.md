# Send and batch payments

Open **Send** on Home, above the map. It has three options.

## Send

Send any token on Arc to another address.

1. Pick the token. USDC, EURC and cirBTC are listed first; you can search by name or paste any token address on Arc.
2. Enter the recipient's address or .eth name and the amount. For a name, Send shows the address it stands for.
3. Confirm in your wallet.

FlowFi stops common mistakes before you sign: an invalid address, a name with nothing behind it, your own address, or a token contract address entered as the recipient (tokens sent to a token contract are lost).

## Request a payment

Create a link and a QR code that asks someone to pay you.

1. Choose the token and, if you like, an amount.
2. Share the link or show the QR code.
3. When the other person opens it, FlowFi opens Send with your address, the token and the amount already filled in. They only review and confirm.

Request links look like this:

```
https://flowfi.finance/?pay=<your address>&token=<token contract>&amount=<amount>&chain=arc
```

## Batch payment

Pay up to 200 addresses with USDC, EURC or cirBTC in one transaction. Useful for payroll, rewards or paying out winners.

1. Choose the token.
2. Add recipients in one of two ways:
   - **Same amount for everyone:** paste addresses, one per line or separated by commas, and enter the amount each person gets.
   - **Custom amounts:** paste `address, amount` lines, or upload a CSV file. A sample CSV is available to download on the page.
3. Review the total and the recipient list.
4. Approve the token for the exact total (step 1 of 2), then send the batch (step 2 of 2).

The batch is simulated before your wallet opens. If any recipient can't receive the token, FlowFi tells you which one, and nothing is sent.

Batch payments run through **FlowFiMultiSend** (`0xE1aec7Af5dA3b981a8e627FFaDC9b980C499b761`). It has no owner, no admin functions, no fee and never holds funds: tokens move from your wallet straight to each recipient in the same transaction. The source code is [on GitHub](https://github.com/sekuler/flowfi/blob/main/contracts/mainnet/FlowFiMultiSend.sol) and verified on the Arc explorer.
