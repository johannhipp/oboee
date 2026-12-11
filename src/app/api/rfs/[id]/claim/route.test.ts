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

describe("POST /api/rfs/[id]/claim", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAuthenticated.mockResolvedValue(true);
  });

  it("rejects unauthenticated claim requests with 401 and no-store", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);

    const response = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/claim", {
        method: "POST",
        headers: { "X-Request-Id": "req-claim-401" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("X-Request-Id")).toBe("req-claim-401");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled();
  });

  it("claims an available funded request with 200 okWrite and maps ALREADY_CLAIMED to 409", async () => {
    mocks.fetchAuthMutation.mockResolvedValueOnce({
      rfsId: "rfs_1",
      claimantUserId: "user_1",
      claimExpiresAt: 1_800_000_000_000,
      nextState: "funded",
    });

    const okResponse = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/claim", {
        method: "POST",
        headers: { "X-Request-Id": "req-claim-ok" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("X-Request-Id")).toBe("req-claim-ok");
    expect(okResponse.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(okResponse.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "rfs",
      resourceId: "rfs_1",
      nextState: "funded",
      claimExpiresAt: 1_800_000_000_000,
    });

    mocks.fetchAuthMutation.mockRejectedValueOnce(
      new ConvexError({
        code: "ALREADY_CLAIMED",
        message: "RFS has already been claimed.",
      }),
    );

    const conflictResponse = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/claim", {
        method: "POST",
        headers: { "X-Request-Id": "req-claim-409" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(conflictResponse.status).toBe(409);
    expect(conflictResponse.headers.get("X-Request-Id")).toBe("req-claim-409");
    expect(conflictResponse.headers.get("Cache-Control")).toBe("no-store");
    await expect(conflictResponse.json()).resolves.toMatchObject({
      status: "error",
      code: "ALREADY_CLAIMED",
    });
  });
});
