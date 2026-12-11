import { ConvexError, type Infer, v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { query } from "./_generated/server";
import { normalizeTags } from "../shared/domain/strings";
import { rfsStatusValidator } from "./lib/validators";

const MAX_PAGE_SIZE = 50;
const DEFAULT_PAGE_SIZE = 24;
const MAX_SCAN_PER_KIND = 500;

export const MARKETPLACE_SORTS = [
  "recent",
  "bounty",
  "nearly_funded",
  "popular",
] as const;
export type MarketplaceSort = (typeof MARKETPLACE_SORTS)[number];

export const marketplaceSortValidator = v.union(
  v.literal("recent"),
  v.literal("bounty"),
  v.literal("nearly_funded"),
  v.literal("popular"),
);

export const marketplaceRequestValidator = v.object({
  kind: v.literal("request"),
  itemId: v.string(),
  rfsId: v.id("rfs"),
  detailHref: v.string(),
  status: v.union(v.literal("open"), v.literal("funded"), v.literal("in_review")),
  authorUserId: v.string(),
  authorLabel: v.string(),
  title: v.string(),
  description: v.string(),
  scope: v.string(),
  tags: v.array(v.string()),
  createdAt: v.number(),
  fundingTokenAddress: v.string(),
  fundingThresholdBaseUnits: v.int64(),
  minimumContributionBaseUnits: v.int64(),
  currentAmountBaseUnits: v.int64(),
  backerCount: v.number(),
  claimExpiresAt: v.optional(v.number()),
  reviewEndsAt: v.optional(v.number()),
});

export const marketplaceSkillValidator = v.object({
  kind: v.literal("skill"),
  itemId: v.string(),
  rfsId: v.id("rfs"),
  skillId: v.id("skills"),
  detailHref: v.string(),
  status: v.literal("published"),
  authorUserId: v.string(),
  authorLabel: v.string(),
  title: v.string(),
  description: v.string(),
  scope: v.string(),
  summary: v.string(),
  tags: v.array(v.string()),
  createdAt: v.number(),
  currencyAddress: v.string(),
  purchasePriceBaseUnits: v.int64(),
  purchaseCount: v.number(),
});

export const marketplaceItemValidator = v.union(
  marketplaceRequestValidator,
  marketplaceSkillValidator,
);

export type MarketplaceItem = Infer<typeof marketplaceItemValidator>;

const authorLabel = (userId: string) =>
  userId.length > 12 ? `${userId.slice(0, 10)}…` : userId;

const tokenizeQuery = (rawQuery: string) =>
  rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

const scoreSearch = (
  item: MarketplaceItem,
  tokens: string[],
  normalizedQuery: string,
): number => {
  if (tokens.length === 0) {
    return 0;
  }

  const title = item.title.toLowerCase();
  const normalizedTags = item.tags.map((tag) => tag.toLowerCase());
  const tags = normalizedTags.join(" ");
  const summary = item.kind === "skill" ? item.summary.toLowerCase() : "";
  const description = item.description.toLowerCase();
  const scope = item.scope.toLowerCase();

  let totalScore = normalizedQuery && title === normalizedQuery ? 10 : 0;
  for (const token of tokens) {
    let tokenScore = 0;
    if (title.includes(token)) {
      tokenScore += 5;
      if (title.startsWith(token)) {
        tokenScore += 3;
      }
    }
    if (tags.includes(token)) {
      tokenScore += 4;
      if (normalizedTags.includes(token)) {
        tokenScore += 2;
      }
    }
    if (summary.includes(token)) tokenScore += 3;
    if (description.includes(token)) tokenScore += 2;
    if (scope.includes(token)) tokenScore += 1;
    if (tokenScore === 0) {
      return -1;
    }
    totalScore += tokenScore;
  }
  return totalScore;
};

const parsePagination = (cursor: string | undefined, requestedLimit?: number) => {
  const limit = requestedLimit ?? DEFAULT_PAGE_SIZE;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw new ConvexError({
      code: "INVALID_PAGINATION",
      message: `limit must be an integer from 1 to ${MAX_PAGE_SIZE}.`,
    });
  }
  if (cursor === undefined) {
    return { limit, offset: 0, anchorItemId: null };
  }
  if (cursor.length > 128) {
    throw new ConvexError({
      code: "INVALID_CURSOR",
      message: "Pagination cursor is invalid.",
    });
  }
  if (cursor.startsWith("item:")) {
    const anchorItemId = cursor.slice("item:".length);
    if (!anchorItemId || /\s/.test(anchorItemId)) {
      throw new ConvexError({
        code: "INVALID_CURSOR",
        message: "Pagination cursor is invalid.",
      });
    }
    return { limit, offset: 0, anchorItemId };
  }
  if (!/^\d+$/.test(cursor)) {
    throw new ConvexError({
      code: "INVALID_CURSOR",
      message: "Pagination cursor is invalid.",
    });
  }
  const offset = Number(cursor);
  if (!Number.isSafeInteger(offset)) {
    throw new ConvexError({
      code: "INVALID_CURSOR",
      message: "Pagination cursor is invalid.",
    });
  }
  return { limit, offset, anchorItemId: null };
};

