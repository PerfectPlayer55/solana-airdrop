# Solana Mainnet Token Claim - User Pays Gas - v9

This version auto-detects injected Solana browser wallets instead of only showing hardcoded Phantom/Solflare/Backpack buttons.

## What v9 adds

- Auto Detect & Connect Wallet button
- Refresh Detected Wallets button
- Dynamic wallet list from browser-injected Solana providers
- Rescue Wallet detection if the extension injects one of these providers:
  - `window.rescueWallet`
  - `window.RescueWallet`
  - `window.rescue`
  - `window.rescueWallet.solana`
  - `window.solana` with `isRescueWallet = true`
  - `window.solana.providers[]`
- Existing support for Phantom, Solflare, and Backpack
- Same gas flow: connected wallet signs and pays gas; treasury wallet sends SPL token only

## Important Rescue Wallet note

This claim page can show Rescue Wallet only if your Rescue Wallet extension injects a Solana provider into websites.
The provider must support:

```js
connect()
disconnect()
signTransaction(transaction)
publicKey.toBase58()
```

If Rescue Wallet does not inject these methods into the page, no website can connect to it like Phantom.

## Vercel env variables

Add these in Vercel Project → Environment Variables:

```env
SOLANA_RPC_URL=https://solana-mainnet.g.alchemy.com/v2/xKig0TDBU4wi6yEzjzaxF
NEXT_PUBLIC_SOLANA_RPC_URL=https://solana-mainnet.g.alchemy.com/v2/xKig0TDBU4wi6yEzjzaxF
TOKEN_MINT=EEfozSt9RpLAVAoj4DmL3ufVQDeF86Gw7Mg2Yc9fAnFQ
TREASURY_PRIVATE_KEY=your_private_key_here
CLAIM_AMOUNT=1
```

After changing env variables, redeploy.


## v9 change

This build adds Wallet Standard detection. Some multi-chain browser wallets, including custom wallets, do not expose `window.solana` directly. They register through the `wallet-standard:register-wallet` flow instead. The claim page now listens for Wallet Standard registration and should detect Rescue Wallet if your extension registers its Solana provider using that standard.
