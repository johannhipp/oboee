import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchQuery: vi.fn(),
}));

vi.mock("convex/nextjs", () => ({
  fetchQuery: mocks.fetchQuery,
}));

import { GET } from "./route";

describe("GET /api/skills", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards valid marketplace filters/pagination and serializes items without contentMarkdown", async () => {
    mocks.fetchQuery.mockResolvedValueOnce({
      items: [
        {
          kind: "request",
          itemId: "rfs_1",
          detailHref: "/browse/rfs_1",
          status: "open",
          authorUserId: "user_1",
          authorLabel: "alice",
          title: "Open Request",
          description: "Request description",
          scope: "Request scope",
          tags: ["security"],
          createdAt: 1_700_000_000_000,
          fundingTokenAddress: "0x20c0000000000000000000000000000000000000",
          fundingThresholdBaseUnits: BigInt(5000),
          minimumContributionBaseUnits: BigInt(100),
          currentAmountBaseUnits: BigInt(2500),
          backerCount: 2,
        },
        {
          kind: "skill",
          itemId: "skill_1",
          rfsId: "rfs_2",
          skillId: "skill_1",
          detailHref: "/browse/rfs_2",
          status: "published",
          authorUserId: "user_2",
          authorLabel: "bob",
          title: "Published Skill",
          description: "Skill description",
          scope: "Skill scope",
          summary: "Published summary",
          tags: ["payments"],
          createdAt: 1_700_000_001_000,
          currencyAddress: "0x20c0000000000000000000000000000000000000",
          purchasePriceBaseUnits: BigInt(1200),
          purchaseCount: 4,
        },
      ],
      nextCursor: "cursor-2",
      isDone: false,
    });

    const response = await GET(
      new Request(
        "https://oboe.sh/api/skills?status=open&kind=skill&sort=nearly_funded&q=tempo&authorId=user_1&tags=security,payments&cursor=c1&limit=10",
        { headers: { "X-Request-Id": "req-skills-1" } },
      ),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-skills-1");
    expect(mocks.fetchQuery).toHaveBeenCalledWith(expect.anything(), {
      status: "open",
      kind: "skill",
      sort: "nearly_funded",
      q: "tempo",
      authorId: "user_1",
      tags: ["security", "payments"],
      cursor: "c1",
      limit: 10,
    });

    const payload = (await response.json()) as {
      status: string;
      items: Array<Record<string, unknown>>;
      nextCursor: string | null;
      isDone: boolean;
    };
    expect(payload.status).toBe("ok");
    expect(payload.items).toHaveLength(2);
    expect(payload.items[0].fundingThresholdBaseUnits).toBe("5000");
    expect(payload.items[1].purchasePriceBaseUnits).toBe("1200");
    for (const item of payload.items) {
      expect(item).not.toHaveProperty("contentMarkdown");
    }
  });

  it("rejects invalid pagination, status, and sort parameters with 400", async () => {
    for (const [query, code] of [
      ["limit=51", "INVALID_PAGINATION"],
      ["status=cancelled", "INVALID_STATUS"],
      ["sort=unknown", "INVALID_SORT"],
      ["kind=unknown", "INVALID_KIND"],
    ] as const) {
      const response = await GET(
        new Request(`https://oboe.sh/api/skills?${query}`, {
          headers: { "X-Request-Id": `req-bad-${code}` },
        }),
      );
      expect(response.status).toBe(400);
      expect(response.headers.get("X-Request-Id")).toBe(`req-bad-${code}`);
      await expect(response.json()).resolves.toMatchObject({
        status: "error",
        code,
      });
    }
    expect(mocks.fetchQuery).not.toHaveBeenCalled();
  });
});
