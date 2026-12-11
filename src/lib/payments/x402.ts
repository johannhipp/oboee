import { Header as X402Header, Types as X402Types } from "mppx/x402";

import { readX402ServerConfiguration } from "../env/server";
import { HttpProblem } from "../api/http";
import { PaymentCredentialError } from "../api/payment";

const FACILITATOR_TIMEOUT_MS = 12_000;

const LEGACY_V1_NETWORK_ALIASES: Record<string, X402Types.EvmNetwork> = {
  base: "eip155:8453",
  "base-mainnet": "eip155:8453",
  "base-sepolia": "eip155:84532",
};

type X402Config = NonNullable<ReturnType<typeof readX402ServerConfiguration>>;

export type X402ChallengeResult = {
  headerName: typeof X402Types.paymentRequiredHeader;
  headerValue: string;
  paymentRequired: X402Types.PaymentRequired;
  requirements: X402Types.PaymentRequirements;
};

export type X402VerifiedPayment = {
  amountBaseUnits: bigint;
  currencyAddress: string;
  network: X402Types.EvmNetwork;
  challengeId: string;
  receiptReference: string;
  payer?: string;
  responseHeaders: Record<string, string>;
};

const toBase64Utf8 = (value: string) => {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
};

const fromBase64Utf8 = (value: string) => {
  const binary = atob(value.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
};

const sha256Hex = async (value: string) => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
};

export const buildX402Challenge = (input: {
  amountBaseUnits: bigint;
  resourceUrl: string;
  description: string;
  mimeType?: string;
  config?: X402Config | null;
}): X402ChallengeResult | null => {
  const config =
    input.config === undefined ? readX402ServerConfiguration() : input.config;
  if (!config) {
    return null;
  }

  const requirements: X402Types.PaymentRequirements = {
    scheme: "exact",
    network: config.network,
    amount: input.amountBaseUnits.toString(),
    asset: config.asset,
    payTo: config.recipient,
    maxTimeoutSeconds: 300,
    extra: {
      name: config.tokenName,
      version: config.tokenVersion,
      assetTransferMethod: "eip3009",
    },
  };

  const paymentRequired: X402Types.PaymentRequired = {
    x402Version: 2,
    resource: {
      url: input.resourceUrl,
      description: input.description,
      mimeType: input.mimeType ?? "application/json",
    },
    accepts: [requirements],
  };

  return {
    headerName: X402Types.paymentRequiredHeader,
    headerValue: X402Header.encodePaymentRequired(paymentRequired),
    paymentRequired,
    requirements,
  };
};

const normalizeNetworkId = (raw: string): string => {
  const trimmed = raw.trim().toLowerCase();
  return LEGACY_V1_NETWORK_ALIASES[trimmed] ?? trimmed;
};

type ParsedX402Header = {
  isLegacyV1: boolean;
  rawHeader: string;
  payloadForFacilitator: Record<string, unknown>;
  claimedNetwork: string;
  claimedScheme: string;
  authorization?: {
    from?: string;
    to?: string;
    value?: string;
    nonce?: string;
  };
  accepted?: {
    scheme?: string;
    network?: string;
    amount?: string;
    asset?: string;
    payTo?: string;
  };
};

