import { ConvexError, v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { authComponent } from "./auth";
import {
  canCancelRfs,
  canClaimRfs,
  canFinalizeReview,
  canFundRfs,
  canReviewRfs,
  canSubmitRfs,
  canUnclaimRfs,
} from "./lib/rfsDomain";
import { skillMetadataValidator, toSkillMetadata } from "./lib/skillMetadata";
import { rfsDocValidator } from "./lib/validators";

const availableActionValidator = v.union(
  v.object({
    kind: v.literal("fund"),
    rfsId: v.id("rfs"),
    minimumContributionBaseUnits: v.int64(),
    currencyAddress: v.string(),
  }),
  v.object({
    kind: v.literal("cancel"),
    rfsId: v.id("rfs"),
  }),
  v.object({
    kind: v.literal("claim"),
    rfsId: v.id("rfs"),
    requiresSignIn: v.boolean(),
  }),
  v.object({
    kind: v.literal("unclaim"),
    rfsId: v.id("rfs"),
  }),
  v.object({
    kind: v.literal("submit"),
    rfsId: v.id("rfs"),
  }),
  v.object({
    kind: v.literal("review"),
    rfsId: v.id("rfs"),
    reviewEndsAt: v.optional(v.number()),
  }),
  v.object({
    kind: v.literal("finalize"),
    rfsId: v.id("rfs"),
  }),
  v.object({
    kind: v.literal("purchase"),
    skillId: v.id("skills"),
    purchasePriceBaseUnits: v.int64(),
    currencyAddress: v.string(),
  }),
  v.object({ kind: v.literal("read"), skillId: v.id("skills") }),
);

const detailValidator = v.object({
  rfs: rfsDocValidator,
  skill: v.optional(skillMetadataValidator),
  hasAccess: v.boolean(),
  availableActions: v.array(availableActionValidator),
});

const hasSkillAccess = async (
  ctx: QueryCtx,
  skill: Doc<"skills"> | undefined,
  viewerUserId: string | undefined,
) => {
  if (!skill || !viewerUserId || skill.status === "rejected") {
    return false;
  }
  if (skill.authorUserId === viewerUserId) {
    return true;
  }
  if (skill.status !== "published") {
    return false;
  }
  const grant = await ctx.db
    .query("accessGrants")
    .withIndex("by_user_skill", (query) =>
      query.eq("userId", viewerUserId).eq("skillId", skill._id),
    )
    .unique();
  return Boolean(grant);
};

const buildDetail = async (
  ctx: QueryCtx,
  rfs: Doc<"rfs">,
  skill: Doc<"skills"> | undefined,
) => {
  const viewer = await authComponent.safeGetAuthUser(ctx);
  const viewerUserId = viewer?._id;
  const now = Date.now();
  const visibleSkill =
    skill && skill.status !== "rejected" ? skill : undefined;
  const hasAccess = await hasSkillAccess(ctx, visibleSkill, viewerUserId);

  const availableActions: Array<
    | {
        kind: "fund";
        rfsId: Doc<"rfs">["_id"];
        minimumContributionBaseUnits: bigint;
        currencyAddress: string;
      }
    | { kind: "cancel"; rfsId: Doc<"rfs">["_id"] }
    | { kind: "claim"; rfsId: Doc<"rfs">["_id"]; requiresSignIn: boolean }
    | { kind: "unclaim"; rfsId: Doc<"rfs">["_id"] }
    | { kind: "submit"; rfsId: Doc<"rfs">["_id"] }
    | { kind: "review"; rfsId: Doc<"rfs">["_id"]; reviewEndsAt?: number }
    | { kind: "finalize"; rfsId: Doc<"rfs">["_id"] }
    | {
        kind: "purchase";
        skillId: Doc<"skills">["_id"];
        purchasePriceBaseUnits: bigint;
        currencyAddress: string;
      }
    | { kind: "read"; skillId: Doc<"skills">["_id"] }
  > = [];

  if (canFundRfs(rfs.status)) {
    availableActions.push({
      kind: "fund",
      rfsId: rfs._id,
      minimumContributionBaseUnits: rfs.minimumContributionBaseUnits,
      currencyAddress: rfs.fundingTokenAddress,
    });
  }
  if (canCancelRfs(rfs, viewerUserId)) {
    availableActions.push({ kind: "cancel", rfsId: rfs._id });
  }
  if (canClaimRfs(rfs, now)) {
    availableActions.push({
      kind: "claim",
      rfsId: rfs._id,
      requiresSignIn: !viewer,
    });
  }
  if (canUnclaimRfs(rfs, viewerUserId, now)) {
    availableActions.push({ kind: "unclaim", rfsId: rfs._id });
  }
  if (canSubmitRfs(rfs, viewerUserId, now)) {
    availableActions.push({ kind: "submit", rfsId: rfs._id });
  }
  if (canReviewRfs(rfs, viewerUserId)) {
    availableActions.push({
      kind: "review",
      rfsId: rfs._id,
      ...(rfs.reviewEndsAt !== undefined ? { reviewEndsAt: rfs.reviewEndsAt } : {}),
    });
  }
  if (canFinalizeReview(rfs, now)) {
    availableActions.push({ kind: "finalize", rfsId: rfs._id });
  }

  if (visibleSkill && visibleSkill.status === "published") {
    if (hasAccess) {
      availableActions.push({ kind: "read", skillId: visibleSkill._id });
    } else {
      availableActions.push({
        kind: "purchase",
        skillId: visibleSkill._id,
        purchasePriceBaseUnits: visibleSkill.purchasePriceBaseUnits,
        currencyAddress: rfs.fundingTokenAddress,
      });
    }
  }

  return {
    rfs,
    skill: visibleSkill ? toSkillMetadata(visibleSkill) : undefined,
    hasAccess,
    availableActions,
  };
};

export const getBySkill = query({
  args: { skillId: v.string() },
  returns: detailValidator,
  handler: async (ctx, args) => {
    const skillId = ctx.db.normalizeId("skills", args.skillId);
    const skill = skillId ? await ctx.db.get(skillId) : null;
    if (!skill) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Skill not found." });
    }
    const rfs = await ctx.db.get(skill.rfsId);
    if (!rfs) {
      throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
    }
    return buildDetail(ctx, rfs, skill);
  },
});

export const getByRfs = query({
  args: { rfsId: v.string() },
  returns: detailValidator,
  handler: async (ctx, args) => {
    const rfsId = ctx.db.normalizeId("rfs", args.rfsId);
    const rfs = rfsId ? await ctx.db.get(rfsId) : null;
    if (!rfs) {
      throw new ConvexError({ code: "NOT_FOUND", message: "RFS not found." });
    }
    const skill = await ctx.db
      .query("skills")
      .withIndex("by_rfs", (query) => query.eq("rfsId", rfs._id))
      .order("desc")
      .first();
    return buildDetail(ctx, rfs, skill ?? undefined);
  },
});
