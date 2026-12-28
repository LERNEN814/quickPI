import {
  AtSign,
  Check,
  Copy,
  FileCode2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  highlightCodeToHtml,
  languageFromFilename,
} from "../../lib/codeHighlighter";
import { ipc } from "../../lib/ipc";
import type { WorkspaceFilePreview } from "../../types/quickpi";

interface FilesDrawerProps {
  cwd: string;
  onClose: () => void;
  onMentionFile: (filePath: string) => void;
}

export function FilesDrawer({
  cwd,
  onClose,
  onMentionFile,
}: FilesDrawerProps) {
  const [filter, setFilter] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [preview, setPreview] = useState<WorkspaceFilePreview | null>(null);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [copiedPath, setCopiedPath] = useState(false);

  const loadFiles = (q: string) => {
    setLoadingList(true);
    void ipc
      .listWorkspaceFiles(cwd, q || undefined, 120)
      .then((list) => {
        setFiles(list);
        setLoadingList(false);
      })
      .catch(() => {
        setFiles([]);
        setLoadingList(false);
      });
  };

  useEffect(() => {
    setSelectedFile(null);
    setPreview(null);
    setHighlighted(null);
  }, [cwd]);

  useEffect(() => {
    const timer = setTimeout(() => loadFiles(filter.trim()), 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd, filter]);

  useEffect(() => {
    if (!selectedFile) {
      setPreview(null);
      setHighlighted(null);
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewError(null);
    setHighlighted(null);
    void ipc
      .readWorkspaceFile(cwd, selectedFile)
      .then(async (data) => {
        if (cancelled) return;
        setPreview(data);
        if (!data.binary && data.content.length < 80_000) {
          const lang = languageFromFilename(data.path);
          const html = await highlightCodeToHtml(data.content, lang);
          if (!cancelled && html) setHighlighted(html);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          setPreviewError(String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, selectedFile]);

  const handleCopyPath = () => {
    if (!selectedFile) return;
    void navigator.clipboard?.writeText(selectedFile);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1200);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Search Filter Bar */}
      <div className="px-2.5 py-2 border-b border-white/8 flex items-center gap-1.5 shrink-0">
        <div className="flex-1 flex items-center gap-1.5 px-2 py-1 rounded-lg border border-white/10 bg-black/35">
          <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <input
            type="text"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter workspace files..."
            className="flex-1 bg-transparent text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none min-w-0"
          />
          {filter && (
            <button
              type="button"
              onClick={() => setFilter("")}
              className="text-slate-500 hover:text-slate-200 cursor-pointer"
              aria-label="Clear filter"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => loadFiles(filter.trim())}
          className="p-1.5 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
          title="Refresh Files"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? "animate-spin" : ""}`} />
        </button>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
          aria-label="Close Files Pane"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* File List */}
      <div
        className={`${
          selectedFile ? "h-44 shrink-0 border-b border-white/10" : "flex-1"
        } overflow-y-auto qp-scroll p-2 space-y-0.5`}
      >
        {files.length === 0 ? (
          <p className="text-xs text-slate-500 px-2 py-4 font-mono-code">
            {loadingList ? "Scanning workspace..." : "No matching files."}
          </p>
        ) : (
          files.map((f) => {
            const active = selectedFile === f;
            return (
              <button
                key={f}
                type="button"
                onClick={() => setSelectedFile(active ? null : f)}
                className={`w-full px-2 py-1 rounded-md text-left flex items-center gap-1.5 font-mono-code text-[11px] cursor-pointer transition ${
                  active
                    ? "bg-sky-500/18 text-sky-100 border border-sky-400/30"
                    : "text-slate-300 hover:bg-white/6 border border-transparent"
                }`}
                title={f}
              >
                <FileCode2 className="w-3 h-3 text-sky-400/80 shrink-0" />
                <span className="truncate">{f}</span>
              </button>
            );
          })
        )}
      </div>

      {/* Read-Only File Preview (Watch files beside chat) */}
      {selectedFile && (
        <div className="flex-1 flex flex-col min-h-0 bg-black/35">
          <div className="px-2.5 py-1.5 border-b border-white/8 flex items-center justify-between gap-2 text-[11px] font-mono-code shrink-0">
            <span className="truncate text-sky-200" title={selectedFile}>
              {selectedFile}
            </span>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => onMentionFile(selectedFile)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 cursor-pointer transition"
                title="Insert @file into Composer"
              >
                <AtSign className="w-3 h-3" />
                <span>Mention</span>
              </button>
              <button
                type="button"
                onClick={handleCopyPath}
                className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-slate-100 cursor-pointer"
                title="Copy relative path"
              >
                {copiedPath ? (
                  <Check className="w-3 h-3 text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-auto qp-scroll p-2.5 select-text">
            {previewError ? (
              <div className="text-xs text-rose-300 font-mono-code">
                {previewError}
              </div>
            ) : !preview ? (
              <div className="text-xs text-slate-500 font-mono-code">
                Loading preview...
              </div>
            ) : preview.binary ? (
              <div className="text-xs text-slate-400 font-mono-code">
                Binary file ({(preview.byteSize / 1024).toFixed(1)} KiB) — preview skipped.
              </div>
            ) : (
              <>
                {preview.truncated && (
                  <div className="mb-2 px-2 py-1 rounded bg-amber-500/12 border border-amber-400/25 text-[10px] font-mono-code text-amber-200">
                    Showing first 200 KiB of {(preview.byteSize / 1024).toFixed(1)} KiB
                  </div>
                )}
                {highlighted ? (
                  <div
                    className="text-[11px] font-mono-code [&>pre]:!bg-transparent [&>pre]:!m-0 leading-relaxed"
                    dangerouslySetInnerHTML={{ __html: highlighted }}
                  />
                ) : (
                  <pre className="text-[11px] font-mono-code text-slate-200 m-0 leading-relaxed whitespace-pre">
                    {preview.content}
                  </pre>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
