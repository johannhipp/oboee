import { withApiRequestId } from "@/lib/api/http";
import { DOC_SECTIONS, getDocMarkdownHref } from "@/lib/docs/registry";

export async function GET(request: Request) {
  return withApiRequestId(request, async () => {
    const origin = new URL(request.url).origin;
    const docBlocks = DOC_SECTIONS.map((section) => {
      const items = section.pages
        .map(
          (page) =>
            `- [${page.title}](${origin}${getDocMarkdownHref(page)}): ${page.description}`,
        )
        .join("\n");
      return `## ${section.label}\n\n${items}`;
    }).join("\n\n");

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

${docBlocks}
`;

    return new Response(body, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  });
}
