import type { NextPage } from 'next';
import Head from 'next/head';
import { Badge, Box, Container, Heading, HStack, Text, VStack } from '@chakra-ui/react';
import Faucet from '../src/components/Faucet';
import { DEFAULT_TOKEN_MINT } from '../src/config';

const Home: NextPage = () => {
  return (
    <>
      <Head>
        <title>Solana Mainnet Token Claim</title>
        <meta name="description" content="Claim SPL tokens on Solana mainnet." />
        <link rel="icon" href="/favicon.ico" />
      </Head>

      <Box minH="100vh" bgGradient="radial(circle at top, #1b2559 0%, #050816 55%, #02030a 100%)" px={4} py={10}>
        <Container maxW="4xl">
          <VStack spacing={8} textAlign="center">
            <HStack spacing={3}>
              <Badge colorScheme="purple" px={3} py={1} rounded="full">MAINNET</Badge>
              <Badge colorScheme="green" px={3} py={1} rounded="full">SPL TOKEN</Badge>
            </HStack>

            <VStack spacing={4}>
              <Heading as="h1" fontSize={{ base: '4xl', md: '6xl' }} lineHeight="1">
                Solana Token Claim
              </Heading>
              <Text maxW="2xl" color="whiteAlpha.800" fontSize={{ base: 'md', md: 'xl' }}>
                Auto-detect your existing Solana browser wallets, including Rescue Wallet if it injects a Solana provider, then claim 1 token on Solana mainnet. The connected wallet pays the transaction gas fee.
              </Text>
            </VStack>

            <Faucet />

            <Text color="whiteAlpha.700" fontSize="xs" maxW="2xl" wordBreak="break-all">
              Token mint configured for testing: {DEFAULT_TOKEN_MINT}
            </Text>

            <Text color="whiteAlpha.600" fontSize="sm" maxW="2xl">
              Make sure the connected wallet has a little SOL for gas. The treasury wallet must hold enough balance of the configured token mint.
            </Text>
          </VStack>
        </Container>
      </Box>
    </>
  );
};

export default Home;
