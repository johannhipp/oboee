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

const validSubmission = {
  contentMarkdown:
    "# Skill Deliverable\n\nDetailed verified guidance.\nFollow-up verification steps.",
  summary: "Verified deliverable summary with clear steps.",
  tags: ["Security", "Workers"],
  purchasePriceBaseUnits: "500",
};

describe("POST /api/rfs/[id]/submit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    mocks.isAuthenticated.mockResolvedValue(true);
    mocks.fetchAuthMutation.mockResolvedValue({
      rfsId: "rfs_1",
      skillId: "skill_1",
      nextState: "in_review",
      reviewEndsAt: 1_700_086_400_000,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects unauthenticated requests and prices exceeding active payment cap", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);
    const unauth = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/submit", {
        method: "POST",
        headers: { "X-Request-Id": "req-sub-unauth" },
        body: JSON.stringify(validSubmission),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("X-Request-Id")).toBe("req-sub-unauth");

    const overCap = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/submit", {
        method: "POST",
        headers: { "X-Request-Id": "req-sub-cap" },
        body: JSON.stringify({
          ...validSubmission,
          purchasePriceBaseUnits: "9001",
        }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(overCap.status).toBe(400);
    expect(overCap.headers.get("X-Request-Id")).toBe("req-sub-cap");
    await expect(overCap.json()).resolves.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
    expect(mocks.fetchAuthMutation).not.toHaveBeenCalled();
  });

  it("submits deliverable and returns skillId, reviewEndsAt, and private no-store", async () => {
    const response = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/submit", {
        method: "POST",
        headers: { "X-Request-Id": "req-sub-ok" },
        body: JSON.stringify(validSubmission),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-sub-ok");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(mocks.fetchAuthMutation).toHaveBeenCalledWith(expect.anything(), {
      rfsId: "rfs_1",
      contentMarkdown: validSubmission.contentMarkdown,
      summary: validSubmission.summary,
      tags: ["security", "workers"],
      purchasePriceBaseUnits: BigInt(500),
    });
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "rfs",
      resourceId: "rfs_1",
      nextState: "in_review",
      skillId: "skill_1",
      reviewEndsAt: 1_700_086_400_000,
    });
  });
});
