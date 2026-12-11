"use client";

import { useClipboard } from "@/lib/client/use-clipboard";
import { CopyIcon } from "@/components/copy-icon";

type CodeBlockProps = {
  code: string;
  language?: string;
};

export function CodeBlock({ code, language }: CodeBlockProps) {
  const { copy, status } = useClipboard();

  return (
    <div className="my-4 overflow-hidden rounded border border-border bg-muted/40">
      <div className="flex items-center justify-between border-b border-border bg-muted/60 px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
        <span>{language || "text"}</span>
        <button
          type="button"
          onClick={() => void copy(code)}
          aria-label="Copy code snippet"
          disabled={status === "unavailable"}
          className="inline-flex items-center gap-1 text-muted-foreground transition-colors duration-150 hover:text-foreground disabled:opacity-50 cursor-pointer"
        >
          <CopyIcon className="h-3 w-3 shrink-0 opacity-60" />
          <span>{status === "copied" ? "copied" : "copy"}</span>
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  );
}
