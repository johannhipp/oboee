import { afterEach, describe, expect, it, vi } from "vitest";

import {
  isX402Enabled,
  readActiveFundingTokenAddress,
  readAuthServerConfiguration,
  readMaxPaymentBaseUnits,
  readMppServerConfiguration,
  readX402ServerConfiguration,
} from "./server";

describe("auth server configuration", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns origins without trailing slashes for the Better Auth proxy", () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://example.convex.cloud");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "https://example.convex.site/");

    expect(readAuthServerConfiguration()).toEqual({
      convexUrl: "https://example.convex.cloud",
      convexSiteUrl: "https://example.convex.site",
    });
  });

  it("caps OBOE_MAX_PAYMENT_BASE_UNITS at Convex int64 storage limit", () => {
    vi.stubEnv("OBOE_MAX_PAYMENT_BASE_UNITS", "9223372036854775807");
    expect(readMaxPaymentBaseUnits()).toBe(BigInt("9223372036854775807"));

    vi.stubEnv("OBOE_MAX_PAYMENT_BASE_UNITS", "9223372036854775808");
    expect(() => readMaxPaymentBaseUnits()).toThrow(
      "must fit in Convex int64 storage",
    );
  });

  it("resolves active funding token across MPP and x402 fallback modes", () => {
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    vi.stubEnv("MPP_NETWORK", "tempo-moderato");
    vi.stubEnv(
      "MPP_RECIPIENT_ESCROW_ADDRESS",
      "0x1111111111111111111111111111111111111111",
    );
    vi.stubEnv(
      "MPP_FUNDING_TOKEN_ADDRESS",
      "0x20c0000000000000000000000000000000000000",
    );
    vi.stubEnv("MPP_SECRET_KEY", "0123456789abcdef0123456789abcdef");
    vi.stubEnv(
      "OBOE_SERVER_COMMAND_SECRET",
      "abcdef0123456789abcdef0123456789",
    );

    expect(readActiveFundingTokenAddress()).toBe(
      "0x20c0000000000000000000000000000000000000",
    );

    vi.stubEnv("MPP_ENABLED", "false");
    expect(readActiveFundingTokenAddress()).toBe(
      "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
    );

    vi.stubEnv("X402_ENABLED", " FALSE ");
    expect(isX402Enabled()).toBe(false);
    expect(readX402ServerConfiguration()).toBeNull();
    expect(() => readActiveFundingTokenAddress()).toThrow(
      "No payment currency is configured",
    );
  });

  it("rejects low-entropy placeholder secrets while accepting high-entropy secrets", () => {
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    vi.stubEnv("MPP_NETWORK", "tempo-moderato");
    vi.stubEnv(
      "MPP_RECIPIENT_ESCROW_ADDRESS",
      "0x1111111111111111111111111111111111111111",
    );
    vi.stubEnv(
      "MPP_FUNDING_TOKEN_ADDRESS",
      "0x20c0000000000000000000000000000000000000",
    );
    vi.stubEnv(
      "OBOE_SERVER_COMMAND_SECRET",
      "abcdef0123456789abcdef0123456789",
    );
    vi.stubEnv("MPP_SECRET_KEY", "a".repeat(64));

    expect(() => readMppServerConfiguration()).toThrow("high-entropy secret");

    vi.stubEnv("MPP_SECRET_KEY", "0123456789abcdef0123456789abcdef");
    expect(readMppServerConfiguration().secretKey).toBe(
      "0123456789abcdef0123456789abcdef",
    );
  });
});
