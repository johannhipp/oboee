import { afterEach, describe, expect, it, vi } from "vitest";

import { getMaxPaymentBaseUnitsForEnv } from "./env";

describe("convex env configuration", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("caps OBOE_MAX_PAYMENT_BASE_UNITS at Convex int64 storage limit", () => {
    vi.stubEnv("OBOE_MAX_PAYMENT_BASE_UNITS", "9223372036854775807");
    expect(getMaxPaymentBaseUnitsForEnv("testnet")).toBe(
      BigInt("9223372036854775807"),
    );

    vi.stubEnv("OBOE_MAX_PAYMENT_BASE_UNITS", "9223372036854775808");
    expect(() => getMaxPaymentBaseUnitsForEnv("testnet")).toThrow(
      "must fit in Convex int64 storage",
    );
  });
});
