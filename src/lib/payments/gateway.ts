import { Types as X402Types } from "mppx/x402";

import type { PaymentProtocol } from "../../../shared/domain/status";
import { HttpProblem } from "../api/http";
import {
  readMppServerConfigurationOptional,
  readX402ServerConfiguration,
} from "../env/server";
import type { MppStore } from "../mpp";
import { logEvent } from "../observability/logger";
import { buildX402Challenge, verifyAndSettleX402Payment } from "./x402";
import {
  X402_BINDING_HEADER,
  createX402BindingToken,
} from "./x402-binding";

export type VerifiedGatewayPayment = {
  amountBaseUnits: bigint;
  currencyAddress: string;
  challengeId: string;
  receiptReference: string;
  principalUserId?: string;
  paymentProtocol: PaymentProtocol;
  network: string;
};

export const detectIncomingPaymentProtocol = (
  headers: Headers,
): PaymentProtocol | null => {
  const authorization = headers.get("Authorization");
  const hasMpp = Boolean(authorization && /^Payment\s/i.test(authorization));
  const hasX402V2 = Boolean(headers.get(X402Types.paymentSignatureHeader)?.trim());
  const hasX402V1 = Boolean(
    headers.get(X402Types.legacyPaymentSignatureHeader)?.trim(),
  );

  if ((hasMpp && (hasX402V2 || hasX402V1)) || (hasX402V2 && hasX402V1)) {
    throw new HttpProblem(
      "INVALID_PAYMENT_HEADERS",
      "Send only one payment protocol header per request.",
      400,
    );
  }

  if (hasMpp) {
    return "mpp";
  }
  if (hasX402V2 || hasX402V1) {
    return "x402";
  }
  return null;
};