const itemBountyValue = (item: MarketplaceItem): bigint =>
  item.kind === "request"
    ? item.fundingThresholdBaseUnits
    : item.purchasePriceBaseUnits;

const itemFundingRatioBps = (item: MarketplaceItem): number => {
  if (item.kind !== "request") {
    return -2;
  }
  if (item.status !== "open" || item.fundingThresholdBaseUnits <= BigInt(0)) {
    return -1;
  }
  const bps =
    (item.currentAmountBaseUnits * BigInt(10_000)) / item.fundingThresholdBaseUnits;
  return Number(bps > BigInt(10_000) ? BigInt(10_000) : bps);
};

const itemPopularity = (item: MarketplaceItem): number =>
  item.kind === "request" ? item.backerCount : item.purchaseCount;

const compareItems = (
  left: MarketplaceItem,
  right: MarketplaceItem,
  leftScore: number,
  rightScore: number,
  sort: MarketplaceSort,
) => {
  if (leftScore !== rightScore) {
    return rightScore - leftScore;
  }

  switch (sort) {
    case "bounty": {
      const diff = itemBountyValue(right) - itemBountyValue(left);
      if (diff !== BigInt(0)) {
        return diff > BigInt(0) ? 1 : -1;
      }
      break;
    }
    case "nearly_funded": {
      const ratioDiff = itemFundingRatioBps(right) - itemFundingRatioBps(left);
      if (ratioDiff !== 0) {
        return ratioDiff;
      }
      if (left.kind === "request" && right.kind === "request") {
        const amountDiff =
          right.currentAmountBaseUnits - left.currentAmountBaseUnits;
        if (amountDiff !== BigInt(0)) {
          return amountDiff > BigInt(0) ? 1 : -1;
        }
      }
      break;
    }
    case "popular": {
      const popDiff = itemPopularity(right) - itemPopularity(left);
      if (popDiff !== 0) {
        return popDiff;
      }
      break;
    }
    case "recent":
      break;
  }

  return right.createdAt - left.createdAt || left.itemId.localeCompare(right.itemId);
};

