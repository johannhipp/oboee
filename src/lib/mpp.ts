import { Mppx, tempo } from "mppx/nextjs";
import { Store } from "mppx/server";
import { createClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { tempoMainnet, tempoModerato } from "viem/chains";

import {
  PaymentConfigurationError,
  readMaxPaymentBaseUnits,
  readMppServerConfiguration,
  readMppServerConfigurationOptional,
  readNetworkMode,
  readServerCommandSecret,
  readX402ServerConfiguration,
} from "./env/server";
import {
  TEMPO_MAINNET_CHAIN_ID,
  TEMPO_MAINNET_RPC_URL,
  TEMPO_MODERATO_CHAIN_ID,
  TEMPO_MODERATO_PATH_USD,
  TEMPO_MODERATO_RPC_URL,
} from "./tempo";

export {
  TEMPO_MAINNET_CHAIN_ID,
  TEMPO_MAINNET_RPC_URL,
  TEMPO_MODERATO_CHAIN_ID,
  TEMPO_MODERATO_PATH_USD,
  TEMPO_MODERATO_RPC_URL,
};

export { PaymentConfigurationError };

const sharedStore = Store.memory();

const createMppx = (configuration: ReturnType<typeof readMppServerConfiguration>) => {
  const chain = configuration.testnet ? tempoModerato : tempoMainnet;
  const client = createClient({
    chain,
    transport: http(configuration.rpcUrl),
  });

  return Mppx.create({
    secretKey: configuration.secretKey,
    methods: [
      tempo.charge({
        currency: configuration.currency,
        recipient: configuration.recipient,
        testnet: configuration.testnet,
        store: sharedStore,
        getClient: () => client,
        ...(configuration.feePayerPrivateKey
          ? { feePayer: privateKeyToAccount(configuration.feePayerPrivateKey) }
          : {}),
      }),
    ],
  });
};

let cachedKey = "";
let mppxInstance: ReturnType<typeof createMppx> | null = null;

export const getMppx = () => {
  const configuration = readMppServerConfiguration();
  const nextKey = [
    configuration.mode,
    configuration.chainId,
    configuration.currency,
    configuration.recipient,
    configuration.rpcUrl,
    configuration.feePayerPrivateKey ? "sponsored" : "unsponsored",
    configuration.secretKey,
  ].join("|");

  if (!mppxInstance || cachedKey !== nextKey) {
    mppxInstance = createMppx(configuration);
    cachedKey = nextKey;
  }
  return mppxInstance;
};

export const getActiveMppNetworkInfo = () => {
  const configuration = readMppServerConfiguration();
  return {
    mode: configuration.mode,
    networkName: configuration.networkName,
    chainId: configuration.chainId,
    caip2: configuration.caip2,
    currency: configuration.currency,
    recipient: configuration.recipient,
    rpcUrl: configuration.rpcUrl,
    testnet: configuration.testnet,
  };
};

export const getServerCommandSecret = () => readServerCommandSecret();

export const getMppFundingTokenAddress = () => {
  const mppConfig = readMppServerConfigurationOptional();
  if (mppConfig) {
    return mppConfig.currency;
  }
  const x402Config = readX402ServerConfiguration();
  if (x402Config) {
    return x402Config.asset;
  }
  throw new PaymentConfigurationError("No payment currency is configured.");
};

export const getActiveMaxPaymentBaseUnits = () => readMaxPaymentBaseUnits();

export const getActiveNetworkMode = () => readNetworkMode();
