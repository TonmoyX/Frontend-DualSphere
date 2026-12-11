"use client";

import { Check, Copy } from "lucide-react";
import { Fragment, memo, useState, type ReactNode } from "react";
import { parseMarkdown, type Block, type Inline } from "@/lib/markdown";
import { cn } from "@/lib/utils";

/** `python\nx = 1\nprint(x)` → "x = 1⏎print(x)"; null when it's ordinary inline code. */
function multiLine(v: string): string | null {
  if (!/\\n/.test(v)) return null;
  return v.replace(/^(python|py|js|javascript|ts|typescript|bash|sh|json|html|css|java|kotlin|c|cpp|c\+\+|go|rust|sql|php|ruby)\\n/i, "").replace(/\\n/g, "\n").replace(/\n+$/, "");
}

function Inlines({ items }: { items: Inline[] }): ReactNode {
  return items.map((it, i) => {
    switch (it.t) {
      case "text": return <Fragment key={i}>{it.v}</Fragment>;
      case "bold": return <strong key={i} className="font-semibold"><Inlines items={it.c} /></strong>;
      case "italic": return <em key={i}><Inlines items={it.c} /></em>;
      case "strike": return <s key={i}><Inlines items={it.c} /></s>;
      case "code": {
        // Models sometimes squeeze a whole snippet into `…` with literal "\n" (often inside a table): show it as lines
        const lines = multiLine(it.v);
        if (lines) return <code key={i} className="my-1 block whitespace-pre rounded-md bg-black/[0.07] px-2 py-1.5 font-mono text-[0.85em] leading-relaxed dark:bg-white/10">{lines}</code>;
        return <code key={i} className="rounded-md bg-black/[0.07] px-1.5 py-0.5 font-mono text-[0.88em] dark:bg-white/10">{it.v}</code>;
      }
      case "link": return <a key={i} href={it.href} target="_blank" rel="noopener noreferrer nofollow" className="font-medium text-primary underline underline-offset-2 hover:opacity-80"><Inlines items={it.c} /></a>;
    }
  });
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  };
  return (
    <div className="my-3 overflow-hidden rounded-xl border bg-[#0d1117] text-[#e6edf3]">
      <div className="flex items-center justify-between bg-white/[0.06] px-3 py-1.5 text-xs text-white/60">
        <span className="font-mono">{lang || "code"}</span>
        <button type="button" onClick={copy} className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-white/10 hover:text-white">
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-[13px] leading-relaxed"><code className="font-mono">{code}</code></pre>
    </div>
  );
}

function BlockView({ b }: { b: Block }) {
  switch (b.t) {
    case "heading": {
      const cls = ["", "text-xl", "text-lg", "text-base", "text-[15px]"][b.level];
      return <p className={cn("mb-2 mt-4 font-bold first:mt-0", cls)}><Inlines items={b.c} /></p>;
    }
    case "para": return <p className="my-2 whitespace-pre-wrap first:mt-0 last:mb-0"><Inlines items={b.c} /></p>;
    case "list": {
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag start={b.ordered ? b.start : undefined} className={cn("my-2 space-y-1 pl-6", b.ordered ? "list-decimal" : "list-disc")}>
          {b.items.map((it, i) => <li key={i} className="whitespace-pre-wrap pl-1"><Inlines items={it} /></li>)}
        </Tag>
      );
    }
    case "quote": return <blockquote className="my-2 whitespace-pre-wrap border-l-4 border-primary/40 pl-3 text-muted-foreground"><Inlines items={b.c} /></blockquote>;
    case "hr": return <hr className="my-4 border-border" />;
    case "code": return <CodeBlock lang={b.lang} code={b.v} />;
    case "table":
      return (
        <div className="my-3 overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60"><tr>{b.head.map((c, i) => <th key={i} className="border-b px-3 py-2 text-left font-semibold"><Inlines items={c} /></th>)}</tr></thead>
            <tbody>{b.rows.map((r, i) => <tr key={i} className="border-b last:border-0">{r.map((c, j) => <td key={j} className="px-3 py-2 align-top"><Inlines items={c} /></td>)}</tr>)}</tbody>
          </table>
        </div>
      );
  }
}

/** An AI reply rendered from Markdown (no raw HTML — safe for any text). */
export const Markdown = memo(function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={cn("break-words text-[15px] leading-7", className)}>{parseMarkdown(text).map((b, i) => <BlockView key={i} b={b} />)}</div>;
});
