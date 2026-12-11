import Link from "next/link";
import type { ReactNode } from "react";

import { slugifyHeading } from "@/lib/docs/registry";

import { CodeBlock } from "./code-block";

type CalloutKind = "NOTE" | "IMPORTANT" | "TIP";

type Block =
  | { type: "heading"; level: 2 | 3; id: string; text: string }
  | { type: "paragraph"; text: string }
  | { type: "code"; language: string; code: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "callout"; kind: CalloutKind; lines: string[] };

const INLINE_PATTERN =
  /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g;

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let matchIndex = 0;

  for (const match of text.matchAll(INLINE_PATTERN)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }
    const token = match[0];
    const key = `${keyPrefix}-${matchIndex}`;
    matchIndex += 1;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground break-words"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={key} className="font-semibold text-foreground">
          {renderInline(token.slice(2, -2), `${key}-b`)}
        </strong>,
      );
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        if (href.startsWith("/")) {
          nodes.push(
            <Link
              key={key}
              href={href}
              className="underline decoration-border underline-offset-4 transition-colors duration-150 hover:text-foreground hover:decoration-foreground"
            >
              {label}
            </Link>,
          );
        } else {
          nodes.push(
            <a
              key={key}
              href={href}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-border underline-offset-4 transition-colors duration-150 hover:text-foreground hover:decoration-foreground"
            >
              {label}
            </a>,
          );
        }
      } else {
        nodes.push(token);
      }
    }

    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

const splitTableRow = (line: string): string[] => {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
};

const isTableSeparator = (line: string) =>
  /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(line.trim());

function parseMarkdown(markdown: string): Block[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: Block[] = [];
  const headingCounts = new Map<string, number>();

  let i = 0;
  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const language = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        i += 1;
      }
      blocks.push({ type: "code", language, code: codeLines.join("\n") });
      continue;
    }

    // Heading ## or ###
    const headingMatch = /^(#{2,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 2 | 3;
      const text = headingMatch[2].trim();
      const baseId = slugifyHeading(text) || "section";
      const seen = headingCounts.get(baseId) ?? 0;
      headingCounts.set(baseId, seen + 1);
      const id = seen === 0 ? baseId : `${baseId}-${seen + 1}`;
      blocks.push({ type: "heading", level, id, text });
      i += 1;
      continue;
    }

    // Callout / blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      const kindMatch = /^\[!(NOTE|IMPORTANT|TIP)\]\s*(.*)$/.exec(
        quoteLines[0] ?? "",
      );
      if (kindMatch) {
        const kind = kindMatch[1] as CalloutKind;
        const rest = [kindMatch[2], ...quoteLines.slice(1)].filter(
          (l) => l.length > 0,
        );
        blocks.push({ type: "callout", kind, lines: rest });
      } else {
        blocks.push({ type: "callout", kind: "NOTE", lines: quoteLines });
      }
      continue;
    }

    // Table
    if (
      trimmed.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim().length > 0 &&
        lines[i].includes("|")
      ) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    // Unordered or ordered list
    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const itemPattern = ordered ? /^\d+\.\s+(.*)$/ : /^[-*]\s+(.*)$/;
      const items: string[] = [];
      while (i < lines.length) {
        const lineTrimmed = lines[i].trim();
        const match = itemPattern.exec(lineTrimmed);
        if (match) {
          items.push(match[1]);
          i += 1;
        } else if (
          lineTrimmed.length > 0 &&
          /^\s+/.test(lines[i]) &&
          items.length > 0
        ) {
          items[items.length - 1] = `${items[items.length - 1]} ${lineTrimmed}`;
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // Paragraph
    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith("```") ||
        next.startsWith("#") ||
        next.startsWith(">") ||
        /^[-*]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        (next.includes("|") &&
          i + 1 < lines.length &&
          isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paragraphLines.push(next);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: paragraphLines.join(" ") });
  }

  return blocks;
}

export function MarkdownRenderer({ markdown }: { markdown: string }) {
  const blocks = parseMarkdown(markdown);

  return (
    <div className="space-y-4 text-sm leading-relaxed text-neutral-700">
      {blocks.map((block, index) => {
        const key = `block-${index}`;

        switch (block.type) {
          case "heading":
            if (block.level === 2) {
              return (
                <h2
                  key={key}
                  id={block.id}
                  className="scroll-mt-24 border-b border-border pb-1.5 pt-5 font-mono text-xs font-semibold uppercase tracking-wider text-foreground"
                >
                  {renderInline(block.text, key)}
                </h2>
              );
            }
            return (
              <h3
                key={key}
                id={block.id}
                className="scroll-mt-24 pt-2 text-sm font-semibold text-foreground"
              >
                {renderInline(block.text, key)}
              </h3>
            );

          case "paragraph":
            return (
              <p key={key} className="break-words">
                {renderInline(block.text, key)}
              </p>
            );

          case "code":
            return (
              <CodeBlock
                key={key}
                code={block.code}
                language={block.language}
              />
            );

          case "list":
            if (block.ordered) {
              return (
                <ol
                  key={key}
                  className="list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-xs marker:text-muted-foreground"
                >
                  {block.items.map((item, itemIndex) => (
                    <li key={`${key}-${itemIndex}`} className="break-words pl-0.5">
                      {renderInline(item, `${key}-${itemIndex}`)}
                    </li>
                  ))}
                </ol>
              );
            }
            return (
              <ul key={key} className="list-disc space-y-1.5 pl-5 marker:text-border">
                {block.items.map((item, itemIndex) => (
                  <li key={`${key}-${itemIndex}`} className="break-words pl-0.5">
                    {renderInline(item, `${key}-${itemIndex}`)}
                  </li>
                ))}
              </ul>
            );

          case "table":
            return (
              <div
                key={key}
                className="my-4 overflow-x-auto rounded border border-border"
              >
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-muted/60 font-mono text-[11px] uppercase text-muted-foreground">
                    <tr>
                      {block.headers.map((header, hIdx) => (
                        <th
                          key={`${key}-h-${hIdx}`}
                          className="border-b border-border px-3 py-2 font-medium"
                        >
                          {renderInline(header, `${key}-h-${hIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border bg-white">
                    {block.rows.map((row, rIdx) => (
                      <tr key={`${key}-r-${rIdx}`}>
                        {row.map((cell, cIdx) => (
                          <td
                            key={`${key}-r-${rIdx}-c-${cIdx}`}
                            className="px-3 py-2 align-top break-words"
                          >
                            {renderInline(cell, `${key}-r-${rIdx}-c-${cIdx}`)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case "callout": {
            const isImportant = block.kind === "IMPORTANT";
            return (
              <div
                key={key}
                className={`my-4 rounded border px-3.5 py-3 text-xs leading-relaxed ${
                  isImportant
                    ? "border-amber-200 bg-amber-50/60 text-neutral-800"
                    : "border-border bg-muted/40 text-neutral-700"
                }`}
              >
                <div
                  className={`mb-1 font-mono text-[10px] font-semibold uppercase tracking-wider ${
                    isImportant ? "text-amber-800" : "text-muted-foreground"
                  }`}
                >
                  {block.kind}
                </div>
                <div className="space-y-1.5">
                  {block.lines.map((line, lIdx) => (
                    <p key={`${key}-c-${lIdx}`} className="break-words">
                      {renderInline(line, `${key}-c-${lIdx}`)}
                    </p>
                  ))}
                </div>
              </div>
            );
          }

          default:
            return null;
        }
      })}
    </div>
  );
}
