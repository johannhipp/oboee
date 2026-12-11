import { fetchQuery } from "convex/nextjs";

import { api } from "../../../../convex/_generated/api";
import { toMarketplacePageDto } from "@/lib/api/dto";
import { ok, withApiRequestId } from "@/lib/api/http";
import { parseMarketplaceQuery } from "@/lib/api/parsers";

export async function GET(request: Request) {
  return withApiRequestId(request, async () => {
    const result = await fetchQuery(
      api.marketplace.list,
      parseMarketplaceQuery(request.url),
    );

    return ok(toMarketplacePageDto(result));
  });
}
