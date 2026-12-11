import { describe, expect, it } from "vitest";

import { validateOboeEnv } from "./env-check.mjs";

const baseValidTestnet = {
  NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud",
  NEXT_PUBLIC_CONVEX_SITE_URL: "https://example.convex.site",
  MPP_SECRET_KEY: "0123456789abcdef0123456789abcdef",
  OBOE_SERVER_COMMAND_SECRET: "abcdef0123456789abcdef0123456789",
  MPP_RECIPIENT_ESCROW_ADDRESS: "0x1111111111111111111111111111111111111111",
  MPP_NETWORK: "tempo-moderato",
  MPP_FUNDING_TOKEN_ADDRESS: "0x20c0000000000000000000000000000000000000",
  X402_NETWORK: "eip155:84532",
};

describe("env-check validator", () => {
  it("accepts a valid testnet configuration", () => {
    const result = validateOboeEnv(baseValidTestnet, "testnet");
    expect(result.errors).toEqual([]);
  });

  it("rejects mainnet without OBOE_MAINNET_CONFIRMED=true or with testnet tokens", () => {
    const missingConfirm = validateOboeEnv(
      {
        ...baseValidTestnet,
        OBOE_NETWORK_MODE: "mainnet",
        MPP_NETWORK: "tempo-mainnet",
        MPP_FUNDING_TOKEN_ADDRESS: "0x20c000000000000000000000b9537d11c60e8b50",
        X402_NETWORK: "eip155:8453",
      },
      "mainnet",
    );
    expect(missingConfirm.errors).toContain(
      "In mainnet mode, OBOE_MAINNET_CONFIRMED=true is required.",
    );

    const validMainnet = validateOboeEnv(
      {
        ...baseValidTestnet,
        OBOE_NETWORK_MODE: "mainnet",
        OBOE_MAINNET_CONFIRMED: "true",
        MPP_NETWORK: "tempo-mainnet",
        MPP_FUNDING_TOKEN_ADDRESS: "0x20c000000000000000000000b9537d11c60e8b50",
        X402_NETWORK: "eip155:8453",
        X402_FACILITATOR_API_KEY: "test-cdp-key",
      },
      "mainnet",
    );
    expect(validMainnet.errors).toEqual([]);
  });

  it("supports x402-only configuration when MPP_ENABLED=false and refuses disabling both rails", () => {
    const x402Only = validateOboeEnv(
      {
        NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud",
        NEXT_PUBLIC_CONVEX_SITE_URL: "https://example.convex.site",
        OBOE_SERVER_COMMAND_SECRET: "abcdef0123456789abcdef0123456789",
        MPP_ENABLED: "false",
        X402_RECIPIENT_ADDRESS: "0x1111111111111111111111111111111111111111",
        X402_NETWORK: "eip155:84532",
      },
      "testnet",
    );
    expect(x402Only.errors).toEqual([]);

    const bothDisabled = validateOboeEnv(
      {
        NEXT_PUBLIC_CONVEX_URL: "https://example.convex.cloud",
        NEXT_PUBLIC_CONVEX_SITE_URL: "https://example.convex.site",
        OBOE_SERVER_COMMAND_SECRET: "abcdef0123456789abcdef0123456789",
        MPP_ENABLED: "false",
        X402_ENABLED: "false",
      },
      "testnet",
    );
    expect(bothDisabled.errors).toContain(
      "At least one payment rail (MPP or x402) must be enabled.",
    );
  });

  it("rejects low-entropy placeholder secrets for MPP_SECRET_KEY and OBOE_SERVER_COMMAND_SECRET", () => {
    const weakSecrets = validateOboeEnv(
      {
        ...baseValidTestnet,
        MPP_SECRET_KEY: "a".repeat(64),
        OBOE_SERVER_COMMAND_SECRET: "1234".repeat(8),
      },
      "testnet",
    );
    expect(weakSecrets.errors).toContain(
      "MPP_SECRET_KEY must be a high-entropy secret of at least 32 characters (at least 8 distinct characters).",
    );
    expect(weakSecrets.errors).toContain(
      "OBOE_SERVER_COMMAND_SECRET must be a high-entropy secret of at least 32 characters (at least 8 distinct characters).",
    );
  });

  it("validates payment cap bounds, OBOE_TRUSTED_ORIGINS, and X402_FACILITATOR_URL", () => {
    const invalidMax = validateOboeEnv(
      {
        ...baseValidTestnet,
        OBOE_MAX_PAYMENT_BASE_UNITS: "9223372036854775808",
      },
      "testnet",
    );
    expect(invalidMax.errors).toContain(
      "OBOE_MAX_PAYMENT_BASE_UNITS must fit in Convex int64 storage.",
    );

    const insecureMainnetExtras = validateOboeEnv(
      {
        ...baseValidTestnet,
        OBOE_NETWORK_MODE: "mainnet",
        OBOE_MAINNET_CONFIRMED: "true",
        MPP_NETWORK: "tempo-mainnet",
        MPP_FUNDING_TOKEN_ADDRESS: "0x20c000000000000000000000b9537d11c60e8b50",
        X402_NETWORK: "eip155:8453",
        OBOE_TRUSTED_ORIGINS: "http://oboe.sh",
        X402_FACILITATOR_URL: "http://facilitator.example",
        X402_FACILITATOR_API_KEY: "test-cdp-key",
      },
      "mainnet",
    );
    expect(insecureMainnetExtras.errors).toContain(
      "OBOE_TRUSTED_ORIGINS entries must use https in mainnet mode.",
    );
    expect(insecureMainnetExtras.errors).toContain(
      "In mainnet mode, X402_FACILITATOR_URL must use https.",
    );
  });
});
