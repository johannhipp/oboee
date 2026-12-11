import { v } from "convex/values";

import { mutation, query } from "./_generated/server";
import {
  BASE_SEPOLIA_CAIP2,
  BASE_SEPOLIA_USDC,
  TEMPO_MODERATO_CAIP2,
  TEMPO_MODERATO_PATH_USD,
} from "../shared/domain/networks";
import { authComponent } from "./auth";
import { requireAuthedUser } from "./lib/auth";
import { paymentProtocolValidator, rfsStatusValidator } from "./lib/validators";
import { savePayoutWalletPreference } from "./lib/wallet";

export const sumUnsettledTestnetEarningsBaseUnits = (
  rows: ReadonlyArray<{
    netAmountBaseUnits: bigint;
    currencyAddress?: string;
    network?: string;
  }>,
) =>
  rows.reduce((sum, row) => {
    const network = row.network?.trim().toLowerCase();
    const currency = row.currencyAddress?.trim().toLowerCase();
    const isTempoModeratoTestnet =
      (network === undefined || network === TEMPO_MODERATO_CAIP2) &&
      (currency === undefined || currency === TEMPO_MODERATO_PATH_USD);
    const isBaseSepoliaTestnet =
      network === BASE_SEPOLIA_CAIP2 &&
      (currency === undefined || currency === BASE_SEPOLIA_USDC);
    return isTempoModeratoTestnet || isBaseSepoliaTestnet
      ? sum + row.netAmountBaseUnits
      : sum;
  }, BigInt(0));

export const aggregateEarningsByAsset = (
  rows: ReadonlyArray<{
    currencyAddress: string;
    network?: string;
    paymentProtocol?: "mpp" | "x402";
    grossAmountBaseUnits: bigint;
    platformFeeBaseUnits: bigint;
    netAmountBaseUnits: bigint;
    entryCount?: number;
  }>,
) => {
  const groups = new Map<
    string,
    {
      network: string;
      currencyAddress: string;
      paymentProtocol?: "mpp" | "x402";
      grossAmountBaseUnits: bigint;
      platformFeeBaseUnits: bigint;
      netAmountBaseUnits: bigint;
      entryCount: number;
    }
  >();

  for (const row of rows) {
    const network = row.network?.trim().toLowerCase() || TEMPO_MODERATO_CAIP2;
    const currencyAddress = row.currencyAddress.trim().toLowerCase();
    const key = `${network}|${currencyAddress}|${row.paymentProtocol ?? ""}`;
    const count = row.entryCount ?? 1;
    const existing = groups.get(key);
    if (existing) {
      existing.grossAmountBaseUnits += row.grossAmountBaseUnits;
      existing.platformFeeBaseUnits += row.platformFeeBaseUnits;
      existing.netAmountBaseUnits += row.netAmountBaseUnits;
      existing.entryCount += count;
    } else {
      groups.set(key, {
        network,
        currencyAddress,
        ...(row.paymentProtocol ? { paymentProtocol: row.paymentProtocol } : {}),
        grossAmountBaseUnits: row.grossAmountBaseUnits,
        platformFeeBaseUnits: row.platformFeeBaseUnits,
        netAmountBaseUnits: row.netAmountBaseUnits,
        entryCount: count,
      });
    }
  }

  return Array.from(groups.values());
};

export const updateWallet = mutation({
  args: {
    walletAddress: v.string(),
  },
  returns: v.object({
    userId: v.string(),
    walletAddress: v.string(),
  }),
  handler: async (ctx, args) => {
    const user = await requireAuthedUser(ctx);
    const walletAddress = await savePayoutWalletPreference(
      ctx,
      user._id,
      args.walletAddress,
    );
    return {
      userId: user._id,
      walletAddress,
    };
  },
});

