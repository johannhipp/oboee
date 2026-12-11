import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isAuthenticated: vi.fn(),
  fetchAuthMutation: vi.fn(),
}));

vi.mock("@/lib/auth-server", () => ({
  isAuthenticated: mocks.isAuthenticated,
  fetchAuthMutation: mocks.fetchAuthMutation,
}));

import { POST } from "./route";

describe("POST /api/me/wallet", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAuthenticated.mockResolvedValue(true);
    mocks.fetchAuthMutation.mockResolvedValue({
      userId: "user_1",
      walletAddress: "0x1111111111111111111111111111111111111111",
    });
  });

  it("rejects unauthenticated requests and malformed wallet payloads", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);
    const unauth = await POST(
      new Request("https://oboe.sh/api/me/wallet", {
        method: "POST",
        headers: { "X-Request-Id": "req-wal-unauth" },
        body: JSON.stringify({
          walletAddress: "0x1111111111111111111111111111111111111111",
        }),
      }),
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("X-Request-Id")).toBe("req-wal-unauth");

    const missingField = await POST(
      new Request("https://oboe.sh/api/me/wallet", {
        method: "POST",
        headers: { "X-Request-Id": "req-wal-missing" },
        body: JSON.stringify({}),
      }),
    );
    expect(missingField.status).toBe(400);
    expect(missingField.headers.get("X-Request-Id")).toBe("req-wal-missing");
    await expect(missingField.json()).resolves.toMatchObject({
      code: "INVALID_ARGUMENT",
    });

    mocks.fetchAuthMutation.mockRejectedValueOnce(
      new ConvexError({
        code: "INVALID_WALLET_ADDRESS",
        message: "Wallet must be a nonzero EVM address.",
      }),
    );
    const invalidAddress = await POST(
      new Request("https://oboe.sh/api/me/wallet", {
        method: "POST",
        headers: { "X-Request-Id": "req-wal-bad" },
        body: JSON.stringify({ walletAddress: "not-an-address" }),
      }),
    );
    expect(invalidAddress.status).toBe(400);
    expect(invalidAddress.headers.get("X-Request-Id")).toBe("req-wal-bad");
    await expect(invalidAddress.json()).resolves.toMatchObject({
      code: "INVALID_WALLET_ADDRESS",
    });
  });

  it("saves normalized payout wallet with 200 okWrite and private no-store", async () => {
    const response = await POST(
      new Request("https://oboe.sh/api/me/wallet", {
        method: "POST",
        headers: { "X-Request-Id": "req-wal-ok" },
        body: JSON.stringify({
          walletAddress: "0x1111111111111111111111111111111111111111",
        }),
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-wal-ok");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "user",
      resourceId: "user_1",
      nextState: "wallet_preference_saved",
    });
  });
});
