import { withApiRequestId } from "@/lib/api/http";
import { getNetworkProfile, type NetworkMode } from "../../../../shared/domain/networks";

export async function GET(request: Request) {
  return withApiRequestId(request, async () => {
    const origin = new URL(request.url).origin;
    const rawMode = process.env.OBOE_NETWORK_MODE?.trim().toLowerCase();
    const mode: NetworkMode =
      rawMode === "mainnet" &&
      process.env.OBOE_MAINNET_CONFIRMED?.trim() === "true"
        ? "mainnet"
        : "testnet";
    const profile = getNetworkProfile(mode);
    const mppEnabled = process.env.MPP_ENABLED?.trim().toLowerCase() !== "false";
    const x402Enabled =
      process.env.X402_ENABLED?.trim().toLowerCase() !== "false";
    const rawToken = process.env.MPP_FUNDING_TOKEN_ADDRESS?.trim().toLowerCase();
    const mppToken =
      rawToken && profile.mpp.allowedTokens.includes(rawToken)
        ? rawToken
        : profile.mpp.defaultToken;

    const paymentProtocols = [
      ...(mppEnabled
        ? [
            {
              protocol: "mpp",
              network: profile.mpp.caip2,
              networkName: profile.mpp.networkName,
              defaultToken: mppToken,
            },
          ]
        : []),
      ...(x402Enabled
        ? [
            {
              protocol: "x402",
              network: profile.x402.caip2,
              asset: profile.x402.usdcAddress,
            },
          ]
        : []),
    ];

    return Response.json(
      {
        name: "Oboe",
        description:
          "Crowdfunded agent skills marketplace supporting HTTP 402 via MPP and x402.",
        version: "1.0.0",
        networkMode: mode,
        agentGuide: `${origin}/SKILL.md`,
        openApi: `${origin}/api/openapi.json`,
        llmsTxt: `${origin}/llms.txt`,
        docs: `${origin}/docs`,
        endpoints: {
          health: `${origin}/api/health`,
          catalog: `${origin}/api/skills`,
          fundRfs: `${origin}/api/rfs/{id}/fund`,
          purchaseSkill: `${origin}/api/skills/{id}/content`,
        },
        paymentProtocols,
      },
      {
        headers: {
          "Cache-Control": "public, max-age=300",
        },
      },
    );
  });
}
