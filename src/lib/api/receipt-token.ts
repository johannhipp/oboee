import "server-only";

import { readServerCommandSecret } from "../env/server";

export const DEFAULT_RECEIPT_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;
const MAX_RECEIPT_TOKEN_LENGTH = 4_096;

type ReceiptTokenPayload = {
  v: 2;
  skillId: string;
  purchaseId: string;
  receiptReference: string;
  network: string;
  iat: number;
  exp: number;
};

const toBase64Url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (value: string) => {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const importReceiptKey = (usage: "sign" | "verify") =>
  crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`oboe-receipt-token-v2:${readServerCommandSecret()}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );

export const createReceiptAccessToken = async (input: {
  skillId: string;
  purchaseId: string;
  receiptReference: string;
  network: string;
  iat?: number;
  ttlMs?: number;
}) => {
  const skillId = input.skillId.trim();
  const purchaseId = input.purchaseId.trim();
  const receiptReference = input.receiptReference.trim().toLowerCase();
  const network = input.network.trim().toLowerCase();
  if (!skillId || !purchaseId || !receiptReference) {
    throw new Error("Receipt access token requires skillId, purchaseId, and receiptReference.");
  }
  if (!network || network.length > 64) {
    throw new Error("Receipt access token requires a valid payment network.");
  }
  const iat = input.iat ?? Date.now();
  const ttlMs = Math.min(
    DEFAULT_RECEIPT_TOKEN_TTL_MS,
    Math.max(1, Math.trunc(input.ttlMs ?? DEFAULT_RECEIPT_TOKEN_TTL_MS)),
  );
  const payload: ReceiptTokenPayload = {
    v: 2,
    skillId,
    purchaseId,
    receiptReference,
    network,
    iat,
    exp: iat + ttlMs,
  };
  const encodedPayload = toBase64Url(
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  const key = await importReceiptKey("sign");
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(encodedPayload),
  );
  return `${encodedPayload}.${toBase64Url(new Uint8Array(signature))}`;
};

export const verifyReceiptAccessToken = async (
  token: string,
  expectedSkillId: string,
  now = Date.now(),
): Promise<ReceiptTokenPayload | null> => {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > MAX_RECEIPT_TOKEN_LENGTH) {
    return null;
  }
  const parts = trimmed.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }

  let signatureBytes: Uint8Array<ArrayBuffer>;
  try {
    const decodedSig = fromBase64Url(parts[1]);
    signatureBytes = new Uint8Array(new ArrayBuffer(decodedSig.length));
    signatureBytes.set(decodedSig);
  } catch {
    return null;
  }

  const key = await importReceiptKey("verify");
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    new TextEncoder().encode(parts[0]),
  );
  if (!valid) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      new TextDecoder().decode(fromBase64Url(parts[0])),
    ) as Partial<ReceiptTokenPayload>;
    if (
      parsed.v !== 2 ||
      typeof parsed.skillId !== "string" ||
      parsed.skillId !== expectedSkillId ||
      typeof parsed.purchaseId !== "string" ||
      !parsed.purchaseId ||
      typeof parsed.receiptReference !== "string" ||
      !parsed.receiptReference ||
      typeof parsed.network !== "string" ||
      !parsed.network ||
      parsed.network.length > 64 ||
      parsed.network !== parsed.network.trim().toLowerCase() ||
      typeof parsed.iat !== "number" ||
      !Number.isSafeInteger(parsed.iat) ||
      parsed.iat <= 0 ||
      parsed.iat > now + CLOCK_SKEW_MS ||
      typeof parsed.exp !== "number" ||
      !Number.isSafeInteger(parsed.exp) ||
      parsed.exp <= now ||
      parsed.exp <= parsed.iat ||
      parsed.exp - parsed.iat > DEFAULT_RECEIPT_TOKEN_TTL_MS
    ) {
      return null;
    }

    return parsed as ReceiptTokenPayload;
  } catch {
    return null;
  }
};
