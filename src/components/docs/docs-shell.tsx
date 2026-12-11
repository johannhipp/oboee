import Link from "next/link";

import { AsciiBox } from "@/components/ascii-box";
import { CopyBox } from "@/components/copy-box";
import {
  API_REQUEST_EXAMPLES,
  DOCUMENTED_API_ROUTES,
} from "@/lib/api/docs";
import {
  DOC_SECTIONS,
  extractDocHeadings,
  getDocHref,
  getDocMarkdown,
  getDocMarkdownHref,
  getDocSection,
  getPrevNextDoc,
} from "@/lib/docs/registry";
import type { DocPage } from "@/lib/docs/types";

import { CopyPageButton } from "./copy-page-button";
import { MarkdownRenderer } from "./markdown-renderer";

function DocsNavList({ activePage }: { activePage: DocPage }) {
  return (
    <div className="space-y-5">
      {DOC_SECTIONS.map((section) => (
        <div key={section.id}>
          <div className="mb-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            {section.label}
          </div>
          <ul className="space-y-0.5 border-l border-border">
            {section.pages.map((item) => {
              const isActive =
                item.section === activePage.section &&
                item.slug === activePage.slug;
              return (
                <li key={`${item.section}/${item.slug}`}>
                  <Link
                    href={getDocHref(item)}
                    aria-current={isActive ? "page" : undefined}
                    className={`block -ml-px border-l py-1 pl-3 font-mono text-xs transition-colors duration-150 ${
                      isActive
                        ? "border-foreground font-medium text-foreground"
                        : "border-transparent text-muted-foreground hover:border-neutral-400 hover:text-foreground"
                    }`}
                  >
                    {item.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ApiEndpointsCatalog() {
  return (
    <div className="mt-8">
      <h2
        id="endpoint-catalog"
        className="scroll-mt-24 border-b border-border pb-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-foreground mb-4"
      >
        Endpoint catalog
      </h2>

      <AsciiBox title="endpoints">
        <div className="space-y-4">
          {DOCUMENTED_API_ROUTES.map((route) => {
            const example =
              route.operationId in API_REQUEST_EXAMPLES
                ? API_REQUEST_EXAMPLES[
                    route.operationId as keyof typeof API_REQUEST_EXAMPLES
                  ]
                : undefined;
            return (
              <div key={`${route.method}-${route.path}`} className="font-mono">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span
                    className={`font-semibold shrink-0 ${
                      route.method === "GET"
                        ? "text-emerald-700"
                        : "text-blue-700"
                    }`}
                  >
                    {route.method}
                  </span>
                  <span className="text-foreground break-all">{route.path}</span>
                  <span className="flex gap-1.5 ml-auto shrink-0">
                    {route.auth !== "public" && (
                      <span className="text-[10px] font-semibold uppercase leading-none px-1.5 py-0.5 rounded-full ring-1 ring-amber-300 text-amber-700 bg-amber-50">
                        {route.auth === "required" ? "auth" : "auth-aware"}
                      </span>
                    )}
                    {route.payment !== "none" && (
                      <span className="text-[10px] font-semibold uppercase leading-none px-1.5 py-0.5 rounded-full ring-1 ring-purple-300 text-purple-700 bg-purple-50">
                        mpp + x402
                      </span>
                    )}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5 break-words">
                  {route.description}
                </p>
                {example ? (
                  <pre className="mt-1 overflow-x-auto rounded bg-gray-50 p-2 text-[10px]">
                    {JSON.stringify(example.body, null, 2)}
                  </pre>
                ) : null}
              </div>
            );
          })}
        </div>
      </AsciiBox>
    </div>
  );
}

export function DocsShell({ page }: { page: DocPage }) {
  const section = getDocSection(page.section);
  const fullMarkdown = getDocMarkdown(page);
  const markdownHref = getDocMarkdownHref(page);
  const headings = extractDocHeadings(page.markdown).filter(
    (h) => h.level === 2,
  );
  const { prev, next } = getPrevNextDoc(page.section, page.slug);

  return (
    <div className="py-8">
      {/* Mobile navigation drawer */}
      <details className="mb-6 rounded border border-border bg-white md:hidden">
        <summary className="flex cursor-pointer items-center justify-between px-3 py-2 font-mono text-xs text-foreground list-none">
          <span className="truncate">
            <span className="text-muted-foreground">{section?.label} / </span>
            {page.title}
          </span>
          <span className="ml-2 shrink-0 text-[11px] text-muted-foreground">
            menu
          </span>
        </summary>
        <div className="border-t border-border px-3 py-3">
          <DocsNavList activePage={page} />
        </div>
      </details>

      <div className="flex flex-col gap-8 md:flex-row md:items-start">
        {/* Desktop left sidebar */}
        <aside
          aria-label="Documentation navigation"
          className="hidden md:block md:w-52 md:shrink-0 md:sticky md:top-20"
        >
          <DocsNavList activePage={page} />
        </aside>

        {/* Main reading column */}
        <article className="min-w-0 flex-1">
          <header className="border-b border-border pb-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  {section?.label ?? page.section}
                </p>
                <h1 className="mt-1 text-2xl font-medium tracking-tight text-foreground">
                  {page.title}
                </h1>
              </div>
              <CopyPageButton
                markdown={fullMarkdown}
                markdownHref={markdownHref}
                pageTitle={page.title}
              />
            </div>
            <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
              {page.description}
            </p>

            {headings.length > 1 ? (
              <nav
                aria-label="On this page"
                className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground"
              >
                <span className="uppercase tracking-wider text-neutral-400">
                  on this page:
                </span>
                {headings.map((heading) => (
                  <a
                    key={heading.id}
                    href={`#${heading.id}`}
                    className="transition-colors duration-150 hover:text-foreground"
                  >
                    {heading.text}
                  </a>
                ))}
                {page.showApiEndpoints ? (
                  <a
                    href="#endpoint-catalog"
                    className="transition-colors duration-150 hover:text-foreground"
                  >
                    Endpoint catalog
                  </a>
                ) : null}
              </nav>
            ) : null}
          </header>

          {page.showAgentPrompt ? (
            <div className="mt-6">
              <AsciiBox title="paste into your agent">
                <p className="text-xs text-muted-foreground mb-2.5 font-sans">
                  Skip manual setup—paste this prompt into your AI agent and it
                  will discover endpoints, check active networks, and handle
                  HTTP 402 payments:
                </p>
                <CopyBox text="Read https://oboe.sh/SKILL.md and follow the instructions to set up oboe" />
              </AsciiBox>
            </div>
          ) : null}

          <div className="mt-6">
            <MarkdownRenderer markdown={page.markdown} />
          </div>

          {page.showApiEndpoints ? <ApiEndpointsCatalog /> : null}

          {/* Prev / Next footer navigation */}
          <nav
            aria-label="Pagination"
            className="mt-10 grid grid-cols-1 gap-3 border-t border-border pt-6 sm:grid-cols-2"
          >
            {prev ? (
              <Link
                href={getDocHref(prev)}
                className="group rounded border border-border p-3 transition-colors duration-150 hover:bg-muted/40"
              >
                <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  ← Previous · {getDocSection(prev.section)?.label}
                </div>
                <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
                  {prev.title}
                </div>
              </Link>
            ) : (
              <div />
            )}
            {next ? (
              <Link
                href={getDocHref(next)}
                className="group rounded border border-border p-3 text-left sm:text-right transition-colors duration-150 hover:bg-muted/40"
              >
                <div className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  Next · {getDocSection(next.section)?.label} →
                </div>
                <div className="mt-0.5 font-mono text-xs font-medium text-foreground">
                  {next.title}
                </div>
              </Link>
            ) : null}
          </nav>
        </article>
      </div>
    </div>
  );
}
