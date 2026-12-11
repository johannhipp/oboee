import "server-only";

import { readServerCommandSecret } from "../env/server";

export const X402_BINDING_HEADER = "X-Oboe-Payment-Binding" as const;
const X402_BINDING_TTL_MS = 15 * 60 * 1000;
const CLOCK_SKEW_MS = 60_000;
const MAX_X402_BINDING_TOKEN_LENGTH = 4_096;

type X402BindingPayload = {
  v: 1;
  principalUserId: string;
  resourcePath: string;
  amountBaseUnits: string;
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
  const padded =
    value.replace(/-/g, "+").replace(/_/g, "/") +
    "===".slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
};

const importBindingKey = (usage: "sign" | "verify") =>
  crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`oboe-x402-binding-v1:${readServerCommandSecret()}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    [usage],
  );

export const createX402BindingToken = async (input: {
  principalUserId: string;
  resourcePath: string;
  amountBaseUnits: bigint;
  network: string;
  iat?: number;
}): Promise<string> => {
  const principalUserId = input.principalUserId.trim();
  const resourcePath = input.resourcePath.trim();
  const network = input.network.trim().toLowerCase();
  if (!principalUserId || principalUserId.length > 256) {
    throw new Error("x402 binding principalUserId is invalid.");
  }
  if (!resourcePath) {
    throw new Error("x402 binding resourcePath is required.");
  }
  if (!network) {
    throw new Error("x402 binding network is required.");
  }
  if (input.amountBaseUnits <= BigInt(0)) {
    throw new Error("x402 binding amountBaseUnits must be positive.");
  }
  const iat = input.iat ?? Date.now();
  if (!Number.isSafeInteger(iat) || iat <= 0) {
    throw new Error("x402 binding issued-at timestamp is invalid.");
  }
  const payload: X402BindingPayload = {
    v: 1,
    principalUserId,
    resourcePath,
    amountBaseUnits: input.amountBaseUnits.toString(),
    network,
    iat,
    exp: iat + X402_BINDING_TTL_MS,
  };
  const encodedPayload = toBase64Url(
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  const key = await importBindingKey("sign");
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(encodedPayload),
  );
  return `${encodedPayload}.${toBase64Url(new Uint8Array(signature))}`;
};

export const verifyX402BindingToken = async (
  token: string,
  expected: {
    resourcePath: string;
    amountBaseUnits: bigint;
    network: string;
    now?: number;
  },
): Promise<string | null> => {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > MAX_X402_BINDING_TOKEN_LENGTH) {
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

  const key = await importBindingKey("verify");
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
    ) as Partial<X402BindingPayload>;
    const now = expected.now ?? Date.now();
    if (
      parsed.v !== 1 ||
      typeof parsed.principalUserId !== "string" ||
      !parsed.principalUserId.trim() ||
      parsed.principalUserId.trim().length > 256 ||
      parsed.resourcePath !== expected.resourcePath.trim() ||
      parsed.amountBaseUnits !== expected.amountBaseUnits.toString() ||
      typeof parsed.network !== "string" ||
      parsed.network.toLowerCase() !== expected.network.trim().toLowerCase() ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      !Number.isSafeInteger(parsed.iat) ||
      !Number.isSafeInteger(parsed.exp) ||
      parsed.iat <= 0 ||
      parsed.iat > now + CLOCK_SKEW_MS ||
      parsed.exp <= now ||
      parsed.exp <= parsed.iat ||
      parsed.exp - parsed.iat > X402_BINDING_TTL_MS
    ) {
      return null;
    }
    return parsed.principalUserId.trim();
  } catch {
    return null;
  }
};
