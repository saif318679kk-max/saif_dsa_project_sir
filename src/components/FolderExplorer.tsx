import { useEffect, useState } from 'react';
import { Check, Copy, Download, Folder, FileCode2, FileText, Table2 } from 'lucide-react';
import type { FolderDetail, FolderInventoryItem } from '../types';

interface FolderExplorerProps {
  datasetId: string;
  folders: FolderInventoryItem[];
  selectedFolderId: string;
  targetColumn: string;
  rowCount: number;
  onSelectFolder: (folderId: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function FolderExplorer({
  datasetId,
  folders,
  selectedFolderId,
  targetColumn,
  rowCount,
  onSelectFolder,
}: FolderExplorerProps) {
  const [detail, setDetail] = useState<FolderDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'java' | 'log' | 'csv'>('java');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch(
      `/api/folder/${encodeURIComponent(selectedFolderId)}?datasetId=${encodeURIComponent(datasetId)}`
    )
      .then((res) => res.json())
      .then((data: FolderDetail) => {
        if (cancelled) return;
        setDetail(data);
        if (data.javaCode) {
          setActiveTab('java');
        } else if (data.logContent) {
          setActiveTab('log');
        } else if (data.csvPreview) {
          setActiveTab('csv');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedFolderId, datasetId, targetColumn]);

  async function copyJavaCode() {
    if (!detail?.javaCode) return;
    await navigator.clipboard.writeText(detail.javaCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  return (
    <section id="folders" className="scroll-mt-20 space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">
          03. Java Code &amp; Deliverables Explorer
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Browse generated Java 17 implementations, timing logs, and CSV previews for{' '}
          <span className="font-mono text-slate-900">{targetColumn}</span>.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        {/* Folder sidebar list (Image 1 menu sidebar style) */}
        <aside className="rounded-3xl border border-indigo-950/5 bg-white p-4 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)] lg:col-span-4">
          <div className="px-3 py-2 text-xs font-semibold text-slate-400">
            dsa_project/ ({folders.length} folders)
          </div>
          <nav className="mt-1 space-y-1.5">
            {folders.map((folder) => {
              const active = folder.folderId === selectedFolderId;
              return (
                <button
                  key={folder.folderId}
                  type="button"
                  onClick={() => onSelectFolder(folder.folderId)}
                  className={`flex w-full items-center justify-between rounded-2xl px-3.5 py-2.5 text-left text-sm transition-all ${
                    active
                      ? 'bg-[#5B46F6] font-semibold text-white shadow-[0_8px_20px_-6px_rgba(91,70,246,0.5)]'
                      : 'text-slate-700 hover:bg-[#F7F8FD] hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Folder className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#5B46F6]'}`} />
                    <span className="truncate font-mono text-xs sm:text-sm">{folder.folderId}</span>
                  </span>
                  <span
                    className={`ml-2 shrink-0 font-mono text-xs tabular-nums ${
                      active ? 'text-indigo-100' : 'text-slate-400'
                    }`}
                  >
                    {folder.files.length} files
                  </span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Folder content panel */}
        <div className="rounded-3xl border border-indigo-950/5 bg-white p-6 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)] lg:col-span-8">
          {loading || !detail ? (
            <div className="space-y-3 py-8">
              <div className="h-5 w-48 animate-pulse rounded-full bg-slate-200" />
              <div className="h-4 w-full animate-pulse rounded-full bg-slate-100" />
              <div className="h-64 w-full animate-pulse rounded-2xl bg-slate-100" />
            </div>
          ) : (
            <div className="space-y-5">
              {/* Folder header & downloadable files */}
              <div className="flex flex-col gap-3 border-b border-slate-100 pb-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-mono text-lg font-bold text-slate-900">
                    dsa_project/{detail.folderId}/
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {detail.files.map((f) => `${f.name} (${formatBytes(f.sizeBytes)})`).join(' · ')}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {detail.files.map((file) => (
                    <a
                      key={file.name}
                      href={`/api/download/${encodeURIComponent(detail.folderId)}/${encodeURIComponent(file.name)}?datasetId=${encodeURIComponent(datasetId)}`}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#F7F8FD] px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#EDE9FE] hover:text-[#5B46F6] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{file.name}</span>
                    </a>
                  ))}
                </div>
              </div>

              {/* View switcher tabs */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 rounded-full bg-[#F4F5FA] p-1">
                  {detail.javaCode && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('java')}
                      className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === 'java'
                          ? 'bg-[#5B46F6] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      <span>Java ({detail.javaFileName})</span>
                    </button>
                  )}
                  {detail.logContent && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('log')}
                      className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === 'log'
                          ? 'bg-[#5B46F6] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Timing ({detail.logFileName})</span>
                    </button>
                  )}
                  {detail.csvPreview && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('csv')}
                      className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        activeTab === 'csv'
                          ? 'bg-[#5B46F6] text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Table2 className="h-3.5 w-3.5" />
                      <span>CSV Preview</span>
                    </button>
                  )}
                </div>

                {activeTab === 'java' && detail.javaCode && (
                  <button
                    type="button"
                    onClick={copyJavaCode}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-[#F7F8FD] whitespace-nowrap shrink-0"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copied ? 'Copied' : 'Copy Code'}</span>
                  </button>
                )}
              </div>

              {/* Tab Content */}
              {activeTab === 'java' && detail.javaCode && (
                <pre className="max-h-[460px] overflow-auto rounded-2xl bg-[#151324] p-5 font-mono text-xs leading-relaxed text-indigo-100">
                  {detail.javaCode}
                </pre>
              )}

              {activeTab === 'log' && detail.logContent && (
                <pre className="overflow-x-auto rounded-2xl bg-[#151324] p-5 font-mono text-xs leading-relaxed text-emerald-300">
                  {detail.logContent}
                </pre>
              )}

              {activeTab === 'csv' && detail.csvPreview && (() => {
                const targetColIdx = detail.csvPreview.header.findIndex(
                  (col) => col.trim().toLowerCase() === targetColumn.toLowerCase()
                );
                const omittedCount = Math.max(
                  0,
                  rowCount - detail.csvPreview.headRows.length - detail.csvPreview.tailRows.length
                );
                return (
                <div className="space-y-3">
                  <p className="text-xs text-slate-500">
                    Showing first {detail.csvPreview.headRows.length} rows and final {detail.csvPreview.tailRows.length} rows of{' '}
                    <span className="font-mono text-slate-900">{detail.csvFileName}</span> (
                    {formatBytes(detail.csvPreview.totalSizeBytes)}). Column{' '}
                    <span className="font-mono font-semibold text-[#5B46F6]">{targetColumn}</span> is highlighted.
                  </p>
                  <div className="overflow-x-auto rounded-2xl border border-slate-100">
                    <table className="w-full border-collapse text-left font-mono text-xs tabular-nums">
                      <thead>
                        <tr className="border-b border-slate-100 bg-[#F7F8FD] text-slate-500">
                          {detail.csvPreview.header.map((col, idx) => (
                            <th
                              key={`${col}-${idx}`}
                              className={`px-3 py-2.5 font-semibold whitespace-nowrap ${
                                idx === targetColIdx ? 'bg-[#EDE9FE] text-[#5B46F6]' : ''
                              }`}
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.csvPreview.headRows.map((row, rIdx) => (
                          <tr key={`head-${rIdx}`} className="hover:bg-[#F7F8FD]">
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className={`px-3 py-2 whitespace-nowrap ${
                                  cIdx === targetColIdx
                                    ? 'bg-[#F3F1FE]/70 font-semibold text-[#5B46F6]'
                                    : 'text-slate-700'
                                }`}
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                        {detail.csvPreview.tailRows.length > 0 && omittedCount > 0 && (
                          <tr className="bg-[#F7F8FD] text-slate-400">
                            <td colSpan={detail.csvPreview.header.length} className="px-3 py-2 text-center">
                              ··· {omittedCount.toLocaleString()} intermediate rows omitted in preview ···
                            </td>
                          </tr>
                        )}
                        {detail.csvPreview.tailRows.map((row, rIdx) => (
                          <tr key={`tail-${rIdx}`} className="hover:bg-[#F7F8FD]">
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className={`px-3 py-2 whitespace-nowrap ${
                                  cIdx === targetColIdx
                                    ? 'bg-[#F3F1FE]/70 font-semibold text-[#5B46F6]'
                                    : 'text-slate-700'
                                }`}
                              >
                                {cell}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
