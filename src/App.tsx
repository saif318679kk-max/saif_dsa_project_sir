import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Upload,
  Search,
  Code2,
  FileText,
  Database,
  Zap,
  Clock,
  GitFork,
} from 'lucide-react';
import type { BenchmarkSummary, DatasetListEntry, FolderInventoryItem } from './types';
import { DatasetUploader } from './components/DatasetUploader';
import { SortingSection } from './components/SortingSection';
import { SearchingSection } from './components/SearchingSection';
import { FolderExplorer } from './components/FolderExplorer';
import { ReportSection } from './components/ReportSection';

function formatSortMetric(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)} hrs`;
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)} min`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(3)} s`;
  return `${ms.toFixed(3)} ms`;
}

export default function App() {
  const [activeDatasetId, setActiveDatasetId] = useState<string>('default');
  const [datasets, setDatasets] = useState<DatasetListEntry[]>([]);
  const [summary, setSummary] = useState<BenchmarkSummary | null>(null);
  const [folders, setFolders] = useState<FolderInventoryItem[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('01_Bubble_Sort');
  const [error, setError] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const loadDatasetsList = useCallback(() => {
    fetch('/api/datasets')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { datasets?: DatasetListEntry[] } | null) => {
        if (data?.datasets) {
          setDatasets(data.datasets);
        }
      })
      .catch(() => {});
  }, []);

  const loadSummary = useCallback(
    (datasetId: string) => {
      setError(null);
      fetch(`/api/summary?datasetId=${encodeURIComponent(datasetId)}`)
        .then((res) => {
          if (!res.ok) throw new Error('Failed to load project summary.');
          return res.json();
        })
        .then((data: { summary: BenchmarkSummary; folders: FolderInventoryItem[] }) => {
          setSummary(data.summary);
          setFolders(data.folders);
          if (
            data.folders.length > 0 &&
            !data.folders.some((f) => f.folderId === selectedFolderId)
          ) {
            setSelectedFolderId(data.folders[0].folderId);
          }
        })
        .catch((err) => {
          setError(err instanceof Error ? err.message : 'Unable to load benchmark data.');
        });
    },
    [selectedFolderId]
  );

  useEffect(() => {
    loadDatasetsList();
  }, [loadDatasetsList]);

  useEffect(() => {
    loadSummary(activeDatasetId);
  }, [activeDatasetId, loadSummary]);

  function handleInspectFolder(folderId: string) {
    setSelectedFolderId(folderId);
    const el = document.getElementById('folders');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function scrollToSection(id: string) {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  const fastest = summary?.sorting[0];
  const slowest = summary ? summary.sorting[summary.sorting.length - 1] : undefined;
  const speedup =
    fastest && slowest ? Math.round(slowest.sortMs / Math.max(fastest.sortMs, 0.001)) : 0;

  return (
    <div className="min-h-screen bg-[#EEF1FA] text-slate-900">
      {/* Top Bar: strict 3-zone contract */}
      <header className="sticky top-0 z-30 border-b border-indigo-950/5 bg-white/90 backdrop-blur-md print:hidden">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          <a
            href="#overview"
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            DSA Benchmark Studio
          </a>

          <nav className="hidden items-center gap-6 text-sm font-medium text-slate-600 md:flex">
            <a href="#overview" className="hover:text-[#5B46F6] transition-colors whitespace-nowrap shrink-0">
              Overview
            </a>
            <a href="#sorting" className="hover:text-[#5B46F6] transition-colors whitespace-nowrap shrink-0">
              Sorting
            </a>
            <a href="#searching" className="hover:text-[#5B46F6] transition-colors whitespace-nowrap shrink-0">
              Searching
            </a>
            <a href="#folders" className="hover:text-[#5B46F6] transition-colors whitespace-nowrap shrink-0">
              Java &amp; Files
            </a>
            <a href="#report" className="hover:text-[#5B46F6] transition-colors whitespace-nowrap shrink-0">
              Report
            </a>
          </nav>

          <div className="shrink-0">
            <a
              href={`/api/download-zip?datasetId=${encodeURIComponent(activeDatasetId)}`}
              className="inline-flex items-center gap-2 rounded-full bg-[#5B46F6] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#4C38E0] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download ZIP</span>
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-12 px-6 py-8">
        {error ? (
          <div className="rounded-3xl border border-rose-200 bg-white p-6 text-sm font-medium text-rose-700 shadow-xs">
            {error}
          </div>
        ) : !summary || !fastest || !slowest ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
              <div className="h-72 animate-pulse rounded-3xl bg-indigo-200/60 lg:col-span-7" />
              <div className="h-72 animate-pulse rounded-3xl bg-white lg:col-span-5" />
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-28 animate-pulse rounded-3xl bg-white" />
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Hero Split + Quick Action Row + 4-Column Metric Strip */}
            <section id="overview" className="scroll-mt-20 space-y-6">
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
                {/* Left: Royal Indigo Hero Card + 4 Circular Quick Actions (Sample Images 2 & 3 style) */}
                <div className="flex flex-col justify-between gap-5 lg:col-span-7">
                  <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#5B46F6] via-[#513CE8] to-[#4338CA] p-7 text-white shadow-[0_18px_40px_-14px_rgba(79,70,229,0.55)]">
                    {/* Subtle decorative translucent circles matching sample cards */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -bottom-16 right-20 h-40 w-40 rounded-full bg-white/10"
                    />

                    <div className="relative space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <p className="text-xs font-medium text-indigo-100">
                          <span>{summary.dataset.fileName}</span>
                          <span aria-hidden="true"> · </span>
                          <span>Column: {summary.dataset.targetColumn}</span>
                        </p>
                        <span className="font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                          {speedup.toLocaleString()}× fastest speedup
                        </span>
                      </div>

                      <div>
                        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl text-balance">
                          {summary.dataset.rows.toLocaleString()} Records · {summary.dataset.name}
                        </h1>
                        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-indigo-100">
                          Six sorting algorithms, Binary Search, and BST Search benchmarked with generated Java 17 source code and printable report.
                        </p>
                      </div>

                      <div className="grid grid-cols-2 gap-4 pt-1 sm:grid-cols-3">
                        <div className="rounded-2xl bg-white/12 p-3.5 backdrop-blur-xs">
                          <div className="text-xs text-indigo-100">Fastest Sort</div>
                          <div className="mt-1 font-mono text-lg font-bold tabular-nums">
                            {formatSortMetric(fastest.sortMs)}
                          </div>
                          <div className="text-[11px] text-indigo-200">{fastest.name}</div>
                        </div>

                        <div className="rounded-2xl bg-white/12 p-3.5 backdrop-blur-xs">
                          <div className="text-xs text-indigo-100">BST Lookup (5)</div>
                          <div className="mt-1 font-mono text-lg font-bold tabular-nums">
                            {summary.searching.bstSearch.searchUs.toFixed(2)} µs
                          </div>
                          <div className="text-[11px] text-indigo-200">
                            Height {summary.searching.bstSearch.treeHeight}
                          </div>
                        </div>

                        <div className="col-span-2 rounded-2xl bg-white/12 p-3.5 backdrop-blur-xs sm:col-span-1">
                          <div className="text-xs text-indigo-100">Value Range</div>
                          <div className="mt-1 font-mono text-lg font-bold tabular-nums">
                            {summary.dataset.minValue.toLocaleString()}–{summary.dataset.maxValue.toLocaleString()}
                          </div>
                          <div className="text-[11px] text-indigo-200">
                            {summary.dataset.uniqueValues.toLocaleString()} unique keys
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* 4 Quick Action Buttons (Image 2 Send/Request/Top up/More pattern) */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="flex items-center gap-3 rounded-2xl border border-indigo-950/5 bg-white p-3.5 text-left shadow-xs hover:bg-[#F7F8FD] transition-colors"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#EDE9FE] text-[#5B46F6]">
                        <Upload className="h-4 w-4" />
                      </span>
                      <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">Upload CSV</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => scrollToSection('live-search')}
                      className="flex items-center gap-3 rounded-2xl border border-indigo-950/5 bg-white p-3.5 text-left shadow-xs hover:bg-[#F7F8FD] transition-colors"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                        <Search className="h-4 w-4" />
                      </span>
                      <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">Live Search</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => scrollToSection('folders')}
                      className="flex items-center gap-3 rounded-2xl border border-indigo-950/5 bg-white p-3.5 text-left shadow-xs hover:bg-[#F7F8FD] transition-colors"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 text-amber-600">
                        <Code2 className="h-4 w-4" />
                      </span>
                      <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">Java Code</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => scrollToSection('report')}
                      className="flex items-center gap-3 rounded-2xl border border-indigo-950/5 bg-white p-3.5 text-left shadow-xs hover:bg-[#F7F8FD] transition-colors"
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-50 text-sky-600">
                        <FileText className="h-4 w-4" />
                      </span>
                      <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">Full Report</span>
                    </button>
                  </div>
                </div>

                {/* Right: Dataset Uploader & Column Controls */}
                <div className="lg:col-span-5">
                  <DatasetUploader
                    activeDatasetId={activeDatasetId}
                    activeTargetColumn={summary.dataset.targetColumn}
                    datasets={datasets}
                    onSelectDataset={(id) => setActiveDatasetId(id)}
                    onDatasetReady={(id) => {
                      if (id === activeDatasetId) {
                        loadSummary(id);
                      } else {
                        setActiveDatasetId(id);
                      }
                    }}
                    onRefreshDatasets={loadDatasetsList}
                    fileInputExternalRef={uploadInputRef}
                  />
                </div>
              </div>

              {/* 4-Column Soft Metric Cards with Pastel Icon Squircles */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="flex items-center gap-4 rounded-3xl border border-indigo-950/5 bg-white p-5 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EDE9FE] text-[#5B46F6]">
                    <Database className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Dataset Scale</div>
                    <div className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                      {summary.dataset.rows.toLocaleString()}
                    </div>
                    <div className="truncate text-xs text-slate-500 tabular-nums">
                      {summary.dataset.columns} columns · Mean {summary.dataset.meanValue.toLocaleString()}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4 rounded-3xl border border-indigo-950/5 bg-white p-5 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                    <Zap className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Fastest ({fastest.name})</div>
                    <div className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                      {formatSortMetric(fastest.sortMs)}
                    </div>
                    <div className="truncate text-xs text-slate-500 tabular-nums">
                      Total incl. I/O: {formatSortMetric(fastest.totalMs)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4 rounded-3xl border border-indigo-950/5 bg-white p-5 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Slowest ({slowest.name})</div>
                    <div className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                      {formatSortMetric(slowest.sortMs)}
                    </div>
                    <div className="truncate text-xs text-slate-500 tabular-nums">
                      {speedup.toLocaleString()}× slower{slowest.isProjected ? ' · Projected' : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4 rounded-3xl border border-indigo-950/5 bg-white p-5 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
                    <GitFork className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-500">Binary vs. BST (5)</div>
                    <div className="mt-0.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                      {summary.searching.bstSearch.searchUs.toFixed(2)} µs
                    </div>
                    <div className="truncate text-xs text-slate-500 tabular-nums">
                      Binary: {summary.searching.binarySearch.searchUs.toFixed(2)} µs
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <SortingSection
              sorting={summary.sorting}
              rowCount={summary.dataset.rows}
              targetColumn={summary.dataset.targetColumn}
              onInspectFolder={handleInspectFolder}
            />

            <SearchingSection
              datasetId={activeDatasetId}
              binarySearch={summary.searching.binarySearch}
              bstSearch={summary.searching.bstSearch}
              rowCount={summary.dataset.rows}
              targetColumn={summary.dataset.targetColumn}
              isInteger={summary.dataset.isInteger}
              onInspectFolder={handleInspectFolder}
            />

            <FolderExplorer
              datasetId={activeDatasetId}
              folders={folders}
              selectedFolderId={selectedFolderId}
              targetColumn={summary.dataset.targetColumn}
              rowCount={summary.dataset.rows}
              onSelectFolder={setSelectedFolderId}
            />

            <ReportSection datasetId={activeDatasetId} summary={summary} />
          </>
        )}
      </main>

      <footer className="mt-12 border-t border-indigo-950/5 bg-white py-6 print:hidden">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-3 px-6 text-xs text-slate-500 sm:flex-row sm:items-center">
          <span>
            DSA Benchmark Studio ·{' '}
            {summary ? summary.dataset.rows.toLocaleString() : '65,450'} Records (
            {summary ? summary.dataset.targetColumn : 'Population Density (people/km²)'})
          </span>
          <a
            href={`/api/download-zip?datasetId=${encodeURIComponent(activeDatasetId)}`}
            className="font-semibold text-[#5B46F6] hover:underline"
          >
            Download Complete Deliverable Archive (ZIP)
          </a>
        </div>
      </footer>
    </div>
  );
}
