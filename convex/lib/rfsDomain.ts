import { ConvexError } from "convex/values";

import type { RfsStatus } from "../../shared/domain/status";

export const MIN_CLAIM_LEASE_MS = 60 * 60 * 1000; // 1 hour
export const DEFAULT_CLAIM_LEASE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const MAX_CLAIM_LEASE_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export const DEFAULT_REVIEW_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_REVIEW_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const MIN_SKILL_SUMMARY_LENGTH = 20;
export const MIN_SKILL_CONTENT_LENGTH = 80;
export const MIN_SKILL_NON_EMPTY_LINES = 3;

export const isClaimExpired = (
  rfs: { claimantUserId?: string; claimExpiresAt?: number },
  now = Date.now(),
) =>
  Boolean(
    rfs.claimantUserId &&
      rfs.claimExpiresAt !== undefined &&
      rfs.claimExpiresAt <= now,
  );

export const canFundRfs = (status: RfsStatus) => status === "open";

export const canAcceptPostThresholdFunding = (status: RfsStatus) =>
  status === "open" || status === "funded";

export const canClaimRfs = (
  rfs: { claimantUserId?: string; claimExpiresAt?: number; status: RfsStatus },
  now = Date.now(),
) => rfs.status === "funded" && (!rfs.claimantUserId || isClaimExpired(rfs, now));

export const canUnclaimRfs = (
  rfs: { claimantUserId?: string; claimExpiresAt?: number; status: RfsStatus },
  viewerUserId: string | undefined,
  now = Date.now(),
) =>
  Boolean(
    viewerUserId &&
      rfs.claimantUserId === viewerUserId &&
      rfs.status === "funded" &&
      !isClaimExpired(rfs, now),
  );

export const canCancelRfs = (
  rfs: {
    authorUserId: string;
    status: RfsStatus;
    currentAmountBaseUnits: bigint;
  },
  viewerUserId: string | undefined,
) =>
  Boolean(
    viewerUserId &&
      rfs.authorUserId === viewerUserId &&
      rfs.status === "open" &&
      rfs.currentAmountBaseUnits === BigInt(0),
  );

export const canSubmitRfs = (
  rfs: { claimantUserId?: string; claimExpiresAt?: number; status: RfsStatus },
  viewerUserId: string | undefined,
  now = Date.now(),
) =>
  Boolean(
    viewerUserId &&
      rfs.claimantUserId === viewerUserId &&
      rfs.status === "funded" &&
      !isClaimExpired(rfs, now),
  );

export const canReviewRfs = (
  rfs: { claimantUserId?: string; status: RfsStatus },
  viewerUserId: string | undefined,
) =>
  Boolean(
    viewerUserId &&
      rfs.status === "in_review" &&
      rfs.claimantUserId !== viewerUserId,
  );

export const canFinalizeReview = (
  rfs: { status: RfsStatus; reviewEndsAt?: number },
  now = Date.now(),
) =>
  rfs.status === "in_review" &&
  rfs.reviewEndsAt !== undefined &&
  rfs.reviewEndsAt <= now;

export const fundingStateAfterContribution = (
  currentAmountBaseUnits: bigint,
  contributionAmountBaseUnits: bigint,
  fundingThresholdBaseUnits: bigint,
): Extract<RfsStatus, "open" | "funded"> =>
  currentAmountBaseUnits + contributionAmountBaseUnits >=
  fundingThresholdBaseUnits
    ? "funded"
    : "open";

export const fundingEarningSourceKey = (
  rfsId: string,
  currencyAddress?: string,
  network?: string,
  paymentProtocol?: string,
) =>
  currencyAddress
    ? `funding:${rfsId}:${currencyAddress.toLowerCase()}${network ? `:${network.toLowerCase()}` : ""}${paymentProtocol ? `:${paymentProtocol.toLowerCase()}` : ""}`
    : `funding:${rfsId}`;

export const purchaseEarningSourceKey = (purchaseId: string) =>
  `purchase:${purchaseId}`;

export const validateClaimLeaseMs = (value: number | undefined) => {
  if (value === undefined) {
    return DEFAULT_CLAIM_LEASE_MS;
  }
  if (
    !Number.isSafeInteger(value) ||
    value < MIN_CLAIM_LEASE_MS ||
    value > MAX_CLAIM_LEASE_MS
  ) {
    throw new ConvexError({
      code: "INVALID_CLAIM_LEASE",
      message: "Claim lease must be between 1 hour and 30 days.",
    });
  }
  return value;
};

export const validateReviewWindowMs = (value: number | undefined) => {
  if (value === undefined) {
    return DEFAULT_REVIEW_WINDOW_MS;
  }
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > MAX_REVIEW_WINDOW_MS
  ) {
    throw new ConvexError({
      code: "INVALID_REVIEW_WINDOW",
      message: "Review window must be between 0 and 7 days.",
    });
  }
  return value;
};

export const validateSkillDeliverable = (
  contentMarkdown: string,
  summary: string,
) => {
  const trimmedSummary = summary.trim();
  const trimmedContent = contentMarkdown.trim();

  if (trimmedSummary.length < MIN_SKILL_SUMMARY_LENGTH) {
    throw new ConvexError({
      code: "INVALID_SUMMARY",
      message: `Skill summary must be at least ${MIN_SKILL_SUMMARY_LENGTH} characters.`,
    });
  }
  if (trimmedContent.length < MIN_SKILL_CONTENT_LENGTH) {
    throw new ConvexError({
      code: "INVALID_CONTENT",
      message: `Skill content must be at least ${MIN_SKILL_CONTENT_LENGTH} characters.`,
    });
  }

  const hasHeading = /^#{1,6}\s+\S/m.test(trimmedContent);
  const nonEmptyLines = trimmedContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!hasHeading && nonEmptyLines.length < MIN_SKILL_NON_EMPTY_LINES) {
    throw new ConvexError({
      code: "INVALID_CONTENT",
      message:
        "Skill content must include a Markdown heading or at least 3 structured lines.",
    });
  }

  return {
    summary: trimmedSummary,
    contentMarkdown: trimmedContent,
  };
};

export const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};
