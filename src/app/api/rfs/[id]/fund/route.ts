import { fetchMutation, fetchQuery } from "convex/nextjs";

import { api } from "../../../../../../convex/_generated/api";
import { okWrite, problem, responseFromError } from "@/lib/api/http";
import { parseFundRequest } from "@/lib/api/parsers";
import { getToken } from "@/lib/auth-server";
import { getActiveMaxPaymentBaseUnits } from "@/lib/mpp";
import { getMppStore } from "@/lib/mpp-store";
import {
  getOrCreateRequestId,
  logEvent,
  withRequestId,
} from "@/lib/observability/logger";
import { handlePaidRequest } from "@/lib/payments/gateway";
import { createSignedPaymentServerCommand } from "@/lib/server-command";
import { isPaymentBaseUnitsWithinCap } from "@/lib/tempo";

export const canAttemptFundingPayment = (
  rfsStatus: string,
  authorization: string | null,
  paymentSignature?: string | null,
  legacyXPayment?: string | null,
) =>
  rfsStatus === "open" ||
  /^Payment\s/i.test(authorization ?? "") ||
  Boolean(paymentSignature?.trim() || legacyXPayment?.trim());

export const preventClosedFundingChallenge = (
  rfsStatus: string,
  response: Response,
) => {
  if (rfsStatus !== "open" && response.status === 402) {
    return problem("INVALID_STATE", "RFS can only be funded while open.", 409);
  }

  return response;
};

export async function POST(
  request: Request,
  context: RouteContext<"/api/rfs/[id]/fund">,
) {
  const requestId = getOrCreateRequestId(request);
  try {
    const body = await parseFundRequest(request.clone());
    const maxBaseUnits = getActiveMaxPaymentBaseUnits();
    if (!isPaymentBaseUnitsWithinCap(body.amountBaseUnits, maxBaseUnits)) {
      return withRequestId(
        problem(
          "INVALID_ARGUMENT",
          `Payment amount must be 1..${maxBaseUnits.toString()} base units.`,
          400,
        ),
        requestId,
      );
    }

    const { id } = await context.params;
    const token = await getToken();
    const convexOptions = token ? { token } : {};
    const { viewerUserId, rfs } = await fetchQuery(
      api.rfs.getFundingContext,
      { rfsId: id },
      convexOptions,
    );

    if (
      !canAttemptFundingPayment(
        rfs.status,
        request.headers.get("Authorization"),
        request.headers.get("PAYMENT-SIGNATURE"),
        request.headers.get("X-PAYMENT"),
      )
    ) {
      return withRequestId(
        problem("INVALID_STATE", "RFS can only be funded while open.", 409),
        requestId,
      );
    }
    if (body.amountBaseUnits < rfs.minimumContributionBaseUnits) {
      return withRequestId(
        problem(
          "INVALID_AMOUNT",
          "Contribution amount is below the minimum contribution.",
          400,
        ),
        requestId,
      );
    }

    const mppStore = await getMppStore();
    const paymentResponse = await handlePaidRequest({
      request,
      amountDecimal: body.amount,
      amountBaseUnits: body.amountBaseUnits,
      description: `Fund RFS ${id}`,
      requestId,
      ...(mppStore ? { mppStore } : {}),
      ...(viewerUserId
        ? { externalId: viewerUserId, principalUserId: viewerUserId }
        : {}),
      onVerified: async (payment) => {
        const envelope = await createSignedPaymentServerCommand({
          operation: "fund",
          resourceId: id,
          amountBaseUnits: payment.amountBaseUnits,
          currencyAddress: payment.currencyAddress,
          challengeId: payment.challengeId,
          receiptReference: payment.receiptReference,
          paymentProtocol: payment.paymentProtocol,
          network: payment.network,
          ...(payment.principalUserId
            ? { principalUserId: payment.principalUserId }
            : {}),
        });
        const result = await fetchMutation(
          api.paymentIngress.record,
          envelope,
          convexOptions,
        );
        if (result.operation !== "fund") {
          throw new Error("Payment ingress returned the wrong operation.");
        }

        if (result.outcome === "refund_due" || !result.contributionId) {
          logEvent("warn", "payment.refund_due", {
            requestId,
            rfsId: id,
            refundObligationId: result.refundObligationId ?? null,
            rfsNextState: result.rfsNextState,
            paymentProtocol: payment.paymentProtocol,
            network: payment.network,
            amountBaseUnits: payment.amountBaseUnits,
          });
          return problem(
            "REFUND_DUE",
            "Payment settled after funding closed; a refund obligation was recorded.",
            409,
            undefined,
            {
              refundObligationId: result.refundObligationId ?? null,
              rfsNextState: result.rfsNextState,
            },
          );
        }

        return okWrite("contribution", result.contributionId, result.rfsNextState, {
          outcome: result.outcome,
          paymentProtocol: payment.paymentProtocol,
          network: payment.network,
        });
      },
    });

    return withRequestId(
      preventClosedFundingChallenge(rfs.status, paymentResponse),
      requestId,
    );
  } catch (error) {
    return responseFromError(error, requestId);
  }
}
