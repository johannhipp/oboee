import { api } from "../../../../convex/_generated/api";
import { fetchAuthMutation } from "@/lib/auth-server";
import {
  readActiveFundingTokenAddress,
  readMaxPaymentBaseUnits,
} from "@/lib/env/server";
import { isPaymentBaseUnitsWithinCap } from "@/lib/tempo";

import {
  okWrite,
  problem,
  requireAuthenticatedRoute,
  withApiRequestId,
} from "@/lib/api/http";
import { parseCreateRfsRequest } from "@/lib/api/parsers";
import { logEvent } from "@/lib/observability/logger";

export async function POST(request: Request) {
  return withApiRequestId(request, async (requestId) => {
    const startedAt = Date.now();
    await requireAuthenticatedRoute();
    const body = await parseCreateRfsRequest(request);
    const maxBaseUnits = readMaxPaymentBaseUnits();
    if (!isPaymentBaseUnitsWithinCap(body.minimumContributionBaseUnits, maxBaseUnits)) {
      return problem(
        "INVALID_MINIMUM_CONTRIBUTION",
        `Minimum contribution must be 1..${maxBaseUnits.toString()} base units.`,
        400,
      );
    }

    const result = await fetchAuthMutation(api.rfs.create, {
      title: body.title,
      description: body.description,
      scope: body.scope,
      tags: body.tags,
      fundingThresholdBaseUnits: body.fundingThresholdBaseUnits,
      minimumContributionBaseUnits: body.minimumContributionBaseUnits,
      fundingTokenAddress: readActiveFundingTokenAddress(),
      ...(body.claimLeaseMs !== undefined
        ? { claimLeaseMs: body.claimLeaseMs }
        : {}),
      ...(body.reviewWindowMs !== undefined
        ? { reviewWindowMs: body.reviewWindowMs }
        : {}),
    });

    logEvent("info", "api.mutation", {
      requestId,
      action: "rfs_create",
      resourceId: result.rfsId,
      nextState: result.nextState,
      durationMs: Date.now() - startedAt,
    });

    return okWrite("rfs", result.rfsId, result.nextState, undefined, 201);
  });
}
