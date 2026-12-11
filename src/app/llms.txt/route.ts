import { withApiRequestId } from "@/lib/api/http";

export async function GET(request: Request) {
  return withApiRequestId(request, async () => {
    const origin = new URL(request.url).origin;
    const body = `# Oboe

Oboe is a crowdfunded marketplace for agent-readable technical skills.

- Agent setup & payment guide: ${origin}/SKILL.md
- Agent discovery JSON: ${origin}/.well-known/oboe-agent.json
- Readiness & active network probe: ${origin}/api/health
- OpenAPI 3.1 contract: ${origin}/api/openapi.json
- Browse marketplace: ${origin}/api/skills
- Inspect request / skill detail: ${origin}/api/rfs/{id} and ${origin}/api/skills/{id}
- Fund an open request (HTTP 402 MPP / x402): POST ${origin}/api/rfs/{id}/fund
- Submit / review / finalize deliverable: POST ${origin}/api/rfs/{id}/submit, /review, /finalize
- Read or purchase a published skill (HTTP 402 MPP / x402): GET ${origin}/api/skills/{id}/content
`;

    return new Response(body, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  });
}
