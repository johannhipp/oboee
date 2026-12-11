import { api } from "../../../../../../convex/_generated/api";
import { fetchAuthMutation } from "@/lib/auth-server";
import { getActiveMaxPaymentBaseUnits } from "@/lib/mpp";
import { isPaymentBaseUnitsWithinCap } from "@/lib/tempo";
import {
  okWrite,
  problem,
  requireAuthenticatedRoute,
  withApiRequestId,
} from "@/lib/api/http";
import { parseSubmitSkillRequest } from "@/lib/api/parsers";
import { logEvent } from "@/lib/observability/logger";

export async function POST(
  request: Request,
  context: RouteContext<"/api/rfs/[id]/submit">,
) {
  return withApiRequestId(request, async (requestId) => {
    const startedAt = Date.now();
    await requireAuthenticatedRoute();
    const body = await parseSubmitSkillRequest(request);
    const maxBaseUnits = getActiveMaxPaymentBaseUnits();
    if (!isPaymentBaseUnitsWithinCap(body.purchasePriceBaseUnits, maxBaseUnits)) {
      return problem(
        "INVALID_ARGUMENT",
        `purchasePriceBaseUnits must be 1..${maxBaseUnits.toString()} base units.`,
        400,
      );
    }

    const { id } = await context.params;

    const result = await fetchAuthMutation(api.rfs.submit, {
      rfsId: id,
      contentMarkdown: body.contentMarkdown,
      summary: body.summary,
      tags: body.tags,
      purchasePriceBaseUnits: body.purchasePriceBaseUnits,
    });

    logEvent("info", "api.mutation", {
      requestId,
      action: "rfs_submit",
      resourceId: result.rfsId,
      skillId: result.skillId,
      nextState: result.nextState,
      durationMs: Date.now() - startedAt,
    });

    return okWrite("rfs", result.rfsId, result.nextState, {
      skillId: result.skillId,
      ...(result.reviewEndsAt !== undefined
        ? { reviewEndsAt: result.reviewEndsAt }
        : {}),
    });
  });
}
