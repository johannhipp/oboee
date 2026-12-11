#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const usage = () => {
  console.log(`Validate Oboe environment configuration for testnet or mainnet.

Usage:
  node scripts/env-check.mjs [--mode testnet|mainnet] [--env-file <path>]

Reads .env.local (if present) layered beneath process.env unless --env-file is specified.
Never prints secret values.`);
};

const parseDotEnv = (content) => {
  const vars = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
};

export const validateOboeEnv = (env, requestedMode) => {
  const errors = [];
  const warnings = [];

  const mode = (
    requestedMode ||
    env.OBOE_NETWORK_MODE?.trim() ||
    "testnet"
  ).toLowerCase();

  if (mode !== "testnet" && mode !== "mainnet") {
    errors.push(`OBOE_NETWORK_MODE must be "testnet" or "mainnet" (got "${mode}").`);
    return { mode, errors, warnings };
  }

  const isAddress = (v) =>
    /^0x[0-9a-fA-F]{40}$/.test(v ?? "") &&
    v.toLowerCase() !== "0x0000000000000000000000000000000000000000";

  const isUrl = (v) => {
    try {
      new URL(v);
      return true;
    } catch {
      return false;
    }
  };

  const mppEnabled = env.MPP_ENABLED?.trim().toLowerCase() !== "false";
  const x402Enabled = env.X402_ENABLED?.trim().toLowerCase() !== "false";

  if (!mppEnabled && !x402Enabled) {
    errors.push("At least one payment rail (MPP or x402) must be enabled.");
  }

  if (!isUrl(env.NEXT_PUBLIC_CONVEX_URL)) {
    errors.push("NEXT_PUBLIC_CONVEX_URL must be a valid URL.");
  }
  if (!isUrl(env.NEXT_PUBLIC_CONVEX_SITE_URL)) {
    errors.push("NEXT_PUBLIC_CONVEX_SITE_URL must be a valid URL.");
  }
  const isStrongSecret = (v) => {
    if (typeof v !== "string") return false;
    const trimmed = v.trim();
    return trimmed.length >= 32 && new Set(trimmed.toLowerCase()).size >= 8;
  };

  if (!isStrongSecret(env.OBOE_SERVER_COMMAND_SECRET)) {
    errors.push(
      "OBOE_SERVER_COMMAND_SECRET must be a high-entropy secret of at least 32 characters (at least 8 distinct characters).",
    );
  }

  const rawMaxUnits = env.OBOE_MAX_PAYMENT_BASE_UNITS?.trim();
  if (rawMaxUnits) {
    if (!/^[1-9]\d*$/.test(rawMaxUnits)) {
      errors.push("OBOE_MAX_PAYMENT_BASE_UNITS must be a positive integer.");
    } else if (BigInt(rawMaxUnits) > BigInt("9223372036854775807")) {
      errors.push("OBOE_MAX_PAYMENT_BASE_UNITS must fit in Convex int64 storage.");
    }
  }

  const rawTrustedOrigins = env.OBOE_TRUSTED_ORIGINS?.trim();
  if (rawTrustedOrigins) {
    for (const entry of rawTrustedOrigins.split(",")) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      let parsedOrigin;
      try {
        parsedOrigin = new URL(trimmed);
      } catch {
        errors.push("OBOE_TRUSTED_ORIGINS entries must be valid URLs.");
        break;
      }
      if (mode === "mainnet" && parsedOrigin.protocol !== "https:") {
        errors.push("OBOE_TRUSTED_ORIGINS entries must use https in mainnet mode.");
        break;
      }
    }
  }

  if (mode === "mainnet") {
    if (env.OBOE_MAINNET_CONFIRMED?.trim() !== "true") {
      errors.push("In mainnet mode, OBOE_MAINNET_CONFIRMED=true is required.");
    }
    if (env.OBOE_DEMO_ENABLED?.trim() === "true") {
      errors.push("OBOE_DEMO_ENABLED must not be true in mainnet mode.");
    }
  } else if (env.OBOE_MAINNET_CONFIRMED?.trim() === "true") {
    warnings.push("OBOE_MAINNET_CONFIRMED=true is set while checking testnet mode.");
  }

  if (mppEnabled) {
    if (!isStrongSecret(env.MPP_SECRET_KEY)) {
      errors.push(
        "MPP_SECRET_KEY must be a high-entropy secret of at least 32 characters (at least 8 distinct characters).",
      );
    }
    if (!isAddress(env.MPP_RECIPIENT_ESCROW_ADDRESS)) {
      errors.push("MPP_RECIPIENT_ESCROW_ADDRESS must be a valid nonzero EVM address.");
    }

    const mppNetwork = env.MPP_NETWORK?.trim();
    const fundingToken = env.MPP_FUNDING_TOKEN_ADDRESS?.trim().toLowerCase();

    if (mode === "testnet") {
      if (mppNetwork !== "tempo-moderato") {
        errors.push('In testnet mode, MPP_NETWORK must be "tempo-moderato".');
      }
      if (
        fundingToken &&
        fundingToken !== "0x20c0000000000000000000000000000000000000"
      ) {
        errors.push(
          "In testnet mode, MPP_FUNDING_TOKEN_ADDRESS must be Tempo Moderato pathUSD (0x20c0000000000000000000000000000000000000).",
        );
      }
    } else {
      if (mppNetwork !== "tempo-mainnet") {
        errors.push('In mainnet mode, MPP_NETWORK must be "tempo-mainnet".');
      }
      const allowedMainnet = [
        "0x20c000000000000000000000b9537d11c60e8b50",
        "0x20c0000000000000000000000000000000000000",
      ];
      if (!fundingToken || !allowedMainnet.includes(fundingToken)) {
        errors.push(
          "In mainnet mode, MPP_FUNDING_TOKEN_ADDRESS must be Tempo Mainnet USDC.e or pathUSD.",
        );
      }
    }
  }

  if (x402Enabled) {
    const x402Network = env.X402_NETWORK?.trim().toLowerCase();
    const expectedX402Network = mode === "mainnet" ? "eip155:8453" : "eip155:84532";
    if (x402Network && x402Network !== expectedX402Network) {
      errors.push(
        `In ${mode} mode, X402_NETWORK must be "${expectedX402Network}".`,
      );
    }
    const x402Recipient =
      env.X402_RECIPIENT_ADDRESS?.trim() || env.MPP_RECIPIENT_ESCROW_ADDRESS?.trim();
    if (!mppEnabled && !isAddress(x402Recipient)) {
      errors.push("X402_RECIPIENT_ADDRESS must be a valid nonzero EVM address.");
    } else if (env.X402_RECIPIENT_ADDRESS && !isAddress(env.X402_RECIPIENT_ADDRESS)) {
      errors.push("X402_RECIPIENT_ADDRESS must be a valid nonzero EVM address.");
    }
    const rawFacilitator = env.X402_FACILITATOR_URL?.trim();
    if (rawFacilitator) {
      let facilitatorUrl;
      try {
        facilitatorUrl = new URL(rawFacilitator);
      } catch {
        errors.push("X402_FACILITATOR_URL must be a valid URL.");
      }
      if (facilitatorUrl && mode === "mainnet" && facilitatorUrl.protocol !== "https:") {
        errors.push("In mainnet mode, X402_FACILITATOR_URL must use https.");
      }
    }
    if (mode === "mainnet" && !env.X402_FACILITATOR_API_KEY?.trim()) {
      warnings.push(
        "X402_FACILITATOR_API_KEY is unset; Coinbase CDP mainnet facilitator typically requires API authentication unless using a custom facilitator.",
      );
    }
  }

  if (env.MPP_ENABLE_FEE_PAYER === "true") {
    if (!/^0x[0-9a-fA-F]{64}$/.test(env.MPP_FEE_PAYER_PRIVATE_KEY?.trim() ?? "")) {
      errors.push(
        "MPP_FEE_PAYER_PRIVATE_KEY must be a 0x-prefixed 64-hex key when MPP_ENABLE_FEE_PAYER=true.",
      );
    }
  }

  return { mode, errors, warnings };
};

const runCli = () => {
  const args = process.argv.slice(2);
  let requestedMode;
  let envFile;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      usage();
      process.exit(0);
    } else if (arg === "--mode") {
      requestedMode = args[i + 1];
      i += 1;
    } else if (arg === "--env-file") {
      envFile = args[i + 1];
      i += 1;
    } else {
      console.error(`Unknown argument: ${arg}`);
      usage();
      process.exit(2);
    }
  }

  const candidatePath = resolve(process.cwd(), envFile ?? ".env.local");
  const fileVars = existsSync(candidatePath)
    ? parseDotEnv(readFileSync(candidatePath, "utf8"))
    : {};
  const merged = { ...fileVars, ...process.env };
  const result = validateOboeEnv(merged, requestedMode);

  console.log(`Oboe env check (${result.mode} mode):`);
  for (const warning of result.warnings) {
    console.warn(`WARN: ${warning}`);
  }
  if (result.errors.length > 0) {
    for (const error of result.errors) {
      console.error(`FAIL: ${error}`);
    }
    process.exit(1);
  }
  console.log("PASS: All required environment checks succeeded.");
};

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli();
}
