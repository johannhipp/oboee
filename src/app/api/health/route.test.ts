import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/health", () => {
  it("returns ok when Convex and payment rails are configured without leaking secrets or URLs", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://secret-instance.convex.cloud");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "https://secret-instance.convex.site");
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    vi.stubEnv("MPP_NETWORK", "tempo-moderato");
    vi.stubEnv(
      "MPP_RECIPIENT_ESCROW_ADDRESS",
      "0x1111111111111111111111111111111111111111",
    );
    vi.stubEnv("MPP_SECRET_KEY", "0123456789abcdef0123456789abcdef");
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "abcdef0123456789abcdef0123456789");

    const response = await GET(
      new Request("https://oboe.sh/api/health", {
        headers: { "X-Request-Id": "health-check-1" },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("health-check-1");
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const raw = await response.text();
    expect(raw).not.toContain("secret-instance");
    expect(raw).not.toContain("0123456789abcdef");

    const payload = JSON.parse(raw) as Record<string, unknown>;
    expect(payload).toMatchObject({
      status: "ok",
      networkMode: "testnet",
      checks: {
        convex: { configured: true },
        mpp: { enabled: true, configured: true, network: "eip155:42431" },
        x402: { enabled: true, configured: true, network: "eip155:84532" },
      },
    });
  });

  it("returns 200 degraded in unconfigured preview mode and 503 error on unconfirmed mainnet", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "");
    vi.stubEnv("NEXT_PUBLIC_CONVEX_SITE_URL", "");
    vi.stubEnv("MPP_SECRET_KEY", "");
    vi.stubEnv("OBOE_SERVER_COMMAND_SECRET", "");
    vi.stubEnv("MPP_RECIPIENT_ESCROW_ADDRESS", "");
    vi.stubEnv("X402_RECIPIENT_ADDRESS", "");
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");

    const degraded = await GET(new Request("https://oboe.sh/api/health"));
    expect(degraded.status).toBe(200);
    await expect(degraded.json()).resolves.toMatchObject({
      status: "degraded",
      networkMode: "testnet",
    });

    vi.stubEnv("OBOE_NETWORK_MODE", "mainnet");
    vi.stubEnv("OBOE_MAINNET_CONFIRMED", "false");
    const broken = await GET(new Request("https://oboe.sh/api/health"));
    expect(broken.status).toBe(503);
    await expect(broken.json()).resolves.toMatchObject({
      status: "error",
      networkMode: "invalid",
    });

    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    vi.stubEnv("X402_ENABLED", " FALSE ");
    const x402Off = await GET(new Request("https://oboe.sh/api/health"));
    expect(x402Off.status).toBe(200);
    await expect(x402Off.json()).resolves.toMatchObject({
      checks: {
        x402: { enabled: false, configured: false },
      },
    });
  });
});
