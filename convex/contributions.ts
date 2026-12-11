import { ConvexError } from "convex/values";

import type { MutationCtx } from "./_generated/server";
import {
  isAllowedCurrencyForMode,
  MAX_CONVEX_INT64,
} from "../shared/domain/networks";
import type { PaymentProtocol } from "../shared/domain/status";
import { getNetworkMode } from "./lib/env";
import {
  assertNoReceiptReplay,
  assertPaymentEventCompatible,
  paymentIdempotencyConflict,
  type PaymentPrincipal,
} from "./lib/paymentBoundary";
import {
  canAcceptPostThresholdFunding,
  fundingStateAfterContribution,
} from "./lib/rfsDomain";

export type ContributionPaymentArgs = {
  rfsId: string;
  amountBaseUnits: bigint;
  currencyAddress: string;
  challengeId: string;
  receiptReference: string;
  network?: string;
  paymentProtocol?: PaymentProtocol;
};

const principalMatches = (
  row: { backerUserId?: string; anonymousPaymentReference?: string },
  principal: PaymentPrincipal,
) =>
  principal.kind === "user"
    ? row.backerUserId === principal.userId &&
      row.anonymousPaymentReference === undefined
    : row.backerUserId === undefined &&
      row.anonymousPaymentReference === principal.paymentReference;

