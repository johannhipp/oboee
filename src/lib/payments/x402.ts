import { Header as X402Header, Types as X402Types } from "mppx/x402";
import { verifyTypedData } from "viem";

import { normalizeEvmAddress } from "../../../shared/domain/strings";
import { HttpProblem } from "../api/http";
import { PaymentCredentialError } from "../api/payment-credential-error";
import { readX402ServerConfiguration } from "../env/server";
import { logEvent } from "../observability/logger";
import { X402_BINDING_HEADER, verifyX402BindingToken } from "./x402-binding";

const FACILITATOR_TIMEOUT_MS = 12_000;
const HEX_BYTES_PATTERN = /^0x[0-9a-fA-F]+$/;
const EOA_SIGNATURE_PATTERN = /^0x[0-9a-fA-F]{130}$/;
const BYTES32_HEX_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const TX_HASH_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const UINT_STRING_PATTERN = /^(?:0|[1-9]\d*)$/;
const AUTH_CLOCK_SKEW_SECONDS = BigInt(30);
const MAX_X402_HEADER_LENGTH = 16_384;
const MAX_X402_SIGNATURE_HEX_LENGTH = 4_096;
const MAX_UINT256 = (BigInt(1) << BigInt(256)) - BigInt(1);

const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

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
  principalUserId?: string;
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
  principalBindingToken?: string;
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
    ...(input.principalBindingToken
      ? {
          extensions: {
            oboeBinding: {
              info: { token: input.principalBindingToken },
              schema: {
                type: "object",
                properties: {
                  token: { type: "string" },
                },
                required: ["token"],
              },
            },
          },
        }
      : {}),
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
  resourceUrl?: string;
  bindingToken?: string;
  signature?: string;
  authorization?: {
    from?: string;
    to?: string;
    value?: string;
    validAfter?: string;
    validBefore?: string;
    nonce?: string;
  };
  accepted?: {
    scheme?: string;
    network?: string;
    amount?: string;
    asset?: string;
    payTo?: string;
    extra?: unknown;
  };
};

