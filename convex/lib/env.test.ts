import { afterEach, describe, expect, it } from "vitest";

import { getTrustedAuthOrigins } from "./env";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("Convex auth trusted origins", () => {
  it("includes localhost origins in testnet mode alongside SITE_URL and custom origins", () => {
    process.env.OBOE_NETWORK_MODE = "testnet";
    process.env.SITE_URL = "https://preview.oboe.sh/app";
    process.env.OBOE_TRUSTED_ORIGINS = "https://oboe.narwhal.workers.dev, https://oboe.sh/path";

    expect(getTrustedAuthOrigins()).toEqual([
      "https://preview.oboe.sh",
      "https://oboe.narwhal.workers.dev",
      "https://oboe.sh",
      "http://localhost:3000",
      "http://127.0.0.1:3000",
    ]);
  });

  it("drops localhost origins in confirmed mainnet mode and requires https in OBOE_TRUSTED_ORIGINS", () => {
    process.env.OBOE_NETWORK_MODE = "mainnet";
    process.env.OBOE_MAINNET_CONFIRMED = "true";
    process.env.SITE_URL = "https://oboe.sh";
    process.env.OBOE_TRUSTED_ORIGINS = "https://www.oboe.sh";

    expect(getTrustedAuthOrigins()).toEqual([
      "https://oboe.sh",
      "https://www.oboe.sh",
    ]);

    process.env.OBOE_TRUSTED_ORIGINS = "http://localhost:3000";
    expect(() => getTrustedAuthOrigins()).toThrow("must use https in mainnet mode");
  });
});
