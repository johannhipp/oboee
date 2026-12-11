import { api } from "../../../../convex/_generated/api";
import { fetchAuthMutation } from "@/lib/auth-server";
import {
  getActiveMaxPaymentBaseUnits,
  getMppFundingTokenAddress,
} from "@/lib/mpp";
import { isPaymentBaseUnitsWithinCap } from "@/lib/tempo";

import {
  okWrite,
  problem,
  requireAuthenticatedRoute,
  responseFromError,
} from "@/lib/api/http";
import { parseCreateRfsRequest } from "@/lib/api/parsers";

export async function POST(request: Request) {
  try {
    await requireAuthenticatedRoute();
    const body = await parseCreateRfsRequest(request);
    const maxBaseUnits = getActiveMaxPaymentBaseUnits();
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
      fundingTokenAddress: getMppFundingTokenAddress(),
      ...(body.claimLeaseMs !== undefined
        ? { claimLeaseMs: body.claimLeaseMs }
        : {}),
      ...(body.reviewWindowMs !== undefined
        ? { reviewWindowMs: body.reviewWindowMs }
        : {}),
    });

    return okWrite("rfs", result.rfsId, result.nextState, undefined, 201);
  } catch (error) {
    return responseFromError(error);
  }
}
