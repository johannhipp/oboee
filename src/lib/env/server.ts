import "server-only";

import {
  getNetworkProfile,
  MAX_CONVEX_INT64,
  type NetworkMode,
} from "../../../shared/domain/networks";
import { isStrongSecret } from "../../../shared/domain/secrets";
import { normalizeEvmAddress } from "../../../shared/domain/strings";

const PRIVATE_KEY_PATTERN = /^0x[a-fA-F0-9]{64}$/;

export class PaymentConfigurationError extends Error {
  readonly code = "PAYMENT_UNAVAILABLE";

  constructor(message: string) {
    super(message);
    this.name = "PaymentConfigurationError";
  }
}

const configurationError = (message: string): never => {
  throw new PaymentConfigurationError(message);
};

const requiredUrl = (name: string, rawValue: string | undefined) => {
  const value = rawValue?.trim();
  if (!value) {
    return configurationError(`${name} is required.`);
  }
  try {
    return new URL(value).toString();
  } catch {
    return configurationError(`${name} must be a valid URL.`);
  }
};

const requiredOrigin = (name: string, rawValue: string | undefined) => {
  const value = requiredUrl(name, rawValue);
  const url = new URL(value);
  if (url.pathname !== "/" || url.search || url.hash) {
    return configurationError(`${name} must be an origin without a path.`);
  }
  return url.origin;
};

const requiredAddress = (name: string, rawValue: string | undefined) => {
  const value = normalizeEvmAddress(rawValue ?? "");
  return (
    value ?? configurationError(`${name} must be a valid nonzero EVM address.`)
  );
};

const requiredSecret = (name: string, rawValue: string | undefined) => {
  const value = rawValue?.trim();
  if (!isStrongSecret(value)) {
    return configurationError(
      `${name} must be a high-entropy secret of at least 32 characters (at least 8 distinct characters).`,
    );
  }
  return value;
};

const assertSafeHttpsUrl = (name: string, rawUrl: string) => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return configurationError(`${name} must be a valid URL.`);
  }
  if (
    parsed.protocol !== "https:" &&
    parsed.hostname !== "127.0.0.1" &&
    parsed.hostname !== "localhost"
  ) {
    configurationError(`${name} must use HTTPS (or localhost for tests).`);
  }
  return parsed.toString();
};

export const readAuthServerConfiguration = () => ({
  convexUrl: requiredOrigin(
    "NEXT_PUBLIC_CONVEX_URL",
    process.env.NEXT_PUBLIC_CONVEX_URL,
  ),
  convexSiteUrl: requiredOrigin(
    "NEXT_PUBLIC_CONVEX_SITE_URL",
    process.env.NEXT_PUBLIC_CONVEX_SITE_URL,
  ),
});

export const readNetworkMode = (): NetworkMode => {
  const raw = process.env.OBOE_NETWORK_MODE?.trim().toLowerCase();
  if (!raw || raw === "testnet") {
    return "testnet";
  }
  if (raw === "mainnet") {
    if (process.env.OBOE_MAINNET_CONFIRMED?.trim() !== "true") {
      return configurationError(
        "OBOE_MAINNET_CONFIRMED=true is required when OBOE_NETWORK_MODE=mainnet.",
      );
    }
    if (process.env.OBOE_DEMO_ENABLED?.trim() === "true") {
      return configurationError(
        "OBOE_DEMO_ENABLED must not be true in mainnet mode.",
      );
    }
    return "mainnet";
  }
  return configurationError('OBOE_NETWORK_MODE must be "testnet" or "mainnet".');
};

export const readMaxPaymentBaseUnits = (): bigint => {
  const mode = readNetworkMode();
  const profile = getNetworkProfile(mode);
  const rawOverride = process.env.OBOE_MAX_PAYMENT_BASE_UNITS?.trim();
  if (!rawOverride) {
    return profile.defaultMaxPaymentBaseUnits;
  }
  if (!/^[1-9]\d*$/.test(rawOverride)) {
    return configurationError(
      "OBOE_MAX_PAYMENT_BASE_UNITS must be a positive integer.",
    );
  }
  const override = BigInt(rawOverride);
  if (override > MAX_CONVEX_INT64) {
    return configurationError(
      "OBOE_MAX_PAYMENT_BASE_UNITS must fit in Convex int64 storage.",
    );
  }
  return override;
};

export const readServerCommandSecret = () =>
  requiredSecret("OBOE_SERVER_COMMAND_SECRET", process.env.OBOE_SERVER_COMMAND_SECRET);

export const isMppEnabled = () =>
  process.env.MPP_ENABLED?.trim().toLowerCase() !== "false";

export const readMppServerConfigurationOptional = () => {
  if (!isMppEnabled()) {
    return null;
  }
  return readMppServerConfiguration();
};

