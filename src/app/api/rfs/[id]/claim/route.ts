import { api } from "../../../../../../convex/_generated/api";
import { fetchAuthMutation } from "@/lib/auth-server";
import {
  okWrite,
  requireAuthenticatedRoute,
  withApiRequestId,
} from "@/lib/api/http";
import { logEvent } from "@/lib/observability/logger";

export async function POST(
  request: Request,
  context: RouteContext<"/api/rfs/[id]/claim">,
) {
  return withApiRequestId(request, async (requestId) => {
    const startedAt = Date.now();
    await requireAuthenticatedRoute();
    const { id } = await context.params;
    const result = await fetchAuthMutation(api.rfs.claim, {
      rfsId: id,
    });
    logEvent("info", "api.mutation", {
      requestId,
      action: "rfs_claim",
      resourceId: result.rfsId,
      nextState: result.nextState,
      durationMs: Date.now() - startedAt,
    });
    return okWrite("rfs", result.rfsId, result.nextState, {
      claimExpiresAt: result.claimExpiresAt,
    });
  });
}
