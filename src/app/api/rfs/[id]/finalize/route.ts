import { fetchMutation } from "convex/nextjs";

import { api } from "../../../../../../convex/_generated/api";
import { getToken } from "@/lib/auth-server";
import { okWrite, responseFromError } from "@/lib/api/http";

export async function POST(
  _request: Request,
  context: RouteContext<"/api/rfs/[id]/finalize">,
) {
  try {
    const { id } = await context.params;
    const token = await getToken();
    const result = await fetchMutation(
      api.rfs.finalize,
      { rfsId: id },
      token ? { token } : {},
    );
    return okWrite("rfs", result.rfsId, result.nextState, {
      skillId: result.skillId,
    });
  } catch (error) {
    return responseFromError(error);
  }
}
