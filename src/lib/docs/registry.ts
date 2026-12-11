import { API_REQUEST_EXAMPLES, DOCUMENTED_API_ROUTES } from "@/lib/api/docs";

import { API_PAGES } from "./api";
import { GUIDE_PAGES } from "./guides";
import { INTRODUCTION_PAGES } from "./introduction";
import type { DocHeading, DocPage, DocSectionId, DocSectionMeta } from "./types";

export const DEFAULT_DOC_SECTION: DocSectionId = "introduction";
export const DEFAULT_DOC_SLUG = "getting-started";
export const DEFAULT_DOC_PATH = `/docs/${DEFAULT_DOC_SECTION}/${DEFAULT_DOC_SLUG}`;

export const DOC_SECTIONS: readonly DocSectionMeta[] = [
  {
    id: "introduction",
    label: "Introduction",
    tagline: "First-principles overview of Oboe, incentives, and core terms.",
    pages: INTRODUCTION_PAGES,
  },
  {
    id: "guides",
    label: "Guides",
    tagline: "Practical workflows for backers, researchers, agents, and operators.",
    pages: GUIDE_PAGES,
  },
  {
    id: "api",
    label: "API",
    tagline: "Technical reference for endpoints, CLIs, security, and ledger internals.",
    pages: API_PAGES,
  },
];

export const ALL_DOC_PAGES: readonly DocPage[] = DOC_SECTIONS.flatMap(
  (section) => section.pages,
);

export const getDocSection = (sectionId: string): DocSectionMeta | undefined =>
  DOC_SECTIONS.find((section) => section.id === sectionId);

export const getDocPage = (
  sectionId: string,
  slug: string,
): DocPage | undefined =>
  ALL_DOC_PAGES.find(
    (page) => page.section === sectionId && page.slug === slug,
  );

export const getDocHref = (page: Pick<DocPage, "section" | "slug">) =>
  `/docs/${page.section}/${page.slug}`;

export const getDocMarkdownHref = (page: Pick<DocPage, "section" | "slug">) =>
  `/api/docs/${page.section}/${page.slug}`;

export const slugifyHeading = (text: string) =>
  text
    .toLowerCase()
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

export const extractDocHeadings = (markdown: string): DocHeading[] => {
  const headings: DocHeading[] = [];
  const counts = new Map<string, number>();
  let inCodeBlock = false;

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) {
      continue;
    }
    const match = /^(#{2,3})\s+(.+)$/.exec(line);
    if (!match) {
      continue;
    }
    const level = match[1].length as 2 | 3;
    const text = match[2].trim();
    const baseId = slugifyHeading(text) || "section";
    const seen = counts.get(baseId) ?? 0;
    counts.set(baseId, seen + 1);
    const id = seen === 0 ? baseId : `${baseId}-${seen + 1}`;
    headings.push({ id, text, level });
  }

  return headings;
};

const renderApiEndpointsMarkdown = () => {
  const lines: string[] = ["## Endpoint catalog", ""];

  for (const route of DOCUMENTED_API_ROUTES) {
    const badges: string[] = [];
    if (route.auth !== "public") {
      badges.push(route.auth === "required" ? "auth" : "auth-aware");
    }
    if (route.payment !== "none") {
      badges.push("mpp + x402");
    }
    const badgeSuffix = badges.length > 0 ? ` (${badges.join(", ")})` : "";
    lines.push(`### \`${route.method} ${route.path}\`${badgeSuffix}`);
    lines.push("");
    lines.push(route.description);

    if (route.operationId in API_REQUEST_EXAMPLES) {
      const example =
        API_REQUEST_EXAMPLES[
          route.operationId as keyof typeof API_REQUEST_EXAMPLES
        ];
      lines.push("");
      lines.push("```json");
      lines.push(JSON.stringify(example.body, null, 2));
      lines.push("```");
    }
    lines.push("");
  }

  return lines.join("\n").trim();
};

export const getDocMarkdown = (
  page: DocPage,
  origin = "https://oboe.sh",
): string => {
  const sectionMeta = getDocSection(page.section);
  const canonicalUrl = `${origin.replace(/\/+$/, "")}${getDocHref(page)}`;
  const parts: string[] = [
    `# ${page.title}`,
    "",
    `> ${page.description}`,
    "",
    `Section: ${sectionMeta?.label ?? page.section} | Canonical: ${canonicalUrl}`,
    "",
  ];

  if (page.showAgentPrompt) {
    parts.push(
      "```text",
      "Read https://oboe.sh/SKILL.md and follow the instructions to set up oboe",
      "```",
      "",
    );
  }

  parts.push(page.markdown.trim());

  if (page.showApiEndpoints) {
    parts.push("", renderApiEndpointsMarkdown());
  }

  return `${parts.join("\n")}\n`;
};

export const getPrevNextDoc = (
  sectionId: DocSectionId,
  slug: string,
): { prev: DocPage | null; next: DocPage | null } => {
  const index = ALL_DOC_PAGES.findIndex(
    (page) => page.section === sectionId && page.slug === slug,
  );
  if (index === -1) {
    return { prev: null, next: null };
  }
  return {
    prev: index > 0 ? ALL_DOC_PAGES[index - 1] : null,
    next: index < ALL_DOC_PAGES.length - 1 ? ALL_DOC_PAGES[index + 1] : null,
  };
};
