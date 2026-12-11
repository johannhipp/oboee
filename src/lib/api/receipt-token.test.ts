import { beforeAll, describe, expect, it } from "vitest";

import {
  DEFAULT_RECEIPT_TOKEN_TTL_MS,
  createReceiptAccessToken,
  verifyReceiptAccessToken,
} from "./receipt-token";

const toBase64Url = (value: string) =>
  Buffer.from(value, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const signWithV2Key = async (encodedPayload: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(
      `oboe-receipt-token-v2:${process.env.OBOE_SERVER_COMMAND_SECRET}`,
    ),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(encodedPayload),
  );
  return Buffer.from(sig)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
};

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

  it("signs and verifies a network-bound v2 token across Tempo and Base Sepolia", async () => {
    const iat = 1_700_000_000_000;
    const tempoToken = await createReceiptAccessToken({
      skillId: "skill-123",
      purchaseId: "purchase-456",
      receiptReference: "0xabc",
      network: " EIP155:42431 ",
      iat,
    });

    await expect(
      verifyReceiptAccessToken(tempoToken, "skill-123", iat + 500),
    ).resolves.toEqual({
      v: 2,
      skillId: "skill-123",
      purchaseId: "purchase-456",
      receiptReference: "0xabc",
      network: "eip155:42431",
      iat,
      exp: iat + DEFAULT_RECEIPT_TOKEN_TTL_MS,
    });

    const baseToken = await createReceiptAccessToken({
      skillId: "skill-123",
      purchaseId: "purchase-789",
      receiptReference: "0xdef",
      network: "eip155:84532",
      iat,
    });

    await expect(
      verifyReceiptAccessToken(baseToken, "skill-123", iat + 500),
    ).resolves.toMatchObject({
      v: 2,
      network: "eip155:84532",
    });

    // Rejects wrong skillId, tampered signature, far-future iat, and expired token.
    await expect(
      verifyReceiptAccessToken(tempoToken, "skill-other", iat + 500),
    ).resolves.toBeNull();
    await expect(
      verifyReceiptAccessToken(`${tempoToken}x`, "skill-123", iat + 500),
    ).resolves.toBeNull();
    await expect(
      verifyReceiptAccessToken(tempoToken, "skill-123", iat - 1_000_000),
    ).resolves.toBeNull();
    await expect(
      verifyReceiptAccessToken(
        tempoToken,
        "skill-123",
        iat + DEFAULT_RECEIPT_TOKEN_TTL_MS + 1,
      ),
    ).resolves.toBeNull();
  });

  it("rejects v1, missing exp, empty/uppercase network, and tampered claims", async () => {
    const iat = 1_700_000_000_000;
    const exp = iat + DEFAULT_RECEIPT_TOKEN_TTL_MS;

    const badPayloads = [
      {
        v: 1,
        skillId: "skill-123",
        purchaseId: "purchase-456",
        receiptReference: "0xabc",
        network: "eip155:42431",
        iat,
        exp,
      },
      {
        v: 2,
        skillId: "skill-123",
        purchaseId: "purchase-456",
        receiptReference: "0xabc",
        network: "eip155:42431",
        iat,
      },
      {
        v: 2,
        skillId: "skill-123",
        purchaseId: "purchase-456",
        receiptReference: "0xabc",
        network: "",
        iat,
        exp,
      },
      {
        v: 2,
        skillId: "skill-123",
        purchaseId: "purchase-456",
        receiptReference: "0xabc",
        network: "EIP155:42431",
        iat,
        exp,
      },
    ];

    for (const payload of badPayloads) {
      const encoded = toBase64Url(JSON.stringify(payload));
      const signed = `${encoded}.${await signWithV2Key(encoded)}`;
      await expect(
        verifyReceiptAccessToken(signed, "skill-123", iat + 500),
      ).resolves.toBeNull();
    }

    const valid = await createReceiptAccessToken({
      skillId: "skill-123",
      purchaseId: "purchase-456",
      receiptReference: "0xabc",
      network: "eip155:42431",
      iat,
    });
    const [, validSig] = valid.split(".");
    const tamperedNetwork = toBase64Url(
      JSON.stringify({
        v: 2,
        skillId: "skill-123",
        purchaseId: "purchase-456",
        receiptReference: "0xabc",
        network: "eip155:84532",
        iat,
        exp,
      }),
    );
    await expect(
      verifyReceiptAccessToken(
        `${tamperedNetwork}.${validSig}`,
        "skill-123",
        iat + 500,
      ),
    ).resolves.toBeNull();
  });

  it("canonicalizes receiptReference to lowercase and rejects oversized tokens", async () => {
    const iat = 1_700_000_000_000;
    const token = await createReceiptAccessToken({
      skillId: " skill-123 ",
      purchaseId: " purchase-456 ",
      receiptReference: " 0xABCDEF ",
      network: " EIP155:42431 ",
      iat,
    });

    await expect(
      verifyReceiptAccessToken(token, "skill-123", iat + 500),
    ).resolves.toMatchObject({
      skillId: "skill-123",
      purchaseId: "purchase-456",
      receiptReference: "0xabcdef",
      network: "eip155:42431",
    });

    await expect(
      verifyReceiptAccessToken(`${"A".repeat(4_097)}.sig`, "skill-123", iat + 500),
    ).resolves.toBeNull();
  });
});
