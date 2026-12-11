import { api } from "../../../../../../convex/_generated/api";
import { fetchAuthMutation } from "@/lib/auth-server";
import {
  okWrite,
  requireAuthenticatedRoute,
  withApiRequestId,
} from "@/lib/api/http";
import { parseReviewRequest } from "@/lib/api/parsers";
import { logEvent } from "@/lib/observability/logger";

export async function POST(
  request: Request,
  context: RouteContext<"/api/rfs/[id]/review">,
) {
  return withApiRequestId(request, async (requestId) => {
    const startedAt = Date.now();
    await requireAuthenticatedRoute();
    const body = await parseReviewRequest(request);
    const { id } = await context.params;
    const result = await fetchAuthMutation(api.rfs.review, {
      rfsId: id,
      decision: body.decision,
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
    });

    logEvent("info", "api.mutation", {
      requestId,
      action: "rfs_review",
      resourceId: result.rfsId,
      skillId: result.skillId,
      decision: body.decision,
      nextState: result.nextState,
      durationMs: Date.now() - startedAt,
    });

    return okWrite("rfs", result.rfsId, result.nextState, {
      skillId: result.skillId,
      approveWeightBaseUnits: result.approveWeightBaseUnits,
      rejectWeightBaseUnits: result.rejectWeightBaseUnits,
      totalEligibleWeightBaseUnits: result.totalEligibleWeightBaseUnits,
    });
  });
}
