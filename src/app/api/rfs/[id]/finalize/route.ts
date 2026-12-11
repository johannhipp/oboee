import { fetchMutation } from "convex/nextjs";

import { api } from "../../../../../../convex/_generated/api";
import { getToken } from "@/lib/auth-server";
import { okWrite, withApiRequestId } from "@/lib/api/http";
import { logEvent } from "@/lib/observability/logger";

export async function POST(
  request: Request,
  context: RouteContext<"/api/rfs/[id]/finalize">,
) {
  return withApiRequestId(request, async (requestId) => {
    const startedAt = Date.now();
    const { id } = await context.params;
    const token = await getToken();
    const result = await fetchMutation(
      api.rfs.finalize,
      { rfsId: id },
      token ? { token } : {},
    );
    logEvent("info", "api.mutation", {
      requestId,
      action: "rfs_finalize",
      resourceId: result.rfsId,
      skillId: result.skillId,
      nextState: result.nextState,
      durationMs: Date.now() - startedAt,
    });
    return okWrite("rfs", result.rfsId, result.nextState, {
      skillId: result.skillId,
    });
  });
}
