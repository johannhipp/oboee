import { api } from "../../../../../convex/_generated/api";
import { fetchQuery } from "convex/nextjs";

import { toRfsDetailDto } from "@/lib/api/dto";
import { ok, withApiRequestId } from "@/lib/api/http";

export async function GET(
  request: Request,
  context: RouteContext<"/api/rfs/[id]">,
) {
  return withApiRequestId(request, async () => {
    const { id } = await context.params;
    const result = await fetchQuery(api.rfs.getPublic, { rfsId: id });
    return ok(toRfsDetailDto(result), 200, {
      "Cache-Control": "no-store",
    });
  });
}
