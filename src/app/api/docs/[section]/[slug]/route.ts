import { problem, withApiRequestId } from "@/lib/api/http";
import { getDocMarkdown, getDocPage } from "@/lib/docs/registry";

export async function GET(
  request: Request,
  context: RouteContext<"/api/docs/[section]/[slug]">,
) {
  return withApiRequestId(request, async () => {
    const { section, slug } = await context.params;
    const page = getDocPage(section, slug);
    if (!page) {
      return problem("NOT_FOUND", "Documentation page not found.", 404);
    }

    const origin = new URL(request.url).origin;
    const markdown = getDocMarkdown(page, origin);

    return new Response(markdown, {
      status: 200,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  });
}
