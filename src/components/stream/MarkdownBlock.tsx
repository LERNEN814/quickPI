import DOMPurify from "dompurify";
import { Check, Copy } from "lucide-react";
import { marked } from "marked";
import { memo, useEffect, useMemo, useState } from "react";
import {
  highlightCodeToHtml,
  renderKatexLazy,
  renderMermaidLazy,
} from "../../lib/codeHighlighter";

interface MarkdownBlockProps {
  text: string;
  streaming?: boolean;
}

interface ParsedSegment {
  kind: "markdown" | "code" | "mermaid" | "svg";
  content: string;
  lang?: string;
  open?: boolean;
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
    const tail = raw.slice(lastIndex);
    // Handle an actively streaming unclosed code fence gracefully without raw ``` flicker
    const unclosed = tail.match(/^([\s\S]*?)```([a-zA-Z0-9_-]*)\n([\s\S]*)$/);
    if (unclosed) {
      if (unclosed[1]) {
        segments.push({ kind: "markdown", content: unclosed[1] });
      }
      segments.push({
        kind: "code",
        lang: (unclosed[2] || "text").toLowerCase(),
        content: unclosed[3],
        open: true,
      });
    } else {
      segments.push({ kind: "markdown", content: tail });
    }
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

function hasMathSyntax(src: string): boolean {
  return src.includes("$");
}

function renderMarkdownPlain(src: string): string {
  const rawHtml = marked.parse(src, { async: false, breaks: true }) as string;
  return DOMPurify.sanitize(rawHtml, HTML_PURIFY_CONFIG);
}

async function renderMathAndMarkdownAsync(src: string): Promise<string> {
  // Replace display math $$...$$ and inline math $...$ lazily via KaTeX
  const displayMatches = Array.from(src.matchAll(/\$\$([\s\S]+?)\$\$/g));
  let processed = src;
  for (const m of displayMatches) {
    const rendered = await renderKatexLazy(m[1], true);
    if (rendered) {
      processed = processed.replace(
        m[0],
        `<div class="my-2 overflow-x-auto">${rendered}</div>`,
      );
    }
  }

  const inlineMatches = Array.from(
    processed.matchAll(/(?<!\\)\$([^$\n]+?)\$/g),
  );
  for (const m of inlineMatches) {
    const rendered = await renderKatexLazy(m[1], false);
    if (rendered) {
      processed = processed.replace(m[0], rendered);
    }
  }

  const rawHtml = marked.parse(processed, {
    async: false,
    breaks: true,
  }) as string;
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

function MarkdownProse({
  content,
  streaming,
}: {
  content: string;
  streaming?: boolean;
}) {
  const baseHtml = useMemo(() => renderMarkdownPlain(content), [content]);
  const [mathHtml, setMathHtml] = useState<string | null>(null);

  useEffect(() => {
    // Only invoke lazy KaTeX once settled (avoid re-parsing half-typed math tokens during stream)
    if (streaming || !hasMathSyntax(content)) {
      setMathHtml(null);
      return;
    }
    let cancelled = false;
    void renderMathAndMarkdownAsync(content).then((html) => {
      if (!cancelled) setMathHtml(html);
    });
    return () => {
      cancelled = true;
    };
  }, [content, streaming]);

  return (
    <div
      className="prose prose-invert max-w-none [&_a]:text-sky-300 [&_code]:font-mono-code [&_code]:text-xs [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:bg-white/10 [&_p]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5"
      dangerouslySetInnerHTML={{ __html: mathHtml ?? baseHtml }}
    />
  );
}

function CodeFence({
  code,
  lang,
  deferHighlight,
}: {
  code: string;
  lang: string;
  deferHighlight?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [highlighted, setHighlighted] = useState<string | null>(null);

  useEffect(() => {
    // Roam pattern: skip Shiki on an actively growing code block until it settles
    if (deferHighlight) {
      setHighlighted(null);
      return;
    }
    let cancelled = false;
    void highlightCodeToHtml(code, lang).then((html) => {
      if (!cancelled && html) setHighlighted(html);
    });
    return () => {
      cancelled = true;
    };
  }, [code, lang, deferHighlight]);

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

function MermaidBlock({ chart, deferRender }: { chart: string; deferRender?: boolean }) {
  const [svg, setSvg] = useState<string | null>(null);

  useEffect(() => {
    if (deferRender) return;
    let cancelled = false;
    void renderMermaidLazy(chart).then((rawSvg) => {
      if (cancelled || !rawSvg) return;
      const safeSvg = DOMPurify.sanitize(rawSvg, {
        USE_PROFILES: { svg: true, svgFilters: true },
        ...HTML_PURIFY_CONFIG,
      });
      if (!cancelled && safeSvg) setSvg(safeSvg);
    });
    return () => {
      cancelled = true;
    };
  }, [chart, deferRender]);

  if (!svg) {
    return <CodeFence code={chart} lang="mermaid" deferHighlight={deferRender} />;
  }
  return (
    <div
      className="my-2 p-3 rounded-xl border border-white/10 bg-[#050810]/85 overflow-x-auto"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export const MarkdownBlock = memo(function MarkdownBlock({
  text,
  streaming = false,
}: MarkdownBlockProps) {
  const segments = useMemo(() => splitSegments(text), [text]);

  return (
    <div className="space-y-1.5 text-[13px] leading-relaxed text-slate-200 select-text">
      {segments.map((seg, i) => {
        const isGrowingTail = streaming && i === segments.length - 1;
        if (seg.kind === "code") {
          return (
            <CodeFence
              key={i}
              code={seg.content}
              lang={seg.lang ?? "text"}
              deferHighlight={seg.open || isGrowingTail}
            />
          );
        }
        if (seg.kind === "mermaid") {
          return (
            <MermaidBlock
              key={i}
              chart={seg.content}
              deferRender={isGrowingTail}
            />
          );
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
            <CodeFence
              key={i}
              code={seg.content}
              lang="svg"
              deferHighlight={isGrowingTail}
            />
          );
        }
        return (
          <MarkdownProse
            key={i}
            content={seg.content}
            streaming={isGrowingTail}
          />
        );
      })}
    </div>
  );
});
