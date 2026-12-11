import { fetchMutation, fetchQuery } from "convex/nextjs";

import { api } from "../../../../../../convex/_generated/api";
import { ok, problem, responseFromError } from "@/lib/api/http";
import { readVerifiedPayment } from "@/lib/api/payment";
import {
  createReceiptAccessToken,
  verifyReceiptAccessToken,
} from "@/lib/api/receipt-token";
import { getToken } from "@/lib/auth-server";
import { getMppx } from "@/lib/mpp";
import { createSignedPaymentServerCommand } from "@/lib/server-command";
import { isMvpPaymentBaseUnits } from "@/lib/tempo";
import { formatTokenBaseUnits } from "../../../../../../shared/domain/money";

export async function GET(
  request: Request,
  context: RouteContext<"/api/skills/[id]/content">,
) {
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
        });
        if (receiptAccess.valid) {
          return ok({
            resourceType: "skill",
            resourceId: receiptAccess.skillId,
            nextState: receiptAccess.status,
            accessGranted: true,
            contentMarkdown: receiptAccess.contentMarkdown,
          });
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
      return problem("NOT_FOUND", "Skill not found.", 404);
    }

    if (access.hasAccess) {
      if (access.contentMarkdown === null) {
        return problem("FORBIDDEN", "Skill access could not be verified.", 403);
      }
      return ok({
        resourceType: "skill",
        resourceId: access.skill._id,
        nextState: access.skill.status,
        accessGranted: true,
        contentMarkdown: access.contentMarkdown,
      });
    }

    if (access.skill.status !== "published") {
      return problem("INVALID_STATE", "Skill is not available for purchase.", 409);
    }

    if (!isMvpPaymentBaseUnits(access.skill.purchasePriceBaseUnits)) {
      return problem(
        "INVALID_STATE",
        "This listing is outside the MVP testnet purchase range.",
        409,
      );
    }
    const chargeAmount = formatTokenBaseUnits(
      access.skill.purchasePriceBaseUnits,
      { minimumFractionDigits: 0 },
    );
    const paidHandler = getMppx().charge({
      amount: chargeAmount,
      description: `Purchase skill ${id}`,
      ...(access.viewerUserId ? { externalId: access.viewerUserId } : {}),
    })(async (paidRequest: Request) => {
      const payment = readVerifiedPayment(paidRequest);
      const envelope = await createSignedPaymentServerCommand({
        operation: "purchase",
        resourceId: id,
        amountBaseUnits: payment.amountBaseUnits,
        currencyAddress: payment.currencyAddress,
        challengeId: payment.challengeId,
        receiptReference: payment.receiptReference,
        paymentProtocol: "mpp",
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
      });

      return ok(
        {
          resourceType: "skill",
          resourceId: access.skill!._id,
          nextState: access.skill!.status,
          accessGranted: purchase.accessGranted,
          purchaseId: purchase.purchaseId,
          receiptReference: payment.receiptReference,
          accessToken,
          contentMarkdown: purchase.contentMarkdown,
        },
        200,
        { "X-Oboe-Access-Token": accessToken },
      );
    });

    return paidHandler(request);
  } catch (error) {
    return responseFromError(error);
  }
}