export const readMppServerConfiguration = () => {
  const mode = readNetworkMode();
  const profile = getNetworkProfile(mode);
  const rawMppNetwork = process.env.MPP_NETWORK?.trim();

  if (mode === "testnet") {
    if (rawMppNetwork !== "tempo-moderato") {
      configurationError('MPP_NETWORK must be "tempo-moderato" for testnet mode.');
    }
  } else {
    if (rawMppNetwork !== "tempo-mainnet") {
      configurationError('MPP_NETWORK must be "tempo-mainnet" for mainnet mode.');
    }
  }

  const recipient = requiredAddress(
    "MPP_RECIPIENT_ESCROW_ADDRESS",
    process.env.MPP_RECIPIENT_ESCROW_ADDRESS,
  );
  const currency = requiredAddress(
    "MPP_FUNDING_TOKEN_ADDRESS",
    process.env.MPP_FUNDING_TOKEN_ADDRESS ?? profile.mpp.defaultToken,
  );

  if (!profile.mpp.allowedTokens.includes(currency)) {
    if (mode === "testnet") {
      configurationError(
        `MPP_FUNDING_TOKEN_ADDRESS must be Moderato pathUSD (${profile.mpp.defaultToken}).`,
      );
    } else {
      configurationError(
        `MPP_FUNDING_TOKEN_ADDRESS must be a permitted Tempo Mainnet token (${profile.mpp.allowedTokens.join(", ")}).`,
      );
    }
  }

  const rpcUrl = assertSafeHttpsUrl(
    "OBOE_MPP_RPC_URL",
    process.env.OBOE_MPP_RPC_URL?.trim() || profile.mpp.rpcUrl,
  );

  const feePayerEnabled = process.env.MPP_ENABLE_FEE_PAYER === "true";
  const feePayerPrivateKey = process.env.MPP_FEE_PAYER_PRIVATE_KEY?.trim();
  if (
    feePayerEnabled &&
    (!feePayerPrivateKey || !PRIVATE_KEY_PATTERN.test(feePayerPrivateKey))
  ) {
    configurationError(
      "MPP_FEE_PAYER_PRIVATE_KEY must be a 32-byte hex private key when fee sponsorship is enabled.",
    );
  }

  return {
    mode,
    networkName: profile.mpp.networkName,
    chainId: profile.mpp.chainId,
    caip2: profile.mpp.caip2,
    testnet: profile.mpp.testnet,
    currency,
    feePayerPrivateKey:
      feePayerEnabled && feePayerPrivateKey
        ? (feePayerPrivateKey as `0x${string}`)
        : undefined,
    recipient,
    rpcUrl,
    secretKey: requiredSecret("MPP_SECRET_KEY", process.env.MPP_SECRET_KEY),
    serverCommandSecret: readServerCommandSecret(),
  };
};

export const isX402Enabled = () =>
  process.env.X402_ENABLED?.trim().toLowerCase() !== "false";

export const readX402ServerConfiguration = () => {
  const mode = readNetworkMode();
  const profile = getNetworkProfile(mode);

  if (!isX402Enabled()) {
    return null;
  }

  const rawRecipient =
    process.env.X402_RECIPIENT_ADDRESS?.trim() ||
    process.env.MPP_RECIPIENT_ESCROW_ADDRESS?.trim();
  if (!rawRecipient) {
    return null;
  }

  const recipient = requiredAddress("X402_RECIPIENT_ADDRESS", rawRecipient);
  const rawNetwork = process.env.X402_NETWORK?.trim().toLowerCase();
  if (rawNetwork && rawNetwork !== profile.x402.caip2) {
    configurationError(
      `X402_NETWORK must be "${profile.x402.caip2}" in ${mode} mode.`,
    );
  }

  const asset = requiredAddress(
    "X402_ASSET_ADDRESS",
    process.env.X402_ASSET_ADDRESS ?? profile.x402.usdcAddress,
  );
  if (asset !== profile.x402.usdcAddress) {
    configurationError(
      `X402_ASSET_ADDRESS must be ${profile.x402.usdcAddress} in ${mode} mode.`,
    );
  }

  const facilitatorUrl = assertSafeHttpsUrl(
    "X402_FACILITATOR_URL",
    process.env.X402_FACILITATOR_URL?.trim() || profile.x402.defaultFacilitatorUrl,
  ).replace(/\/+$/, "");

  const facilitatorApiKey = process.env.X402_FACILITATOR_API_KEY?.trim() || undefined;

  return {
    mode,
    chainId: profile.x402.chainId,
    network: profile.x402.caip2,
    asset,
    recipient,
    facilitatorUrl,
    facilitatorApiKey,
    tokenName: profile.x402.tokenName,
    tokenVersion: profile.x402.tokenVersion,
  };
};

export const readActiveFundingTokenAddress = () => {
  const mppConfig = readMppServerConfigurationOptional();
  if (mppConfig) {
    return mppConfig.currency;
  }
  const x402Config = readX402ServerConfiguration();
  if (x402Config) {
    return x402Config.asset;
  }
  return configurationError("No payment currency is configured.");
};
