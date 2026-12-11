import { ConvexError, v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  internalMutation,
  mutation,
  query,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import {
  isAllowedFundingTokenForMode,
} from "../shared/domain/networks";
import type { PaymentProtocol } from "../shared/domain/status";
import {
  MAX_CONTENT_MARKDOWN_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_REVIEW_REASON_LENGTH,
  MAX_SCOPE_LENGTH,
  MAX_SUMMARY_LENGTH,
  MAX_TAGS_COUNT,
  MAX_TAG_LENGTH,
  MAX_TITLE_LENGTH,
  normalizeTags,
} from "../shared/domain/strings";
import { authComponent } from "./auth";
import { requireAuthedUserId } from "./lib/auth";
import { recordEarning } from "./lib/earnings";
import { getMaxPaymentBaseUnitsForEnv, getNetworkMode } from "./lib/env";
import {
  canCancelRfs,
  canClaimRfs,
  canFinalizeReview,
  canFundRfs,
  canReviewRfs,
  canSubmitRfs,
  canUnclaimRfs,
  fundingEarningSourceKey,
  sha256Hex,
  validateClaimLeaseMs,
  validateReviewWindowMs,
  validateSkillDeliverable,
} from "./lib/rfsDomain";
import { rfsDocValidator, rfsStatusValidator } from "./lib/validators";

const getRfsByIdOrThrow = async (
  ctx: MutationCtx | QueryCtx,
  rfsId: Doc<"rfs">["_id"],
) => {
  const rfs = await ctx.db.get(rfsId);
  if (!rfs) {
    throw new ConvexError({
      code: "NOT_FOUND",
      message: "RFS not found.",
    });
  }
  return rfs;
};

const getLatestSkillForRfs = async (
  ctx: MutationCtx | QueryCtx,
  rfsId: Doc<"rfs">["_id"],
) =>
  ctx.db
    .query("skills")
    .withIndex("by_rfs", (q) => q.eq("rfsId", rfsId))
    .order("desc")
    .first();

export const finalizePublication = async (
  ctx: MutationCtx,
  rfs: Doc<"rfs">,
  skill: Doc<"skills">,
  now: number,
) => {
  if (rfs.status === "published" && skill.status === "published") {
    return { rfsId: rfs._id, skillId: skill._id, nextState: "published" as const };
  }

  await ctx.db.patch(skill._id, {
    status: "published",
    publishedAt: skill.publishedAt ?? now,
  });
  await ctx.db.patch(rfs._id, {
    status: "published",
  });

  const acceptedContributions = await ctx.db
    .query("contributions")
    .withIndex("by_rfs", (q) => q.eq("rfsId", rfs._id))
    .collect();

  const backerTotals = new Map<string, bigint>();
  const earningsByAsset = new Map<
    string,
    {
      currencyAddress: string;
      network?: string;
      paymentProtocol?: PaymentProtocol;
      grossAmountBaseUnits: bigint;
    }
  >();

  for (const contribution of acceptedContributions) {
    if (contribution.status !== "accepted") {
      continue;
    }
    const assetKey = `${contribution.currencyAddress.toLowerCase()}|${contribution.network ?? ""}|${contribution.paymentProtocol ?? ""}`;
    const currentAsset = earningsByAsset.get(assetKey);
    if (currentAsset) {
      currentAsset.grossAmountBaseUnits += contribution.amountBaseUnits;
    } else {
      earningsByAsset.set(assetKey, {
        currencyAddress: contribution.currencyAddress.toLowerCase(),
        ...(contribution.network ? { network: contribution.network } : {}),
        ...(contribution.paymentProtocol
          ? { paymentProtocol: contribution.paymentProtocol }
          : {}),
        grossAmountBaseUnits: contribution.amountBaseUnits,
      });
    }

    if (contribution.backerUserId) {
      backerTotals.set(
        contribution.backerUserId,
        (backerTotals.get(contribution.backerUserId) ?? BigInt(0)) +
          contribution.amountBaseUnits,
      );
    }
  }

  const eligibleBackers = Array.from(backerTotals)
    .filter(([, totalAmount]) => totalAmount >= rfs.minimumContributionBaseUnits)
    .map(([userId]) => userId);
  const existingBackerGrants = await Promise.all(
    eligibleBackers.map((userId) =>
      ctx.db
        .query("accessGrants")
        .withIndex("by_user_skill", (q) =>
          q.eq("userId", userId).eq("skillId", skill._id),
        )
        .unique(),
    ),
  );

  for (const [index, userId] of eligibleBackers.entries()) {
    if (!existingBackerGrants[index]) {
      await ctx.db.insert("accessGrants", {
        userId,
        skillId: skill._id,
        source: "backer_unlock",
      });
    }
  }

  const singleAsset =
    earningsByAsset.size === 1
      ? Array.from(earningsByAsset.values())[0]
      : undefined;
  const singleDefaultAsset =
    Boolean(singleAsset) &&
    singleAsset!.currencyAddress === rfs.fundingTokenAddress &&
    !singleAsset!.network &&
    !singleAsset!.paymentProtocol;

  for (const asset of earningsByAsset.values()) {
    await recordEarning(ctx, {
      sourceKey: singleDefaultAsset
        ? fundingEarningSourceKey(rfs._id)
        : fundingEarningSourceKey(
            rfs._id,
            asset.currencyAddress,
            asset.network,
            asset.paymentProtocol,
          ),
      rfsId: rfs._id,
      researcherUserId: skill.authorUserId,
      sourceKind: "funding",
      grossAmountBaseUnits: asset.grossAmountBaseUnits,
      currencyAddress: asset.currencyAddress,
      ...(asset.network ? { network: asset.network } : {}),
      ...(asset.paymentProtocol ? { paymentProtocol: asset.paymentProtocol } : {}),
    });
  }

  return {
    rfsId: rfs._id,
    skillId: skill._id,
    nextState: "published" as const,
  };
};

export const createRfsForUser = async (
  ctx: MutationCtx,
  authorUserId: string,
  args: {
    title: string;
    description: string;
    scope: string;
    tags: string[];
    fundingThresholdBaseUnits: bigint;
    minimumContributionBaseUnits: bigint;
    fundingTokenAddress: string;
    claimLeaseMs?: number;
    reviewWindowMs?: number;
  },
) => {
  const title = args.title.trim();
  const description = args.description.trim();
  const scope = args.scope.trim();
  const tags = normalizeTags(args.tags);
  const fundingTokenAddress = args.fundingTokenAddress.trim().toLowerCase();
  const claimLeaseMs = validateClaimLeaseMs(args.claimLeaseMs);
  const reviewWindowMs = validateReviewWindowMs(args.reviewWindowMs);

  if (!title) {
    throw new ConvexError({ code: "INVALID_TITLE", message: "Title is required." });
  }
  if (title.length > MAX_TITLE_LENGTH) {
    throw new ConvexError({
      code: "INVALID_TITLE",
      message: `Title must be at most ${MAX_TITLE_LENGTH} characters.`,
    });
  }
  if (!description) {
    throw new ConvexError({
      code: "INVALID_DESCRIPTION",
      message: "Description is required.",
    });
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw new ConvexError({
      code: "INVALID_DESCRIPTION",
      message: `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters.`,
    });
  }
  if (!scope) {
    throw new ConvexError({ code: "INVALID_SCOPE", message: "Scope is required." });
  }
  if (scope.length > MAX_SCOPE_LENGTH) {
    throw new ConvexError({
      code: "INVALID_SCOPE",
      message: `Scope must be at most ${MAX_SCOPE_LENGTH} characters.`,
    });
  }
  if (tags.length > MAX_TAGS_COUNT || tags.some((tag) => tag.length > MAX_TAG_LENGTH)) {
    throw new ConvexError({
      code: "INVALID_TAGS",
      message: `Tags must contain at most ${MAX_TAGS_COUNT} items of up to ${MAX_TAG_LENGTH} characters.`,
    });
  }
  if (args.fundingThresholdBaseUnits < BigInt(1)) {
    throw new ConvexError({
      code: "INVALID_THRESHOLD",
      message: "Funding threshold must be at least 1 base unit.",
    });
  }
  if (args.minimumContributionBaseUnits < BigInt(1)) {
    throw new ConvexError({
      code: "INVALID_MINIMUM_CONTRIBUTION",
      message: "Minimum contribution must be at least 1 base unit.",
    });
  }
  const networkMode = getNetworkMode();
  const maxPaymentBaseUnits = getMaxPaymentBaseUnitsForEnv(networkMode);
  if (args.minimumContributionBaseUnits > maxPaymentBaseUnits) {
    throw new ConvexError({
      code: "INVALID_MINIMUM_CONTRIBUTION",
      message: `Minimum contribution must not exceed ${maxPaymentBaseUnits.toString()} base units.`,
    });
  }
  if (args.minimumContributionBaseUnits > args.fundingThresholdBaseUnits) {
    throw new ConvexError({
      code: "INVALID_MINIMUM_CONTRIBUTION",
      message: "Minimum contribution cannot exceed funding threshold.",
    });
  }
  if (!isAllowedFundingTokenForMode(fundingTokenAddress, networkMode)) {
    throw new ConvexError({
      code: "INVALID_TOKEN_ADDRESS",
      message: `Funding token is not permitted in ${networkMode} mode.`,
    });
  }

  const rfsId = await ctx.db.insert("rfs", {
    authorUserId,
    claimantUserId: undefined,
    claimLeaseMs,
    reviewWindowMs,
    backerCount: 0,
    title,
    description,
    scope,
    tags,
    fundingThresholdBaseUnits: args.fundingThresholdBaseUnits,
    minimumContributionBaseUnits: args.minimumContributionBaseUnits,
    currentAmountBaseUnits: BigInt(0),
    fundingTokenAddress,
    status: "open",
  });

  return { rfsId, nextState: "open" as const };
};

export const create = mutation({
  args: {
    title: v.string(),
    description: v.string(),
    scope: v.string(),
    tags: v.array(v.string()),
    fundingThresholdBaseUnits: v.int64(),
    minimumContributionBaseUnits: v.int64(),
    fundingTokenAddress: v.string(),
    claimLeaseMs: v.optional(v.number()),
    reviewWindowMs: v.optional(v.number()),
  },
  returns: v.object({
    rfsId: v.id("rfs"),
    nextState: rfsStatusValidator,
  }),
  handler: async (ctx, args) => {
    const authorUserId = await requireAuthedUserId(ctx);
    return createRfsForUser(ctx, authorUserId, args);
  },
});

export const getPublic = query({
  args: {
    rfsId: v.string(),
  },
  returns: v.object({
    rfs: rfsDocValidator,
    canFund: v.boolean(),
    canClaim: v.boolean(),
    hasClaimant: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
    const rfs = rfsId ? await ctx.db.get(rfsId) : null;

    if (!rfs) {
      throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
    }

    const now = Date.now();
    const canClaim = canClaimRfs(rfs, now);
    const hasClaimant = Boolean(rfs.claimantUserId) && !canClaim;
    const canFund = canFundRfs(rfs.status);

    return { rfs, canFund, canClaim, hasClaimant };
  },
});

export const getFundingContext = query({
  args: {
    rfsId: v.string(),
  },
  returns: v.object({
    viewerUserId: v.union(v.string(), v.null()),
    rfs: rfsDocValidator,
  }),
  handler: async (ctx, args) => {
    const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
    const rfs = rfsId ? await ctx.db.get(rfsId) : null;
    if (!rfs) {
      throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
    }
    const viewer = await authComponent.safeGetAuthUser(ctx);
    return {
      viewerUserId: viewer?._id ?? null,
      rfs,
    };
  },
});

export const listContributions = query({
  args: {
    rfsId: v.string(),
  },
  returns: v.array(
    v.object({
      id: v.id("contributions"),
      contributor: v.union(
        v.object({ kind: v.literal("user"), userId: v.string() }),
        v.object({
          kind: v.literal("anonymous"),
          paymentReference: v.string(),
        }),
      ),
      amountBaseUnits: v.int64(),
      createdAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
    if (!rfsId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
    }
    const rows = await ctx.db
      .query("contributions")
      .withIndex("by_rfs", (q) => q.eq("rfsId", rfsId))
      .order("desc")
      .take(50);

    return rows
      .filter((row) => row.status === "accepted")
      .map((row) => ({
        id: row._id,
        contributor: row.backerUserId
          ? { kind: "user" as const, userId: row.backerUserId }
          : {
              kind: "anonymous" as const,
              paymentReference:
                row.anonymousPaymentReference ?? row.challengeId,
            },
        amountBaseUnits: row.amountBaseUnits,
        createdAt: row._creationTime,
      }));
  },
});

export const claimRfsForUser = async (
  ctx: MutationCtx,
  callerUserId: string,
  rfsIdRaw: string,
  now = Date.now(),
) => {
  const rfsId = ctx.db.normalizeId("rfs", rfsIdRaw);
  if (!rfsId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }
  const rfs = await getRfsByIdOrThrow(ctx, rfsId);

  if (rfs.status !== "funded") {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "RFS can only be claimed while funded.",
    });
  }

  const leaseMs = validateClaimLeaseMs(rfs.claimLeaseMs);
  const reclaimable = canClaimRfs(rfs, now);
  if (!reclaimable && rfs.claimantUserId !== callerUserId) {
    throw new ConvexError({
      code: "ALREADY_CLAIMED",
      message: "RFS has already been claimed.",
    });
  }

  const claimExpiresAt =
    !reclaimable && rfs.claimantUserId === callerUserId && rfs.claimExpiresAt
      ? rfs.claimExpiresAt
      : now + leaseMs;

  if (reclaimable || rfs.claimantUserId !== callerUserId || !rfs.claimExpiresAt) {
    await ctx.db.patch(rfs._id, {
      claimantUserId: callerUserId,
      claimedAt: now,
      claimExpiresAt,
    });
  }

  return {
    rfsId: rfs._id,
    claimantUserId: callerUserId,
    claimExpiresAt,
    nextState: rfs.status,
  };
};

export const claim = mutation({
  args: {
    rfsId: v.string(),
  },
  returns: v.object({
    rfsId: v.id("rfs"),
    claimantUserId: v.string(),
    claimExpiresAt: v.number(),
    nextState: rfsStatusValidator,
  }),
  handler: async (ctx, args) => {
    const callerUserId = await requireAuthedUserId(ctx);
    return claimRfsForUser(ctx, callerUserId, args.rfsId);
  },
});

export const unclaimRfsForUser = async (
  ctx: MutationCtx,
  callerUserId: string,
  rfsIdRaw: string,
  now = Date.now(),
) => {
  const rfsId = ctx.db.normalizeId("rfs", rfsIdRaw);
  if (!rfsId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }
  const rfs = await getRfsByIdOrThrow(ctx, rfsId);

  if (rfs.status !== "funded") {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "RFS can only be unclaimed while funded.",
    });
  }
  if (!canUnclaimRfs(rfs, callerUserId, now)) {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Only the active claimant can release this claim.",
    });
  }

  await ctx.db.patch(rfs._id, {
    claimantUserId: undefined,
    claimedAt: undefined,
    claimExpiresAt: undefined,
  });

  return {
    rfsId: rfs._id,
    nextState: rfs.status,
  };
};

