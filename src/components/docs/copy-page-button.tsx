"use client";

import { useClipboard } from "@/lib/client/use-clipboard";
import { CopyIcon } from "@/components/copy-icon";

type CopyPageButtonProps = {
  markdown: string;
  markdownHref: string;
  pageTitle: string;
};

export function CopyPageButton({
  markdown,
  markdownHref,
  pageTitle,
}: CopyPageButtonProps) {
  const { copy, status } = useClipboard();

  const label =
    status === "copied"
      ? "Copied page"
      : status === "failed"
        ? "Copy failed"
        : "Copy page";

  return (
    <div className="flex items-center gap-2 shrink-0">
      <button
        type="button"
        onClick={() => void copy(markdown)}
        aria-label={`Copy ${pageTitle} as Markdown`}
        disabled={status === "unavailable"}
        className="inline-flex items-center gap-1.5 rounded border border-border bg-white px-2.5 py-1 font-mono text-xs text-foreground transition-colors duration-150 hover:bg-muted disabled:opacity-50 cursor-pointer"
      >
        <CopyIcon className="h-3.5 w-3.5 shrink-0 opacity-60" />
        <span>{label}</span>
        <span className="sr-only" aria-live="polite">
          {status === "copied"
            ? `${pageTitle} copied as Markdown`
            : status === "failed"
              ? "Copy failed"
              : ""}
        </span>
      </button>
      <a
        href={markdownHref}
        className="inline-flex items-center rounded border border-border bg-white px-2 py-1 font-mono text-xs text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
        title={`View raw Markdown for ${pageTitle}`}
      >
        .md
      </a>
    </div>
  );
}
