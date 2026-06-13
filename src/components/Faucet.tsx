import {
  Button,
  Card,
  CardBody,
  Code,
  Divider,
  HStack,
  Link,
  Text,
  VStack,
  useToast,
} from '@chakra-ui/react';
import { Connection, PublicKey, Transaction } from '@solana/web3.js';
import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_SOLANA_RPC_URL } from '../config';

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
};

type BrowserSolanaProvider = {
  isPhantom?: boolean;
  isSolflare?: boolean;
  isBackpack?: boolean;
  isRescueWallet?: boolean;
  name?: string;
  publicKey?: PublicKey | { toBase58: () => string } | null;
  connect: () => Promise<{ publicKey?: PublicKey | { toBase58: () => string } }>;
  disconnect?: () => Promise<void>;
  signTransaction: (transaction: Transaction) => Promise<Transaction>;
};

type StandardWalletAccount = {
  address: string;
  publicKey: Uint8Array;
  chains?: string[];
  features?: string[];
};

type StandardWallet = {
  name: string;
  icon?: string;
  version?: string;
  chains?: string[];
  accounts?: StandardWalletAccount[];
  features: Record<string, any>;
};

type DetectedWallet = {
  name: string;
  provider: BrowserSolanaProvider;
  source: 'direct' | 'wallet-standard';
};

declare global {
  interface Window {
    solana?: BrowserSolanaProvider & { providers?: BrowserSolanaProvider[] };
    phantom?: { solana?: BrowserSolanaProvider };
    solflare?: BrowserSolanaProvider;
    backpack?: BrowserSolanaProvider;
    Backpack?: BrowserSolanaProvider;
    rescueWallet?: BrowserSolanaProvider | { solana?: BrowserSolanaProvider };
    RescueWallet?: BrowserSolanaProvider | { solana?: BrowserSolanaProvider };
    rescue?: BrowserSolanaProvider | { solana?: BrowserSolanaProvider };
    __rescueClaimStandardWallets?: StandardWallet[];
  }
}

const SOLANA_MAINNET_CHAIN = 'solana:mainnet';
const shorten = (address: string) => `${address.slice(0, 4)}...${address.slice(-4)}`;

const fromBase64 = (value: string) => {
  const binary = window.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const getPublicKeyString = (provider: BrowserSolanaProvider): string => {
  const publicKey = provider.publicKey;
  if (!publicKey || typeof publicKey.toBase58 !== 'function') return '';
  return publicKey.toBase58();
};

const hasWalletMethods = (value: any): value is BrowserSolanaProvider => {
  return Boolean(value && typeof value.connect === 'function' && typeof value.signTransaction === 'function');
};

const providerFromMaybeNested = (value: any): BrowserSolanaProvider | null => {
  if (hasWalletMethods(value)) return value;
  if (hasWalletMethods(value?.solana)) return value.solana;
  return null;
};

const getWalletName = (provider: BrowserSolanaProvider, fallback: string): string => {
  const explicitName = String(provider.name || '').trim();
  if (provider.isRescueWallet || /rescue/i.test(explicitName) || /rescue/i.test(fallback)) return 'Rescue Wallet';
  if (provider.isPhantom) return 'Phantom';
  if (provider.isSolflare) return 'Solflare';
  if (provider.isBackpack) return 'Backpack';
  return explicitName || fallback;
};

const registerStandardWalletListener = () => {
  if (typeof window === 'undefined') return;
  if (!window.__rescueClaimStandardWallets) window.__rescueClaimStandardWallets = [];

  const register = (...wallets: StandardWallet[]) => {
    wallets.forEach((wallet) => {
      if (!wallet?.name || !wallet.features) return;
      const alreadyAdded = window.__rescueClaimStandardWallets?.some((existing) => existing === wallet || existing.name === wallet.name);
      if (!alreadyAdded) window.__rescueClaimStandardWallets?.push(wallet);
    });
  };

  const handler = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (typeof detail === 'function') detail(register);
  };

  window.addEventListener('wallet-standard:register-wallet', handler as EventListener);
  window.dispatchEvent(new Event('wallet-standard:app-ready'));

  setTimeout(() => window.dispatchEvent(new Event('wallet-standard:app-ready')), 250);
  setTimeout(() => window.dispatchEvent(new Event('wallet-standard:app-ready')), 1000);
};