export const unclaim = mutation({
  args: {
    rfsId: v.string(),
  },
  returns: v.object({
    rfsId: v.id("rfs"),
    nextState: rfsStatusValidator,
  }),
  handler: async (ctx, args) => {
    const callerUserId = await requireAuthedUserId(ctx);
    return unclaimRfsForUser(ctx, callerUserId, args.rfsId);
  },
});

export const cancelRfsForUser = async (
  ctx: MutationCtx,
  callerUserId: string,
  rfsIdRaw: string,
) => {
  const rfsId = ctx.db.normalizeId("rfs", rfsIdRaw);
  if (!rfsId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }
  const rfs = await getRfsByIdOrThrow(ctx, rfsId);

  if (rfs.authorUserId !== callerUserId) {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Only the author can cancel this RFS.",
    });
  }
  if (!canCancelRfs(rfs, callerUserId)) {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "Only open requests with zero contributions can be cancelled.",
    });
  }

  await ctx.db.patch(rfs._id, { status: "cancelled" });
  return {
    rfsId: rfs._id,
    nextState: "cancelled" as const,
  };
};

export const cancel = mutation({
  args: {
    rfsId: v.string(),
  },
  returns: v.object({
    rfsId: v.id("rfs"),
    nextState: rfsStatusValidator,
  }),
  handler: async (ctx, args) => {
    const callerUserId = await requireAuthedUserId(ctx);
    return cancelRfsForUser(ctx, callerUserId, args.rfsId);
  },
});

