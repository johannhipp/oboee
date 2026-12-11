import { fetchMutation, fetchQuery } from "convex/nextjs";

import { api } from "../../../../../../convex/_generated/api";
import { ok, problem, responseFromError } from "@/lib/api/http";
import {
  createReceiptAccessToken,
  verifyReceiptAccessToken,
} from "@/lib/api/receipt-token";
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
import { formatTokenBaseUnits } from "../../../../../../shared/domain/money";

const PRIVATE_CONTENT_HEADERS = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie, Authorization, PAYMENT-SIGNATURE, X-PAYMENT, X-Oboe-Access-Token",
} as const;

export async function GET(
  request: Request,
  context: RouteContext<"/api/skills/[id]/content">,
) {
  const requestId = getOrCreateRequestId(request);
  try {
    const { id } = await context.params;

    const receiptAccessToken = request.headers.get("X-Oboe-Access-Token");
    if (receiptAccessToken) {
      const verifiedToken = await verifyReceiptAccessToken(receiptAccessToken, id);
      if (verifiedToken) {
        const receiptAccess = await fetchQuery(api.purchases.verifyReceiptAccess, {
          skillId: id,
          purchaseId: verifiedToken.purchaseId,
          receiptReference: verifiedToken.receiptReference,
          network: verifiedToken.network,
        });
        if (receiptAccess.valid) {
          logEvent("info", "skill.receipt_token_access", {
            requestId,
            skillId: receiptAccess.skillId,
            purchaseId: verifiedToken.purchaseId,
          });
          return withRequestId(
            ok(
              {
                resourceType: "skill",
                resourceId: receiptAccess.skillId,
                nextState: receiptAccess.status,
                accessGranted: true,
                contentMarkdown: receiptAccess.contentMarkdown,
              },
              200,
              PRIVATE_CONTENT_HEADERS,
            ),
            requestId,
          );
        }
      }
    }

    const token = await getToken();
    const convexOptions = token ? { token } : {};
    const access = await fetchQuery(
      api.purchases.getContentAccessContext,
      { skillId: id },
      convexOptions,
    );

    if (!access.skill) {
      return withRequestId(problem("NOT_FOUND", "Skill not found.", 404), requestId);
    }

    if (access.hasAccess) {
      if (access.contentMarkdown === null) {
        return withRequestId(
          problem("FORBIDDEN", "Skill access could not be verified.", 403),
          requestId,
        );
      }
      return withRequestId(
        ok(
          {
            resourceType: "skill",
            resourceId: access.skill._id,
            nextState: access.skill.status,
            accessGranted: true,
            contentMarkdown: access.contentMarkdown,
          },
          200,
          PRIVATE_CONTENT_HEADERS,
        ),
        requestId,
      );
    }

    if (access.skill.status !== "published") {
      return withRequestId(
        problem("INVALID_STATE", "Skill is not available for purchase.", 409),
        requestId,
      );
    }

    const maxBaseUnits = getActiveMaxPaymentBaseUnits();
    if (!isPaymentBaseUnitsWithinCap(access.skill.purchasePriceBaseUnits, maxBaseUnits)) {
      return withRequestId(
        problem(
          "INVALID_STATE",
          `This listing is outside the active payment cap (${maxBaseUnits.toString()} base units).`,
          409,
        ),
        requestId,
      );
    }

    const chargeAmount = formatTokenBaseUnits(
      access.skill.purchasePriceBaseUnits,
      { minimumFractionDigits: 0 },
    );

    const mppStore = await getMppStore();
    const response = await handlePaidRequest({
      request,
      amountDecimal: chargeAmount,
      amountBaseUnits: access.skill.purchasePriceBaseUnits,
      description: `Purchase skill ${id}`,
      requestId,
      ...(mppStore ? { mppStore } : {}),
      ...(access.viewerUserId
        ? {
            externalId: access.viewerUserId,
            principalUserId: access.viewerUserId,
          }
        : {}),
      onVerified: async (payment) => {
        const envelope = await createSignedPaymentServerCommand({
          operation: "purchase",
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
        const purchase = await fetchMutation(
          api.paymentIngress.record,
          envelope,
          convexOptions,
        );
        if (purchase.operation !== "purchase") {
          throw new Error("Payment ingress returned the wrong operation.");
        }

        const accessToken = await createReceiptAccessToken({
          skillId: access.skill!._id,
          purchaseId: purchase.purchaseId,
          receiptReference: payment.receiptReference,
          network: payment.network,
        });

        logEvent("info", "skill.purchase_completed", {
          requestId,
          skillId: access.skill!._id,
          purchaseId: purchase.purchaseId,
          paymentProtocol: payment.paymentProtocol,
          network: payment.network,
        });

        return ok(
          {
            resourceType: "skill",
            resourceId: access.skill!._id,
            nextState: access.skill!.status,
            accessGranted: purchase.accessGranted,
            purchaseId: purchase.purchaseId,
            receiptReference: payment.receiptReference,
            paymentProtocol: payment.paymentProtocol,
            network: payment.network,
            accessToken,
            contentMarkdown: purchase.contentMarkdown,
          },
          200,
          {
            ...PRIVATE_CONTENT_HEADERS,
            "X-Oboe-Access-Token": accessToken,
          },
        );
      },
    });
    return withRequestId(response, requestId);
  } catch (error) {
    return responseFromError(error, requestId);
  }
}
