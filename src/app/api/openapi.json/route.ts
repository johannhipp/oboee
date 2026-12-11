import { buildOpenApiSpec } from "@/lib/api/docs";

export async function GET(request: Request) {
  const origin = new URL(request.url).origin;
  return Response.json(buildOpenApiSpec(origin), {
    headers: {
      "Cache-Control": "public, max-age=300",
    },
  });
}
