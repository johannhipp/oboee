import { ConvexError } from "convex/values";

import {
  getNetworkProfile,
  MAX_CONVEX_INT64,
  type NetworkMode,
} from "../../shared/domain/networks";
import { isStrongSecret } from "../../shared/domain/secrets";

const configurationError = (message: string): never => {
  throw new ConvexError({ code: "CONFIGURATION_ERROR", message });
};

export const getConvexSiteUrl = () => {
  const value = process.env.SITE_URL?.trim();
  if (!value) {
    return null;
  }
  try {
    return new URL(value).toString();
  } catch {
    return configurationError("SITE_URL must be a valid URL.");
  }
};

export const getTrustedAuthOrigins = (): string[] => {
  const mode = getNetworkMode();
  const origins = new Set<string>();
  const siteUrl = getConvexSiteUrl();
  if (siteUrl) {
    origins.add(new URL(siteUrl).origin);
  }
  const rawCustom = process.env.OBOE_TRUSTED_ORIGINS?.trim();
  if (rawCustom) {
    for (const entry of rawCustom.split(",")) {
      const trimmed = entry.trim();
      if (!trimmed) {
        continue;
      }
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        return configurationError(
          "OBOE_TRUSTED_ORIGINS entries must be valid URLs.",
        );
      }
      if (mode === "mainnet" && parsed.protocol !== "https:") {
        return configurationError(
          "OBOE_TRUSTED_ORIGINS entries must use https in mainnet mode.",
        );
      }
      origins.add(parsed.origin);
    }
  }
  if (mode === "testnet") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return Array.from(origins);
};

export const getNetworkMode = (): NetworkMode => {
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
    return "mainnet";
  }
  return configurationError('OBOE_NETWORK_MODE must be "testnet" or "mainnet".');
};

export const getMaxPaymentBaseUnitsForEnv = (mode: NetworkMode): bigint => {
  const defaultCap = getNetworkProfile(mode).defaultMaxPaymentBaseUnits;
  const rawOverride = process.env.OBOE_MAX_PAYMENT_BASE_UNITS?.trim();
  if (!rawOverride) {
    return defaultCap;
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

export const getServerCommandSecret = () => {
  const value = process.env.OBOE_SERVER_COMMAND_SECRET?.trim();
  if (!isStrongSecret(value)) {
    throw new ConvexError({
      code: "PAYMENT_UNAVAILABLE",
      message:
        "Signed payment ingress requires a high-entropy secret of at least 32 characters.",
    });
  }
  return value;
};
