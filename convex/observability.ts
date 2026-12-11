import { v } from "convex/values";

import { internalQuery, type QueryCtx } from "./_generated/server";
import { RFS_STATUSES } from "../shared/domain/status";
import { canFinalizeReview, isClaimExpired } from "./lib/rfsDomain";
import { paymentProtocolValidator } from "./lib/validators";

const clampLimit = (limit: number | undefined) =>
  Math.min(100, Math.max(1, Math.trunc(limit ?? 50)));

export const getLedgerHealthImpl = async (
  ctx: QueryCtx,
  now = Date.now(),
) => {
  const statusEntries = await Promise.all(
    RFS_STATUSES.map(async (status) => {
      const rows = await ctx.db
        .query("rfs")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect();
      return [status, rows] as const;
    }),
  );

  const rfsCounts = {
    open: 0,
    funded: 0,
    in_review: 0,
    published: 0,
    cancelled: 0,
  };
  let staleClaimCount = 0;
  let expiredReviewCount = 0;

  for (const [status, rows] of statusEntries) {
    rfsCounts[status] = rows.length;
    if (status === "funded") {
      for (const row of rows) {
        if (isClaimExpired(row, now)) {
          staleClaimCount += 1;
        }
      }
    } else if (status === "in_review") {
      for (const row of rows) {
        if (canFinalizeReview(row, now)) {
          expiredReviewCount += 1;
        }
      }
    }
  }

  const [pendingRefunds, resolvedRefunds, recentPaymentEvents] = await Promise.all([
    ctx.db
      .query("refundObligations")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect(),
    ctx.db
      .query("refundObligations")
      .withIndex("by_status", (q) => q.eq("status", "resolved"))
      .collect(),
    ctx.db.query("paymentEvents").order("desc").take(500),
  ]);

  const paymentGroups = new Map<
    string,
    {
      type: "fund" | "buy";
      paymentProtocol: "mpp" | "x402" | "legacy";
      status: string;
      count: number;
    }
  >();

  for (const event of recentPaymentEvents) {
    const paymentProtocol = event.paymentProtocol ?? "legacy";
    const key = `${event.type}|${paymentProtocol}|${event.status}`;
    const existing = paymentGroups.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      paymentGroups.set(key, {
        type: event.type,
        paymentProtocol,
        status: event.status,
        count: 1,
      });
    }
  }

  return {
    checkedAt: now,
    rfsCounts,
    staleClaimCount,
    expiredReviewCount,
    refundObligations: {
      pendingCount: pendingRefunds.length,
      resolvedCount: resolvedRefunds.length,
    },
    sampledPaymentEvents: recentPaymentEvents.length,
    paymentEventBreakdown: Array.from(paymentGroups.values()),
  };
};

export const listPendingRefundObligationsImpl = async (
  ctx: QueryCtx,
  limit?: number,
) => {
  const rows = await ctx.db
    .query("refundObligations")
    .withIndex("by_status", (q) => q.eq("status", "pending"))
    .order("desc")
    .take(clampLimit(limit));

  return rows.map((row) => ({
    obligationId: row._id,
    rfsId: row.rfsId ?? null,
    challengeId: row.challengeId,
    receiptReference: row.receiptReference,
    amountBaseUnits: row.amountBaseUnits,
    currencyAddress: row.currencyAddress,
    ...(row.network ? { network: row.network } : {}),
    ...(row.paymentProtocol ? { paymentProtocol: row.paymentProtocol } : {}),
    reason: row.reason,
    createdAt: row.createdAt,
  }));
};

export const listStaleClaimsImpl = async (
  ctx: QueryCtx,
  now = Date.now(),
  limit?: number,
) => {
  const max = clampLimit(limit);
  const funded = await ctx.db
    .query("rfs")
    .withIndex("by_status", (q) => q.eq("status", "funded"))
    .collect();

  return funded
    .filter((row) => isClaimExpired(row, now))
    .slice(0, max)
    .map((row) => ({
      rfsId: row._id,
      title: row.title,
      claimantUserId: row.claimantUserId ?? null,
      claimExpiresAt: row.claimExpiresAt ?? null,
    }));
};

export const listExpiredReviewsImpl = async (
  ctx: QueryCtx,
  now = Date.now(),
  limit?: number,
) => {
  const max = clampLimit(limit);
  const inReview = await ctx.db
    .query("rfs")
    .withIndex("by_status", (q) => q.eq("status", "in_review"))
    .collect();

  return inReview
    .filter((row) => canFinalizeReview(row, now))
    .slice(0, max)
    .map((row) => ({
      rfsId: row._id,
      title: row.title,
      reviewEndsAt: row.reviewEndsAt ?? null,
    }));
};

export const getLedgerHealth = internalQuery({
  args: {},
  returns: v.object({
    checkedAt: v.number(),
    rfsCounts: v.object({
      open: v.number(),
      funded: v.number(),
      in_review: v.number(),
      published: v.number(),
      cancelled: v.number(),
    }),
    staleClaimCount: v.number(),
    expiredReviewCount: v.number(),
    refundObligations: v.object({
      pendingCount: v.number(),
      resolvedCount: v.number(),
    }),
    sampledPaymentEvents: v.number(),
    paymentEventBreakdown: v.array(
      v.object({
        type: v.union(v.literal("fund"), v.literal("buy")),
        paymentProtocol: v.union(
          v.literal("mpp"),
          v.literal("x402"),
          v.literal("legacy"),
        ),
        status: v.string(),
        count: v.number(),
      }),
    ),
  }),
  handler: async (ctx) => getLedgerHealthImpl(ctx),
});

export const listPendingRefundObligations = internalQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      obligationId: v.id("refundObligations"),
      rfsId: v.union(v.id("rfs"), v.null()),
      challengeId: v.string(),
      receiptReference: v.string(),
      amountBaseUnits: v.int64(),
      currencyAddress: v.string(),
      network: v.optional(v.string()),
      paymentProtocol: v.optional(paymentProtocolValidator),
      reason: v.string(),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => listPendingRefundObligationsImpl(ctx, args.limit),
});

export const listStaleClaims = internalQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      rfsId: v.id("rfs"),
      title: v.string(),
      claimantUserId: v.union(v.string(), v.null()),
      claimExpiresAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, args) => listStaleClaimsImpl(ctx, Date.now(), args.limit),
});

export const listExpiredReviews = internalQuery({
  args: { limit: v.optional(v.number()) },
  returns: v.array(
    v.object({
      rfsId: v.id("rfs"),
      title: v.string(),
      reviewEndsAt: v.union(v.number(), v.null()),
    }),
  ),
  handler: async (ctx, args) => listExpiredReviewsImpl(ctx, Date.now(), args.limit),
});