export const list = query({
  args: {
    status: v.optional(rfsStatusValidator),
    q: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    authorId: v.optional(v.string()),
    kind: v.optional(v.union(v.literal("request"), v.literal("skill"))),
    sort: v.optional(marketplaceSortValidator),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  returns: v.object({
    items: v.array(marketplaceItemValidator),
    nextCursor: v.union(v.string(), v.null()),
    isDone: v.boolean(),
  }),
  handler: async (ctx, args) => {
    if (args.status === "cancelled") {
      throw new ConvexError({
        code: "INVALID_STATUS",
        message: "Cancelled requests are excluded from the public catalog.",
      });
    }

    const { limit, offset, anchorItemId } = parsePagination(
      args.cursor,
      args.limit,
    );
    const sort: MarketplaceSort = args.sort ?? "recent";
    const normalizedQuery = (args.q ?? "").trim().toLowerCase();
    const queryTokens = tokenizeQuery(args.q ?? "");
    const requiredTags = normalizeTags(args.tags ?? []);
    const includeRequests =
      args.kind !== "skill" && args.status !== "published";
    const includeSkills =
      args.kind !== "request" &&
      (args.status === undefined || args.status === "published");

    const requestStatuses = args.status
      ? args.status === "published"
        ? []
        : [args.status]
      : (["open", "funded", "in_review"] as const);
    const allowedRequestStatuses = new Set<string>(requestStatuses);
    const requestPages = !includeRequests
      ? []
      : args.authorId
        ? [
            await ctx.db
              .query("rfs")
              .withIndex("by_author", (query) =>
                query.eq("authorUserId", args.authorId!),
              )
              .order("desc")
              .take(MAX_SCAN_PER_KIND),
          ]
        : await Promise.all(
            requestStatuses.map((status) =>
              ctx.db
                .query("rfs")
                .withIndex("by_status", (query) => query.eq("status", status))
                .order("desc")
                .take(MAX_SCAN_PER_KIND),
            ),
          );
    const rawRequests = requestPages
      .flat()
      .filter(
        (rfs) =>
          rfs.status !== "published" &&
          rfs.status !== "cancelled" &&
          allowedRequestStatuses.has(rfs.status),
      );
    const missingBackerRequests = rawRequests.filter(
      (rfs) => rfs.backerCount === undefined,
    );
    const missingBackerCounts = await Promise.all(
      missingBackerRequests.map(async (rfs) => {
        const rows = await ctx.db
          .query("contributions")
          .withIndex("by_rfs", (query) => query.eq("rfsId", rfs._id))
          .collect();
        return rows.filter((row) => row.status === "accepted").length;
      }),
    );
    const backerCountByRfsId = new Map<Doc<"rfs">["_id"], number>(
      missingBackerRequests.map((rfs, index) => [
        rfs._id,
        missingBackerCounts[index] ?? 0,
      ]),
    );
    const requests: MarketplaceItem[] = rawRequests.map((rfs) => ({
      kind: "request" as const,
      itemId: rfs._id,
      rfsId: rfs._id,
      detailHref: `/browse/${rfs._id}`,
      status: rfs.status as "open" | "funded" | "in_review",
      authorUserId: rfs.authorUserId,
      authorLabel: authorLabel(rfs.authorUserId),
      title: rfs.title,
      description: rfs.description,
      scope: rfs.scope,
      tags: rfs.tags,
      createdAt: rfs._creationTime,
      fundingTokenAddress: rfs.fundingTokenAddress,
      fundingThresholdBaseUnits: rfs.fundingThresholdBaseUnits,
      minimumContributionBaseUnits: rfs.minimumContributionBaseUnits,
      currentAmountBaseUnits: rfs.currentAmountBaseUnits,
      backerCount: rfs.backerCount ?? backerCountByRfsId.get(rfs._id) ?? 0,
      ...(rfs.claimExpiresAt !== undefined
        ? { claimExpiresAt: rfs.claimExpiresAt }
        : {}),
      ...(rfs.reviewEndsAt !== undefined
        ? { reviewEndsAt: rfs.reviewEndsAt }
        : {}),
    }));

    const publishedSkills = !includeSkills
      ? []
      : args.authorId
        ? await ctx.db
            .query("skills")
            .withIndex("by_author_status", (query) =>
              query.eq("authorUserId", args.authorId!).eq("status", "published"),
            )
            .order("desc")
            .take(MAX_SCAN_PER_KIND)
        : await ctx.db
            .query("skills")
            .withIndex("by_status", (query) => query.eq("status", "published"))
            .order("desc")
            .take(MAX_SCAN_PER_KIND);
    const uniqueSkillRfsIds = Array.from(
      new Set(publishedSkills.map((skill) => skill.rfsId)),
    );
    const missingPurchaseSkills = publishedSkills.filter(
      (skill) => skill.purchaseCount === undefined,
    );
    const [skillRfsDocs, missingPurchaseCounts] = await Promise.all([
      Promise.all(uniqueSkillRfsIds.map((rfsId) => ctx.db.get(rfsId))),
      Promise.all(
        missingPurchaseSkills.map(async (skill) => {
          const rows = await ctx.db
            .query("purchases")
            .withIndex("by_skill", (query) => query.eq("skillId", skill._id))
            .collect();
          return rows.length;
        }),
      ),
    ]);
    const purchaseCountBySkillId = new Map<Doc<"skills">["_id"], number>(
      missingPurchaseSkills.map((skill, index) => [
        skill._id,
        missingPurchaseCounts[index] ?? 0,
      ]),
    );
    const skillRfsById = new Map(
      uniqueSkillRfsIds.map((rfsId, index) => [rfsId, skillRfsDocs[index]]),
    );
    const skills = publishedSkills.flatMap((skill): MarketplaceItem[] => {
      const rfs = skillRfsById.get(skill.rfsId);
      if (!rfs) {
        return [];
      }
      return [
        {
          kind: "skill",
          itemId: skill._id,
          rfsId: rfs._id,
          skillId: skill._id,
          detailHref: `/browse/${rfs._id}`,
          status: "published",
          authorUserId: skill.authorUserId,
          authorLabel: authorLabel(skill.authorUserId),
          title: rfs.title,
          description: rfs.description,
          scope: rfs.scope,
          summary: skill.summary,
          tags: skill.tags,
          createdAt: skill._creationTime,
          currencyAddress: rfs.fundingTokenAddress,
          purchasePriceBaseUnits: skill.purchasePriceBaseUnits,
          purchaseCount:
            skill.purchaseCount ?? purchaseCountBySkillId.get(skill._id) ?? 0,
        },
      ];
    });

    const scored = [...requests, ...skills]
      .flatMap((item) => {
        if (args.authorId && item.authorUserId !== args.authorId) {
          return [];
        }
        if (
          requiredTags.length > 0 &&
          !requiredTags.every((tag) => item.tags.includes(tag))
        ) {
          return [];
        }
        const score = scoreSearch(item, queryTokens, normalizedQuery);
        if (score < 0) {
          return [];
        }
        return [{ item, score }];
      })
      .sort((left, right) =>
        compareItems(left.item, right.item, left.score, right.score, sort),
      )
      .map((entry) => entry.item);

    let startIndex = offset;
    if (anchorItemId !== null) {
      const anchorIndex = scored.findIndex(
        (item) => item.itemId === anchorItemId,
      );
      if (anchorIndex < 0) {
        throw new ConvexError({
          code: "INVALID_CURSOR",
          message:
            "Pagination cursor no longer identifies a marketplace item.",
        });
      }
      startIndex = anchorIndex + 1;
    }

    const items = scored.slice(startIndex, startIndex + limit);
    const isDone = startIndex + items.length >= scored.length;
    return {
      items,
      nextCursor:
        isDone || items.length === 0
          ? null
          : `item:${items[items.length - 1]!.itemId}`,
      isDone,
    };
  },
});