const readBindingExtensionToken = (parsed: Record<string, unknown>) => {
  const extensions =
    parsed.extensions && typeof parsed.extensions === "object"
      ? (parsed.extensions as Record<string, unknown>)
      : undefined;
  const oboeBinding =
    extensions?.oboeBinding && typeof extensions.oboeBinding === "object"
      ? (extensions.oboeBinding as Record<string, unknown>)
      : undefined;
  const info =
    oboeBinding?.info && typeof oboeBinding.info === "object"
      ? (oboeBinding.info as Record<string, unknown>)
      : undefined;
  return typeof info?.token === "string" && info.token.trim()
    ? info.token.trim()
    : undefined;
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
  if (rawHeader.trim().length > MAX_X402_HEADER_LENGTH) {
    throw new PaymentCredentialError(
      "x402 payment signature header exceeds maximum allowed size.",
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
  const signature =
    typeof innerPayload?.signature === "string"
      ? innerPayload.signature.trim()
      : undefined;
  const bindingToken = readBindingExtensionToken(parsed);

  if (isLegacyV1) {
    if (parsed.x402Version === 2) {
      throw new PaymentCredentialError(
        "x402 v2 payment payload must use PAYMENT-SIGNATURE.",
      );
    }
    if (parsed.x402Version !== undefined && parsed.x402Version !== 1) {
      throw new PaymentCredentialError(
        "X-PAYMENT must contain an x402 v1 payment payload.",
      );
    }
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
      bindingToken,
      signature,
      authorization,
    };
  }

  if (parsed.x402Version !== 2) {
    throw new PaymentCredentialError(
      "PAYMENT-SIGNATURE must contain an x402 v2 payment payload.",
    );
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
  const resource =
    parsed.resource && typeof parsed.resource === "object"
      ? (parsed.resource as Record<string, unknown>)
      : undefined;
  const resourceUrl =
    typeof resource?.url === "string" ? resource.url.trim() : undefined;

  return {
    isLegacyV1: false,
    rawHeader,
    payloadForFacilitator: parsed,
    claimedScheme: accepted.scheme ?? "",
    claimedNetwork: normalizeNetworkId(accepted.network ?? ""),
    resourceUrl,
    bindingToken,
    signature,
    authorization,
    accepted,
  };
};

const assertSameEndpointUrl = (claimedUrl: string, expectedUrl: string) => {
  let claimed: URL;
  let expected: URL;
  try {
    claimed = new URL(claimedUrl);
    expected = new URL(expectedUrl);
  } catch {
    throw new PaymentCredentialError("x402 payment resource URL is invalid.");
  }
  if (
    claimed.origin !== expected.origin ||
    claimed.pathname !== expected.pathname ||
    claimed.search !== expected.search
  ) {
    throw new PaymentCredentialError(
      "x402 payment resource URL does not match this endpoint.",
    );
  }
};

const assertPayloadMatchesRequirements = (
  parsed: ParsedX402Header,
  requirements: X402Types.PaymentRequirements,
  expectedResourceUrl: string,
  nowMs: number,
) => {
  if (parsed.claimedScheme !== "exact") {
    throw new PaymentCredentialError("x402 payment scheme must be exact.");
  }
  if (parsed.claimedNetwork !== requirements.network.toLowerCase()) {
    throw new PaymentCredentialError(
      `x402 payment network mismatch (expected ${requirements.network}).`,
    );
  }
  if (!parsed.isLegacyV1 && !parsed.resourceUrl) {
    throw new PaymentCredentialError(
      "x402 v2 payment payload must include its resource URL.",
    );
  }
  if (parsed.resourceUrl) {
    assertSameEndpointUrl(parsed.resourceUrl, expectedResourceUrl);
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
    if (
      parsed.accepted.extra &&
      typeof parsed.accepted.extra === "object" &&
      !Array.isArray(parsed.accepted.extra) &&
      requirements.extra
    ) {
      const claimedExtra = parsed.accepted.extra as Record<string, unknown>;
      for (const field of ["name", "version", "assetTransferMethod"] as const) {
        const claimedValue = claimedExtra[field];
        const expectedValue = requirements.extra[field];
        if (
          claimedValue !== undefined &&
          (typeof claimedValue !== "string" || claimedValue !== expectedValue)
        ) {
          throw new PaymentCredentialError(
            "x402 payment asset transfer metadata mismatch.",
          );
        }
      }
    }
  }

  const auth = parsed.authorization;
  if (!auth) {
    throw new PaymentCredentialError(
      "x402 payment payload must include EIP-3009 authorization fields.",
    );
  }
  const from = auth.from ? normalizeEvmAddress(auth.from) : null;
  if (!from) {
    throw new PaymentCredentialError(
      "x402 authorization payer address is invalid.",
    );
  }
  const to = auth.to ? normalizeEvmAddress(auth.to) : null;
  if (!to || to !== requirements.payTo.toLowerCase()) {
    throw new PaymentCredentialError(
      "x402 authorization recipient does not match escrow.",
    );
  }
  if (auth.value !== requirements.amount) {
    throw new PaymentCredentialError(
      "x402 authorization amount does not match required charge.",
    );
  }
  if (
    typeof auth.nonce !== "string" ||
    !HEX_BYTES_PATTERN.test(auth.nonce.trim()) ||
    auth.nonce.trim().length < 4
  ) {
    throw new PaymentCredentialError(
      "x402 authorization nonce must be a valid hex value.",
    );
  }
  const validAfterRaw = auth.validAfter === undefined ? undefined : String(auth.validAfter);
  const validBeforeRaw = auth.validBefore === undefined ? undefined : String(auth.validBefore);
  if (
    !validAfterRaw ||
    !validBeforeRaw ||
    !UINT_STRING_PATTERN.test(validAfterRaw) ||
    !UINT_STRING_PATTERN.test(validBeforeRaw)
  ) {
    throw new PaymentCredentialError(
      "x402 authorization validity timestamps must be unsigned integers.",
    );
  }
  const nowSeconds = BigInt(Math.floor(nowMs / 1000));
  const validAfter = BigInt(validAfterRaw);
  const validBefore = BigInt(validBeforeRaw);
  if (validAfter > MAX_UINT256 || validBefore > MAX_UINT256) {
    throw new PaymentCredentialError(
      "x402 authorization validity timestamps exceed uint256.",
    );
  }
  if (validBefore <= validAfter) {
    throw new PaymentCredentialError(
      "x402 authorization validity window is inverted.",
    );
  }
  if (validAfter > nowSeconds + AUTH_CLOCK_SKEW_SECONDS) {
    throw new PaymentCredentialError(
      "x402 authorization is not yet valid.",
    );
  }
  if (validBefore <= nowSeconds) {
    throw new PaymentCredentialError(
      "x402 authorization has expired.",
    );
  }
  if (
    validBefore >
    nowSeconds +
      BigInt(requirements.maxTimeoutSeconds) +
      AUTH_CLOCK_SKEW_SECONDS
  ) {
    throw new PaymentCredentialError(
      "x402 authorization exceeds the maximum payment timeout.",
    );
  }
  if (
    !parsed.signature ||
    !HEX_BYTES_PATTERN.test(parsed.signature) ||
    parsed.signature.length % 2 !== 0 ||
    parsed.signature.length < 132 ||
    parsed.signature.length > MAX_X402_SIGNATURE_HEX_LENGTH
  ) {
    throw new PaymentCredentialError(
      "x402 payment signature must be a valid hex signature.",
    );
  }
};

const verifyLocalEip3009Authorization = async (
  parsed: ParsedX402Header,
  config: X402Config,
) => {
  const signature = parsed.signature!;
  if (!EOA_SIGNATURE_PATTERN.test(signature)) {
    // Non-65-byte signatures (e.g. ERC-1271 contract wallets) are verified on-chain by facilitator.
    return;
  }

  const auth = parsed.authorization!;
  const nonce = auth.nonce!.trim();
  if (!BYTES32_HEX_PATTERN.test(nonce)) {
    throw new PaymentCredentialError(
      "x402 EIP-3009 authorization nonce must be a 32-byte hex string.",
    );
  }

  const from = normalizeEvmAddress(auth.from!)!;
  const to = normalizeEvmAddress(auth.to!)!;
  let verified = false;
  try {
    verified = await verifyTypedData({
      address: from,
      domain: {
        name: config.tokenName,
        version: config.tokenVersion,
        chainId: config.chainId,
        verifyingContract: config.asset,
      },
      types: EIP3009_TYPES,
      primaryType: "TransferWithAuthorization",
      message: {
        from,
        to,
        value: BigInt(auth.value!),
        validAfter: BigInt(String(auth.validAfter!)),
        validBefore: BigInt(String(auth.validBefore!)),
        nonce: nonce.toLowerCase() as `0x${string}`,
      },
      signature: signature as `0x${string}`,
    });
  } catch {
    verified = false;
  }

  if (!verified) {
    throw new HttpProblem(
      "INVALID_CHALLENGE",
      "x402 EIP-3009 authorization signature does not match payer.",
      402,
    );
  }
};

const parseVerifyResponse = (raw: unknown): X402Types.VerifyResponse => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator returned an invalid verify response.",
      502,
    );
  }
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.isValid !== "boolean") {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator verify response omitted isValid.",
      502,
    );
  }
  if (candidate.payer !== undefined && typeof candidate.payer !== "string") {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator verify response included a malformed payer.",
      502,
    );
  }
  return candidate as X402Types.VerifyResponse;
};