const findSolanaAccount = (wallet: StandardWallet): StandardWalletAccount | null => {
  const accounts = wallet.accounts || [];
  return (
    accounts.find((account) => account.chains?.includes(SOLANA_MAINNET_CHAIN)) ||
    accounts.find((account) => account.chains?.some((chain) => chain.startsWith('solana:'))) ||
    accounts[0] ||
    null
  );
};

const createStandardWalletProvider = (wallet: StandardWallet): BrowserSolanaProvider | null => {
  const connectFeature = wallet.features?.['standard:connect'];
  const disconnectFeature = wallet.features?.['standard:disconnect'];
  const signTransactionFeature = wallet.features?.['solana:signTransaction'];
  if (!connectFeature?.connect || !signTransactionFeature?.signTransaction) return null;

  let selectedAccount: StandardWalletAccount | null = findSolanaAccount(wallet);
  let selectedPublicKey: PublicKey | null = selectedAccount?.publicKey ? new PublicKey(selectedAccount.publicKey) : null;

  return {
    name: /rescue/i.test(wallet.name) ? 'Rescue Wallet' : wallet.name,
    isRescueWallet: /rescue/i.test(wallet.name),
    get publicKey() {
      return selectedPublicKey;
    },
    async connect() {
      const output = await connectFeature.connect();
      const accounts: StandardWalletAccount[] = output?.accounts || wallet.accounts || [];
      selectedAccount =
        accounts.find((account) => account.chains?.includes(SOLANA_MAINNET_CHAIN)) ||
        accounts.find((account) => account.chains?.some((chain) => chain.startsWith('solana:'))) ||
        accounts[0] ||
        selectedAccount;

      if (!selectedAccount?.publicKey) throw new Error(`${wallet.name} did not return a Solana account.`);
      selectedPublicKey = new PublicKey(selectedAccount.publicKey);
      return { publicKey: selectedPublicKey };
    },
    async disconnect() {
      if (disconnectFeature?.disconnect) await disconnectFeature.disconnect();
    },
    async signTransaction(transaction: Transaction) {
      if (!selectedAccount) {
        const output = await connectFeature.connect();
        selectedAccount = output?.accounts?.[0] || findSolanaAccount(wallet);
      }
      if (!selectedAccount) throw new Error(`${wallet.name} did not return a Solana account.`);

      const transactionBytes = transaction.serialize({ requireAllSignatures: false, verifySignatures: false });
      const result = await signTransactionFeature.signTransaction({
        transaction: transactionBytes,
        account: selectedAccount,
        chain: SOLANA_MAINNET_CHAIN,
      });

      const signedBytes = Array.isArray(result)
        ? result[0]?.signedTransaction || result[0]?.transaction
        : result?.signedTransaction || result?.transaction;

      if (!signedBytes) throw new Error(`${wallet.name} did not return a signed transaction.`);
      return Transaction.from(signedBytes);
    },
  };
};

const detectBrowserWallets = (): DetectedWallet[] => {
  if (typeof window === 'undefined') return [];

  const found: DetectedWallet[] = [];
  const seen = new Set<BrowserSolanaProvider>();

  const add = (name: string, candidate: any, source: DetectedWallet['source'] = 'direct') => {
    const provider = providerFromMaybeNested(candidate);
    if (!provider || seen.has(provider)) return;
    seen.add(provider);
    found.push({ name: getWalletName(provider, name), provider, source });
  };

  const addStandard = (wallet: StandardWallet) => {
    const provider = createStandardWalletProvider(wallet);
    if (!provider || seen.has(provider)) return;
    seen.add(provider);
    found.push({ name: getWalletName(provider, wallet.name), provider, source: 'wallet-standard' });
  };

  // Wallet Standard support: this is how many modern multi-chain wallets are detected by dApps.
  (window.__rescueClaimStandardWallets || []).forEach(addStandard);

  // Direct support for your Rescue Wallet, if the extension injects any of these globals.
  add('Rescue Wallet', window.rescueWallet);
  add('Rescue Wallet', window.RescueWallet);
  add('Rescue Wallet', window.rescue);

  // Popular Solana wallets.
  add('Phantom', window.phantom?.solana);
  add('Phantom', window.solana?.isPhantom ? window.solana : null);
  add('Solflare', window.solflare);
  add('Backpack', window.backpack || window.Backpack);

  // Some wallets expose multiple Solana providers in window.solana.providers.
  if (Array.isArray(window.solana?.providers)) {
    window.solana.providers.forEach((provider, index) => add(`Wallet ${index + 1}`, provider));
  }

  // Last fallback: detect any injected object on window that looks like a Solana wallet provider.
  Object.keys(window).forEach((key) => {
    if (/wallet|solana|phantom|solflare|backpack|rescue/i.test(key)) {
      add(key, (window as any)[key]);
    }
  });

  // Remove duplicate names while keeping the first provider.
  const uniqueByName = new Map<string, DetectedWallet>();
  found.forEach((wallet) => {
    if (!uniqueByName.has(wallet.name)) uniqueByName.set(wallet.name, wallet);
  });

  // Prefer Rescue Wallet first when it exists.
  return Array.from(uniqueByName.values()).sort((a, b) => {
    const ar = /rescue/i.test(a.name) ? 0 : 1;
    const br = /rescue/i.test(b.name) ? 0 : 1;
    return ar - br || a.name.localeCompare(b.name);
  });
};

