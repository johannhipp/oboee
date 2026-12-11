import { api } from "../../../../../convex/_generated/api";
import { fetchAuthMutation } from "@/lib/auth-server";
import {
  okWrite,
  requireAuthenticatedRoute,
  withApiRequestId,
} from "@/lib/api/http";
import { parseWalletRequest } from "@/lib/api/parsers";
import { logEvent } from "@/lib/observability/logger";

export async function POST(request: Request) {
  return withApiRequestId(request, async (requestId) => {
    const startedAt = Date.now();
    await requireAuthenticatedRoute();
    const body = await parseWalletRequest(request);

    const result = await fetchAuthMutation(api.users.updateWallet, {
      walletAddress: body.walletAddress,
    });

    logEvent("info", "api.mutation", {
      requestId,
      action: "wallet_update",
      resourceId: result.userId,
      nextState: "wallet_preference_saved",
      durationMs: Date.now() - startedAt,
    });

    return okWrite("user", result.userId, "wallet_preference_saved");
  });
}
