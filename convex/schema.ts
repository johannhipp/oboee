import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import {
  contributionFields,
  earningEntryFields,
  paymentEventFields,
  paymentProtocolValidator,
  purchaseFields,
  refundObligationFields,
  reviewDecisionFields,
  rfsFields,
  skillFields,
} from "./lib/validators";

export default defineSchema({
  rfs: defineTable(rfsFields)
    .index("by_status", ["status"])
    .index("by_author", ["authorUserId"])
    .index("by_claimant", ["claimantUserId"]),

  contributions: defineTable(contributionFields)
    .index("by_rfs", ["rfsId"])
    .index("by_backer", ["backerUserId"])
    .index("by_challengeId", ["challengeId"]),

  skills: defineTable(skillFields)
    .index("by_rfs", ["rfsId"])
    .index("by_status", ["status"])
    .index("by_author_status", ["authorUserId", "status"]),

  purchases: defineTable(purchaseFields)
    .index("by_skill", ["skillId"])
    .index("by_buyer", ["buyerUserId"])
    .index("by_challengeId", ["challengeId"]),

  accessGrants: defineTable({
    userId: v.string(),
    skillId: v.id("skills"),
    source: v.union(
      v.literal("backer_unlock"),
      v.literal("purchase"),
    ),
  })
    .index("by_user_skill", ["userId", "skillId"])
    .index("by_skill", ["skillId"]),

  payoutWallets: defineTable({
    userId: v.string(),
    walletAddress: v.string(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  earningEntries: defineTable(earningEntryFields)
    .index("by_source_key", ["sourceKey"])
    .index("by_researcher_currency", ["researcherUserId", "currencyAddress"])
    .index("by_rfs", ["rfsId"]),

  earningSummaryStates: defineTable({ researcherUserId: v.string() }).index(
    "by_researcher",
    ["researcherUserId"],
  ),

  earningSummaries: defineTable({
    researcherUserId: v.string(),
    assetKey: v.string(),
    network: v.string(),
    currencyAddress: v.string(),
    paymentProtocol: v.optional(paymentProtocolValidator),
    grossAmountBaseUnits: v.int64(),
    platformFeeBaseUnits: v.int64(),
    netAmountBaseUnits: v.int64(),
    entryCount: v.number(),
  }).index("by_researcher_asset", ["researcherUserId", "assetKey"]),

  paymentEvents: defineTable(paymentEventFields)
    .index("by_challengeId", ["challengeId"])
    .index("by_receiptReference", ["receiptReference"])
    .index("by_receiptReferenceNormalized", ["receiptReferenceNormalized"])
    .index("by_type_resource", ["type", "resourceId"]),

  paymentCommandNonces: defineTable({
    nonce: v.string(),
    expiresAt: v.number(),
  })
    .index("by_nonce", ["nonce"])
    .index("by_expiresAt", ["expiresAt"]),

  reviewDecisions: defineTable(reviewDecisionFields)
    .index("by_rfs", ["rfsId"])
    .index("by_skill", ["skillId"])
    .index("by_skill_reviewer", ["skillId", "reviewerUserId"])
    .index("by_rfs_reviewer", ["rfsId", "reviewerUserId"]),

  refundObligations: defineTable(refundObligationFields)
    .index("by_challengeId", ["challengeId"])
    .index("by_status", ["status"]),
});