export const submitRfsForUser = async (
  ctx: MutationCtx,
  callerUserId: string,
  args: {
    rfsId: string;
    contentMarkdown: string;
    summary: string;
    tags: string[];
    purchasePriceBaseUnits: bigint;
  },
  now = Date.now(),
) => {
  const { contentMarkdown, summary } = validateSkillDeliverable(
    args.contentMarkdown,
    args.summary,
  );
  if (summary.length > MAX_SUMMARY_LENGTH) {
    throw new ConvexError({
      code: "INVALID_SUMMARY",
      message: `Skill summary must be at most ${MAX_SUMMARY_LENGTH} characters.`,
    });
  }
  if (contentMarkdown.length > MAX_CONTENT_MARKDOWN_LENGTH) {
    throw new ConvexError({
      code: "INVALID_CONTENT",
      message: `Skill content must be at most ${MAX_CONTENT_MARKDOWN_LENGTH} characters.`,
    });
  }
  const tags = normalizeTags(args.tags);
  if (tags.length > MAX_TAGS_COUNT || tags.some((tag) => tag.length > MAX_TAG_LENGTH)) {
    throw new ConvexError({
      code: "INVALID_TAGS",
      message: `Tags must contain at most ${MAX_TAGS_COUNT} items of up to ${MAX_TAG_LENGTH} characters.`,
    });
  }

  const maxPaymentBaseUnits = getMaxPaymentBaseUnitsForEnv(getNetworkMode());
  if (args.purchasePriceBaseUnits < BigInt(1)) {
    throw new ConvexError({
      code: "INVALID_PRICE",
      message: "Purchase price must be at least 1 base unit.",
    });
  }
  if (args.purchasePriceBaseUnits > maxPaymentBaseUnits) {
    throw new ConvexError({
      code: "INVALID_PRICE",
      message: `Purchase price must not exceed ${maxPaymentBaseUnits.toString()} base units.`,
    });
  }

  const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
  if (!rfsId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }
  const rfs = await getRfsByIdOrThrow(ctx, rfsId);

  if (rfs.claimantUserId !== callerUserId) {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Only the claimant can submit this RFS.",
    });
  }
  if (!canSubmitRfs(rfs, callerUserId, now)) {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "RFS is not available for submission or the claim lease expired.",
    });
  }

  const contentSha256 = await sha256Hex(contentMarkdown);
  const reviewWindowMs = validateReviewWindowMs(rfs.reviewWindowMs);
  const immediatePublish = reviewWindowMs === 0;

  const skillId = await ctx.db.insert("skills", {
    rfsId: rfs._id,
    authorUserId: callerUserId,
    contentMarkdown,
    contentSha256,
    summary,
    tags,
    purchasePriceBaseUnits: args.purchasePriceBaseUnits,
    purchaseCount: 0,
    submittedAt: now,
    ...(immediatePublish ? { publishedAt: now } : {}),
    status: immediatePublish ? "published" : "in_review",
  });

  const skill = await ctx.db.get(skillId);
  if (!skill) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Skill not found." });
  }

  if (immediatePublish) {
    await finalizePublication(ctx, rfs, skill, now);
    return {
      rfsId: rfs._id,
      skillId,
      nextState: "published" as const,
    };
  }

  const reviewEndsAt = now + reviewWindowMs;
  await ctx.db.patch(rfs._id, {
    status: "in_review",
    reviewEndsAt,
  });
  await ctx.scheduler.runAt(reviewEndsAt, internal.rfs.finalizeExpiredReview, {
    rfsId: rfs._id,
  });

  return {
    rfsId: rfs._id,
    skillId,
    nextState: "in_review" as const,
    reviewEndsAt,
  };
};

