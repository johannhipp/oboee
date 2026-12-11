import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isAuthenticated: vi.fn(),
  fetchAuthMutation: vi.fn(),
}));

vi.mock("@/lib/auth-server", () => ({
  isAuthenticated: mocks.isAuthenticated,
  fetchAuthMutation: mocks.fetchAuthMutation,
}));

import { POST } from "./route";

const validBody = {
  title: "Harden Workers Payment Boundary",
  description: "Bounded deliverable description for testnet verification.",
  scope: "Audit and implement edge payment boundary invariants cleanly.",
  tags: ["Security", "Payments"],
  fundingThresholdBaseUnits: "9000",
  minimumContributionBaseUnits: "100",
};

describe("POST /api/rfs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
    mocks.isAuthenticated.mockResolvedValue(true);
    mocks.fetchAuthMutation.mockResolvedValue({
      rfsId: "rfs_123",
      nextState: "open",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects unauthenticated requests with 401 UNAUTHORIZED and no-store", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);

    const response = await POST(
      new Request("https://oboe.sh/api/rfs", {
        method: "POST",
        headers: { "X-Request-Id": "req-unauth-1" },
        body: JSON.stringify(validBody),
      }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("X-Request-Id")).toBe("req-unauth-1");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      status: "error",
      code: "UNAUTHORIZED",
    });
  });

  it("rejects minimumContributionBaseUnits above active cap", async () => {
    const response = await POST(
      new Request("https://oboe.sh/api/rfs", {
        method: "POST",
        headers: { "X-Request-Id": "req-cap-1" },
        body: JSON.stringify({
          ...validBody,
          minimumContributionBaseUnits: "9001",
        }),
      }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("X-Request-Id")).toBe("req-cap-1");
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      status: "error",
      code: "INVALID_MINIMUM_CONTRIBUTION",
    });
  });

  it("creates an RFS using the active rail funding token and returns 201 with private no-store", async () => {
    const response = await POST(
      new Request("https://oboe.sh/api/rfs", {
        method: "POST",
        headers: { "X-Request-Id": "req-rfs-mpp" },
        body: JSON.stringify(validBody),
      }),
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("X-Request-Id")).toBe("req-rfs-mpp");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.fetchAuthMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        title: validBody.title,
        tags: ["security", "payments"],
        fundingThresholdBaseUnits: BigInt(9000),
        minimumContributionBaseUnits: BigInt(100),
        fundingTokenAddress: "0x20c0000000000000000000000000000000000000",
      }),
    );

    vi.stubEnv("MPP_ENABLED", "false");
    const x402Response = await POST(
      new Request("https://oboe.sh/api/rfs", {
        method: "POST",
        headers: { "X-Request-Id": "req-rfs-x402" },
        body: JSON.stringify(validBody),
      }),
    );

    expect(x402Response.status).toBe(201);
    expect(mocks.fetchAuthMutation).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        fundingTokenAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
      }),
    );
  });
});