const parseSettleResponse = (
  raw: unknown,
  expectedNetwork: string,
  requestId?: string,
): X402Types.SettleResponse => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator returned an invalid settle response.",
      502,
    );
  }
  const candidate = raw as Record<string, unknown>;
  if (candidate.success !== true) {
    const reason =
      typeof candidate.errorMessage === "string"
        ? candidate.errorMessage
        : typeof candidate.errorReason === "string"
          ? candidate.errorReason
          : undefined;
    logEvent("warn", "x402.facilitator_rejected", {
      ...(requestId ? { requestId } : {}),
      path: "/settle",
      ...(reason ? { reason } : {}),
    });
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator settlement did not succeed.",
      402,
    );
  }
  if (
    typeof candidate.transaction !== "string" ||
    !TX_HASH_PATTERN.test(candidate.transaction.trim())
  ) {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator returned a malformed transaction hash.",
      502,
    );
  }
  if (
    typeof candidate.network !== "string" ||
    normalizeNetworkId(candidate.network) !== expectedNetwork.toLowerCase()
  ) {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      `x402 facilitator settled on unexpected network (${typeof candidate.network === "string" ? candidate.network : "missing"}).`,
      502,
    );
  }
  if (candidate.payer !== undefined && typeof candidate.payer !== "string") {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator settle response included a malformed payer.",
      502,
    );
  }
  return candidate as X402Types.SettleResponse;
};

