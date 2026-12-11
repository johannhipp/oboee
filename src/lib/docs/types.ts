export type DocSectionId = "introduction" | "guides" | "api";

export type DocHeading = {
  id: string;
  text: string;
  level: 2 | 3;
};

export type DocPage = {
  section: DocSectionId;
  slug: string;
  title: string;
  description: string;
  markdown: string;
  showAgentPrompt?: boolean;
  showApiEndpoints?: boolean;
};

export type DocSectionMeta = {
  id: DocSectionId;
  label: string;
  tagline: string;
  pages: readonly DocPage[];
};
