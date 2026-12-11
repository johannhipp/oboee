import { ConvexError, v } from "convex/values";

import { query, type MutationCtx } from "./_generated/server";
import { isAllowedCurrencyForMode } from "../shared/domain/networks";
import { verifyReceiptAccessToken } from "../shared/domain/receiptToken";
import type { PaymentProtocol } from "../shared/domain/status";
import { authComponent } from "./auth";
import { getNetworkMode, getServerCommandSecret } from "./lib/env";
import {
  assertNoReceiptReplay,
  assertPaymentEventCompatible,
  paymentIdempotencyConflict,
  type PaymentPrincipal,
} from "./lib/paymentBoundary";
import { recordEarning } from "./lib/earnings";
import { purchaseEarningSourceKey } from "./lib/rfsDomain";
import { skillMetadataValidator, toSkillMetadata } from "./lib/skillMetadata";
import { rfsDocValidator } from "./lib/validators";

export type PurchasePaymentArgs = {
  skillId: string;
  amountBaseUnits: bigint;
  currencyAddress: string;
  challengeId: string;
  receiptReference: string;
  network?: string;
  paymentProtocol?: PaymentProtocol;
};

const principalMatches = (
  row: { buyerUserId?: string; anonymousPaymentReference?: string },
  principal: PaymentPrincipal,
) =>
  principal.kind === "user"
    ? row.buyerUserId === principal.userId &&
      row.anonymousPaymentReference === undefined
    : row.buyerUserId === undefined &&
      row.anonymousPaymentReference === principal.paymentReference;

export const applyPurchasePayment = async (
  ctx: MutationCtx,
  args: PurchasePaymentArgs,
  principal: PaymentPrincipal,
) => {
  const currencyAddress = args.currencyAddress.trim().toLowerCase();
  const receiptReference = args.receiptReference.trim().toLowerCase();
  const network = args.network?.trim().toLowerCase() || undefined;
  const skillId = ctx.db.normalizeId("skills", args.skillId);
  if (!skillId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Skill not found." });
  }

  await assertNoReceiptReplay(ctx, {
    challengeId: args.challengeId,
    receiptReference,
    ...(network ? { network } : {}),
  });

  const expectedPaymentEvent = {
    type: "buy" as const,
    resourceId: skillId,
    challengeId: args.challengeId,
    receiptReference,
    receiptReferenceNormalized: receiptReference,
    amountBaseUnits: args.amountBaseUnits,
    currencyAddress,
    ...(network ? { network } : {}),
    ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
    status: "accepted",
  };
  const [existingPaymentEvent, existingChallenge] = await Promise.all([
    ctx.db
      .query("paymentEvents")
      .withIndex("by_challengeId", (query) =>
        query.eq("challengeId", args.challengeId),
      )
      .unique(),
    ctx.db
      .query("purchases")
      .withIndex("by_challengeId", (query) =>
        query.eq("challengeId", args.challengeId),
      )
      .unique(),
  ]);
  assertPaymentEventCompatible(existingPaymentEvent, expectedPaymentEvent);

  if (existingChallenge) {
    const isExactRetry =
      existingChallenge.skillId === skillId &&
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

    const existingSkill = await ctx.db.get(existingChallenge.skillId);
    if (!existingSkill) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Skill not found." });
    }
    if (!existingPaymentEvent) {
      await ctx.db.insert("paymentEvents", expectedPaymentEvent);
    }
    return {
      purchaseId: existingChallenge._id,
      accessGranted: true,
      contentMarkdown: existingSkill.contentMarkdown,
    };
  }

  if (existingPaymentEvent) {
    paymentIdempotencyConflict();
  }

  const skill = await ctx.db.get(skillId);
  if (!skill) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Skill not found." });
  }
  if (skill.status !== "published") {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "Skill can only be purchased while published.",
    });
  }

  const rfs = await ctx.db.get(skill.rfsId);
  if (!rfs) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }
  if (args.amountBaseUnits !== skill.purchasePriceBaseUnits) {
    throw new ConvexError({
      code: "INVALID_AMOUNT",
      message: "Purchase amount must match the listed price.",
    });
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
      message: `Purchase currency is not valid for ${networkMode} mode.`,
    });
  }

  const purchaseId = await ctx.db.insert("purchases", {
    skillId: skill._id,
    ...(principal.kind === "user"
      ? { buyerUserId: principal.userId }
      : { anonymousPaymentReference: principal.paymentReference }),
    amountBaseUnits: args.amountBaseUnits,
    currencyAddress,
    ...(network ? { network } : {}),
    ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
    challengeId: args.challengeId,
    receiptReference,
  });

  const currentPurchaseCount =
    skill.purchaseCount ??
    (
      await ctx.db
        .query("purchases")
        .withIndex("by_skill", (query) => query.eq("skillId", skill._id))
        .collect()
    ).length - 1;
  await ctx.db.patch(skill._id, {
    purchaseCount: currentPurchaseCount + 1,
  });

  if (principal.kind === "user") {
    const existingGrant = await ctx.db
      .query("accessGrants")
      .withIndex("by_user_skill", (query) =>
        query.eq("userId", principal.userId).eq("skillId", skill._id),
      )
      .unique();
    if (!existingGrant) {
      await ctx.db.insert("accessGrants", {
        userId: principal.userId,
        skillId: skill._id,
        source: "purchase",
      });
    }
  }

  await recordEarning(ctx, {
    sourceKey: purchaseEarningSourceKey(purchaseId),
    rfsId: skill.rfsId,
    researcherUserId: skill.authorUserId,
    sourceKind: "purchase",
    purchaseId,
    grossAmountBaseUnits: args.amountBaseUnits,
    currencyAddress,
    ...(network ? { network } : {}),
    ...(args.paymentProtocol ? { paymentProtocol: args.paymentProtocol } : {}),
  });
  await ctx.db.insert("paymentEvents", expectedPaymentEvent);

  return {
    purchaseId,
    accessGranted: true,
    contentMarkdown: skill.contentMarkdown,
  };
};

