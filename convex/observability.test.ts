/// <reference types="vite/client" />

import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { applyContributionPayment } from "./contributions";
import {
  getLedgerHealthImpl,
  listExpiredReviewsImpl,
  listPendingRefundObligationsImpl,
  listStaleClaimsImpl,
} from "./observability";
import { claimRfsForUser, createRfsForUser } from "./rfs";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");
const TOKEN = "0x20c0000000000000000000000000000000000000";

describe("Convex internal observability queries", () => {
  it("summarizes RFS states, payment events by protocol, stale claims, and pending refund obligations", async () => {
    const t = convexTest({ schema, modules });
    const t0 = 1_700_000_000_000;
    const leaseMs = 60 * 60 * 1000;

    const { staleRfsId, expiredReviewRfsId } = await t.run(async (ctx) => {
      const openReq = await createRfsForUser(ctx, "author-1", {
        title: "Open request",
        description: "Desc",
        scope: "Scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(100),
        minimumContributionBaseUnits: BigInt(10),
        fundingTokenAddress: TOKEN,
      });

      const fundedReq = await createRfsForUser(ctx, "author-1", {
        title: "Funded stale claim request",
        description: "Desc",
        scope: "Scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(50),
        minimumContributionBaseUnits: BigInt(10),
        fundingTokenAddress: TOKEN,
        claimLeaseMs: leaseMs,
      });

      await applyContributionPayment(
        ctx,
        {
          rfsId: fundedReq.rfsId,
          amountBaseUnits: BigInt(50),
          currencyAddress: TOKEN,
          network: "eip155:42431",
          paymentProtocol: "mpp",
          challengeId: "obs-mpp-1",
          receiptReference: `0x${"11".repeat(32)}`,
        },
        { kind: "user", userId: "backer-1" },
      );

      await claimRfsForUser(ctx, "claimant-1", fundedReq.rfsId, t0);

      // Force one closed RFS to trigger a pending refund obligation.
      await ctx.db.patch(openReq.rfsId, { status: "published" });
      await applyContributionPayment(
        ctx,
        {
          rfsId: openReq.rfsId,
          amountBaseUnits: BigInt(10),
          currencyAddress: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
          network: "eip155:84532",
          paymentProtocol: "x402",
          challengeId: "obs-x402-late",
          receiptReference: `0x${"22".repeat(32)}`,
        },
        { kind: "user", userId: "backer-2" },
      );

      const expiredReviewRfsId = await ctx.db.insert("rfs", {
        authorUserId: "author-1",
        claimantUserId: "claimant-2",
        title: "Expired review request",
        description: "Desc",
        scope: "Scope",
        tags: ["security"],
        fundingThresholdBaseUnits: BigInt(50),
        minimumContributionBaseUnits: BigInt(10),
        currentAmountBaseUnits: BigInt(50),
        fundingTokenAddress: TOKEN,
        status: "in_review",
        reviewEndsAt: t0 + 1_000,
      });

      return { staleRfsId: fundedReq.rfsId, expiredReviewRfsId };
    });

    const health = await t.run((ctx) =>
      getLedgerHealthImpl(ctx, t0 + leaseMs + 1),
    );
    expect(health.rfsCounts).toEqual({
      open: 0,
      funded: 1,
      in_review: 1,
      published: 1,
      cancelled: 0,
    });
    expect(health.staleClaimCount).toBe(1);
    expect(health.expiredReviewCount).toBe(1);
    expect(health.refundObligations).toEqual({
      pendingCount: 1,
      resolvedCount: 0,
    });
    expect(health.sampledPaymentEvents).toBe(2);
    expect(health.paymentEventBreakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "fund",
          paymentProtocol: "mpp",
          status: "accepted",
          count: 1,
        }),
        expect.objectContaining({
          type: "fund",
          paymentProtocol: "x402",
          status: "refund_due",
          count: 1,
        }),
      ]),
    );

    const pendingRefunds = await t.run((ctx) =>
      listPendingRefundObligationsImpl(ctx, 10),
    );
    expect(pendingRefunds).toHaveLength(1);
    expect(pendingRefunds[0]).toMatchObject({
      challengeId: "obs-x402-late",
      paymentProtocol: "x402",
      network: "eip155:84532",
    });

    const staleClaims = await t.run((ctx) =>
      listStaleClaimsImpl(ctx, t0 + leaseMs + 1, 10),
    );
    expect(staleClaims).toHaveLength(1);
    expect(staleClaims[0]?.rfsId).toBe(staleRfsId);

    const expiredReviews = await t.run((ctx) =>
      listExpiredReviewsImpl(ctx, t0 + leaseMs + 1, 10),
    );
    expect(expiredReviews).toHaveLength(1);
    expect(expiredReviews[0]).toMatchObject({
      rfsId: expiredReviewRfsId,
      title: "Expired review request",
      reviewEndsAt: t0 + 1_000,
    });
  });
});
