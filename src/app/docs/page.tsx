import type { Metadata } from "next";

import { DocsShell } from "@/components/docs/docs-shell";
import {
  DEFAULT_DOC_SECTION,
  DEFAULT_DOC_SLUG,
  getDocPage,
} from "@/lib/docs/registry";

export const metadata: Metadata = {
  title: "Docs | Oboe",
  description:
    "First-principles introduction, practical guides, and API reference for Oboe.",
};

export default function DocsPage() {
  const page = getDocPage(DEFAULT_DOC_SECTION, DEFAULT_DOC_SLUG);
  if (!page) {
    throw new Error("Default documentation page is missing.");
  }
  return <DocsShell page={page} />;
}
