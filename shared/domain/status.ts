export const RFS_STATUSES = [
  "open",
  "funded",
  "in_review",
  "published",
  "cancelled",
] as const;
export type RfsStatus = (typeof RFS_STATUSES)[number];

export const SKILL_STATUSES = [
  "in_review",
  "published",
  "rejected",
] as const;
export type SkillStatus = (typeof SKILL_STATUSES)[number];

export const PAYMENT_EVENT_TYPES = ["fund", "buy"] as const;
export type PaymentEventType = (typeof PAYMENT_EVENT_TYPES)[number];

export const PAYMENT_EVENT_STATUSES = [
  "accepted",
  "accepted_post_threshold",
  "refund_due",
] as const;
export type PaymentEventStatus = (typeof PAYMENT_EVENT_STATUSES)[number];

export const PAYMENT_PROTOCOLS = ["mpp", "x402"] as const;
export type PaymentProtocol = (typeof PAYMENT_PROTOCOLS)[number];

export const EARNING_SOURCE_KINDS = ["funding", "purchase"] as const;
export type EarningSourceKind = (typeof EARNING_SOURCE_KINDS)[number];
