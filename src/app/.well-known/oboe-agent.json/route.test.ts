import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /.well-known/oboe-agent.json", () => {
  it("reports dual-rail testnet discovery and echoes X-Request-Id", async () => {
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");

    const response = await GET(
      new Request("https://oboe.sh/.well-known/oboe-agent.json", {
        headers: { "X-Request-Id": "agent-manifest-1" },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("agent-manifest-1");
    await expect(response.json()).resolves.toMatchObject({
      networkMode: "testnet",
      endpoints: {
        health: "https://oboe.sh/api/health",
      },
      paymentProtocols: [
        { protocol: "mpp", network: "eip155:42431" },
        { protocol: "x402", network: "eip155:84532" },
      ],
    });
  });

  it("omits disabled rails and switches to mainnet profile only when confirmed", async () => {
    vi.stubEnv("OBOE_NETWORK_MODE", "mainnet");
    vi.stubEnv("OBOE_MAINNET_CONFIRMED", "true");
    vi.stubEnv("MPP_ENABLED", "false");

    const x402Only = await GET(
      new Request("https://oboe.sh/.well-known/oboe-agent.json"),
    );
    await expect(x402Only.json()).resolves.toMatchObject({
      networkMode: "mainnet",
      paymentProtocols: [{ protocol: "x402", network: "eip155:8453" }],
    });

    vi.stubEnv("MPP_ENABLED", "true");
    vi.stubEnv("X402_ENABLED", "false");

    const mppOnly = await GET(
      new Request("https://oboe.sh/.well-known/oboe-agent.json"),
    );
    await expect(mppOnly.json()).resolves.toMatchObject({
      networkMode: "mainnet",
      paymentProtocols: [{ protocol: "mpp", network: "eip155:4217" }],
    });
  });

  it("fails closed with 503 PAYMENT_UNAVAILABLE on unconfirmed mainnet or demo-enabled mainnet", async () => {
    vi.stubEnv("OBOE_NETWORK_MODE", "mainnet");
    vi.stubEnv("OBOE_MAINNET_CONFIRMED", "false");

    const unconfirmed = await GET(
      new Request("https://oboe.sh/.well-known/oboe-agent.json", {
        headers: { "X-Request-Id": "agent-manifest-bad-1" },
      }),
    );
    expect(unconfirmed.status).toBe(503);
    expect(unconfirmed.headers.get("X-Request-Id")).toBe("agent-manifest-bad-1");
    expect(unconfirmed.headers.get("Cache-Control")).toBe("no-store");
    await expect(unconfirmed.json()).resolves.toMatchObject({
      status: "error",
      code: "PAYMENT_UNAVAILABLE",
    });

    vi.stubEnv("OBOE_MAINNET_CONFIRMED", "true");
    vi.stubEnv("OBOE_DEMO_ENABLED", "true");

    const demoInMainnet = await GET(
      new Request("https://oboe.sh/.well-known/oboe-agent.json"),
    );
    expect(demoInMainnet.status).toBe(503);
    await expect(demoInMainnet.json()).resolves.toMatchObject({
      status: "error",
      code: "PAYMENT_UNAVAILABLE",
    });
  });
});
