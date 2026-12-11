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

describe("POST /api/rfs/[id]/unclaim", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAuthenticated.mockResolvedValue(true);
  });

  it("rejects unauthenticated unclaim requests with 401 and no-store", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);

    const response = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/unclaim", {
        method: "POST",
        headers: { "X-Request-Id": "req-unclaim-401" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("X-Request-Id")).toBe("req-unclaim-401");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled();
  });

  it("releases claim with 200 okWrite and maps FORBIDDEN to 403", async () => {
    mocks.fetchAuthMutation.mockResolvedValueOnce({
      rfsId: "rfs_1",
      nextState: "funded",
    });

    const okResponse = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/unclaim", {
        method: "POST",
        headers: { "X-Request-Id": "req-unclaim-ok" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("X-Request-Id")).toBe("req-unclaim-ok");
    expect(okResponse.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(okResponse.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "rfs",
      resourceId: "rfs_1",
      nextState: "funded",
    });

    mocks.fetchAuthMutation.mockRejectedValueOnce(
      new ConvexError({
        code: "FORBIDDEN",
        message: "Only the active claimant can release this claim.",
      }),
    );

    const forbiddenResponse = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/unclaim", {
        method: "POST",
        headers: { "X-Request-Id": "req-unclaim-403" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(forbiddenResponse.status).toBe(403);
    expect(forbiddenResponse.headers.get("X-Request-Id")).toBe("req-unclaim-403");
    expect(forbiddenResponse.headers.get("Cache-Control")).toBe("no-store");
    await expect(forbiddenResponse.json()).resolves.toMatchObject({
      status: "error",
      code: "FORBIDDEN",
    });
  });
});
