import { ConvexError } from "convex/values";

import type { PaymentProtocol } from "../../shared/domain/status";
import type { MutationCtx } from "../_generated/server";

type PaymentEventFacts = {
  type: "fund" | "buy";
  resourceId: string;
  challengeId: string;
  receiptReference: string;
  amountBaseUnits: bigint;
  currencyAddress: string;
  network?: string;
  paymentProtocol?: PaymentProtocol;
  status: string;
};

const idempotencyConflict = () =>
  new ConvexError({
    code: "IDEMPOTENCY_CONFLICT",
    message: "This payment challenge was already recorded with different facts.",
  });

export const assertPaymentEventCompatible = (
  existing: PaymentEventFacts | null,
  expected: PaymentEventFacts & { type: "fund" | "buy" },
) => {
  if (!existing) {
    return;
  }

  const existingReceipt = existing.receiptReference.trim().toLowerCase();
  const expectedReceipt = expected.receiptReference.trim().toLowerCase();
  const existingNetwork = existing.network?.trim().toLowerCase();
  const expectedNetwork = expected.network?.trim().toLowerCase();

  if (
    existing.type !== expected.type ||
    existing.resourceId !== expected.resourceId ||
    existing.challengeId !== expected.challengeId ||
    existingReceipt !== expectedReceipt ||
    existing.amountBaseUnits !== expected.amountBaseUnits ||
    existing.currencyAddress.trim().toLowerCase() !==
      expected.currencyAddress.trim().toLowerCase() ||
    (expectedNetwork !== undefined && existingNetwork !== expectedNetwork) ||
    (expected.paymentProtocol !== undefined &&
      existing.paymentProtocol !== expected.paymentProtocol) ||
    existing.status !== expected.status
  ) {
    throw idempotencyConflict();
  }
};

export const paymentIdempotencyConflict = (): never => {
  throw idempotencyConflict();
};

export const assertNoReceiptReplay = async (
  ctx: MutationCtx,
  params: {
    challengeId: string;
    receiptReference: string;
    network?: string;
  },
) => {
  const normalizedReceipt = params.receiptReference.trim().toLowerCase();
  const normalizedNetwork = params.network?.trim().toLowerCase() || undefined;
  const [normalizedRows, legacyRows] = await Promise.all([
    ctx.db
      .query("paymentEvents")
      .withIndex("by_receiptReferenceNormalized", (query) =>
        query.eq("receiptReferenceNormalized", normalizedReceipt),
      )
      .collect(),
    ctx.db
      .query("paymentEvents")
      .withIndex("by_receiptReferenceNormalized", (query) =>
        query.eq("receiptReferenceNormalized", undefined),
      )
      .collect(),
  ]);
  const matchingLegacyRows = legacyRows.filter(
    (row) => row.receiptReference.trim().toLowerCase() === normalizedReceipt,
  );
  const existingForReceipt = [...normalizedRows, ...matchingLegacyRows];

  for (const existing of existingForReceipt) {
    if (existing.challengeId === params.challengeId) {
      continue;
    }
    const existingNetwork = existing.network?.trim().toLowerCase() || undefined;
    if (
      !existingNetwork ||
      !normalizedNetwork ||
      existingNetwork === normalizedNetwork
    ) {
      throw idempotencyConflict();
    }
  }
};

export type PaymentPrincipal =
  | { kind: "user"; userId: string }
  | { kind: "anonymous"; paymentReference: string };

export const resolveVerifiedPaymentPrincipal = (
  authenticatedUserId: string | undefined,
  principalUserId: string | undefined,
  challengeId: string,
): PaymentPrincipal => {
  const normalizedPrincipal = principalUserId?.trim();
  if (normalizedPrincipal && normalizedPrincipal.length > 256) {
    throw new ConvexError({
      code: "INVALID_PRINCIPAL",
      message: "Payment principal is invalid.",
    });
  }
  if (
    authenticatedUserId &&
    normalizedPrincipal &&
    authenticatedUserId !== normalizedPrincipal
  ) {
    throw new ConvexError({
      code: "FORBIDDEN",
      message: "Payment principal does not match the authenticated user.",
    });
  }
  const userId = authenticatedUserId ?? normalizedPrincipal;
  return userId
    ? { kind: "user", userId }
    : { kind: "anonymous", paymentReference: challengeId };
};
