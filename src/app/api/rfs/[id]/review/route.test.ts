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

describe("POST /api/rfs/[id]/review", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAuthenticated.mockResolvedValue(true);
    mocks.fetchAuthMutation.mockResolvedValue({
      rfsId: "rfs_1",
      skillId: "skill_1",
      nextState: "published",
      approveWeightBaseUnits: "900",
      rejectWeightBaseUnits: "0",
      totalEligibleWeightBaseUnits: "900",
    });
  });

  it("rejects unauthenticated reviewers and invalid decisions with 401/400", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);
    const unauth = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/review", {
        method: "POST",
        headers: { "X-Request-Id": "req-rev-unauth" },
        body: JSON.stringify({ decision: "approve" }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("X-Request-Id")).toBe("req-rev-unauth");
    expect(unauth.headers.get("Cache-Control")).toBe("no-store");

    const badDecision = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/review", {
        method: "POST",
        headers: { "X-Request-Id": "req-rev-bad" },
        body: JSON.stringify({ decision: "abstain" }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(badDecision.status).toBe(400);
    expect(badDecision.headers.get("X-Request-Id")).toBe("req-rev-bad");
    await expect(badDecision.json()).resolves.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled();
  });

  it("records a valid review decision with reason and returns weight tallies", async () => {
    const response = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/review", {
        method: "POST",
        headers: { "X-Request-Id": "req-rev-ok" },
        body: JSON.stringify({
          decision: "approve",
          reason: "Verified tests pass",
        }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-rev-ok");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.fetchAuthMutation).toHaveBeenCalledWith(expect.anything(), {
      rfsId: "rfs_1",
      decision: "approve",
      reason: "Verified tests pass",
    });
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "rfs",
      resourceId: "rfs_1",
      nextState: "published",
      skillId: "skill_1",
      approveWeightBaseUnits: "900",
    });
  });
});
