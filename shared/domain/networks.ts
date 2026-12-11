export type NetworkMode = "testnet" | "mainnet";

export const MAX_CONVEX_INT64 = (BigInt(1) << BigInt(63)) - BigInt(1);

export const TEMPO_MODERATO_CHAIN_ID = 42_431;
export const TEMPO_MODERATO_CAIP2 = "eip155:42431" as const;
export const TEMPO_MODERATO_PATH_USD =
  "0x20c0000000000000000000000000000000000000" as const;
export const TEMPO_MODERATO_RPC_URL = "https://rpc.moderato.tempo.xyz";

export const TEMPO_MAINNET_CHAIN_ID = 4_217;
export const TEMPO_MAINNET_CAIP2 = "eip155:4217" as const;
export const TEMPO_MAINNET_PATH_USD =
  "0x20c0000000000000000000000000000000000000" as const;
export const TEMPO_MAINNET_USDC_E =
  "0x20c000000000000000000000b9537d11c60e8b50" as const;
export const TEMPO_MAINNET_RPC_URL = "https://rpc.tempo.xyz";

export const BASE_SEPOLIA_CHAIN_ID = 84_532;
export const BASE_SEPOLIA_CAIP2 = "eip155:84532" as const;
export const BASE_SEPOLIA_USDC =
  "0x036cbd53842c5426634e7929541ec2318f3dcf7e" as const;
export const X402_TESTNET_FACILITATOR_URL = "https://x402.org/facilitator";

export const BASE_MAINNET_CHAIN_ID = 8_453;
export const BASE_MAINNET_CAIP2 = "eip155:8453" as const;
export const BASE_MAINNET_USDC =
  "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" as const;
export const X402_MAINNET_FACILITATOR_URL =
  "https://api.cdp.coinbase.com/platform/v2/x402";

export type NetworkProfile = {
  mode: NetworkMode;
  defaultMaxPaymentBaseUnits: bigint;
  mpp: {
    networkName: "tempo-moderato" | "tempo-mainnet";
    chainId: number;
    caip2: string;
    rpcUrl: string;
    defaultToken: string;
    allowedTokens: readonly string[];
    testnet: boolean;
  };
  x402: {
    chainId: number;
    caip2: `eip155:${number}`;
    usdcAddress: string;
    defaultFacilitatorUrl: string;
    tokenName: string;
    tokenVersion: string;
  };
};

export const TESTNET_PROFILE: NetworkProfile = {
  mode: "testnet",
  defaultMaxPaymentBaseUnits: BigInt(9_000),
  mpp: {
    networkName: "tempo-moderato",
    chainId: TEMPO_MODERATO_CHAIN_ID,
    caip2: TEMPO_MODERATO_CAIP2,
    rpcUrl: TEMPO_MODERATO_RPC_URL,
    defaultToken: TEMPO_MODERATO_PATH_USD,
    allowedTokens: [TEMPO_MODERATO_PATH_USD],
    testnet: true,
  },
  x402: {
    chainId: BASE_SEPOLIA_CHAIN_ID,
    caip2: BASE_SEPOLIA_CAIP2,
    usdcAddress: BASE_SEPOLIA_USDC,
    defaultFacilitatorUrl: X402_TESTNET_FACILITATOR_URL,
    tokenName: "USDC",
    tokenVersion: "2",
  },
};

export const MAINNET_PROFILE: NetworkProfile = {
  mode: "mainnet",
  defaultMaxPaymentBaseUnits: BigInt(100_000_000), // $100.00
  mpp: {
    networkName: "tempo-mainnet",
    chainId: TEMPO_MAINNET_CHAIN_ID,
    caip2: TEMPO_MAINNET_CAIP2,
    rpcUrl: TEMPO_MAINNET_RPC_URL,
    defaultToken: TEMPO_MAINNET_USDC_E,
    allowedTokens: [TEMPO_MAINNET_USDC_E, TEMPO_MAINNET_PATH_USD],
    testnet: false,
  },
  x402: {
    chainId: BASE_MAINNET_CHAIN_ID,
    caip2: BASE_MAINNET_CAIP2,
    usdcAddress: BASE_MAINNET_USDC,
    defaultFacilitatorUrl: X402_MAINNET_FACILITATOR_URL,
    tokenName: "USD Coin",
    tokenVersion: "2",
  },
};

export const getNetworkProfile = (mode: NetworkMode): NetworkProfile =>
  mode === "mainnet" ? MAINNET_PROFILE : TESTNET_PROFILE;

export const isAllowedFundingTokenForMode = (
  tokenAddress: string,
  mode: NetworkMode,
) => {
  const normalized = tokenAddress.trim().toLowerCase();
  const profile = getNetworkProfile(mode);
  return (
    profile.mpp.allowedTokens.includes(normalized) ||
    profile.x402.usdcAddress === normalized
  );
};

export const isAllowedCurrencyForMode = (
  currencyAddress: string,
  network: string | undefined,
  paymentProtocol: "mpp" | "x402" | undefined,
  mode: NetworkMode,
) => {
  const normalizedCurrency = currencyAddress.trim().toLowerCase();
  const normalizedNetwork = network?.trim().toLowerCase();
  const profile = getNetworkProfile(mode);

  if (paymentProtocol === "x402") {
    if (normalizedNetwork && normalizedNetwork !== profile.x402.caip2) {
      return false;
    }
    return normalizedCurrency === profile.x402.usdcAddress;
  }

  if (paymentProtocol === "mpp") {
    if (normalizedNetwork && normalizedNetwork !== profile.mpp.caip2) {
      return false;
    }
    return profile.mpp.allowedTokens.includes(normalizedCurrency);
  }

  if (normalizedNetwork) {
    if (normalizedNetwork === profile.mpp.caip2) {
      return profile.mpp.allowedTokens.includes(normalizedCurrency);
    }
    if (normalizedNetwork === profile.x402.caip2) {
      return normalizedCurrency === profile.x402.usdcAddress;
    }
    return false;
  }

  return (
    profile.mpp.allowedTokens.includes(normalizedCurrency) ||
    normalizedCurrency === profile.x402.usdcAddress
  );
};