const parseX402SignatureHeader = (
  request: Request,
  requirements: X402Types.PaymentRequirements,
): ParsedX402Header => {
  const v2Header = request.headers.get(X402Types.paymentSignatureHeader);
  const v1Header = request.headers.get(X402Types.legacyPaymentSignatureHeader);
  const rawHeader = v2Header ?? v1Header;
  const isLegacyV1 = !v2Header && Boolean(v1Header);

  if (!rawHeader?.trim()) {
    throw new PaymentCredentialError(
      "Missing x402 PAYMENT-SIGNATURE header.",
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fromBase64Utf8(rawHeader)) as Record<string, unknown>;
  } catch {
    throw new PaymentCredentialError(
      "x402 payment signature header was not valid base64 JSON.",
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PaymentCredentialError("x402 payment payload was malformed.");
  }

  const innerPayload =
    parsed.payload && typeof parsed.payload === "object"
      ? (parsed.payload as Record<string, unknown>)
      : undefined;
  const authorization =
    innerPayload?.authorization &&
    typeof innerPayload.authorization === "object"
      ? (innerPayload.authorization as ParsedX402Header["authorization"])
      : undefined;

  if (isLegacyV1 || parsed.x402Version === 1) {
    const scheme = typeof parsed.scheme === "string" ? parsed.scheme : "";
    const network = typeof parsed.network === "string" ? parsed.network : "";
    return {
      isLegacyV1: true,
      rawHeader,
      payloadForFacilitator: {
        x402Version: 2,
        accepted: requirements,
        payload: innerPayload ?? {},
      },
      claimedScheme: scheme,
      claimedNetwork: normalizeNetworkId(network),
      authorization,
    };
  }

  const accepted =
    parsed.accepted && typeof parsed.accepted === "object"
      ? (parsed.accepted as ParsedX402Header["accepted"])
      : undefined;
  if (!accepted) {
    throw new PaymentCredentialError(
      "x402 v2 payment payload must include accepted requirements.",
    );
  }

  return {
    isLegacyV1: false,
    rawHeader,
    payloadForFacilitator: parsed,
    claimedScheme: accepted.scheme ?? "",
    claimedNetwork: normalizeNetworkId(accepted.network ?? ""),
    authorization,
    accepted,
  };
};

const assertPayloadMatchesRequirements = (
  parsed: ParsedX402Header,
  requirements: X402Types.PaymentRequirements,
) => {
  if (parsed.claimedScheme !== "exact") {
    throw new PaymentCredentialError("x402 payment scheme must be exact.");
  }
  if (parsed.claimedNetwork !== requirements.network.toLowerCase()) {
    throw new PaymentCredentialError(
      `x402 payment network mismatch (expected ${requirements.network}).`,
    );
  }

  if (parsed.accepted) {
    if (
      parsed.accepted.asset?.trim().toLowerCase() !==
      requirements.asset.toLowerCase()
    ) {
      throw new PaymentCredentialError("x402 payment asset mismatch.");
    }
    if (
      parsed.accepted.payTo?.trim().toLowerCase() !==
      requirements.payTo.toLowerCase()
    ) {
      throw new PaymentCredentialError("x402 payment recipient mismatch.");
    }
    if (parsed.accepted.amount !== requirements.amount) {
      throw new PaymentCredentialError("x402 payment amount mismatch.");
    }
  }

  if (parsed.authorization) {
    if (
      parsed.authorization.to &&
      parsed.authorization.to.trim().toLowerCase() !==
        requirements.payTo.toLowerCase()
    ) {
      throw new PaymentCredentialError(
        "x402 authorization recipient does not match escrow.",
      );
    }
    if (
      parsed.authorization.value &&
      parsed.authorization.value !== requirements.amount
    ) {
      throw new PaymentCredentialError(
        "x402 authorization amount does not match required charge.",
      );
    }
  }
};

export const verifyAndSettleX402Payment = async (
  request: Request,
  input: {
    amountBaseUnits: bigint;
    resourceUrl: string;
    description: string;
    mimeType?: string;
    config?: X402Config | null;
    fetchImpl?: typeof fetch;
  },
): Promise<X402VerifiedPayment> => {
  const config =
    input.config === undefined ? readX402ServerConfiguration() : input.config;
  if (!config) {
    throw new HttpProblem(
      "PAYMENT_UNAVAILABLE",
      "x402 payment processing is not configured.",
      503,
    );
  }

  const challenge = buildX402Challenge({
    amountBaseUnits: input.amountBaseUnits,
    resourceUrl: input.resourceUrl,
    description: input.description,
    mimeType: input.mimeType,
    config,
  });
  if (!challenge) {
    throw new HttpProblem(
      "PAYMENT_UNAVAILABLE",
      "x402 payment processing is not configured.",
      503,
    );
  }

  const parsed = parseX402SignatureHeader(request, challenge.requirements);
  assertPayloadMatchesRequirements(parsed, challenge.requirements);

  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const authHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...(config.facilitatorApiKey
      ? { Authorization: `Bearer ${config.facilitatorApiKey}` }
      : {}),
  };

  const callFacilitator = async <TResult>(
    path: "/verify" | "/settle",
  ): Promise<TResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FACILITATOR_TIMEOUT_MS);
    try {
      const response = await fetchFn(`${config.facilitatorUrl}${path}`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          x402Version: 2,
          paymentPayload: parsed.payloadForFacilitator,
          paymentRequirements: challenge.requirements,
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        throw new HttpProblem(
          "PAYMENT_SETTLEMENT_FAILED",
          `x402 facilitator ${path} returned HTTP ${response.status}${errorText ? `: ${errorText.slice(0, 160)}` : ""}`,
          response.status >= 500 ? 503 : 402,
        );
      }
      return (await response.json()) as TResult;
    } catch (error) {
      if (error instanceof HttpProblem) {
        throw error;
      }
      throw new HttpProblem(
        "PAYMENT_UNAVAILABLE",
        "x402 facilitator request failed.",
        503,
      );
    } finally {
      clearTimeout(timer);
    }
  };

  const verifyResult = await callFacilitator<X402Types.VerifyResponse>("/verify");
  if (!verifyResult.isValid) {
    throw new HttpProblem(
      "INVALID_CHALLENGE",
      verifyResult.invalidMessage ??
        verifyResult.invalidReason ??
        "x402 payment authorization was rejected.",
      402,
    );
  }

  const settleResult = await callFacilitator<X402Types.SettleResponse>("/settle");
  if (!settleResult.success || !settleResult.transaction) {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      settleResult.errorMessage ??
        settleResult.errorReason ??
        "x402 facilitator settlement did not succeed.",
      402,
    );
  }

  const challengeKeyMaterial =
    parsed.authorization?.from && parsed.authorization?.nonce
      ? `${config.network}:${parsed.authorization.from.toLowerCase()}:${parsed.authorization.nonce}`
      : parsed.rawHeader;
  const challengeId = `x402:${await sha256Hex(challengeKeyMaterial)}`;
  const encodedResponse = X402Header.encodePaymentResponse(settleResult);

  return {
    amountBaseUnits: input.amountBaseUnits,
    currencyAddress: config.asset,
    network: config.network,
    challengeId,
    receiptReference: settleResult.transaction,
    payer: settleResult.payer ?? verifyResult.payer ?? parsed.authorization?.from,
    responseHeaders: {
      [X402Types.paymentResponseHeader]: encodedResponse,
      ...(parsed.isLegacyV1
        ? { "X-PAYMENT-RESPONSE": toBase64Utf8(JSON.stringify(settleResult)) }
        : {}),
    },
  };
};
