import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Check, Copy } from "lucide-react";
import { marked } from "marked";
import { useEffect, useMemo, useState } from "react";

interface MarkdownBlockProps {
  text: string;
}

interface ParsedSegment {
  kind: "markdown" | "code" | "mermaid" | "svg";
  content: string;
  lang?: string;
}

function splitSegments(raw: string): ParsedSegment[] {
  const regex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  const segments: ParsedSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      segments.push({
        kind: "markdown",
        content: raw.slice(lastIndex, match.index),
      });
    }
    const lang = (match[1] || "").toLowerCase();
    const body = match[2];
    if (lang === "mermaid") {
      segments.push({ kind: "mermaid", content: body });
    } else if (lang === "svg") {
      segments.push({ kind: "svg", content: body });
    } else {
      segments.push({ kind: "code", lang: lang || "text", content: body });
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < raw.length) {
    segments.push({ kind: "markdown", content: raw.slice(lastIndex) });
  }
  return segments;
}

const HTML_PURIFY_CONFIG = {
  FORBID_TAGS: [
    "script",
    "iframe",
    "object",
    "embed",
    "form",
    "input",
    "button",
    "foreignObject",
    "set",
    "animate",
    "animateTransform",
    "animateMotion",
    "handler",
  ],
  FORBID_ATTR: [
    "onerror",
    "onload",
    "onclick",
    "onmouseover",
    "onfocus",
    "onblur",
    "xlink:href",
  ],
};

function renderMathAndMarkdown(src: string): string {
  // Replace display math $$...$$ and inline math $...$ before markdown
  const withDisplay = src.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => {
    try {
      return `<div class="my-2 overflow-x-auto">${katex.renderToString(expr.trim(), { displayMode: true, throwOnError: false })}</div>`;
    } catch {
      return `$$${expr}$$`;
    }
  });
  const withInline = withDisplay.replace(
    /(?<!\\)\$([^$\n]+?)\$/g,
    (_, expr: string) => {
      try {
        return katex.renderToString(expr.trim(), {
          displayMode: false,
          throwOnError: false,
        });
      } catch {
        return `$${expr}$`;
      }
    },
  );
  const rawHtml = marked.parse(withInline, { async: false, breaks: true }) as string;
  return DOMPurify.sanitize(rawHtml, HTML_PURIFY_CONFIG);
}

function sanitizeSvg(svg: string): string | null {
  const trimmed = svg.trim();
  if (!trimmed.startsWith("<svg") || !trimmed.endsWith("</svg>")) return null;
  const cleaned = DOMPurify.sanitize(trimmed, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ...HTML_PURIFY_CONFIG,
  });
  return cleaned.trim().startsWith("<svg") ? cleaned : null;
}

function CodeFence({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { codeToHtml } = await import("shiki");
        const html = await codeToHtml(code, {
          lang: lang || "text",
          theme: "github-dark-default",
        });
        if (!cancelled) setHighlighted(html);
      } catch {
        // Fallback to plain monospace block
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, lang]);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="my-2 rounded-xl border border-white/10 bg-[#050810]/90 overflow-hidden">
      <div className="px-3 py-1.5 border-b border-white/8 flex items-center justify-between text-[11px] font-mono-code text-slate-400">
        <span>{lang}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 hover:text-slate-100 cursor-pointer transition"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      {highlighted ? (
        <div
          className="p-3 overflow-x-auto text-xs font-mono-code [&>pre]:!bg-transparent [&>pre]:!m-0"
          dangerouslySetInnerHTML={{ __html: highlighted }}
        />
      ) : (
        <pre className="p-3 overflow-x-auto text-xs font-mono-code text-slate-200 m-0">
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
}

function MermaidBlock({ chart }: { chart: string }) {
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({ startOnLoad: false, theme: "dark" });
        const id = `mmd-${Math.random().toString(36).slice(2, 9)}`;
        const out = await mermaid.render(id, chart);
        const safeSvg = DOMPurify.sanitize(out.svg, {
          USE_PROFILES: { svg: true, svgFilters: true },
          ...HTML_PURIFY_CONFIG,
        });
        if (!cancelled) setSvg(safeSvg);
      } catch {
        // Fallback to source code
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [chart]);

  if (!svg) {
    return <CodeFence code={chart} lang="mermaid" />;
  }
  return (
    <div
      className="my-2 p-3 rounded-xl border border-white/10 bg-[#050810]/85 overflow-x-auto"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export function MarkdownBlock({ text }: MarkdownBlockProps) {
  const segments = useMemo(() => splitSegments(text), [text]);

  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-slate-200 select-text">
      {segments.map((seg, i) => {
        if (seg.kind === "code") {
          return <CodeFence key={i} code={seg.content} lang={seg.lang ?? "text"} />;
        }
        if (seg.kind === "mermaid") {
          return <MermaidBlock key={i} chart={seg.content} />;
        }
        if (seg.kind === "svg") {
          const safe = sanitizeSvg(seg.content);
          return safe ? (
            <div
              key={i}
              className="my-2 p-3 rounded-xl border border-white/10 bg-[#050810]/85 overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: safe }}
            />
          ) : (
            <CodeFence key={i} code={seg.content} lang="svg" />
          );
        }
        return (
          <div
            key={i}
            className="prose prose-invert max-w-none [&_a]:text-sky-300 [&_code]:font-mono-code [&_code]:text-xs [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-white/10 [&_p]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
            dangerouslySetInnerHTML={{ __html: renderMathAndMarkdown(seg.content) }}
          />
        );
      })}
    </div>
  );
}
