import { describe, expect, it } from "vitest";

import { GET } from "./route";

describe("GET /api/docs/[section]/[slug]", () => {
  it("returns raw Markdown with X-Request-Id and cache headers for valid docs pages", async () => {
    const response = await GET(
      new Request("https://oboe.sh/api/docs/introduction/getting-started", {
        headers: { "X-Request-Id": "req-docs-1" },
      }),
      {
        params: Promise.resolve({
          section: "introduction",
          slug: "getting-started",
        }),
      } as never,
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-docs-1");
    expect(response.headers.get("Content-Type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=300");

    const body = await response.text();
    expect(body).toContain("# Getting Started");
    expect(body).toContain("https://oboe.sh/SKILL.md");
  });

  it("returns 404 problem JSON for unknown documentation slugs", async () => {
    const response = await GET(
      new Request("https://oboe.sh/api/docs/api/does-not-exist", {
        headers: { "X-Request-Id": "req-docs-404" },
      }),
      {
        params: Promise.resolve({
          section: "api",
          slug: "does-not-exist",
        }),
      } as never,
    );

    expect(response.status).toBe(404);
    expect(response.headers.get("X-Request-Id")).toBe("req-docs-404");
    await expect(response.json()).resolves.toMatchObject({
      status: "error",
      code: "NOT_FOUND",
    });
  });
});
