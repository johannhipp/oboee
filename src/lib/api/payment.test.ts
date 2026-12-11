import { Challenge, Credential } from "mppx";
import { keccak256 } from "viem";
import { describe, expect, it } from "vitest";

import {
  assertVerifiedPrincipalMatchesSession,
  PaymentCredentialError,
  readVerifiedPayment,
} from "./payment";

const PATH_USD = "0x20c0000000000000000000000000000000000000";

const buildRequest = (params: {
  id?: string;
  amount?: string;
  currency?: string;
  recipient?: unknown;
  externalId?: unknown;
  payload?: Record<string, unknown>;
}) => {
  const challenge = Challenge.from({
    id: params.id ?? "challenge-valid-1",
    method: "tempo",
    intent: "charge",
    realm: "oboe.sh",
    request: {
      amount: params.amount ?? "3000",
      currency: params.currency ?? PATH_USD,
      ...(params.recipient !== undefined
        ? { recipient: params.recipient }
        : {}),
      ...(params.externalId !== undefined
        ? { externalId: params.externalId }
        : {}),
    },
  });
  const header = Credential.serialize(
    Credential.from({
      challenge,
      payload: params.payload ?? {
        type: "hash",
        hash: `0x${"AA".repeat(32)}`,
      },
    }),
  );
  return new Request("https://oboe.sh/api/rfs/123/fund", {
    method: "POST",
    headers: { Authorization: header },
  });
};

describe("MPP verified payment credential parser", () => {
  it("normalizes hash and transaction credentials with bounded fields", () => {
    const hashParsed = readVerifiedPayment(
      buildRequest({
        recipient: " 0x11111111111111111111111111111111111111AB ",
        externalId: "  user-42  ",
      }),
    );
    expect(hashParsed).toEqual({
      amountBaseUnits: BigInt(3000),
      challengeId: "challenge-valid-1",
      currencyAddress: PATH_USD,
      recipient: "0x11111111111111111111111111111111111111ab",
      principalUserId: "user-42",
      receiptReference: `0x${"aa".repeat(32)}`,
    });

    const signedTx = "0x02f86b01808459682f00";
    const txParsed = readVerifiedPayment(
      buildRequest({
        payload: { type: "transaction", signature: signedTx },
      }),
    );
    expect(txParsed.receiptReference).toBe(
      keccak256(signedTx as `0x${string}`).toLowerCase(),
    );
  });

  it("rejects out-of-range amounts, zero/bad currency, oversized ids, and malformed payloads", () => {
    const maxUint256PlusOne = (BigInt(1) << BigInt(256)).toString();

    for (const amount of ["0", "0001", "-10", maxUint256PlusOne]) {
      expect(() => readVerifiedPayment(buildRequest({ amount }))).toThrow(
        "uint256",
      );
    }

    for (const currency of [
      "0x0000000000000000000000000000000000000000",
      "not-an-address",
    ]) {
      expect(() => readVerifiedPayment(buildRequest({ currency }))).toThrow(
        "nonzero EVM address",
      );
    }

    for (const recipient of [
      "0x0000000000000000000000000000000000000000",
      "not-a-recipient",
      123,
    ]) {
      expect(() => readVerifiedPayment(buildRequest({ recipient }))).toThrow(
        "nonzero EVM address",
      );
    }

    expect(() =>
      readVerifiedPayment(buildRequest({ id: "c".repeat(257) })),
    ).toThrow("challenge identifier");

    expect(() =>
      readVerifiedPayment(buildRequest({ externalId: "   " })),
    ).toThrow("principal identifier");
    expect(() =>
      readVerifiedPayment(buildRequest({ externalId: "u".repeat(257) })),
    ).toThrow("principal identifier");

    expect(() =>
      readVerifiedPayment(
        buildRequest({ payload: { type: "hash", hash: "0x1234" } }),
      ),
    ).toThrow("transaction hash was malformed");

    expect(() =>
      readVerifiedPayment(
        buildRequest({ payload: { type: "transaction", signature: "0x123" } }),
      ),
    ).toThrow("transaction was malformed");

    expect(() =>
      readVerifiedPayment(
        buildRequest({
          payload: {
            type: "transaction",
            signature: `0x${"ab".repeat(17_000)}`,
          },
        }),
      ),
    ).toThrow("transaction was malformed");
  });

  it("enforces session principal matching and rejects missing or mismatched externalId", () => {
    expect(assertVerifiedPrincipalMatchesSession("user-123", "user-123")).toBe(
      "user-123",
    );
    expect(assertVerifiedPrincipalMatchesSession("  user-123 ", "user-123")).toBe(
      "user-123",
    );
    expect(assertVerifiedPrincipalMatchesSession(undefined, undefined)).toBe(
      undefined,
    );
    expect(() =>
      assertVerifiedPrincipalMatchesSession("attacker-user", "user-123"),
    ).toThrow(PaymentCredentialError);
    expect(() =>
      assertVerifiedPrincipalMatchesSession(undefined, "user-123"),
    ).toThrow("did not match the authenticated session");
  });
});
