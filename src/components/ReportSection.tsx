import { Download, Printer } from 'lucide-react';
import type { BenchmarkSummary } from '../types';

interface ReportSectionProps {
  datasetId: string;
  summary: BenchmarkSummary;
}

function formatDuration(ms: number): string {
  if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(1)} hrs`;
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(1)} min`;
  if (ms >= 1000) return `${(ms / 1000).toFixed(3)} s`;
  return `${ms.toFixed(3)} ms`;
}

export function ReportSection({ datasetId, summary }: ReportSectionProps) {
  const { dataset, sorting, searching } = summary;
  const fastest = sorting[0];
  const slowest = sorting[sorting.length - 1];
  const selectionSort = sorting.find((s) => s.id === '02_Selection_Sort');
  const insertionSort = sorting.find((s) => s.id === '03_Insertion_Sort');
  const speedup = Math.round(slowest.sortMs / Math.max(fastest.sortMs, 0.001));

  return (
    <section id="report" className="scroll-mt-20 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            04. Project Analysis Report
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Submission-ready report covering dataset profile, sorting comparison, search timings, and key observations.
          </p>
        </div>

        <div className="flex items-center gap-2.5 print:hidden">
          <a
            href={`/api/download/root/Project_Report.md?datasetId=${encodeURIComponent(datasetId)}`}
            className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-[#F7F8FD] whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download Markdown</span>
          </a>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-full bg-[#18181B] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print / Save PDF</span>
          </button>
        </div>
      </div>

      <article className="space-y-8 rounded-3xl border border-indigo-950/5 bg-white p-7 sm:p-9 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
        {/* Report Part 1: Dataset */}
        <div className="space-y-3">
          <h3 className="text-lg font-bold text-slate-900">1. Dataset Specification</h3>
          <div className="grid grid-cols-1 gap-x-8 gap-y-3 border-t border-slate-100 pt-4 text-sm sm:grid-cols-2">
            <div className="flex justify-between border-b border-slate-100 pb-2.5">
              <span className="text-slate-500">Dataset Name</span>
              <span className="font-semibold text-slate-900">{dataset.name}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2.5">
              <span className="text-slate-500">Source</span>
              <span className="font-semibold text-slate-900">{dataset.source} (CSV)</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2.5">
              <span className="text-slate-500">Records</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {dataset.rows.toLocaleString()} rows
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2.5">
              <span className="text-slate-500">Columns</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {dataset.columns} columns
              </span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2.5">
              <span className="text-slate-500">Target Numeric Column</span>
              <span className="font-mono font-semibold text-[#5B46F6]">{dataset.targetColumn}</span>
            </div>
            <div className="flex justify-between border-b border-slate-100 pb-2.5">
              <span className="text-slate-500">Value Range &amp; Mean</span>
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {dataset.minValue.toLocaleString()} – {dataset.maxValue.toLocaleString()} (Avg {dataset.meanValue.toLocaleString()})
              </span>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-slate-500">
            Columns: <span className="font-mono text-slate-700">{dataset.columnNames.join(', ')}</span>
          </p>
        </div>

        {/* Report Part 2: Sorting Comparison Table */}
        <div className="space-y-3">
          <h3 className="text-lg font-bold text-slate-900">
            2. Sorting Algorithm Timing Comparison ({dataset.rows.toLocaleString()} Records)
          </h3>
          <div className="overflow-x-auto rounded-2xl border border-slate-100">
            <table className="w-full border-collapse text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F8FD] text-slate-500">
                  <th className="px-4 py-3 font-semibold">Algorithm</th>
                  <th className="px-4 py-3 font-semibold">Complexity</th>
                  <th className="px-4 py-3 text-right font-semibold">Read (ms)</th>
                  <th className="px-4 py-3 text-right font-semibold">Pure Sort</th>
                  <th className="px-4 py-3 text-right font-semibold">Write (ms)</th>
                  <th className="px-4 py-3 text-right font-semibold">Total Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {sorting.map((row) => (
                  <tr key={row.id}>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {row.name}
                      {row.isProjected && (
                        <span className="ml-1.5 text-xs font-normal text-amber-700">· Projected</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-500">{row.avgComplexity}</td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">{row.readMs.toFixed(3)}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                      {formatDuration(row.sortMs)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-600">{row.writeMs.toFixed(3)}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-[#5B46F6]">
                      {formatDuration(row.totalMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Report Part 3: Searching Comparison */}
        <div className="space-y-3">
          <h3 className="text-lg font-bold text-slate-900">
            3. Searching Timing Results (Binary Search vs. BST Search)
          </h3>
          <div className="overflow-x-auto rounded-2xl border border-slate-100">
            <table className="w-full border-collapse text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-[#F7F8FD] text-slate-500">
                  <th className="px-4 py-3 font-semibold">Search Method</th>
                  <th className="px-4 py-3 font-semibold">Data Preparation</th>
                  <th className="px-4 py-3 text-right font-semibold">Read (ms)</th>
                  <th className="px-4 py-3 text-right font-semibold">Build (ms)</th>
                  <th className="px-4 py-3 text-right font-semibold">Search (5 queries)</th>
                  <th className="px-4 py-3 text-right font-semibold">Total (ms)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                <tr>
                  <td className="px-4 py-3 font-semibold text-slate-900">Binary Search</td>
                  <td className="px-4 py-3 text-slate-600">Pre-sorted array (Merge Sort)</td>
                  <td className="px-4 py-3 text-right font-mono text-slate-600">
                    {searching.binarySearch.readMs.toFixed(3)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-400">0.000</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-[#5B46F6]">
                    {searching.binarySearch.searchUs.toFixed(2)} µs
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                    {searching.binarySearch.totalMs.toFixed(3)} ms
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3 font-semibold text-slate-900">BST Search</td>
                  <td className="px-4 py-3 text-slate-600">
                    Built from unsorted CSV ({searching.bstSearch.uniqueNodes.toLocaleString()} nodes, height {searching.bstSearch.treeHeight})
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-600">
                    {searching.bstSearch.readMs.toFixed(3)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-900">
                    {searching.bstSearch.buildMs.toFixed(3)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-[#5B46F6]">
                    {searching.bstSearch.searchUs.toFixed(2)} µs
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                    {searching.bstSearch.totalMs.toFixed(3)} ms
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Report Part 4: Observations */}
        <div className="space-y-4">
          <h3 className="text-lg font-bold text-slate-900">
            4. Key Observations: Fastest vs. Slowest &amp; Why
          </h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl bg-[#F7F8FD] p-5">
              <h4 className="text-sm font-bold text-slate-900">
                Fastest Sort: {fastest.name} ({formatDuration(fastest.sortMs)})
              </h4>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                {fastest.name} ({fastest.variant}) finished in{' '}
                <span className="font-mono font-semibold text-[#5B46F6]">{formatDuration(fastest.sortMs)}</span>—roughly{' '}
                <span className="font-mono font-semibold text-slate-900">{speedup.toLocaleString()}× faster</span> than {slowest.name}.
                It scans contiguous memory sequentially with minimal auxiliary allocation across the {dataset.uniqueValues.toLocaleString()} distinct values.
              </p>
            </div>

            <div className="rounded-2xl bg-[#F7F8FD] p-5">
              <h4 className="text-sm font-bold text-slate-900">
                Slowest Sort: {slowest.name} ({formatDuration(slowest.sortMs)})
              </h4>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                {slowest.name} {slowest.isProjected ? 'projects to' : 'required'}{' '}
                <span className="font-mono font-semibold text-slate-900">{formatDuration(slowest.sortMs)}</span>{' '}
                because its quadratic <span className="font-mono">O(n²)</span> loop performs quadratic adjacent comparisons and swaps across {dataset.rows.toLocaleString()} records.
              </p>
            </div>

            <div className="rounded-2xl bg-[#F7F8FD] p-5">
              <h4 className="text-sm font-bold text-slate-900">
                Quadratic Sorts at Scale ({dataset.rows.toLocaleString()} Rows)
              </h4>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                Selection Sort (<span className="font-mono">{selectionSort ? formatDuration(selectionSort.sortMs) : '—'}</span>), Insertion Sort (<span className="font-mono">{insertionSort ? formatDuration(insertionSort.sortMs) : '—'}</span>), and Bubble Sort (<span className="font-mono">{formatDuration(slowest.sortMs)}</span>) all scale at <span className="font-mono">O(n²)</span>, whereas Selection Sort minimizes swaps to at most <span className="font-mono">{Math.max(0, dataset.rows - 1).toLocaleString()}</span>.
              </p>
            </div>

            <div className="rounded-2xl bg-[#F7F8FD] p-5">
              <h4 className="text-sm font-bold text-slate-900">
                Binary Search vs. BST Search Trade-Off
              </h4>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                In-memory lookups take only microseconds (<span className="font-mono">{searching.binarySearch.searchUs.toFixed(2)} µs</span> for Binary Search across range bounds vs. <span className="font-mono">{searching.bstSearch.searchUs.toFixed(2)} µs</span> for BST Search). Disk CSV reading (<span className="font-mono">~{Math.round(searching.binarySearch.readMs)}–{Math.round(searching.bstSearch.readMs)} ms</span>) dominates total runtime. BST builds directly from unsorted data in <span className="font-mono">{searching.bstSearch.buildMs.toFixed(2)} ms</span>, whereas Binary Search depends on a pre-sorted array.
              </p>
            </div>
          </div>
        </div>
      </article>
    </section>
  );
}
