import { Types as X402Types } from "mppx/x402";

import type { PaymentProtocol } from "../../../shared/domain/status";
import { readVerifiedPayment } from "../api/payment";
import { readX402ServerConfiguration } from "../env/server";
import { getActiveMppNetworkInfo, getMppx } from "../mpp";
import { buildX402Challenge, verifyAndSettleX402Payment } from "./x402";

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
  if (authorization && /^Payment\s/i.test(authorization)) {
    return "mpp";
  }
  if (
    headers.get(X402Types.paymentSignatureHeader) ||
    headers.get(X402Types.legacyPaymentSignatureHeader)
  ) {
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

export const handlePaidRequest = async (input: {
  request: Request;
  amountDecimal: string;
  amountBaseUnits: bigint;
  description: string;
  externalId?: string;
  principalUserId?: string;
  onVerified: (payment: VerifiedGatewayPayment) => Promise<Response>;
  x402Fetch?: typeof fetch;
}): Promise<Response> => {
  const protocol = detectIncomingPaymentProtocol(input.request.headers);

  if (protocol === "x402") {
    const verified = await verifyAndSettleX402Payment(input.request, {
      amountBaseUnits: input.amountBaseUnits,
      resourceUrl: input.request.url,
      description: input.description,
      fetchImpl: input.x402Fetch,
    });
    const appResponse = await input.onVerified({
      amountBaseUnits: verified.amountBaseUnits,
      currencyAddress: verified.currencyAddress,
      challengeId: verified.challengeId,
      receiptReference: verified.receiptReference,
      ...(input.principalUserId
        ? { principalUserId: input.principalUserId }
        : {}),
      paymentProtocol: "x402",
      network: verified.network,
    });
    return cloneResponseWithHeaders(appResponse, verified.responseHeaders);
  }

  if (protocol === "mpp") {
    const mppNetwork = getActiveMppNetworkInfo();
    const paidHandler = getMppx().charge({
      amount: input.amountDecimal,
      description: input.description,
      ...(input.externalId ? { externalId: input.externalId } : {}),
    })(async (paidRequest: Request) => {
      const payment = readVerifiedPayment(paidRequest);
      return input.onVerified({
        amountBaseUnits: payment.amountBaseUnits,
        currencyAddress: payment.currencyAddress,
        challengeId: payment.challengeId,
        receiptReference: payment.receiptReference,
        ...(payment.principalUserId
          ? { principalUserId: payment.principalUserId }
          : input.principalUserId
            ? { principalUserId: input.principalUserId }
            : {}),
        paymentProtocol: "mpp",
        network: mppNetwork.caip2,
      });
    });
    return paidHandler(input.request);
  }

  // Unpaid request: return a single unified 402 carrying BOTH MPP and x402 challenges.
  const mppNetwork = getActiveMppNetworkInfo();
  const mpp402 = await getMppx().charge({
    amount: input.amountDecimal,
    description: input.description,
    ...(input.externalId ? { externalId: input.externalId } : {}),
  })(() => new Response("ok"))(input.request);

  const headers = new Headers(mpp402.headers);
  headers.set("Content-Type", "application/json");
  headers.set("Cache-Control", "no-store");
  headers.set(
    "Vary",
    "Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Oboe-Access-Token",
  );

  const x402Config = readX402ServerConfiguration();
  const x402Challenge = buildX402Challenge({
    amountBaseUnits: input.amountBaseUnits,
    resourceUrl: input.request.url,
    description: input.description,
    config: x402Config,
  });

  if (x402Challenge) {
    headers.set(x402Challenge.headerName, x402Challenge.headerValue);
  }

  const accepts = [
    {
      protocol: "mpp",
      network: mppNetwork.caip2,
      networkName: mppNetwork.networkName,
      asset: mppNetwork.currency,
      recipient: mppNetwork.recipient,
      amountBaseUnits: input.amountBaseUnits.toString(),
      amountDecimal: input.amountDecimal,
    },
    ...(x402Challenge
      ? [
          {
            protocol: "x402",
            ...x402Challenge.requirements,
          },
        ]
      : []),
  ];

  return new Response(
    JSON.stringify({
      status: "payment_required",
      message: "Payment required via MPP (WWW-Authenticate) or x402 (PAYMENT-REQUIRED).",
      amountBaseUnits: input.amountBaseUnits.toString(),
      amountDecimal: input.amountDecimal,
      protocols: x402Challenge ? ["mpp", "x402"] : ["mpp"],
      accepts,
      ...(x402Challenge ? { x402: x402Challenge.paymentRequired } : {}),
    }),
    {
      status: 402,
      headers,
    },
  );
};