export const checkAccess = query({
  args: { skillId: v.string() },
  returns: v.object({
    hasAccess: v.boolean(),
    skill: v.union(skillMetadataValidator, v.null()),
  }),
  handler: async (ctx, args) => {
    const skillId = ctx.db.normalizeId("skills", args.skillId);
    if (!skillId) {
      return { hasAccess: false, skill: null };
    }
    const skill = await ctx.db.get(skillId);
    if (!skill) {
      return { hasAccess: false, skill: null };
    }

    const viewer = await authComponent.safeGetAuthUser(ctx);
    if (!viewer) {
      return { hasAccess: false, skill: toSkillMetadata(skill) };
    }
    if (skill.authorUserId === viewer._id) {
      return { hasAccess: true, skill: toSkillMetadata(skill) };
    }

    const grant = await ctx.db
      .query("accessGrants")
      .withIndex("by_user_skill", (query) =>
        query.eq("userId", viewer._id).eq("skillId", skill._id),
      )
      .unique();
    return { hasAccess: Boolean(grant), skill: toSkillMetadata(skill) };
  },
});

export const readEntitledContent = query({
  args: { skillId: v.string() },
  returns: v.union(
    v.object({
      skillId: v.id("skills"),
      contentMarkdown: v.string(),
      status: v.literal("published"),
    }),
    v.null(),
  ),
  handler: async (ctx, args) => {
    const skillId = ctx.db.normalizeId("skills", args.skillId);
    const skill = skillId ? await ctx.db.get(skillId) : null;
    if (!skill || skill.status !== "published") {
      return null;
    }

    const viewer = await authComponent.safeGetAuthUser(ctx);
    if (!viewer) {
      return null;
    }
    if (skill.authorUserId !== viewer._id) {
      const grant = await ctx.db
        .query("accessGrants")
        .withIndex("by_user_skill", (query) =>
          query.eq("userId", viewer._id).eq("skillId", skill._id),
        )
        .unique();
      if (!grant) {
        return null;
      }
    }

    return {
      skillId: skill._id,
      contentMarkdown: skill.contentMarkdown,
      status: "published" as const,
    };
  },
});

export const getContentAccessContext = query({
  args: { skillId: v.string() },
  returns: v.object({
    viewerUserId: v.union(v.string(), v.null()),
    skill: v.union(skillMetadataValidator, v.null()),
    rfs: v.union(rfsDocValidator, v.null()),
    hasAccess: v.boolean(),
    contentMarkdown: v.union(v.string(), v.null()),
  }),
  handler: async (ctx, args) => {
    const skillId = ctx.db.normalizeId("skills", args.skillId);
    const skill = skillId ? await ctx.db.get(skillId) : null;
    const viewer = await authComponent.safeGetAuthUser(ctx);
    const viewerUserId = viewer?._id ?? null;
    if (!skill) {
      return {
        viewerUserId,
        skill: null,
        rfs: null,
        hasAccess: false,
        contentMarkdown: null,
      };
    }

    const rfs = await ctx.db.get(skill.rfsId);
    let hasAccess = false;
    if (viewerUserId) {
      if (skill.authorUserId === viewerUserId) {
        hasAccess = true;
      } else {
        const grant = await ctx.db
          .query("accessGrants")
          .withIndex("by_user_skill", (query) =>
            query.eq("userId", viewerUserId).eq("skillId", skill._id),
          )
          .unique();
        hasAccess = Boolean(grant);
      }
    }

    return {
      viewerUserId,
      skill: toSkillMetadata(skill),
      rfs: rfs ?? null,
      hasAccess,
      contentMarkdown:
        hasAccess && skill.status === "published" ? skill.contentMarkdown : null,
    };
  },
});

export const verifyReceiptAccess = query({
  args: {
    skillId: v.string(),
    receiptAccessToken: v.string(),
  },
  returns: v.union(
    v.object({
      valid: v.literal(true),
      skillId: v.id("skills"),
      status: v.literal("published"),
      contentMarkdown: v.string(),
    }),
    v.object({
      valid: v.literal(false),
    }),
  ),
  handler: async (ctx, args) => {
    const token = await verifyReceiptAccessToken(
      args.receiptAccessToken,
      args.skillId,
      getServerCommandSecret(),
    );
    if (!token) {
      return { valid: false as const };
    }
    const skillId = ctx.db.normalizeId("skills", token.skillId);
    const purchaseId = ctx.db.normalizeId("purchases", token.purchaseId);
    if (!skillId || !purchaseId) {
      return { valid: false as const };
    }
    const [skill, purchase] = await Promise.all([
      ctx.db.get(skillId),
      ctx.db.get(purchaseId),
    ]);
    const normalizedNetwork = token.network;
    if (
      !normalizedNetwork ||
      !skill ||
      skill.status !== "published" ||
      !purchase ||
      purchase.skillId !== skill._id ||
      purchase.receiptReference.trim().toLowerCase() !== token.receiptReference ||
      purchase.network?.trim().toLowerCase() !== normalizedNetwork
    ) {
      return { valid: false as const };
    }

    return {
      valid: true as const,
      skillId: skill._id,
      status: "published" as const,
      contentMarkdown: skill.contentMarkdown,
    };
  },
});
