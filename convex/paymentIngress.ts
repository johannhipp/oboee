import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";

import { internalMutation, mutation } from "./_generated/server";
import { authComponent } from "./auth";
import { applyContributionPayment } from "./contributions";
import { resolveVerifiedPaymentPrincipal } from "./lib/paymentBoundary";
import {
  claimPaymentServerCommandNonce,
  verifyPaymentServerCommand,
} from "./lib/serverCommand";
import { paymentProtocolValidator, rfsStatusValidator } from "./lib/validators";
import { applyPurchasePayment } from "./purchases";

export const backfillReceiptReferenceNormalized = internalMutation({
  args: { paginationOpts: paginationOptsValidator },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    scanned: v.number(),
    updated: v.number(),
  }),
  handler: async (ctx, { paginationOpts }) => {
    const page = await ctx.db
      .query("paymentEvents")
      .order("asc")
      .paginate(paginationOpts);
    let updated = 0;

    for (const event of page.page) {
      const normalized = event.receiptReference.trim().toLowerCase();
      if (event.receiptReferenceNormalized !== normalized) {
        await ctx.db.patch(event._id, {
          receiptReferenceNormalized: normalized,
        });
        updated += 1;
      }
    }

    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      scanned: page.page.length,
      updated,
    };
  },
});

const paymentCommandValidator = v.object({
  operation: v.union(v.literal("fund"), v.literal("purchase")),
  resourceId: v.string(),
  amountBaseUnits: v.string(),
  currencyAddress: v.string(),
  challengeId: v.string(),
  receiptReference: v.string(),
  principalUserId: v.optional(v.string()),
  paymentProtocol: paymentProtocolValidator,
  network: v.string(),
  issuedAt: v.number(),
  expiresAt: v.number(),
  nonce: v.string(),
});

export const record = mutation({
  args: {
    command: paymentCommandValidator,
    signature: v.string(),
  },
  returns: v.union(
    v.object({
      operation: v.literal("fund"),
      outcome: v.union(
        v.literal("accepted"),
        v.literal("accepted_post_threshold"),
        v.literal("refund_due"),
      ),
      contributionId: v.optional(v.id("contributions")),
      refundObligationId: v.optional(v.id("refundObligations")),
      rfsNextState: rfsStatusValidator,
    }),
    v.object({
      operation: v.literal("purchase"),
      purchaseId: v.id("purchases"),
      accessGranted: v.boolean(),
      contentMarkdown: v.string(),
    }),
  ),
  handler: async (ctx, { command, signature }) => {
    await verifyPaymentServerCommand(command, signature);
    await claimPaymentServerCommandNonce(ctx, command);

    const authenticatedUser = await authComponent.safeGetAuthUser(ctx);
    const principal = resolveVerifiedPaymentPrincipal(
      authenticatedUser?._id,
      command.principalUserId,
      command.challengeId,
    );
    const amountBaseUnits = BigInt(command.amountBaseUnits);

    switch (command.operation) {
      case "fund": {
        const result = await applyContributionPayment(
          ctx,
          {
            rfsId: command.resourceId,
            amountBaseUnits,
            currencyAddress: command.currencyAddress,
            challengeId: command.challengeId,
            receiptReference: command.receiptReference,
            network: command.network,
            paymentProtocol: command.paymentProtocol,
          },
          principal,
        );
        return { operation: "fund" as const, ...result };
      }
      case "purchase": {
        const result = await applyPurchasePayment(
          ctx,
          {
            skillId: command.resourceId,
            amountBaseUnits,
            currencyAddress: command.currencyAddress,
            challengeId: command.challengeId,
            receiptReference: command.receiptReference,
            network: command.network,
            paymentProtocol: command.paymentProtocol,
          },
          principal,
        );
        return { operation: "purchase" as const, ...result };
      }
      default: {
        command.operation satisfies never;
        throw new ConvexError({
          code: "INVALID_COMMAND",
          message: "Unsupported payment operation.",
        });
      }
    }
  },
});