export const getDashboard = query({
  args: {},
  returns: v.object({
    user: v.object({
      id: v.string(),
      name: v.string(),
      walletAddress: v.union(v.string(), v.null()),
    }),
    requests: v.array(
      v.object({
        kind: v.literal("request"),
        itemId: v.id("rfs"),
        detailHref: v.string(),
        title: v.string(),
        status: rfsStatusValidator,
        fundingThresholdBaseUnits: v.int64(),
        currentAmountBaseUnits: v.int64(),
        authorUserId: v.string(),
        authorLabel: v.string(),
        createdAt: v.number(),
      }),
    ),
    contributions: v.array(
      v.object({
        id: v.id("contributions"),
        rfsId: v.id("rfs"),
        rfsTitle: v.string(),
        amountBaseUnits: v.int64(),
      }),
    ),
    purchases: v.array(
      v.object({
        id: v.id("purchases"),
        skillId: v.id("skills"),
        skillTitle: v.string(),
        amountBaseUnits: v.int64(),
      }),
    ),
    unsettledTestnetEarningsBaseUnits: v.int64(),
    unsettledEarningsByAsset: v.array(
      v.object({
        network: v.string(),
        currencyAddress: v.string(),
        paymentProtocol: v.optional(paymentProtocolValidator),
        grossAmountBaseUnits: v.int64(),
        platformFeeBaseUnits: v.int64(),
        netAmountBaseUnits: v.int64(),
        entryCount: v.number(),
      }),
    ),
  }),
  handler: async (ctx) => {
    const user = await requireAuthedUser(ctx);
    const [requests, contributions, purchases, payoutWallet, earningSummaryState] =
      await Promise.all([
        ctx.db
          .query("rfs")
          .withIndex("by_author", (q) => q.eq("authorUserId", user._id))
          .order("desc")
          .take(50),
        ctx.db
          .query("contributions")
          .withIndex("by_backer", (q) => q.eq("backerUserId", user._id))
          .order("desc")
          .take(50),
        ctx.db
          .query("purchases")
          .withIndex("by_buyer", (q) => q.eq("buyerUserId", user._id))
          .order("desc")
          .take(50),
        ctx.db
          .query("payoutWallets")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .unique(),
        ctx.db
          .query("earningSummaryStates")
          .withIndex("by_researcher", (q) =>
            q.eq("researcherUserId", user._id),
          )
          .unique(),
      ]);
    const earningRows = earningSummaryState
      ? await ctx.db
          .query("earningSummaries")
          .withIndex("by_researcher_asset", (q) =>
            q.eq("researcherUserId", user._id),
          )
          .collect()
      : await ctx.db
          .query("earningEntries")
          .withIndex("by_researcher_currency", (q) =>
            q.eq("researcherUserId", user._id),
          )
          .collect();
    const unsettledTestnetEarningsBaseUnits =
      sumUnsettledTestnetEarningsBaseUnits(earningRows);
    const unsettledEarningsByAsset = aggregateEarningsByAsset(earningRows);

    const uniqueContributionRfsIds = Array.from(
      new Set(contributions.map((contribution) => contribution.rfsId)),
    );
    const uniquePurchaseSkillIds = Array.from(
      new Set(purchases.map((purchase) => purchase.skillId)),
    );

    const [contributionRfsDocs, purchaseSkillDocs] = await Promise.all([
      Promise.all(uniqueContributionRfsIds.map((id) => ctx.db.get(id))),
      Promise.all(uniquePurchaseSkillIds.map((id) => ctx.db.get(id))),
    ]);

    const rfsById = new Map(
      uniqueContributionRfsIds.map((id, index) => [id, contributionRfsDocs[index]]),
    );
    const skillById = new Map(
      uniquePurchaseSkillIds.map((id, index) => [id, purchaseSkillDocs[index]]),
    );

    const missingPurchaseRfsIds = Array.from(
      new Set(
        purchaseSkillDocs
          .map((skill) => skill?.rfsId)
          .filter(
            (rfsId): rfsId is NonNullable<typeof rfsId> =>
              rfsId !== undefined && !rfsById.has(rfsId),
          ),
      ),
    );
    if (missingPurchaseRfsIds.length > 0) {
      const missingRfsDocs = await Promise.all(
        missingPurchaseRfsIds.map((id) => ctx.db.get(id)),
      );
      for (const [index, id] of missingPurchaseRfsIds.entries()) {
        rfsById.set(id, missingRfsDocs[index]);
      }
    }

    const contributionRows = contributions.map((contribution) => ({
      id: contribution._id,
      rfsId: contribution.rfsId,
      rfsTitle: rfsById.get(contribution.rfsId)?.title ?? "Unknown RFS",
      amountBaseUnits: contribution.amountBaseUnits,
    }));

    const purchaseRows = purchases.map((purchase) => {
      const skill = skillById.get(purchase.skillId) ?? null;
      const rfs = skill ? (rfsById.get(skill.rfsId) ?? null) : null;
      return {
        id: purchase._id,
        skillId: purchase.skillId,
        skillTitle: rfs?.title ?? skill?.summary ?? "Unknown Skill",
        amountBaseUnits: purchase.amountBaseUnits,
      };
    });

    return {
      user: {
        id: user._id,
        name: user.name,
        walletAddress: payoutWallet?.walletAddress ?? null,
      },
      requests: requests.map((rfs) => ({
        kind: "request" as const,
        itemId: rfs._id,
        detailHref: `/browse/${rfs._id}`,
        title: rfs.title,
        status: rfs.status,
        fundingThresholdBaseUnits: rfs.fundingThresholdBaseUnits,
        currentAmountBaseUnits: rfs.currentAmountBaseUnits,
        authorUserId: rfs.authorUserId,
        authorLabel: "you",
        createdAt: rfs._creationTime,
      })),
      contributions: contributionRows,
      purchases: purchaseRows,
      unsettledTestnetEarningsBaseUnits,
      unsettledEarningsByAsset,
    };
  },
});

export const getViewer = query({
  args: {},
  returns: v.union(v.object({ userId: v.string() }), v.null()),
  handler: async (ctx) => {
    const user = await authComponent.safeGetAuthUser(ctx);
    return user ? { userId: user._id } : null;
  },
});
