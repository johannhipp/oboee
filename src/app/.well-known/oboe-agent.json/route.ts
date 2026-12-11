import { getNetworkProfile, type NetworkMode } from "../../../../shared/domain/networks";

export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  const rawMode = process.env.OBOE_NETWORK_MODE?.trim().toLowerCase();
  const mode: NetworkMode =
    rawMode === "mainnet" && process.env.OBOE_MAINNET_CONFIRMED?.trim() === "true"
      ? "mainnet"
      : "testnet";
  const profile = getNetworkProfile(mode);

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
        catalog: `${origin}/api/skills`,
        fundRfs: `${origin}/api/rfs/{id}/fund`,
        purchaseSkill: `${origin}/api/skills/{id}/content`,
      },
      paymentProtocols: [
        {
          protocol: "mpp",
          network: profile.mpp.caip2,
          networkName: profile.mpp.networkName,
          defaultToken: profile.mpp.defaultToken,
        },
        {
          protocol: "x402",
          network: profile.x402.caip2,
          asset: profile.x402.usdcAddress,
        },
      ],
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}
