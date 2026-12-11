import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchQuery: vi.fn(),
  isAuthenticated: vi.fn(),
  fetchAuthQuery: vi.fn(),
}));

vi.mock("convex/nextjs", () => ({
  fetchQuery: mocks.fetchQuery,
}));

vi.mock("@/lib/auth-server", () => ({
  isAuthenticated: mocks.isAuthenticated,
  fetchAuthQuery: mocks.fetchAuthQuery,
}));

import { GET } from "./route";

const buildDetailPayload = (hasAccess: boolean) => ({
  rfs: {
    _id: "rfs_1",
    _creationTime: 1_700_000_000_000,
    authorUserId: "author_1",
    backerCount: 3,
    title: "Published security playbook",
    description: "Deep edge hardening",
    scope: "Workers + proxy config",
    tags: ["security"],
    fundingThresholdBaseUnits: BigInt(9_000),
    minimumContributionBaseUnits: BigInt(100),
    currentAmountBaseUnits: BigInt(9_000),
    fundingTokenAddress: "0x20c0000000000000000000000000000000000000",
    status: "published",
  },
  skill: {
    _id: "skill_1",
    _creationTime: 1_700_000_001_000,
    rfsId: "rfs_1",
    authorUserId: "researcher_1",
    contentSha256: "deadbeef",
    summary: "Edge hardening checklist",
    tags: ["security"],
    purchasePriceBaseUnits: BigInt(500),
    purchaseCount: 4,
    submittedAt: 1_700_000_001_000,
    publishedAt: 1_700_000_002_000,
    status: "published",
  },
  hasAccess,
  availableActions: hasAccess
    ? [{ kind: "read", skillId: "skill_1" }]
    : [
        {
          kind: "purchase",
          skillId: "skill_1",
          purchasePriceBaseUnits: BigInt(500),
          currencyAddress: "0x20c0000000000000000000000000000000000000",
        },
      ],
});

describe("GET /api/skills/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses public fetchQuery when anonymous, sets private no-store + Vary: Cookie, and omits contentMarkdown", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(false);
    mocks.fetchQuery.mockResolvedValueOnce(buildDetailPayload(false));

    const response = await GET(
      new Request("https://oboe.sh/api/skills/skill_1", {
        headers: { "X-Request-Id": "req-skill-anon" },
      }),
      { params: Promise.resolve({ id: "skill_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-skill-anon");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toBe("Cookie");
    expect(mocks.fetchQuery).toHaveBeenCalledWith(expect.anything(), {
      skillId: "skill_1",
    });
    expect(mocks.fetchAuthQuery).not.toHaveBeenCalled();

    const json = await response.json();
    expect(json).toMatchObject({
      status: "ok",
      resourceType: "skill",
      resourceId: "skill_1",
      hasAccess: false,
      skill: {
        id: "skill_1",
        purchasePriceBaseUnits: "500",
        purchaseCount: 4,
      },
      availableActions: [
        {
          kind: "purchase",
          skillId: "skill_1",
          purchasePriceBaseUnits: "500",
        },
      ],
    });
    expect(JSON.stringify(json)).not.toContain("contentMarkdown");
  });

  it("uses fetchAuthQuery when authenticated and maps NOT_FOUND to 404", async () => {
    mocks.isAuthenticated.mockResolvedValueOnce(true);
    mocks.fetchAuthQuery.mockResolvedValueOnce(buildDetailPayload(true));

    const okResponse = await GET(
      new Request("https://oboe.sh/api/skills/skill_1", {
        headers: { "X-Request-Id": "req-skill-authed" },
      }),
      { params: Promise.resolve({ id: "skill_1" }) } as never,
    );

    expect(okResponse.status).toBe(200);
    expect(okResponse.headers.get("Cache-Control")).toBe("private, no-store");
    expect(okResponse.headers.get("Vary")).toBe("Cookie");
    expect(mocks.fetchAuthQuery).toHaveBeenCalledWith(expect.anything(), {
      skillId: "skill_1",
    });
    await expect(okResponse.json()).resolves.toMatchObject({
      hasAccess: true,
      availableActions: [{ kind: "read", skillId: "skill_1" }],
    });

    mocks.isAuthenticated.mockResolvedValueOnce(false);
    mocks.fetchQuery.mockRejectedValueOnce(
      new ConvexError({ code: "NOT_FOUND", message: "Skill not found." }),
    );

    const notFoundResponse = await GET(
      new Request("https://oboe.sh/api/skills/missing", {
        headers: { "X-Request-Id": "req-skill-404" },
      }),
      { params: Promise.resolve({ id: "missing" }) } as never,
    );

    expect(notFoundResponse.status).toBe(404);
    expect(notFoundResponse.headers.get("X-Request-Id")).toBe("req-skill-404");
    expect(notFoundResponse.headers.get("Cache-Control")).toBe("no-store");
  });
});
