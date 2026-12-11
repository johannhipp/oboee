import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { skillStatusValidator } from "./validators";

export const skillMetadataValidator = v.object({
  _id: v.id("skills"),
  _creationTime: v.number(),
  rfsId: v.id("rfs"),
  authorUserId: v.string(),
  summary: v.string(),
  contentSha256: v.optional(v.string()),
  tags: v.array(v.string()),
  purchasePriceBaseUnits: v.int64(),
  purchaseCount: v.optional(v.number()),
  submittedAt: v.optional(v.number()),
  publishedAt: v.optional(v.number()),
  status: skillStatusValidator,
});

export const toSkillMetadata = (skill: Doc<"skills">) => ({
  _id: skill._id,
  _creationTime: skill._creationTime,
  rfsId: skill.rfsId,
  authorUserId: skill.authorUserId,
  summary: skill.summary,
  ...(skill.contentSha256 ? { contentSha256: skill.contentSha256 } : {}),
  tags: skill.tags,
  purchasePriceBaseUnits: skill.purchasePriceBaseUnits,
  ...(skill.purchaseCount !== undefined ? { purchaseCount: skill.purchaseCount } : {}),
  ...(skill.submittedAt !== undefined ? { submittedAt: skill.submittedAt } : {}),
  ...(skill.publishedAt !== undefined ? { publishedAt: skill.publishedAt } : {}),
  status: skill.status,
});
