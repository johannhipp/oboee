import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchMutation: vi.fn(),
  getToken: vi.fn(),
}));

vi.mock("convex/nextjs", () => ({
  fetchMutation: mocks.fetchMutation,
}));

vi.mock("@/lib/auth-server", () => ({
  getToken: mocks.getToken,
}));

import { POST } from "./route";

describe("POST /api/rfs/[id]/finalize", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getToken.mockResolvedValue(null);
  });

  it("finalizes an expired review and returns 200 okWrite with private no-store", async () => {
    mocks.getToken.mockResolvedValueOnce("jwt-token");
    mocks.fetchMutation.mockResolvedValueOnce({
      rfsId: "rfs_1",
      skillId: "skill_1",
      nextState: "published",
    });

    const response = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/finalize", {
        method: "POST",
        headers: { "X-Request-Id": "req-fin-ok" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-fin-ok");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.fetchMutation).toHaveBeenCalledWith(
      expect.anything(),
      { rfsId: "rfs_1" },
      { token: "jwt-token" },
    );
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "rfs",
      resourceId: "rfs_1",
      nextState: "published",
      skillId: "skill_1",
    });
  });

  it("maps premature finalization INVALID_STATE to 409 with no-store", async () => {
    mocks.fetchMutation.mockRejectedValueOnce(
      new ConvexError({
        code: "INVALID_STATE",
        message: "Review window has not elapsed yet.",
      }),
    );

    const response = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/finalize", {
        method: "POST",
        headers: { "X-Request-Id": "req-fin-early" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(409);
    expect(response.headers.get("X-Request-Id")).toBe("req-fin-early");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      status: "error",
      code: "INVALID_STATE",
    });
  });
});