export const submit = mutation({
  args: {
    rfsId: v.string(),
    contentMarkdown: v.string(),
    summary: v.string(),
    tags: v.array(v.string()),
    purchasePriceBaseUnits: v.int64(),
  },
  returns: v.object({
    rfsId: v.id("rfs"),
    skillId: v.id("skills"),
    nextState: rfsStatusValidator,
    reviewEndsAt: v.optional(v.number()),
  }),
  handler: async (ctx, args) => {
    const callerUserId = await requireAuthedUserId(ctx);
    return submitRfsForUser(ctx, callerUserId, args);
  },
});

export const reviewRfsForUser = async (
  ctx: MutationCtx,
  callerUserId: string,
  args: {
    rfsId: string;
    decision: "approve" | "reject";
    reason?: string;
  },
  now = Date.now(),
) => {
  const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
  if (!rfsId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
  }
  const rfs = await getRfsByIdOrThrow(ctx, rfsId);
  if (rfs.status !== "in_review") {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "RFS is not currently in review.",
    });
  }
  if (!canReviewRfs(rfs, callerUserId)) {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Claimants cannot review their own submission.",
    });
  }

  const skill = await getLatestSkillForRfs(ctx, rfs._id);
  if (!skill || skill.status !== "in_review") {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "No active submission is awaiting review.",
    });
  }

  const acceptedContributions = await ctx.db
    .query("contributions")
    .withIndex("by_rfs", (q) => q.eq("rfsId", rfs._id))
    .collect();

  const weightsByReviewer = new Map<string, bigint>();
  let totalBackerWeight = BigInt(0);
  for (const contribution of acceptedContributions) {
    if (
      contribution.status !== "accepted" ||
      !contribution.backerUserId ||
      contribution.backerUserId === rfs.claimantUserId
    ) {
      continue;
    }
    totalBackerWeight += contribution.amountBaseUnits;
    weightsByReviewer.set(
      contribution.backerUserId,
      (weightsByReviewer.get(contribution.backerUserId) ?? BigInt(0)) +
        contribution.amountBaseUnits,
    );
  }

  let callerWeight = weightsByReviewer.get(callerUserId) ?? BigInt(0);
  let totalEligibleWeight = totalBackerWeight;

  // If all funds came from anonymous backers (or claimant self-funded), allow the non-claimant author to review.
  if (totalEligibleWeight === BigInt(0)) {
    if (rfs.authorUserId === callerUserId && rfs.authorUserId !== rfs.claimantUserId) {
      callerWeight = BigInt(1);
      totalEligibleWeight = BigInt(1);
    }
  }

  if (callerWeight <= BigInt(0) || totalEligibleWeight <= BigInt(0)) {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Only eligible non-claimant backers (or the author for anonymous pools) can review.",
    });
  }

  const reason = args.reason?.trim() || undefined;
  if (reason && reason.length > MAX_REVIEW_REASON_LENGTH) {
    throw new ConvexError({
      code: "INVALID_ARGUMENT",
      message: `Review reason must be at most ${MAX_REVIEW_REASON_LENGTH} characters.`,
    });
  }
  const existingSkillDecisions = await ctx.db
    .query("reviewDecisions")
    .withIndex("by_skill", (q) => q.eq("skillId", skill._id))
    .collect();
  const existingMine = existingSkillDecisions.find(
    (row) => row.reviewerUserId === callerUserId,
  );

  if (existingMine) {
    await ctx.db.patch(existingMine._id, {
      decision: args.decision,
      weightBaseUnits: callerWeight,
      ...(reason ? { reason } : { reason: undefined }),
      createdAt: now,
    });
  } else {
    await ctx.db.insert("reviewDecisions", {
      rfsId: rfs._id,
      skillId: skill._id,
      reviewerUserId: callerUserId,
      decision: args.decision,
      weightBaseUnits: callerWeight,
      ...(reason ? { reason } : {}),
      createdAt: now,
    });
  }

  const updatedDecisions = await ctx.db
    .query("reviewDecisions")
    .withIndex("by_skill", (q) => q.eq("skillId", skill._id))
    .collect();

  let approveWeight = BigInt(0);
  let rejectWeight = BigInt(0);
  for (const decision of updatedDecisions) {
    if (decision.decision === "approve") {
      approveWeight += decision.weightBaseUnits;
    } else {
      rejectWeight += decision.weightBaseUnits;
    }
  }

  let nextState: Doc<"rfs">["status"] = "in_review";
  if (approveWeight * BigInt(2) >= totalEligibleWeight) {
    await finalizePublication(ctx, rfs, skill, now);
    nextState = "published";
  } else if (rejectWeight * BigInt(2) >= totalEligibleWeight) {
    await ctx.db.patch(skill._id, { status: "rejected" });
    await ctx.db.patch(rfs._id, {
      status: "funded",
      claimantUserId: undefined,
      claimedAt: undefined,
      claimExpiresAt: undefined,
      reviewEndsAt: undefined,
    });
    nextState = "funded";
  }

  return {
    rfsId: rfs._id,
    skillId: skill._id,
    nextState,
    approveWeightBaseUnits: approveWeight.toString(),
    rejectWeightBaseUnits: rejectWeight.toString(),
    totalEligibleWeightBaseUnits: totalEligibleWeight.toString(),
  };
};

