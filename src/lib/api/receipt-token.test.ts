import { beforeAll, describe, expect, it } from "vitest";

import {
  createReceiptAccessToken,
  verifyReceiptAccessToken,
} from "./receipt-token";

describe("anonymous buyer receipt access token", () => {
  beforeAll(() => {
    process.env.MPP_SECRET_KEY = "0123456789abcdef0123456789abcdef";
    process.env.MPP_NETWORK = "tempo-moderato";
    process.env.MPP_RECIPIENT_ESCROW_ADDRESS =
      "0x1111111111111111111111111111111111111111";
    process.env.MPP_FUNDING_TOKEN_ADDRESS =
      "0x20c0000000000000000000000000000000000000";
    process.env.OBOE_SERVER_COMMAND_SECRET =
      "0123456789abcdef0123456789abcdef";
  });

  it("signs and verifies a token bound to skillId, purchaseId, and receiptReference", async () => {
    const token = await createReceiptAccessToken({
      skillId: "skill-123",
      purchaseId: "purchase-456",
      receiptReference: "0xabc",
      iat: 1_700_000_000_000,
    });

    await expect(
      verifyReceiptAccessToken(token, "skill-123", 1_700_000_000_500),
    ).resolves.toEqual({
      v: 1,
      skillId: "skill-123",
      purchaseId: "purchase-456",
      receiptReference: "0xabc",
      iat: 1_700_000_000_000,
    });

    // Rejects wrong skillId, tampered signature, or far-future iat.
    await expect(
      verifyReceiptAccessToken(token, "skill-other", 1_700_000_000_500),
    ).resolves.toBeNull();
    await expect(
      verifyReceiptAccessToken(`${token}x`, "skill-123", 1_700_000_000_500),
    ).resolves.toBeNull();
    await expect(
      verifyReceiptAccessToken(token, "skill-123", 1_699_000_000_000),
    ).resolves.toBeNull();
  });
});
