import { api } from "../../../../../../convex/_generated/api";
import { fetchAuthMutation } from "@/lib/auth-server";
import {
  okWrite,
  requireAuthenticatedRoute,
  responseFromError,
} from "@/lib/api/http";
import { parseReviewRequest } from "@/lib/api/parsers";

export async function POST(
  request: Request,
  context: RouteContext<"/api/rfs/[id]/review">,
) {
  try {
    await requireAuthenticatedRoute();
    const body = await parseReviewRequest(request);
    const { id } = await context.params;
    const result = await fetchAuthMutation(api.rfs.review, {
      rfsId: id,
      decision: body.decision,
      ...(body.reason !== undefined ? { reason: body.reason } : {}),
    });

    return okWrite("rfs", result.rfsId, result.nextState, {
      skillId: result.skillId,
      approveWeightBaseUnits: result.approveWeightBaseUnits,
      rejectWeightBaseUnits: result.rejectWeightBaseUnits,
      totalEligibleWeightBaseUnits: result.totalEligibleWeightBaseUnits,
    });
  } catch (error) {
    return responseFromError(error);
  }
}
