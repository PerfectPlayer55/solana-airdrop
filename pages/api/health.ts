import type { NextApiRequest, NextApiResponse } from 'next';

const looksLikeSolanaAddress = (value: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(value);

export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  try {
    const rpc = process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || '';
    const mint = process.env.TOKEN_MINT || '';
    const treasuryKey = process.env.TREASURY_PRIVATE_KEY || '';
    const claimAmount = process.env.CLAIM_AMOUNT || '1';

    return res.status(200).json({
      ok: true,
      message: 'API route is working.',
      checks: {
        solanaRpcUrlSet: Boolean(rpc),
        tokenMintSet: Boolean(mint),
        tokenMintLooksValid: looksLikeSolanaAddress(mint),
        treasuryPrivateKeySet: treasuryKey.trim().length > 0,
        treasuryPrivateKeyLength: treasuryKey.trim().length,
        claimAmount,
      },
    });
  } catch (error: any) {
    return res.status(500).json({ ok: false, error: error?.message || 'Health check failed.' });
  }
}