const cloneResponseWithHeaders = (
  response: Response,
  extraHeaders: Record<string, string>,
) => {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

const resolveLazyMppContext = async (
  realm: string,
  explicitStore?: MppStore,
) => {
  if (!readMppServerConfigurationOptional()) {
    return null;
  }
  const [mppModule, mppStore] = await Promise.all([
    import("../mpp"),
    explicitStore !== undefined
      ? Promise.resolve(explicitStore)
      : import("../mpp-store").then((mod) => mod.getMppStore()),
  ]);
  const context = mppModule.getMppxContextOptional(realm, mppStore);
  return context
    ? { context, serializeChallenge: mppModule.serializeMppChallenge }
    : null;
};

export const handlePaidRequest = async (input: {
  request: Request;
  amountDecimal: string;
  amountBaseUnits: bigint;
  description: string;
  externalId?: string;
  principalUserId?: string;
  mppStore?: MppStore;
  onVerified: (payment: VerifiedGatewayPayment) => Promise<Response>;
  x402Fetch?: typeof fetch;
  requestId?: string;
}): Promise<Response> => {
  const startedAt = Date.now();
  const requestUrl = new URL(input.request.url);
  const realm = requestUrl.hostname;
  const routePathWithQuery = `${requestUrl.pathname}${requestUrl.search}`;
  const routeScope = `${input.request.method.toUpperCase()} ${routePathWithQuery}`;
  const protocol = detectIncomingPaymentProtocol(input.request.headers);
  const x402Config = readX402ServerConfiguration();
  const expectedPrincipal = input.principalUserId ?? input.externalId;

  if (protocol === "x402") {
    if (!x402Config) {
      throw new HttpProblem(
        "PAYMENT_UNAVAILABLE",
        "x402 payment processing is not configured.",
        503,
      );
    }
    try {
      const verified = await verifyAndSettleX402Payment(input.request, {
        amountBaseUnits: input.amountBaseUnits,
        resourceUrl: input.request.url,
        description: input.description,
        config: x402Config,
        ...(expectedPrincipal ? { expectedPrincipalUserId: expectedPrincipal } : {}),
        fetchImpl: input.x402Fetch,
        ...(input.requestId ? { requestId: input.requestId } : {}),
      });
      logEvent("info", "payment.verified", {
        ...(input.requestId ? { requestId: input.requestId } : {}),
        paymentProtocol: "x402",
        network: verified.network,
        amountBaseUnits: verified.amountBaseUnits,
        durationMs: Date.now() - startedAt,
      });
      const principalUserId = verified.principalUserId ?? input.principalUserId;
      const appResponse = await input.onVerified({
        amountBaseUnits: verified.amountBaseUnits,
        currencyAddress: verified.currencyAddress,
        challengeId: verified.challengeId,
        receiptReference: verified.receiptReference,
        ...(principalUserId ? { principalUserId } : {}),
        paymentProtocol: "x402",
        network: verified.network,
      });
      return cloneResponseWithHeaders(appResponse, {
        ...verified.responseHeaders,
        "Cache-Control": "private, no-store",
      });
    } catch (error) {
      logEvent("warn", "payment.failed", {
        ...(input.requestId ? { requestId: input.requestId } : {}),
        paymentProtocol: "x402",
        network: x402Config.network,
        durationMs: Date.now() - startedAt,
        error,
      });
      throw error;
    }
  }

  if (protocol === "mpp") {
    const resolvedMpp = await resolveLazyMppContext(realm, input.mppStore);
    if (!resolvedMpp) {
      throw new HttpProblem(
        "PAYMENT_UNAVAILABLE",
        "MPP payment processing is disabled.",
        503,
      );
    }
    const [
      { payment: mppPayment },
      { assertVerifiedPrincipalMatchesSession, readVerifiedPayment },
    ] = await Promise.all([import("mppx/nextjs"), import("../api/payment")]);
    const { instance: mppx, network: mppNetwork } = resolvedMpp.context;
    let appCallbackInvoked = false;
    const paidHandler = mppPayment(
      mppx.charge,
      {
        amount: input.amountDecimal,
        description: input.description,
        scope: routeScope,
        ...(input.externalId ? { externalId: input.externalId } : {}),
      },
      async (paidRequest: Request) => {
        appCallbackInvoked = true;
        const payment = readVerifiedPayment(paidRequest);
        if (
          payment.amountBaseUnits !== input.amountBaseUnits ||
          payment.currencyAddress.toLowerCase() !==
            mppNetwork.currency.toLowerCase() ||
          (payment.recipient !== undefined &&
            payment.recipient.toLowerCase() !== mppNetwork.recipient.toLowerCase())
        ) {
          logEvent("warn", "payment.failed", {
            ...(input.requestId ? { requestId: input.requestId } : {}),
            paymentProtocol: "mpp",
            network: mppNetwork.caip2,
            reason: "amount_currency_or_recipient_mismatch",
          });
          throw new HttpProblem(
            "PAYMENT_MISMATCH",
            "Verified MPP payment did not match expected amount, currency, or recipient.",
            402,
          );
        }
        logEvent("info", "payment.verified", {
          ...(input.requestId ? { requestId: input.requestId } : {}),
          paymentProtocol: "mpp",
          network: mppNetwork.caip2,
          amountBaseUnits: payment.amountBaseUnits,
          durationMs: Date.now() - startedAt,
        });
        const principalUserId = assertVerifiedPrincipalMatchesSession(
          payment.principalUserId,
          expectedPrincipal,
        );
        return input.onVerified({
          amountBaseUnits: payment.amountBaseUnits,
          currencyAddress: payment.currencyAddress,
          challengeId: payment.challengeId,
          receiptReference: payment.receiptReference,
          ...(principalUserId ? { principalUserId } : {}),
          paymentProtocol: "mpp",
          network: mppNetwork.caip2,
        });
      },
    );
    const paidResponse = await paidHandler(input.request);
    if (!appCallbackInvoked && paidResponse.status >= 400) {
      logEvent("warn", "payment.failed", {
        ...(input.requestId ? { requestId: input.requestId } : {}),
        paymentProtocol: "mpp",
        network: mppNetwork.caip2,
        status: paidResponse.status,
        durationMs: Date.now() - startedAt,
      });
    }
    return cloneResponseWithHeaders(paidResponse, {
      "Cache-Control":
        paidResponse.status < 400 ? "private, no-store" : "no-store",
    });
  }

  const resolvedMpp = await resolveLazyMppContext(realm, input.mppStore);

  if (!resolvedMpp && !x402Config) {
    throw new HttpProblem(
      "PAYMENT_UNAVAILABLE",
      "No payment protocol is configured.",
      503,
    );
  }

  const headers = new Headers();
  const accepts: Array<Record<string, unknown>> = [];
  const protocols: PaymentProtocol[] = [];

  if (resolvedMpp) {
    const { instance: mppx, network: mppNetwork } = resolvedMpp.context;
    const mppChallenge = await mppx.challenge.tempo.charge({
      amount: input.amountDecimal,
      description: input.description,
      scope: routeScope,
      ...(input.externalId ? { externalId: input.externalId } : {}),
    });
    headers.set("WWW-Authenticate", resolvedMpp.serializeChallenge(mppChallenge));
    protocols.push("mpp");
    accepts.push({
      protocol: "mpp",
      network: mppNetwork.caip2,
      networkName: mppNetwork.networkName,
      asset: mppNetwork.currency,
      recipient: mppNetwork.recipient,
      amountBaseUnits: input.amountBaseUnits.toString(),
      amountDecimal: input.amountDecimal,
    });
  }

  let principalBindingToken: string | undefined;
  if (x402Config && input.externalId) {
    principalBindingToken = await createX402BindingToken({
      principalUserId: input.externalId,
      resourcePath: routePathWithQuery,
      amountBaseUnits: input.amountBaseUnits,
      network: x402Config.network,
    });
  }

  const x402Challenge = buildX402Challenge({
    amountBaseUnits: input.amountBaseUnits,
    resourceUrl: input.request.url,
    description: input.description,
    config: x402Config,
    ...(principalBindingToken ? { principalBindingToken } : {}),
  });

  if (x402Challenge) {
    headers.set(x402Challenge.headerName, x402Challenge.headerValue);
    if (principalBindingToken) {
      headers.set(X402_BINDING_HEADER, principalBindingToken);
    }
    protocols.push("x402");
    accepts.push({
      protocol: "x402",
      ...x402Challenge.requirements,
    });
  }

  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "no-store");
  headers.set(
    "Vary",
    "Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Oboe-Access-Token, X-Oboe-Payment-Binding",
  );

  logEvent("info", "payment.challenge_issued", {
    ...(input.requestId ? { requestId: input.requestId } : {}),
    protocols,
    amountBaseUnits: input.amountBaseUnits,
    durationMs: Date.now() - startedAt,
  });

  return new Response(
    JSON.stringify({
      status: "payment_required",
      message:
        protocols.length === 2
          ? "Payment required via MPP (WWW-Authenticate) or x402 (PAYMENT-REQUIRED)."
          : protocols[0] === "x402"
            ? "Payment required via x402 (PAYMENT-REQUIRED)."
            : "Payment required via MPP (WWW-Authenticate).",
      amountBaseUnits: input.amountBaseUnits.toString(),
      amountDecimal: input.amountDecimal,
      protocols,
      accepts,
      ...(x402Challenge ? { x402: x402Challenge.paymentRequired } : {}),
    }),
    {
      status: 402,
      headers,
    },
  );
};