const Faucet = () => {
  const [provider, setProvider] = useState<BrowserSolanaProvider | null>(null);
  const [walletAddress, setWalletAddress] = useState<string>('');
  const [walletName, setWalletName] = useState<string>('');
  const [detectedWallets, setDetectedWallets] = useState<DetectedWallet[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastSignature, setLastSignature] = useState<string>('');
  const toast = useToast();

  const connection = useMemo(() => {
    const endpoint = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || DEFAULT_SOLANA_RPC_URL;
    return new Connection(endpoint, 'confirmed');
  }, []);

  const refreshDetectedWallets = () => {
    registerStandardWalletListener();
    const wallets = detectBrowserWallets();
    setDetectedWallets(wallets);
    return wallets;
  };

  useEffect(() => {
    registerStandardWalletListener();
    refreshDetectedWallets();
    const timer1 = window.setTimeout(refreshDetectedWallets, 500);
    const timer2 = window.setTimeout(refreshDetectedWallets, 1500);
    return () => {
      window.clearTimeout(timer1);
      window.clearTimeout(timer2);
    };
  }, []);

  const connectDetectedWallet = async (detectedWallet: DetectedWallet) => {
    try {
      const selectedProvider = detectedWallet.provider;
      const result = await selectedProvider.connect();
      const connectedKey = result.publicKey?.toBase58?.() || getPublicKeyString(selectedProvider);
      if (!connectedKey) throw new Error(`${detectedWallet.name} did not return a wallet address.`);

      setProvider(selectedProvider);
      setWalletAddress(connectedKey);
      setWalletName(detectedWallet.name);
      setLastSignature('');
    } catch (error: any) {
      toast({
        title: 'Wallet connection failed',
        description: error?.message || 'Please try again.',
        status: 'error',
        duration: 5000,
        isClosable: true,
      });
    }
  };

  const connectFirstDetectedWallet = async () => {
    const wallets = refreshDetectedWallets();
    if (!wallets.length) {
      toast({
        title: 'No Solana wallet detected',
        description: 'Refresh once. If Rescue Wallet still does not show, the extension may only inject after choosing Solana in its popup.',
        status: 'warning',
        duration: 6500,
        isClosable: true,
      });
      return;
    }
    await connectDetectedWallet(wallets[0]);
  };

  const disconnectWallet = async () => {
    try {
      await provider?.disconnect?.();
    } catch {
      // Some browser wallet providers do not expose a disconnect method.
    }
    setProvider(null);
    setWalletAddress('');
    setWalletName('');
    setLastSignature('');
  };

  const claimToken = async () => {
    if (!provider || !walletAddress) {
      toast({ title: 'Connect wallet first', status: 'warning', duration: 3000, isClosable: true });
      return;
    }

    if (typeof provider.signTransaction !== 'function') {
      toast({
        title: 'Wallet does not support signing',
        description: 'Please use a Solana wallet that supports signTransaction().',
        status: 'error',
        duration: 5000,
        isClosable: true,
      });
      return;
    }

    setLoading(true);
    setLastSignature('');

    try {
      const response = await fetch('/api/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wallet: walletAddress }),
      });

      const responseText = await response.text();
      let data: ClaimResponse;
      try {
        data = JSON.parse(responseText);
      } catch {
        throw new Error(
          `Backend API did not return JSON. Status ${response.status}. Server returned: ${responseText.slice(0, 180)}. Open /api/health and Vercel Function Logs.`
        );
      }

      if (!response.ok || !data.ok || !data.transaction) {
        throw new Error(data.error || 'Claim transaction could not be created.');
      }

      const transaction = Transaction.from(fromBase64(data.transaction));
      const signedTransaction = await provider.signTransaction(transaction);
      const signature = await connection.sendRawTransaction(signedTransaction.serialize(), {
        skipPreflight: false,
      });

      if (data.blockhash && data.lastValidBlockHeight) {
        await connection.confirmTransaction(
          {
            signature,
            blockhash: data.blockhash,
            lastValidBlockHeight: data.lastValidBlockHeight,
          },
          'confirmed'
        );
      } else {
        await connection.confirmTransaction(signature, 'confirmed');
      }

      setLastSignature(signature);
      toast({
        title: 'Claim successful',
        description: `Your connected wallet paid the Solana gas fee and received ${data.amount || '1'} token.`,
        status: 'success',
        duration: 6000,
        isClosable: true,
      });
    } catch (error: any) {
      toast({
        title: 'Claim failed',
        description: String(error?.message || 'Something went wrong.').slice(0, 500),
        status: 'error',
        duration: 7000,
        isClosable: true,
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card w="full" maxW="xl" bg="whiteAlpha.100" border="1px solid" borderColor="whiteAlpha.200" rounded="2xl" shadow="2xl">
      <CardBody>
        <VStack spacing={6}>
          <VStack w="full" spacing={3}>
            <Button w="full" colorScheme="purple" onClick={connectFirstDetectedWallet}>
              Auto Detect & Connect Wallet
            </Button>
            <Button w="full" variant="outline" colorScheme="whiteAlpha" onClick={refreshDetectedWallets}>
              Refresh Detected Wallets
            </Button>
            {detectedWallets.length ? (
              <VStack w="full" spacing={2}>
                {detectedWallets.map((detectedWallet, index) => (
                  <Button
                    key={`${detectedWallet.name}-${detectedWallet.source}-${index}`}
                    w="full"
                    colorScheme={/rescue/i.test(detectedWallet.name) ? 'green' : 'blue'}
                    variant={/rescue/i.test(detectedWallet.name) ? 'solid' : 'outline'}
                    onClick={() => connectDetectedWallet(detectedWallet)}
                  >
                    Connect {detectedWallet.name}
                    {detectedWallet.source === 'wallet-standard' ? ' (Standard)' : ''}
                  </Button>
                ))}
              </VStack>
            ) : (
              <Text color="whiteAlpha.700" fontSize="sm" textAlign="center">
                No Solana wallet detected yet. Select Solana inside Rescue Wallet, then click Refresh.
              </Text>
            )}
          </VStack>

          <Divider borderColor="whiteAlpha.300" />

          <VStack spacing={2}>
            <Text color="whiteAlpha.700" fontSize="sm">Connected wallet</Text>
            {walletAddress ? (
              <>
                <Code colorScheme="purple" px={3} py={2} rounded="lg">
                  {walletName}: {shorten(walletAddress)}
                </Code>
                <Button size="sm" variant="outline" colorScheme="whiteAlpha" onClick={disconnectWallet}>Disconnect</Button>
              </>
            ) : (
              <Text color="whiteAlpha.700">No wallet connected</Text>
            )}
            <Text color="whiteAlpha.700" fontSize="sm" textAlign="center">
              Your connected wallet signs the claim and pays the Solana mainnet fee.
            </Text>
          </VStack>

          <Button
            size="lg"
            w="full"
            colorScheme="purple"
            isDisabled={!walletAddress}
            isLoading={loading}
            loadingText="Waiting for wallet signature..."
            onClick={claimToken}
          >
            Claim 1 Token
          </Button>

          {lastSignature ? (
            <HStack fontSize="sm" color="whiteAlpha.800" flexWrap="wrap" justify="center">
              <Text>Transaction:</Text>
              <Link
                href={`https://solscan.io/tx/${lastSignature}`}
                isExternal
                color="purple.200"
                fontWeight="bold"
              >
                View on Solscan
              </Link>
            </HStack>
          ) : null}
        </VStack>
      </CardBody>
    </Card>
  );
};

export default Faucet;
