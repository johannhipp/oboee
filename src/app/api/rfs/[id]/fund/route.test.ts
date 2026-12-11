import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchMutation: vi.fn(),
  fetchQuery: vi.fn(),
  getToken: vi.fn(),
  handlePaidRequest: vi.fn(),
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

import {
  POST,
  canAttemptFundingPayment,
  preventClosedFundingChallenge,
} from "./route";

describe("funding route idempotency boundary", () => {
  it("lets an exact paid retry reach payment recording after the RFS closes", () => {
    expect(canAttemptFundingPayment("open", null)).toBe(true);
    expect(canAttemptFundingPayment("funded", null)).toBe(false);
    expect(canAttemptFundingPayment("funded", "Bearer session-token")).toBe(false);
    expect(canAttemptFundingPayment("funded", "Payment credential-data")).toBe(true);
    expect(canAttemptFundingPayment("published", "payment credential-data")).toBe(true);
  });

  it("never returns a fresh payment challenge after the RFS closes", async () => {
    const challenge = new Response(null, {
      status: 402,
      headers: { "WWW-Authenticate": "Payment challenge-data" },
    });

    expect(preventClosedFundingChallenge("open", challenge)).toBe(challenge);

    const closedResponse = preventClosedFundingChallenge("funded", challenge);
    expect(closedResponse.status).toBe(409);
    expect(closedResponse.headers.has("WWW-Authenticate")).toBe(false);
    await expect(closedResponse.json()).resolves.toMatchObject({
      code: "INVALID_STATE",
    });
  });
});

describe("POST /api/rfs/[id]/fund", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("OBOE_NETWORK_MODE", "testnet");
    vi.stubEnv("MPP_NETWORK", "tempo-moderato");
    vi.stubEnv(
      "MPP_RECIPIENT_ESCROW_ADDRESS",
      "0x1111111111111111111111111111111111111111",
    );
    vi.stubEnv(
      "MPP_FUNDING_TOKEN_ADDRESS",
      "0x20c0000000000000000000000000000000000000",
    );
    vi.stubEnv("MPP_SECRET_KEY", "0123456789abcdef0123456789abcdef");
    vi.stubEnv(
      "OBOE_SERVER_COMMAND_SECRET",
      "abcdef0123456789abcdef0123456789",
    );
    mocks.getToken.mockResolvedValue(null);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects amounts above the active cap or below the listing minimum", async () => {
    const overCap = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/fund", {
        method: "POST",
        headers: { "X-Request-Id": "req-fund-cap" },
        body: JSON.stringify({ amount: "0.009001" }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(overCap.status).toBe(400);
    expect(overCap.headers.get("X-Request-Id")).toBe("req-fund-cap");
    await expect(overCap.json()).resolves.toMatchObject({
      code: "INVALID_ARGUMENT",
    });

    mocks.fetchQuery.mockResolvedValueOnce({
      viewerUserId: undefined,
      rfs: {
        status: "open",
        minimumContributionBaseUnits: BigInt(100),
      },
    });

    const underMin = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/fund", {
        method: "POST",
        headers: { "X-Request-Id": "req-fund-min" },
        body: JSON.stringify({ amount: "0.00005" }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(underMin.status).toBe(400);
    expect(underMin.headers.get("X-Request-Id")).toBe("req-fund-min");
    await expect(underMin.json()).resolves.toMatchObject({
      code: "INVALID_AMOUNT",
    });
  });

  it("rejects unpaid funding on closed requests and completes accepted or refund_due flows", async () => {
    mocks.fetchQuery.mockResolvedValueOnce({
      viewerUserId: undefined,
      rfs: {
        status: "funded",
        minimumContributionBaseUnits: BigInt(10),
      },
    });
    const closedUnpaid = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/fund", {
        method: "POST",
        headers: { "X-Request-Id": "req-fund-closed" },
        body: JSON.stringify({ amount: "0.0001" }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(closedUnpaid.status).toBe(409);
    expect(closedUnpaid.headers.get("X-Request-Id")).toBe("req-fund-closed");
    await expect(closedUnpaid.json()).resolves.toMatchObject({
      code: "INVALID_STATE",
    });

    mocks.fetchQuery.mockResolvedValueOnce({
      viewerUserId: "user_backer",
      rfs: {
        status: "open",
        minimumContributionBaseUnits: BigInt(10),
      },
    });
    mocks.fetchMutation.mockResolvedValueOnce({
      operation: "fund",
      outcome: "accepted",
      contributionId: "contrib_1",
      rfsNextState: "funded",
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
          principalUserId?: string;
        }) => Promise<Response>;
      }) =>
        input.onVerified({
          amountBaseUnits: BigInt(100),
          currencyAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
          challengeId: "x402:chal_fund_1",
          receiptReference: "0xtx_fund_1",
          paymentProtocol: "x402",
          network: "eip155:84532",
          principalUserId: "user_backer",
        }),
    );

    const accepted = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/fund", {
        method: "POST",
        headers: { "X-Request-Id": "req-fund-ok" },
        body: JSON.stringify({ amount: "0.0001" }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(accepted.status).toBe(200);
    expect(accepted.headers.get("X-Request-Id")).toBe("req-fund-ok");
    expect(accepted.headers.get("Cache-Control")).toBe("private, no-store");
    await expect(accepted.json()).resolves.toMatchObject({
      status: "ok",
      resourceType: "contribution",
      resourceId: "contrib_1",
      nextState: "funded",
      outcome: "accepted",
    });

    mocks.fetchQuery.mockResolvedValueOnce({
      viewerUserId: undefined,
      rfs: {
        status: "published",
        minimumContributionBaseUnits: BigInt(10),
      },
    });
    mocks.fetchMutation.mockResolvedValueOnce({
      operation: "fund",
      outcome: "refund_due",
      refundObligationId: "refund_1",
      rfsNextState: "published",
    });
    mocks.handlePaidRequest.mockImplementationOnce(
      async (input: {
        onVerified: (payment: {
          amountBaseUnits: bigint;
          currencyAddress: string;
          challengeId: string;
          receiptReference: string;
          paymentProtocol: "mpp";
          network: string;
        }) => Promise<Response>;
      }) =>
        input.onVerified({
          amountBaseUnits: BigInt(100),
          currencyAddress: "0x20c0000000000000000000000000000000000000",
          challengeId: "mpp:chal_fund_2",
          receiptReference: "0xtx_fund_2",
          paymentProtocol: "mpp",
          network: "eip155:42431",
        }),
    );

    const refundDue = await POST(
      new Request("https://oboe.sh/api/rfs/rfs_1/fund", {
        method: "POST",
        headers: {
          "X-Request-Id": "req-fund-refund",
          Authorization: "Payment dummy-cred",
        },
        body: JSON.stringify({ amount: "0.0001" }),
      }),
      { params: Promise.resolve({ id: "rfs_1" }) } as never,
    );
    expect(refundDue.status).toBe(409);
    expect(refundDue.headers.get("X-Request-Id")).toBe("req-fund-refund");
    expect(refundDue.headers.get("Cache-Control")).toBe("no-store");
    await expect(refundDue.json()).resolves.toMatchObject({
      status: "error",
      code: "REFUND_DUE",
      refundObligationId: "refund_1",
      rfsNextState: "published",
    });
  });
});
