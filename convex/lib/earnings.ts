import { ConvexError } from "convex/values";

import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { splitPlatformFee } from "../../shared/domain/money";
import type { EarningSourceKind, PaymentProtocol } from "../../shared/domain/status";

type EarningInput = {
  sourceKey: string;
  rfsId: Id<"rfs">;
  researcherUserId: string;
  sourceKind: EarningSourceKind;
  purchaseId?: Id<"purchases">;
  grossAmountBaseUnits: bigint;
  currencyAddress: string;
  network?: string;
  paymentProtocol?: PaymentProtocol;
};

type EarningTotals = {
  network: string;
  currencyAddress: string;
  paymentProtocol?: PaymentProtocol;
  grossAmountBaseUnits: bigint;
  platformFeeBaseUnits: bigint;
  netAmountBaseUnits: bigint;
  entryCount: number;
};

const earningAssetKey = (row: {
  network?: string;
  currencyAddress: string;
  paymentProtocol?: PaymentProtocol;
}) =>
  JSON.stringify([
    row.network?.trim().toLowerCase() || "eip155:42431",
    row.currencyAddress.trim().toLowerCase(),
    row.paymentProtocol ?? "",
  ]);

const aggregateRows = (
  rows: ReadonlyArray<{
    network?: string;
    currencyAddress: string;
    paymentProtocol?: PaymentProtocol;
    grossAmountBaseUnits: bigint;
    platformFeeBaseUnits: bigint;
    netAmountBaseUnits: bigint;
  }>,
) => {
  const aggregated = new Map<string, EarningTotals>();
  for (const row of rows) {
    const assetKey = earningAssetKey(row);
    const network = row.network?.trim().toLowerCase() || "eip155:42431";
    const currencyAddress = row.currencyAddress.trim().toLowerCase();
    const existing = aggregated.get(assetKey);
    if (existing) {
      existing.grossAmountBaseUnits += row.grossAmountBaseUnits;
      existing.platformFeeBaseUnits += row.platformFeeBaseUnits;
      existing.netAmountBaseUnits += row.netAmountBaseUnits;
      existing.entryCount += 1;
    } else {
      aggregated.set(assetKey, {
        network,
        currencyAddress,
        ...(row.paymentProtocol ? { paymentProtocol: row.paymentProtocol } : {}),
        grossAmountBaseUnits: row.grossAmountBaseUnits,
        platformFeeBaseUnits: row.platformFeeBaseUnits,
        netAmountBaseUnits: row.netAmountBaseUnits,
        entryCount: 1,
      });
    }
  }
  return aggregated;
};

const addSummaryAmount = async (
  ctx: MutationCtx,
  researcherUserId: string,
  row: EarningTotals,
) => {
  const assetKey = earningAssetKey(row);
  const current = await ctx.db
    .query("earningSummaries")
    .withIndex("by_researcher_asset", (query) =>
      query
        .eq("researcherUserId", researcherUserId)
        .eq("assetKey", assetKey),
    )
    .unique();
  if (current) {
    await ctx.db.patch(current._id, {
      grossAmountBaseUnits:
        current.grossAmountBaseUnits + row.grossAmountBaseUnits,
      platformFeeBaseUnits:
        current.platformFeeBaseUnits + row.platformFeeBaseUnits,
      netAmountBaseUnits: current.netAmountBaseUnits + row.netAmountBaseUnits,
      entryCount: current.entryCount + row.entryCount,
    });
    return;
  }
  await ctx.db.insert("earningSummaries", {
    researcherUserId,
    assetKey,
    ...row,
  });
};

export const recordEarning = async (ctx: MutationCtx, input: EarningInput) => {
  const currencyAddress = input.currencyAddress.trim().toLowerCase();
  const network = input.network?.trim().toLowerCase() || undefined;
  const { platformFeeBaseUnits, netAmountBaseUnits } = splitPlatformFee(
    input.grossAmountBaseUnits,
  );
  const existing = await ctx.db
    .query("earningEntries")
    .withIndex("by_source_key", (query) =>
      query.eq("sourceKey", input.sourceKey),
    )
    .unique();

  if (existing) {
    if (
      existing.rfsId !== input.rfsId ||
      existing.researcherUserId !== input.researcherUserId ||
      existing.sourceKind !== input.sourceKind ||
      existing.purchaseId !== input.purchaseId ||
      existing.grossAmountBaseUnits !== input.grossAmountBaseUnits ||
      existing.platformFeeBaseUnits !== platformFeeBaseUnits ||
      existing.netAmountBaseUnits !== netAmountBaseUnits ||
      existing.currencyAddress !== currencyAddress ||
      (network !== undefined && existing.network !== network) ||
      (input.paymentProtocol !== undefined &&
        existing.paymentProtocol !== input.paymentProtocol)
    ) {
      throw new ConvexError({
        code: "IDEMPOTENCY_CONFLICT",
        message: "The earning source was already recorded with different facts.",
      });
    }
    return existing._id;
  }

  if (input.grossAmountBaseUnits < BigInt(0)) {
    throw new ConvexError({
      code: "INVALID_AMOUNT",
      message: "Earning amounts cannot be negative.",
    });
  }

  const summaryState = await ctx.db
    .query("earningSummaryStates")
    .withIndex("by_researcher", (query) =>
      query.eq("researcherUserId", input.researcherUserId),
    )
    .unique();
  if (!summaryState) {
    const legacyRows = await ctx.db
      .query("earningEntries")
      .withIndex("by_researcher_currency", (query) =>
        query.eq("researcherUserId", input.researcherUserId),
      )
      .collect();
    for (const [assetKey, totals] of aggregateRows(legacyRows)) {
      await ctx.db.insert("earningSummaries", {
        researcherUserId: input.researcherUserId,
        assetKey,
        ...totals,
      });
    }
    await ctx.db.insert("earningSummaryStates", {
      researcherUserId: input.researcherUserId,
    });
  }

  await addSummaryAmount(ctx, input.researcherUserId, {
    network: network ?? "eip155:42431",
    currencyAddress,
    ...(input.paymentProtocol ? { paymentProtocol: input.paymentProtocol } : {}),
    grossAmountBaseUnits: input.grossAmountBaseUnits,
    platformFeeBaseUnits,
    netAmountBaseUnits,
    entryCount: 1,
  });

  return ctx.db.insert("earningEntries", {
    sourceKey: input.sourceKey,
    rfsId: input.rfsId,
    researcherUserId: input.researcherUserId,
    sourceKind: input.sourceKind,
    ...(input.purchaseId ? { purchaseId: input.purchaseId } : {}),
    grossAmountBaseUnits: input.grossAmountBaseUnits,
    platformFeeBaseUnits,
    netAmountBaseUnits,
    currencyAddress,
    ...(network ? { network } : {}),
    ...(input.paymentProtocol ? { paymentProtocol: input.paymentProtocol } : {}),
  });
};
