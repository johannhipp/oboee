import { buildOpenApiSpec } from "@/lib/api/docs";
import { withApiRequestId } from "@/lib/api/http";
import { getNetworkProfile } from "../../../../shared/domain/networks";

export async function GET(request: Request) {
  return withApiRequestId(request, async () => {
    const origin = new URL(request.url).origin;
    const isConfirmedMainnet =
      process.env.OBOE_NETWORK_MODE?.trim().toLowerCase() === "mainnet" &&
      process.env.OBOE_MAINNET_CONFIRMED?.trim() === "true";
    const profile = getNetworkProfile(isConfirmedMainnet ? "mainnet" : "testnet");
    const rawToken = process.env.MPP_FUNDING_TOKEN_ADDRESS?.trim().toLowerCase();
    const currency =
      rawToken && profile.mpp.allowedTokens.includes(rawToken)
        ? rawToken
        : profile.mpp.defaultToken;
    const enabledProtocols = {
      mpp: process.env.MPP_ENABLED?.trim().toLowerCase() !== "false",
      x402: process.env.X402_ENABLED?.trim().toLowerCase() !== "false",
    };

    return Response.json(buildOpenApiSpec(origin, currency, enabledProtocols), {
      headers: {
        "Cache-Control": "public, max-age=300",
      },
    });
  });
}
