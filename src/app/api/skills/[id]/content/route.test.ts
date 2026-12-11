import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchMutation: vi.fn(),
  fetchQuery: vi.fn(),
  getToken: vi.fn(),
  handlePaidRequest: vi.fn(),
  getMppStore: vi.fn(),
}));

vi.mock("convex/nextjs", () => ({
  fetchMutation: mocks.fetchMutation,
  fetchQuery: mocks.fetchQuery,
}));

vi.mock("@/lib/auth-server", () => ({
  getToken: mocks.getToken,
}));

vi.mock("@/lib/payments/gateway", () => ({
  handlePaidRequest: mocks.handlePaidRequest,
}));

vi.mock("@/lib/mpp-store", () => ({
  getMppStore: mocks.getMppStore,
}));

import { createReceiptAccessToken, verifyReceiptAccessToken } from "@/lib/api/receipt-token";
import { GET } from "./route";

describe("GET /api/skills/[id]/content", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.MPP_SECRET_KEY = "0123456789abcdef0123456789abcdef";
    process.env.MPP_NETWORK = "tempo-moderato";
    process.env.MPP_RECIPIENT_ESCROW_ADDRESS =
      "0x1111111111111111111111111111111111111111";
    process.env.MPP_FUNDING_TOKEN_ADDRESS =
      "0x20c0000000000000000000000000000000000000";
    process.env.OBOE_SERVER_COMMAND_SECRET =
      "0123456789abcdef0123456789abcdef";
    mocks.getToken.mockResolvedValue(null);
    mocks.getMppStore.mockResolvedValue(undefined);
  });

  it("verifies X-Oboe-Access-Token with network binding and sets private no-store + Vary headers", async () => {
    const token = await createReceiptAccessToken({
      skillId: "skill_1",
      purchaseId: "purchase_1",
      receiptReference: "0xreceipt1",
      network: "eip155:42431",
    });

    mocks.fetchQuery.mockResolvedValueOnce({
      valid: true,
      skillId: "skill_1",
      status: "published",
      contentMarkdown: "# Receipt Unlocked",
    });

    const response = await GET(
      new Request("https://oboe.sh/api/skills/skill_1/content", {
        headers: {
          "X-Oboe-Access-Token": token,
          "X-Request-Id": "req-receipt-1",
        },
      }),
      { params: Promise.resolve({ id: "skill_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(mocks.fetchQuery).toHaveBeenCalledWith(expect.anything(), {
      skillId: "skill_1",
      purchaseId: "purchase_1",
      receiptReference: "0xreceipt1",
      network: "eip155:42431",
    });
    expect(response.headers.get("X-Request-Id")).toBe("req-receipt-1");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toBe(
      "Cookie, Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Oboe-Access-Token",
    );
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      resourceId: "skill_1",
      accessGranted: true,
      contentMarkdown: "# Receipt Unlocked",
    });
  });

  it("returns private content for entitled signed-in viewers", async () => {
    mocks.getToken.mockResolvedValueOnce("session-jwt");
    mocks.fetchQuery.mockResolvedValueOnce({
      viewerUserId: "user_1",
      skill: {
        _id: "skill_1",
        status: "published",
        purchasePriceBaseUnits: BigInt(100),
      },
      rfs: null,
      hasAccess: true,
      contentMarkdown: "# Entitled Skill",
    });

    const response = await GET(
      new Request("https://oboe.sh/api/skills/skill_1/content", {
        headers: { "X-Request-Id": "req-viewer-1" },
      }),
      { params: Promise.resolve({ id: "skill_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-viewer-1");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toBe(
      "Cookie, Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Oboe-Access-Token",
    );
    await expect(response.json()).resolves.toMatchObject({
      status: "ok",
      resourceId: "skill_1",
      contentMarkdown: "# Entitled Skill",
    });
  });

  it("mints a network-bound X-Oboe-Access-Token on paid purchase completion", async () => {
    mocks.fetchQuery.mockResolvedValueOnce({
      viewerUserId: undefined,
      skill: {
        _id: "skill_1",
        status: "published",
        purchasePriceBaseUnits: BigInt(100),
      },
      rfs: null,
      hasAccess: false,
      contentMarkdown: null,
    });
    mocks.fetchMutation.mockResolvedValueOnce({
      operation: "purchase",
      purchaseId: "purchase_x402",
      accessGranted: true,
      contentMarkdown: "# Paid Skill",
    });
    mocks.handlePaidRequest.mockImplementationOnce(
      async (input: {
        onVerified: (payment: {
          amountBaseUnits: bigint;
          currencyAddress: string;
          challengeId: string;
          receiptReference: string;
          paymentProtocol: "x402";
          network: string;
        }) => Promise<Response>;
      }) =>
        input.onVerified({
          amountBaseUnits: BigInt(100),
          currencyAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
          challengeId: "x402:chal_1",
          receiptReference: "0xsettlement1",
          paymentProtocol: "x402",
          network: "eip155:84532",
        }),
    );

    const response = await GET(
      new Request("https://oboe.sh/api/skills/skill_1/content", {
        headers: { "X-Request-Id": "req-paid-1" },
      }),
      { params: Promise.resolve({ id: "skill_1" }) } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-paid-1");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Vary")).toBe(
      "Cookie, Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Oboe-Access-Token",
    );

    const mintedToken = response.headers.get("X-Oboe-Access-Token");
    expect(mintedToken).toBeTruthy();
    await expect(
      verifyReceiptAccessToken(mintedToken!, "skill_1"),
    ).resolves.toMatchObject({
      v: 2,
      skillId: "skill_1",
      purchaseId: "purchase_x402",
      receiptReference: "0xsettlement1",
      network: "eip155:84532",
    });
  });
});
