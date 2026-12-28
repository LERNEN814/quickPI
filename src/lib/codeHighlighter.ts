// Lazy singleton engines for Shiki, KaTeX, and Mermaid (inspired by Pi Roam's engines.ts)
// Each heavy library loads on first use and gracefully degrades to plain source on failure.

type ShikiModule = typeof import("shiki");
type KatexModule = typeof import("katex");
type MermaidModule = typeof import("mermaid");

let shikiPromise: Promise<ShikiModule> | null = null;
let katexPromise: Promise<KatexModule> | null = null;
let mermaidPromise: Promise<MermaidModule> | null = null;
let mermaidInitialized = false;

const MAX_HIGHLIGHT_CACHE = 200;
const highlightCache = new Map<string, string>();

function loadShiki(): Promise<ShikiModule> {
  if (!shikiPromise) {
    shikiPromise = import("shiki").catch((err) => {
      shikiPromise = null;
      throw err;
    });
  }
  return shikiPromise;
}

export function warmCodeHighlighter(): void {
  const start = () => {
    void loadShiki().catch(() => {});
  };
  if (typeof window !== "undefined" && "requestIdleCallback" in window) {
    (window as Window & { requestIdleCallback: (cb: () => void) => void }).requestIdleCallback(
      start,
    );
  } else {
    setTimeout(start, 400);
  }
}

export async function highlightCodeToHtml(
  code: string,
  lang: string,
): Promise<string | null> {
  const safeLang = (lang || "text").toLowerCase();
  const key = `${safeLang}\0${code}`;
  const cached = highlightCache.get(key);
  if (cached !== undefined) return cached;

  try {
    const { codeToHtml } = await loadShiki();
    const html = await codeToHtml(code, {
      lang: safeLang,
      theme: "github-dark-default",
    });
    if (highlightCache.size >= MAX_HIGHLIGHT_CACHE) {
      const firstKey = highlightCache.keys().next().value;
      if (firstKey !== undefined) highlightCache.delete(firstKey);
    }
    highlightCache.set(key, html);
    return html;
  } catch {
    return null;
  }
}

export function languageFromFilename(filePath: string): string {
  const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    cjs: "javascript",
    rs: "rust",
    py: "python",
    json: "json",
    md: "markdown",
    css: "css",
    scss: "scss",
    html: "html",
    xml: "xml",
    svg: "xml",
    toml: "toml",
    yaml: "yaml",
    yml: "yaml",
    sh: "bash",
    bash: "bash",
    ps1: "powershell",
    sql: "sql",
    go: "go",
    java: "java",
    kt: "kotlin",
    c: "c",
    cpp: "cpp",
    h: "c",
    hpp: "cpp",
    cs: "csharp",
  };
  return map[ext] ?? "text";
}

async function loadKatex(): Promise<KatexModule> {
  if (!katexPromise) {
    katexPromise = Promise.all([
      import("katex"),
      import("katex/dist/katex.min.css"),
    ])
      .then(([mod]) => mod)
      .catch((err) => {
        katexPromise = null;
        throw err;
      });
  }
  return katexPromise;
}

export async function renderKatexLazy(
  expr: string,
  displayMode: boolean,
): Promise<string | null> {
  try {
    const mod = await loadKatex();
    const katex = mod.default ?? (mod as unknown as { renderToString: (e: string, o: object) => string });
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
    });
  } catch {
    return null;
  }
}

export async function renderMermaidLazy(chart: string): Promise<string | null> {
  try {
    if (!mermaidPromise) {
      mermaidPromise = import("mermaid").catch((err) => {
        mermaidPromise = null;
        throw err;
      });
    }
    const mod = await mermaidPromise;
    const mermaid = mod.default;
    if (!mermaidInitialized) {
      mermaid.initialize({ startOnLoad: false, theme: "dark" });
      mermaidInitialized = true;
    }
    const id = `mmd-${Math.random().toString(36).slice(2, 9)}`;
    const out = await mermaid.render(id, chart);
    return out.svg;
  } catch {
    return null;
  }
}
