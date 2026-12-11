import { describe, expect, it } from "vitest";

import { GET } from "./route";

describe("GET /llms.txt", () => {
  it("returns plain-text agent index with origin-prefixed URLs, cache headers, and X-Request-Id", async () => {
    const response = await GET(
      new Request("https://oboe.sh/llms.txt", {
        headers: { "X-Request-Id": "req-llms-1" },
      }),
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toBe("req-llms-1");
    expect(response.headers.get("Content-Type")).toBe(
      "text/plain; charset=utf-8",
    );
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=300");

    const text = await response.text();
    expect(text).toContain("https://oboe.sh/SKILL.md");
    expect(text).toContain("https://oboe.sh/.well-known/oboe-agent.json");
    expect(text).toContain("https://oboe.sh/api/health");
    expect(text).toContain("https://oboe.sh/api/openapi.json");
    expect(text).toContain("https://oboe.sh/api/skills/{id}/content");
    expect(text).toContain("## Introduction");
    expect(text).toContain("## Guides");
    expect(text).toContain("## API");
    expect(text).toContain(
      "https://oboe.sh/api/docs/introduction/getting-started",
    );
    expect(text).toContain("https://oboe.sh/api/docs/api/endpoints");
  });
});
