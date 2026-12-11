import { Credential } from "mppx";
import { keccak256 } from "viem";

import { normalizeEvmAddress } from "../../../shared/domain/strings";
import { PaymentCredentialError } from "./payment-credential-error";

export { PaymentCredentialError } from "./payment-credential-error";

export const assertVerifiedPrincipalMatchesSession = (
  credentialPrincipal: string | undefined,
  expectedPrincipal: string | undefined,
) => {
  if (!expectedPrincipal) {
    return credentialPrincipal;
  }
  const expected = expectedPrincipal.trim();
  const actual = credentialPrincipal?.trim();
  if (!expected || !actual || actual !== expected) {
    throw new PaymentCredentialError(
      "Paid credential principal did not match the authenticated session.",
    );
  }
  return actual;
};

const MAX_UINT256 = (BigInt(1) << BigInt(256)) - BigInt(1);
const MAX_SIGNED_TRANSACTION_LENGTH = 32_768;

const requiredString = (value: unknown, message: string) => {
  if (typeof value !== "string" || !value.trim()) {
    throw new PaymentCredentialError(message);
  }
  return value;
};

export const readVerifiedPayment = (request: Request) => {
  const credential = Credential.fromRequest(request);
  const challengeRequest: unknown = credential.challenge.request;
  if (!challengeRequest || typeof challengeRequest !== "object") {
    throw new PaymentCredentialError("Paid credential challenge was malformed.");
  }
  const fields = challengeRequest as Record<string, unknown>;
  const amount = requiredString(
    fields.amount,
    "Paid credential did not include an amount.",
  );
  if (!/^[1-9]\d{0,77}$/.test(amount) || BigInt(amount) > MAX_UINT256) {
    throw new PaymentCredentialError(
      "Paid credential amount was outside uint256 base units.",
    );
  }
  const rawCurrencyAddress = requiredString(
    fields.currency,
    "Paid credential did not include a currency.",
  );
  const currencyAddress = normalizeEvmAddress(rawCurrencyAddress);
  if (!currencyAddress) {
    throw new PaymentCredentialError(
      "Paid credential currency was not a nonzero EVM address.",
    );
  }
  const challengeId = requiredString(
    credential.challenge.id,
    "Paid credential did not include a challenge identifier.",
  );
  if (challengeId.length > 256) {
    throw new PaymentCredentialError(
      "Paid credential challenge identifier was too long.",
    );
  }
  const rawPrincipalUserId = fields.externalId;
  if (
    rawPrincipalUserId !== undefined &&
    (typeof rawPrincipalUserId !== "string" ||
      !rawPrincipalUserId.trim() ||
      rawPrincipalUserId.trim().length > 256)
  ) {
    throw new PaymentCredentialError(
      "Paid credential principal identifier was malformed.",
    );
  }
  const principalUserId =
    typeof rawPrincipalUserId === "string"
      ? rawPrincipalUserId.trim()
      : undefined;

  const payload: unknown = credential.payload;
  if (!payload || typeof payload !== "object") {
    throw new PaymentCredentialError("Paid credential payload was malformed.");
  }
  const payloadFields = payload as Record<string, unknown>;
  let receiptReference: string;
  if (payloadFields.type === "hash") {
    receiptReference = requiredString(
      payloadFields.hash,
      "Paid credential did not include a transaction hash.",
    ).trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(receiptReference)) {
      throw new PaymentCredentialError(
        "Paid credential transaction hash was malformed.",
      );
    }
    receiptReference = receiptReference.toLowerCase();
  } else if (payloadFields.type === "transaction") {
    const signature = requiredString(
      payloadFields.signature,
      "Paid credential did not include a signed transaction.",
    );
    if (
      signature.length > MAX_SIGNED_TRANSACTION_LENGTH ||
      !/^0x(?:[0-9a-fA-F]{2})+$/.test(signature)
    ) {
      throw new PaymentCredentialError(
        "Paid credential transaction was malformed.",
      );
    }
    receiptReference = keccak256(signature as `0x${string}`).toLowerCase();
  } else {
    throw new PaymentCredentialError("Paid credential payload type was unsupported.");
  }

  const rawRecipient = fields.recipient;
  let recipient: string | undefined;
  if (rawRecipient !== undefined) {
    if (typeof rawRecipient !== "string") {
      throw new PaymentCredentialError(
        "Paid credential recipient was not a nonzero EVM address.",
      );
    }
    const normalizedRecipient = normalizeEvmAddress(rawRecipient);
    if (!normalizedRecipient) {
      throw new PaymentCredentialError(
        "Paid credential recipient was not a nonzero EVM address.",
      );
    }
    recipient = normalizedRecipient;
  }

  return {
    amountBaseUnits: BigInt(amount),
    challengeId,
    currencyAddress,
    ...(recipient ? { recipient } : {}),
    principalUserId,
    receiptReference,
  };
};
