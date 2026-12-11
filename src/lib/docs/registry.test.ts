import { describe, expect, it } from "vitest";

import { DOCUMENTED_API_ROUTES } from "@/lib/api/docs";

import {
  ALL_DOC_PAGES,
  DEFAULT_DOC_SECTION,
  DEFAULT_DOC_SLUG,
  DOC_SECTIONS,
  extractDocHeadings,
  getDocMarkdown,
  getDocPage,
  getPrevNextDoc,
} from "./registry";

describe("documentation registry", () => {
  it("organizes documentation into Introduction, Guides, and API tiers with unique slugs", () => {
    expect(DOC_SECTIONS.map((s) => s.id)).toEqual([
      "introduction",
      "guides",
      "api",
    ]);

    const keys = new Set<string>();
    for (const page of ALL_DOC_PAGES) {
      const key = `${page.section}/${page.slug}`;
      expect(keys.has(key)).toBe(false);
      keys.add(key);
      expect(page.title.trim().length).toBeGreaterThan(0);
      expect(page.description.trim().length).toBeGreaterThan(0);
      expect(page.markdown.trim().length).toBeGreaterThan(0);
    }

    const defaultPage = getDocPage(DEFAULT_DOC_SECTION, DEFAULT_DOC_SLUG);
    expect(defaultPage?.title).toBe("Getting Started");
  });

  it("extracts headings while ignoring fenced code blocks and computes prev/next links", () => {
    const headings = extractDocHeadings(`## First Section
\`\`\`bash
## Not a heading
\`\`\`
### Sub Heading
## First Section
`);
    expect(headings).toEqual([
      { id: "first-section", text: "First Section", level: 2 },
      { id: "sub-heading", text: "Sub Heading", level: 3 },
      { id: "first-section-2", text: "First Section", level: 2 },
    ]);

    const first = getPrevNextDoc("introduction", "getting-started");
    expect(first.prev).toBeNull();
    expect(first.next?.slug).toBe("how-it-works");

    const lastPage = ALL_DOC_PAGES[ALL_DOC_PAGES.length - 1];
    const last = getPrevNextDoc(lastPage.section, lastPage.slug);
    expect(last.prev).not.toBeNull();
    expect(last.next).toBeNull();
  });

  it("generates complete copyable Markdown including all documented HTTP endpoints", () => {
    const endpointsPage = getDocPage("api", "endpoints");
    expect(endpointsPage).toBeDefined();
    const markdown = getDocMarkdown(endpointsPage!, "https://oboe.sh");

    expect(markdown).toContain("# HTTP Endpoints");
    expect(markdown).toContain("https://oboe.sh/docs/api/endpoints");
    for (const route of DOCUMENTED_API_ROUTES) {
      expect(markdown).toContain(`\`${route.method} ${route.path}\``);
    }
  });
});
