import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DocsShell } from "@/components/docs/docs-shell";
import {
  ALL_DOC_PAGES,
  getDocPage,
  getDocSection,
} from "@/lib/docs/registry";

type DocRouteProps = {
  params: Promise<{ section: string; slug: string }>;
};

export function generateStaticParams() {
  return ALL_DOC_PAGES.map((page) => ({
    section: page.section,
    slug: page.slug,
  }));
}

export async function generateMetadata({
  params,
}: DocRouteProps): Promise<Metadata> {
  const { section, slug } = await params;
  const page = getDocPage(section, slug);
  if (!page) {
    return { title: "Not Found | Oboe Docs" };
  }
  const sectionMeta = getDocSection(page.section);
  return {
    title: `${page.title} · ${sectionMeta?.label ?? page.section} | Oboe Docs`,
    description: page.description,
  };
}

export default async function DocDetailPage({ params }: DocRouteProps) {
  const { section, slug } = await params;
  const page = getDocPage(section, slug);
  if (!page) {
    notFound();
  }
  return <DocsShell page={page} />;
}