export const review = mutation({
  args: {
    rfsId: v.string(),
    decision: v.union(v.literal("approve"), v.literal("reject")),
    reason: v.optional(v.string()),
  },
  returns: v.object({
    rfsId: v.id("rfs"),
    skillId: v.id("skills"),
    nextState: rfsStatusValidator,
    approveWeightBaseUnits: v.string(),
    rejectWeightBaseUnits: v.string(),
    totalEligibleWeightBaseUnits: v.string(),
  }),
  handler: async (ctx, args) => {
    const callerUserId = await requireAuthedUserId(ctx);
    return reviewRfsForUser(ctx, callerUserId, args);
  },
});

export const finalizeReviewImpl = async (
  ctx: MutationCtx,
  rfsId: Doc<"rfs">["_id"],
  now = Date.now(),
) => {
  const rfs = await getRfsByIdOrThrow(ctx, rfsId);
  const skill = await getLatestSkillForRfs(ctx, rfs._id);
  if (rfs.status === "published" && skill) {
    return { rfsId: rfs._id, skillId: skill._id, nextState: "published" as const };
  }
  if (!canFinalizeReview(rfs, now) || !skill || skill.status !== "in_review") {
    throw new ConvexError({
      code: "INVALID_STATE",
      message: "Review window is still active or submission cannot be finalized.",
    });
  }

  return finalizePublication(ctx, rfs, skill, now);
};

export const finalize = mutation({
  args: { rfsId: v.string() },
  returns: v.object({
    rfsId: v.id("rfs"),
    skillId: v.id("skills"),
    nextState: rfsStatusValidator,
  }),
  handler: async (ctx, args) => {
    const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
    if (!rfsId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
    }
    return finalizeReviewImpl(ctx, rfsId);
  },
});

export const finalizeExpiredReview = internalMutation({
  args: { rfsId: v.id("rfs") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const rfs = await ctx.db.get(args.rfsId);
    if (!rfs || rfs.status !== "in_review") {
      return null;
    }
    const now = Date.now();
    if (!canFinalizeReview(rfs, now)) {
      return null;
    }
    const skill = await getLatestSkillForRfs(ctx, rfs._id);
    if (!skill || skill.status !== "in_review") {
      return null;
    }
    await finalizePublication(ctx, rfs, skill, now);
    return null;
  },
});
