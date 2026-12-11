export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  return Response.json(
    {
      name: "Oboe",
      description:
        "Crowdfunded agent skills marketplace supporting HTTP 402 via MPP and x402.",
      version: "1.0.0",
      agentGuide: `${origin}/SKILL.md`,
      openApi: `${origin}/api/openapi.json`,
      llmsTxt: `${origin}/llms.txt`,
      docs: `${origin}/docs`,
      endpoints: {
        catalog: `${origin}/api/skills`,
        fundRfs: `${origin}/api/rfs/{id}/fund`,
        purchaseSkill: `${origin}/api/skills/{id}/content`,
      },
      paymentProtocols: ["mpp", "x402"],
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}
