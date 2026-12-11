import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchQuery: vi.fn(),
}));

vi.mock("convex/nextjs", () => ({
  fetchQuery: mocks.fetchQuery,
}));

import { GET } from "./route";

describe("GET /api/rfs/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns normalized RFS detail with no-store and X-Request-Id", async () => {
    mocks.fetchQuery.mockResolvedValueOnce({
      rfs: {
        _id: "rfs_1",
        _creationTime: 1_700_000_000_000,
        authorUserId: "author_1",
        backerCount: 2,
        title: "HTTP/2 Rapid Reset mitigation",
        description: "Mitigation patterns for edge proxies",
        scope: "NGINX and Envoy configurations",
        tags: ["security", "http2"],
        fundingThresholdBaseUnits: BigInt(9_000),
        minimumContributionBaseUnits: BigInt(100),
        currentAmountBaseUnits: BigInt(3_000),
        fundingTokenAddress: "0x20c0000000000000000000000000000000000000",
        status: "open",
      },
      canFund: true,
      canClaim: false,
      hasClaimant: false,
    });

    const response = await GET(
      new Request("https://oboe.sh/api/rfs/rfs_1", {
        headers: { "X-Request-Id": "req-rfs-get-1" },
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-rfs-get-1");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(mocks.fetchQuery).toHaveBeenCalledWith(expect.anything(), {
      rfsId: "rfs_1",
    });
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "rfs",
      resourceId: "rfs_1",
      rfs: {
        id: "rfs_1",
        backerCount: 2,
        fundingThresholdBaseUnits: "9000",
        currentAmountBaseUnits: "3000",
        status: "open",
      },
      capabilities: {
        canFund: true,
        canClaim: false,
        hasClaimant: false,
      },
    });
  });

  it("maps Convex NOT_FOUND to 404 with X-Request-Id and no-store", async () => {
    mocks.fetchQuery.mockRejectedValueOnce(
      new ConvexError({ code: "NOT_FOUND", message: "RFS not found." }),
    );

    const response = await GET(
      new Request("https://oboe.sh/api/rfs/missing", {
        headers: { "X-Request-Id": "req-rfs-404" },
      }),
      { params: Promise.resolve({ id: "missing" }) } as never,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("X-Request-Id")).toBe("req-rfs-404");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toMatchObject({
      status: "error",
      code: "NOT_FOUND",
    });
  });
});
