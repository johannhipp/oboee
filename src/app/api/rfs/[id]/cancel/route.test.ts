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

describe("POST /api/rfs/[id]/cancel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAuthenticated.mockResolvedValue(true);
  });

  it("rejects unauthenticated cancel requests with 401 and no-store", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);

    const response = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/cancel", {
        method: "POST",
        headers: { "X-Request-Id": "req-cancel-401" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("X-Request-Id")).toBe("req-cancel-401");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled();
  });

  it("cancels unfunded request with 200 okWrite and maps INVALID_STATE to 409", async () => {
    mocks.fetchAuthMutation.mockResolvedValueOnce({
      rfsId: "rfs_1",
      nextState: "cancelled",
    });

    const okResponse = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/cancel", {
        method: "POST",
        headers: { "X-Request-Id": "req-cancel-ok" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("X-Request-Id")).toBe("req-cancel-ok");
    expect(okResponse.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(okResponse.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "rfs",
      resourceId: "rfs_1",
      nextState: "cancelled",
    });

    mocks.fetchAuthMutation.mockRejectedValueOnce(
      new ConvexError({
        code: "INVALID_STATE",
        message: "Only open requests with zero contributions can be cancelled.",
      }),
    );

    const invalidStateResponse = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/cancel", {
        method: "POST",
        headers: { "X-Request-Id": "req-cancel-409" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(invalidStateResponse.status).toBe(409);
    expect(invalidStateResponse.headers.get("X-Request-Id")).toBe("req-cancel-409");
    expect(invalidStateResponse.headers.get("Cache-Control")).toBe("no-store");
    await expect(invalidStateResponse.json()).resolves.toMatchObject({
      status: "error",
      code: "INVALID_STATE",
    });
  });
});
