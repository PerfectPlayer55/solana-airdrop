import type { NextApiRequest, NextApiResponse } from 'next';
import { DEFAULT_CLAIM_AMOUNT, DEFAULT_SOLANA_RPC_URL, DEFAULT_TOKEN_MINT } from '../../src/config';

type ClaimResponse = {
  ok: boolean;
  transaction?: string;
  amount?: string;
  mint?: string;
  blockhash?: string;
  lastValidBlockHeight?: number;
  feePayer?: string;
  treasury?: string;
  error?: string;
  hint?: string;
};

const parseSecretKey = (input?: string): Uint8Array => {
  if (!input || !input.trim()) {
    throw new Error('TREASURY_PRIVATE_KEY is missing. Add it in Vercel Environment Variables, then redeploy.');
  }

  const trimmed = input.trim().replace(/^['"]|['"]$/g, '');

  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) throw new Error('TREASURY_PRIVATE_KEY JSON must be an array.');
    const bytes = parsed.map((n) => Number(n));
    if (bytes.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      throw new Error('TREASURY_PRIVATE_KEY JSON array must contain byte numbers from 0 to 255.');
    }
    if (bytes.length !== 64) throw new Error(`TREASURY_PRIVATE_KEY JSON array must contain 64 bytes, got ${bytes.length}.`);
    return Uint8Array.from(bytes);
  }

  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const map = new Map<string, number>();
  for (let i = 0; i < alphabet.length; i += 1) map.set(alphabet[i], i);

  let bytes = [0];
  for (const char of trimmed) {
    const value = map.get(char);
    if (value === undefined) throw new Error('TREASURY_PRIVATE_KEY is not valid base58 or JSON array.');
    let carry = value;
    for (let j = 0; j < bytes.length; j += 1) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }

  for (const char of trimmed) {
    if (char === '1') bytes.push(0);
    else break;
  }

  const decoded = Uint8Array.from(bytes.reverse());
  if (decoded.length !== 64) {
    throw new Error(`TREASURY_PRIVATE_KEY must decode to 64 bytes, got ${decoded.length}. Use the full Solana private key, not only a seed phrase or public address.`);
  }
  return decoded;
};

const toRawAmount = (humanAmount: string, decimals: number): bigint => {
  const cleaned = humanAmount.trim();
  if (!/^\d+(\.\d+)?$/.test(cleaned)) throw new Error('CLAIM_AMOUNT must be a positive number.');

  const [whole, fraction = ''] = cleaned.split('.');
  if (fraction.length > decimals) throw new Error(`CLAIM_AMOUNT has more than ${decimals} decimals.`);

  return BigInt(whole + fraction.padEnd(decimals, '0'));
};

export default async function handler(req: NextApiRequest, res: NextApiResponse<ClaimResponse>) {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Method not allowed.' });
  }

  try {
    const web3 = await import('@solana/web3.js');
    const spl = await import('@solana/spl-token');

    const { Connection, Keypair, PublicKey, Transaction } = web3;
    const {
      createAssociatedTokenAccountInstruction,
      createTransferCheckedInstruction,
      getAccount,
      getAssociatedTokenAddress,
      getMint,
      TOKEN_PROGRAM_ID,
    } = spl;

    const wallet = typeof req.body?.wallet === 'string' ? req.body.wallet.trim() : '';
    if (!wallet) return res.status(400).json({ ok: false, error: 'Wallet address is required.' });

    const claimant = new PublicKey(wallet);
    if (!PublicKey.isOnCurve(claimant.toBytes())) {
      return res.status(400).json({ ok: false, error: 'Invalid Solana wallet address.' });
    }

    const rpcUrl = process.env.SOLANA_RPC_URL || process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_SOLANA_RPC_URL;
    const mintAddress = process.env.TOKEN_MINT || DEFAULT_TOKEN_MINT;
    const treasury = Keypair.fromSecretKey(parseSecretKey(process.env.TREASURY_PRIVATE_KEY));
    const mint = new PublicKey(mintAddress);
    const connection = new Connection(rpcUrl, 'confirmed');

    const mintInfo = await getMint(connection, mint);
    const amountHuman = process.env.CLAIM_AMOUNT || DEFAULT_CLAIM_AMOUNT;
    const amountRaw = toRawAmount(amountHuman, mintInfo.decimals);
    if (amountRaw <= 0n) throw new Error('CLAIM_AMOUNT must be greater than 0.');

    const sourceAta = await getAssociatedTokenAddress(mint, treasury.publicKey);
    const destinationAta = await getAssociatedTokenAddress(mint, claimant);

    const sourceAccount = await getAccount(connection, sourceAta).catch(() => null);
    if (!sourceAccount) {
      throw new Error(`Treasury token account was not found. Send your SPL token to this treasury wallet first: ${treasury.publicKey.toBase58()}`);
    }
    if (sourceAccount.amount < amountRaw) {
      throw new Error(`Treasury does not have enough token balance. Treasury wallet: ${treasury.publicKey.toBase58()}`);
    }

    const instructions = [];
    const destinationAccount = await connection.getAccountInfo(destinationAta);

    if (!destinationAccount) {
      instructions.push(createAssociatedTokenAccountInstruction(claimant, destinationAta, claimant, mint));
    }

    instructions.push(
      createTransferCheckedInstruction(
        sourceAta,
        mint,
        destinationAta,
        treasury.publicKey,
        amountRaw,
        mintInfo.decimals,
        [],
        TOKEN_PROGRAM_ID
      )
    );

    const latestBlockhash = await connection.getLatestBlockhash('confirmed');
    const transaction = new Transaction().add(...instructions);
    transaction.feePayer = claimant;
    transaction.recentBlockhash = latestBlockhash.blockhash;
    transaction.partialSign(treasury);

    return res.status(200).json({
      ok: true,
      transaction: transaction.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64'),
      amount: amountHuman,
      mint: mint.toBase58(),
      blockhash: latestBlockhash.blockhash,
      lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
      feePayer: claimant.toBase58(),
      treasury: treasury.publicKey.toBase58(),
    });
  } catch (error: any) {
    console.error('Claim API error:', error);
    return res.status(500).json({
      ok: false,
      error: error?.message || 'Claim failed.',
      hint: 'Open /api/health first. If health is OK, check that the treasury wallet has your SPL token and that the connected wallet has SOL for gas.',
    });
  }
}
