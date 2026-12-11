import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "./route";

describe("GET /api/openapi.json", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("publishes OpenAPI 3.1 metadata with x-payment-info when MPP is enabled and omits it when disabled", async () => {
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    vi.stubEnv("MPP_ENABLED", "true");

    const enabledResponse = await GET(
      new Request("https://oboe.sh/api/openapi.json", {
        headers: { "X-Request-Id": "req-openapi-mpp" },
      }),
    );

    expect(enabledResponse.status).toBe(200);
    expect(enabledResponse.headers.get("X-Request-Id")).toBe("req-openapi-mpp");
    expect(enabledResponse.headers.get("Cache-Control")).toBe("public, max-age=300");

    const enabledSpec = (await enabledResponse.json()) as {
      openapi: string;
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(enabledSpec.openapi).toBe("3.1.0");
    expect(
      enabledSpec.paths["/api/rfs/{id}/fund"].post["x-payment-info"],
    ).toBeDefined();
    expect(
      enabledSpec.paths["/api/skills/{id}/content"].get["x-payment-protocols"],
    ).toEqual(["mpp", "x402"]);

    vi.stubEnv("MPP_ENABLED", "false");
    const x402OnlyResponse = await GET(
      new Request("https://oboe.sh/api/openapi.json", {
        headers: { "X-Request-Id": "req-openapi-x402" },
      }),
    );

    expect(x402OnlyResponse.status).toBe(200);
    expect(x402OnlyResponse.headers.get("X-Request-Id")).toBe(
      "req-openapi-x402",
    );
    const x402OnlySpec = (await x402OnlyResponse.json()) as {
      paths: Record<string, Record<string, Record<string, unknown>>>;
    };
    expect(
      x402OnlySpec.paths["/api/rfs/{id}/fund"].post["x-payment-info"],
    ).toBeUndefined();
    expect(
      x402OnlySpec.paths["/api/skills/{id}/content"].get["x-payment-protocols"],
    ).toEqual(["x402"]);
  });
});
