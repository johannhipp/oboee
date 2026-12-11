import { afterEach, describe, expect, it, vi } from "vitest";

import {
  readAuthServerConfiguration,
  readMaxPaymentBaseUnits,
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
});
