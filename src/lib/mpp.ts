import { Challenge } from "mppx";
import { Mppx, Store } from "mppx/server/core";
import { charge as tempoCharge } from "mppx/tempo/server";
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
export type MppStore = ReturnType<typeof Store.memory>;

const createMppx = (
  configuration: ReturnType<typeof readMppServerConfiguration>,
  realm?: string,
  store: MppStore = sharedStore,
) => {
  const chain = configuration.testnet ? tempoModerato : tempoMainnet;
  const client = createClient({
    chain,
    transport: http(configuration.rpcUrl, {
      timeout: 10_000,
      retryCount: 1,
    }),
  });

  return Mppx.create({
    secretKey: configuration.secretKey,
    ...(realm ? { realm } : {}),
    methods: [
      tempoCharge({
        currency: configuration.currency,
        recipient: configuration.recipient,
        testnet: configuration.testnet,
        html: false,
        store,
        getClient: () => client,
        ...(configuration.feePayerPrivateKey
          ? {
              feePayer: privateKeyToAccount(configuration.feePayerPrivateKey),
              allowedFeeTokens: [configuration.currency],
              sponsorBudget: {
                maxInFlightReservations: 10,
                maxInFlightTotalFee: BigInt("100000000000000000"),
              },
            }
          : { sponsorBudget: false }),
      }),
    ],
  });
};

const MAX_CACHED_REALMS = 16;
const mppxInstances = new Map<
  string,
  { instance: ReturnType<typeof createMppx>; key: string; store: MppStore }
>();

const networkInfoFrom = (
  configuration: ReturnType<typeof readMppServerConfiguration>,
) => ({
  mode: configuration.mode,
  networkName: configuration.networkName,
  chainId: configuration.chainId,
  caip2: configuration.caip2,
  currency: configuration.currency,
  recipient: configuration.recipient,
  rpcUrl: configuration.rpcUrl,
  testnet: configuration.testnet,
});

const getContextFromConfiguration = (
  configuration: ReturnType<typeof readMppServerConfiguration>,
  realm?: string,
  store: MppStore = sharedStore,
) => {
  const nextKey = [
    configuration.mode,
    configuration.chainId,
    configuration.currency,
    configuration.recipient,
    configuration.rpcUrl,
    configuration.feePayerPrivateKey ?? "",
    configuration.secretKey,
    realm ?? "",
  ].join("|");

  const cacheKey = realm ?? "";
  const cached = mppxInstances.get(cacheKey);
  if (cached?.key === nextKey && cached.store === store) {
    mppxInstances.delete(cacheKey);
    mppxInstances.set(cacheKey, cached);
    return {
      instance: cached.instance,
      network: networkInfoFrom(configuration),
    };
  }

  const instance = createMppx(configuration, realm, store);
  mppxInstances.delete(cacheKey);
  mppxInstances.set(cacheKey, { instance, key: nextKey, store });
  while (mppxInstances.size > MAX_CACHED_REALMS) {
    const oldestRealm = mppxInstances.keys().next().value;
    if (oldestRealm === undefined) break;
    mppxInstances.delete(oldestRealm);
  }
  return { instance, network: networkInfoFrom(configuration) };
};

export const getMppxContextOptional = (
  realm?: string,
  store: MppStore = sharedStore,
) => {
  const configuration = readMppServerConfigurationOptional();
  return configuration
    ? getContextFromConfiguration(configuration, realm, store)
    : null;
};

export const getMppxContext = (
  realm?: string,
  store: MppStore = sharedStore,
) => getContextFromConfiguration(readMppServerConfiguration(), realm, store);

export const getMppx = (realm?: string) => getMppxContext(realm).instance;

export const getActiveMppNetworkInfo = () =>
  networkInfoFrom(readMppServerConfiguration());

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

export const serializeMppChallenge = (
  challenge: Parameters<typeof Challenge.serialize>[0],
) => Challenge.serialize(challenge);

export const getActiveNetworkMode = () => readNetworkMode();