export const applyContributionPayment = async (
  ctx: MutationCtx,
  args: ContributionPaymentArgs,
  principal: PaymentPrincipal,
) => {
  const currencyAddress = args.currencyAddress.trim().toLowerCase();
  const receiptReference = args.receiptReference.trim().toLowerCase();
  const network = args.network?.trim().toLowerCase() || undefined;
  const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
  if (!rfsId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }

  await assertNoReceiptReplay(ctx, {
    challengeId: args.challengeId,
    receiptReference,
    ...(network ? { network } : {}),
  });

  const [existingPaymentEvent, existingChallenge, existingRefund] =
    await Promise.all([
      ctx.db
        .query("paymentEvents")
        .withIndex("by_challengeId", (query) =>
          query.eq("challengeId", args.challengeId),
        )
        .unique(),
      ctx.db
        .query("contributions")
        .withIndex("by_challengeId", (query) =>
          query.eq("challengeId", args.challengeId),
        )
        .unique(),
      ctx.db
        .query("refundObligations")
        .withIndex("by_challengeId", (query) =>
          query.eq("challengeId", args.challengeId),
        )
        .unique(),
    ]);
  if (existingChallenge) {
    const isExactRetry =
      existingChallenge.rfsId === rfsId &&
      existingChallenge.amountBaseUnits === args.amountBaseUnits &&
      existingChallenge.currencyAddress.trim().toLowerCase() ===
        currencyAddress &&
      existingChallenge.receiptReference.trim().toLowerCase() ===
        receiptReference &&
      (network === undefined ||
        existingChallenge.network?.trim().toLowerCase() === network) &&
      (args.paymentProtocol === undefined ||
        existingChallenge.paymentProtocol === args.paymentProtocol) &&
      principalMatches(existingChallenge, principal);
    if (!isExactRetry) {
      paymentIdempotencyConflict();
    }

    const existingRfs = await ctx.db.get(existingChallenge.rfsId);
    if (!existingRfs) {
      throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
    }
    const eventStatus = existingPaymentEvent?.status ?? "accepted";
    assertPaymentEventCompatible(existingPaymentEvent, {
      type: "fund",
      resourceId: rfsId,
      challengeId: args.challengeId,
      receiptReference,
      amountBaseUnits: args.amountBaseUnits,
      currencyAddress,
      ...(network ? { network } : {}),
      ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
      status: eventStatus,
    });
    if (!existingPaymentEvent) {
      await ctx.db.insert("paymentEvents", {
        type: "fund",
        resourceId: rfsId,
        challengeId: args.challengeId,
        receiptReference,
        receiptReferenceNormalized: receiptReference,
        amountBaseUnits: args.amountBaseUnits,
        currencyAddress,
        ...(network ? { network } : {}),
        ...(args.paymentProtocol
          ? { paymentProtocol: args.paymentProtocol }
          : {}),
        status: eventStatus,
      });
    }
    return {
      outcome:
        eventStatus === "accepted_post_threshold"
          ? ("accepted_post_threshold" as const)
          : ("accepted" as const),
      contributionId: existingChallenge._id,
      rfsNextState: existingRfs.status,
    };
  }

  if (existingRefund) {
    assertPaymentEventCompatible(existingPaymentEvent, {
      type: "fund",
      resourceId: rfsId,
      challengeId: args.challengeId,
      receiptReference,
      amountBaseUnits: args.amountBaseUnits,
      currencyAddress,
      ...(network ? { network } : {}),
      ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
      status: "refund_due",
    });
    const existingRfs = await ctx.db.get(rfsId);
    return {
      outcome: "refund_due" as const,
      refundObligationId: existingRefund._id,
      rfsNextState: existingRfs?.status ?? ("cancelled" as const),
    };
  }

  if (existingPaymentEvent) {
    paymentIdempotencyConflict();
  }

  const rfs = await ctx.db.get(rfsId);
  if (!rfs) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }

  const networkMode = getNetworkMode();
  if (
    !isAllowedCurrencyForMode(
      currencyAddress,
      network,
      args.paymentProtocol,
      networkMode,
    ) ||
    (!args.paymentProtocol && currencyAddress !== rfs.fundingTokenAddress)
  ) {
    throw new ConvexError({
      code: "INVALID_CURRENCY",
      message: `Contribution currency is not valid for ${networkMode} mode.`,
    });
  }

  // If a verified on-chain payment arrived after funding closed for submission/publication/cancellation,
  // is below the request minimum, or would overflow Convex int64 storage, never lose settled funds:
  // persist a durable refund obligation.
  const nextTotalBaseUnits = rfs.currentAmountBaseUnits + args.amountBaseUnits;
  const belowMinimumContribution =
    args.amountBaseUnits < rfs.minimumContributionBaseUnits;
  if (
    !canAcceptPostThresholdFunding(rfs.status) ||
    belowMinimumContribution ||
    nextTotalBaseUnits > MAX_CONVEX_INT64
  ) {
    const paymentEventId = await ctx.db.insert("paymentEvents", {
      type: "fund",
      resourceId: rfsId,
      challengeId: args.challengeId,
      receiptReference,
      receiptReferenceNormalized: receiptReference,
      amountBaseUnits: args.amountBaseUnits,
      currencyAddress,
      ...(network ? { network } : {}),
      ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
      status: "refund_due",
    });
    const refundObligationId = await ctx.db.insert("refundObligations", {
      paymentEventId,
      rfsId: rfs._id,
      challengeId: args.challengeId,
      receiptReference,
      amountBaseUnits: args.amountBaseUnits,
      currencyAddress,
      ...(network ? { network } : {}),
      ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
      reason:
        nextTotalBaseUnits > MAX_CONVEX_INT64
          ? "RFS funding total exceeded int64 storage limit."
          : belowMinimumContribution
            ? "Payment settled below the RFS minimum contribution."
            : `Payment settled while RFS was in state "${rfs.status}".`,
      status: "pending",
      createdAt: Date.now(),
    });
    return {
      outcome: "refund_due" as const,
      refundObligationId,
      rfsNextState: rfs.status,
    };
  }

  const wasAlreadyFunded = rfs.status === "funded";
  const eventStatus = wasAlreadyFunded ? "accepted_post_threshold" : "accepted";

  const contributionId = await ctx.db.insert("contributions", {
    rfsId: rfs._id,
    ...(principal.kind === "user"
      ? { backerUserId: principal.userId }
      : { anonymousPaymentReference: principal.paymentReference }),
    amountBaseUnits: args.amountBaseUnits,
    currencyAddress,
    ...(network ? { network } : {}),
    ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
    challengeId: args.challengeId,
    receiptReference,
    status: "accepted",
  });

  const currentAmountBaseUnits = nextTotalBaseUnits;
  const rfsNextState = wasAlreadyFunded
    ? ("funded" as const)
    : fundingStateAfterContribution(
        rfs.currentAmountBaseUnits,
        args.amountBaseUnits,
        rfs.fundingThresholdBaseUnits,
      );
  const thresholdCrossed = !wasAlreadyFunded && rfsNextState === "funded";
  const currentBackerCount =
    rfs.backerCount ??
    (
      await ctx.db
        .query("contributions")
        .withIndex("by_rfs", (q) => q.eq("rfsId", rfs._id))
        .collect()
    ).filter((row) => row.status === "accepted").length - 1;

  await ctx.db.patch(rfs._id, {
    currentAmountBaseUnits,
    backerCount: currentBackerCount + 1,
    ...(thresholdCrossed ? { status: "funded" as const } : {}),
  });

  await ctx.db.insert("paymentEvents", {
    type: "fund",
    resourceId: rfsId,
    challengeId: args.challengeId,
    receiptReference,
    receiptReferenceNormalized: receiptReference,
    amountBaseUnits: args.amountBaseUnits,
    currencyAddress,
    ...(network ? { network } : {}),
    ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
    status: eventStatus,
  });

  return {
    outcome: eventStatus as "accepted" | "accepted_post_threshold",
    contributionId,
    rfsNextState,
  };
};