export const verifyAndSettleX402Payment = async (
  request: Request,
  input: {
    amountBaseUnits: bigint;
    resourceUrl: string;
    description: string;
    mimeType?: string;
    config?: X402Config | null;
    expectedPrincipalUserId?: string;
    fetchImpl?: typeof fetch;
    nowMs?: number;
    requestId?: string;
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

  const nowMs = input.nowMs ?? Date.now();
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
  if (parsed.isLegacyV1 && config.mode === "mainnet") {
    throw new HttpProblem(
      "INVALID_CHALLENGE",
      "Legacy x402 v1 (X-PAYMENT) is disabled in mainnet mode; use PAYMENT-SIGNATURE (x402 v2).",
      402,
    );
  }
  assertPayloadMatchesRequirements(
    parsed,
    challenge.requirements,
    input.resourceUrl,
    nowMs,
  );
  await verifyLocalEip3009Authorization(parsed, config);

  const headerBinding = request.headers.get(X402_BINDING_HEADER)?.trim();
  if (
    headerBinding &&
    parsed.bindingToken &&
    headerBinding !== parsed.bindingToken
  ) {
    throw new HttpProblem(
      "INVALID_CHALLENGE",
      "x402 principal binding token mismatch.",
      402,
    );
  }
  const rawBindingToken = headerBinding || parsed.bindingToken;
  let principalUserId: string | undefined;
  if (rawBindingToken) {
    const expectedUrl = new URL(input.resourceUrl);
    const resourcePath = `${expectedUrl.pathname}${expectedUrl.search}`;
    const verifiedPrincipal = await verifyX402BindingToken(rawBindingToken, {
      resourcePath,
      amountBaseUnits: input.amountBaseUnits,
      network: config.network,
      now: nowMs,
    });
    if (!verifiedPrincipal) {
      throw new HttpProblem(
        "INVALID_CHALLENGE",
        "x402 principal binding token is invalid or expired.",
        402,
      );
    }
    if (
      input.expectedPrincipalUserId &&
      verifiedPrincipal !== input.expectedPrincipalUserId.trim()
    ) {
      throw new HttpProblem(
        "FORBIDDEN",
        "x402 principal binding token does not match the authenticated session.",
        403,
      );
    }
    principalUserId = verifiedPrincipal;
  }

  const fetchFn = input.fetchImpl ?? globalThis.fetch;
  const authHeaders: Record<string, string> = {
    "Content-Type": "application/json",
    ...(config.facilitatorApiKey
      ? { Authorization: `Bearer ${config.facilitatorApiKey}` }
      : {}),
  };

  const callFacilitator = async (path: "/verify" | "/settle"): Promise<unknown> => {
    const controller = new AbortController();
    const startedAt = Date.now();
    const timer = setTimeout(() => controller.abort(), FACILITATOR_TIMEOUT_MS);
    try {
      const response = await fetchFn(`${config.facilitatorUrl}${path}`, {
        method: "POST",
        headers: authHeaders,
        redirect: "error",
        body: JSON.stringify({
          x402Version: 2,
          paymentPayload: parsed.payloadForFacilitator,
          paymentRequirements: challenge.requirements,
        }),
        signal: controller.signal,
      });
      const durationMs = Date.now() - startedAt;
      logEvent(response.ok ? "info" : "warn", "x402.facilitator_call", {
        ...(input.requestId ? { requestId: input.requestId } : {}),
        path,
        status: response.status,
        durationMs,
        ok: response.ok,
      });
      if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        if (errorText) {
          logEvent("warn", "x402.facilitator_error_body", {
            ...(input.requestId ? { requestId: input.requestId } : {}),
            path,
            status: response.status,
            excerpt: errorText.slice(0, 160),
          });
        }
        throw new HttpProblem(
          "PAYMENT_SETTLEMENT_FAILED",
          `x402 facilitator ${path} returned HTTP ${response.status}.`,
          response.status >= 500 ? 503 : 402,
        );
      }
      return await response.json();
    } catch (error) {
      if (error instanceof HttpProblem) {
        throw error;
      }
      logEvent("warn", "x402.facilitator_call", {
        ...(input.requestId ? { requestId: input.requestId } : {}),
        path,
        status: 503,
        durationMs: Date.now() - startedAt,
        ok: false,
      });
      throw new HttpProblem(
        "PAYMENT_UNAVAILABLE",
        "x402 facilitator request failed.",
        503,
      );
    } finally {
      clearTimeout(timer);
    }
  };

  const auth = parsed.authorization!;
  const expectedPayer = auth.from!.trim().toLowerCase();

  const verifyResult = parseVerifyResponse(await callFacilitator("/verify"));
  if (
    verifyResult.payer &&
    verifyResult.payer.trim().toLowerCase() !== expectedPayer
  ) {
    throw new HttpProblem(
      "INVALID_CHALLENGE",
      "x402 facilitator payer does not match signed authorization.",
      402,
    );
  }
  if (!verifyResult.isValid) {
    const reason = verifyResult.invalidMessage ?? verifyResult.invalidReason;
    logEvent("warn", "x402.facilitator_rejected", {
      ...(input.requestId ? { requestId: input.requestId } : {}),
      path: "/verify",
      ...(reason ? { reason } : {}),
    });
    throw new HttpProblem(
      "INVALID_CHALLENGE",
      "x402 payment authorization was rejected.",
      402,
    );
  }

  const settleResult = parseSettleResponse(
    await callFacilitator("/settle"),
    config.network,
    input.requestId,
  );
  if (
    settleResult.payer &&
    settleResult.payer.trim().toLowerCase() !== expectedPayer
  ) {
    throw new HttpProblem(
      "PAYMENT_SETTLEMENT_FAILED",
      "x402 facilitator settlement payer does not match signed authorization.",
      502,
    );
  }
  const challengeKeyMaterial = `${config.network.toLowerCase()}:${auth.from!.trim().toLowerCase()}:${auth.nonce!.trim().toLowerCase()}`;
  const challengeId = `x402:${await sha256Hex(challengeKeyMaterial)}`;
  const encodedResponse = X402Header.encodePaymentResponse(settleResult);

  return {
    amountBaseUnits: input.amountBaseUnits,
    currencyAddress: config.asset,
    network: config.network,
    challengeId,
    receiptReference: settleResult.transaction.trim().toLowerCase(),
    payer: settleResult.payer ?? verifyResult.payer ?? auth.from,
    ...(principalUserId ? { principalUserId } : {}),
    responseHeaders: {
      [X402Types.paymentResponseHeader]: encodedResponse,
      ...(parsed.isLegacyV1
        ? { "X-PAYMENT-RESPONSE": toBase64Utf8(JSON.stringify(settleResult)) }
        : {}),
    },
  };
};
