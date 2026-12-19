import { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { SortingBenchmark } from '../types';

interface SortingSectionProps {
  sorting: SortingBenchmark[];
  rowCount: number;
  targetColumn: string;
  onInspectFolder: (folderId: string) => void;
}

function formatDuration(ms: number): string {
  if (ms >= 3_600_000) {
    return `${(ms / 3_600_000).toFixed(1)} hrs`;
  }
  if (ms >= 60_000) {
    return `${(ms / 60_000).toFixed(1)} min`;
  }
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(3)} s`;
  }
  return `${ms.toFixed(3)} ms`;
}

export function SortingSection({ sorting, rowCount, targetColumn, onInspectFolder }: SortingSectionProps) {
  const [metric, setMetric] = useState<'sortMs' | 'totalMs'>('sortMs');
  const [scale, setScale] = useState<'log' | 'linear'>('log');
  const [selectedAlgoId, setSelectedAlgoId] = useState<string>(sorting[0]?.id ?? '05_Quick_Sort');

  useEffect(() => {
    if (sorting.length > 0 && !sorting.some((s) => s.id === selectedAlgoId)) {
      setSelectedAlgoId(sorting[0].id);
    }
  }, [sorting, selectedAlgoId]);

  const orderedByFolder = [...sorting].sort((a, b) => a.id.localeCompare(b.id));
  const values = sorting.map((item) => item[metric]);
  const maxVal = Math.max(...values, 0.1);
  const minVal = Math.max(0.01, Math.min(...values));
  const hasProjected = sorting.some((item) => item.isProjected);
  const projectedSampleRows = sorting.find((item) => item.isProjected)?.sampleRows ?? 25000;

  const selectedAlgo = sorting.find((s) => s.id === selectedAlgoId) ?? sorting[0];

  function getBarHeightPct(value: number): number {
    if (scale === 'linear') {
      return Math.max(8, (value / maxVal) * 100);
    }
    const minLog = Math.log10(minVal * 0.5);
    const maxLog = Math.log10(maxVal * 1.15);
    const denom = Math.max(maxLog - minLog, 0.1);
    const currentLog = Math.log10(Math.max(value, minVal * 0.5));
    return Math.max(12, Math.min(100, ((currentLog - minLog) / denom) * 100));
  }

  // Donut phase calculations for selectedAlgo
  const totalPhaseMs = Math.max(selectedAlgo.readMs + selectedAlgo.sortMs + selectedAlgo.writeMs, 0.001);
  const readPct = (selectedAlgo.readMs / totalPhaseMs) * 100;
  const sortPct = (selectedAlgo.sortMs / totalPhaseMs) * 100;
  const writePct = Math.max(0, 100 - readPct - sortPct);

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const readDash = (readPct / 100) * circumference;
  const sortDash = (sortPct / 100) * circumference;
  const writeDash = (writePct / 100) * circumference;

  return (
    <section id="sorting" className="scroll-mt-20 space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900">
            01. Sorting Algorithms Benchmark
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Six sorting algorithms compared on {rowCount.toLocaleString()} records using{' '}
            <span className="font-mono text-slate-900">{targetColumn}</span>. Click any bar to inspect its I/O vs. sort breakdown.
          </p>
          {hasProjected && (
            <p className="mt-1 text-xs font-medium text-amber-700">
              O(n log n) algorithms ran natively on all {rowCount.toLocaleString()} rows; O(n²) algorithms calibrated on {projectedSampleRows.toLocaleString()} rows and projected via T(n) = T(k)·(n/k)².
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-full bg-white p-1 shadow-xs border border-indigo-950/5">
            <button
              type="button"
              onClick={() => setMetric('sortMs')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                metric === 'sortMs'
                  ? 'bg-[#5B46F6] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pure Sort
            </button>
            <button
              type="button"
              onClick={() => setMetric('totalMs')}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                metric === 'totalMs'
                  ? 'bg-[#5B46F6] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Total Time
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-full bg-white p-1 shadow-xs border border-indigo-950/5">
            <button
              type="button"
              onClick={() => setScale('log')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                scale === 'log'
                  ? 'bg-[#18181B] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Log Scale
            </button>
            <button
              type="button"
              onClick={() => setScale('linear')}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                scale === 'linear'
                  ? 'bg-[#18181B] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Linear
            </button>
          </div>
        </div>
      </div>

      {/* Vertical Rounded Bar Chart + Donut Phase Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        {/* Vertical Rounded Bar Chart (Sample Images 2 & 3 style) */}
        <div className="flex flex-col justify-between rounded-3xl border border-indigo-950/5 bg-white p-6 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)] lg:col-span-7">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Execution Time Comparison
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Ranked fastest to slowest · {scale === 'log' ? 'Log10 vertical scale' : 'Linear vertical scale'}
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-[#5B46F6]">
              Selected: {selectedAlgo.name}
            </span>
          </div>

          <div className="mt-8 grid grid-cols-6 items-end gap-3 sm:gap-5 pt-8">
            {sorting.map((algo) => {
              const val = algo[metric];
              const heightPct = getBarHeightPct(val);
              const isSelected = algo.id === selectedAlgo.id;

              return (
                <button
                  key={algo.id}
                  type="button"
                  onClick={() => setSelectedAlgoId(algo.id)}
                  className="group flex flex-col items-center gap-2.5 focus:outline-none"
                >
                  <div className="relative flex h-48 w-full items-end justify-center">
                    {isSelected && (
                      <div
                        className="absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-xl bg-[#18181B] px-2.5 py-1 font-mono text-[11px] font-semibold text-white shadow-md tabular-nums z-10"
                      >
                        {formatDuration(val)}
                      </div>
                    )}
                    <div
                      className={`w-full max-w-[44px] rounded-2xl transition-all duration-300 ${
                        isSelected
                          ? 'bg-[#5B46F6] shadow-[0_10px_24px_-6px_rgba(91,70,246,0.55)]'
                          : 'bg-[#E5E0FF] group-hover:bg-[#CFC6FF]'
                      }`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <div className="text-center">
                    <div
                      className={`text-xs font-semibold transition-colors ${
                        isSelected ? 'text-[#5B46F6]' : 'text-slate-700'
                      }`}
                    >
                      {algo.name.replace(' Sort', '')}
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {algo.avgComplexity}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Phase Breakdown Donut + Progress Bars (Sample Images 2 & 4 style) */}
        <div className="flex flex-col justify-between rounded-3xl border border-indigo-950/5 bg-white p-6 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)] lg:col-span-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">{selectedAlgo.name} Breakdown</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                {selectedAlgo.variant} · {selectedAlgo.spaceComplexity} space
              </p>
            </div>
            <button
              type="button"
              onClick={() => onInspectFolder(selectedAlgo.id)}
              className="inline-flex items-center gap-1 rounded-full bg-[#F3F1FE] px-3 py-1.5 text-xs font-semibold text-[#5B46F6] hover:bg-[#5B46F6] hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <span>Source</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="my-4 flex items-center justify-center">
            <div className="relative h-36 w-36">
              <svg viewBox="0 0 132 132" className="h-full w-full -rotate-90">
                <circle
                  cx="66"
                  cy="66"
                  r={radius}
                  fill="none"
                  stroke="#EEF1FA"
                  strokeWidth="14"
                />
                {/* Read I/O */}
                <circle
                  cx="66"
                  cy="66"
                  r={radius}
                  fill="none"
                  stroke="#14B8A6"
                  strokeWidth="14"
                  strokeDasharray={`${readDash} ${circumference}`}
                  strokeDashoffset={0}
                  strokeLinecap="round"
                />
                {/* Pure Sort */}
                <circle
                  cx="66"
                  cy="66"
                  r={radius}
                  fill="none"
                  stroke="#5B46F6"
                  strokeWidth="14"
                  strokeDasharray={`${sortDash} ${circumference}`}
                  strokeDashoffset={-readDash}
                  strokeLinecap="round"
                />
                {/* Write I/O */}
                <circle
                  cx="66"
                  cy="66"
                  r={radius}
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="14"
                  strokeDasharray={`${writeDash} ${circumference}`}
                  strokeDashoffset={-(readDash + sortDash)}
                  strokeLinecap="round"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {formatDuration(selectedAlgo.totalMs)}
                </span>
                <span className="text-[11px] font-medium text-slate-400">Total</span>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">CSV Read I/O</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedAlgo.readMs.toFixed(3)} ms ({readPct.toFixed(1)}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF1FA]">
                <div className="h-full rounded-full bg-teal-500" style={{ width: `${Math.max(2, readPct)}%` }} />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">Pure Sort Phase</span>
                <span className="font-mono font-semibold text-[#5B46F6] tabular-nums">
                  {formatDuration(selectedAlgo.sortMs)} ({sortPct.toFixed(1)}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF1FA]">
                <div className="h-full rounded-full bg-[#5B46F6]" style={{ width: `${Math.max(2, sortPct)}%` }} />
              </div>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700">CSV Write I/O</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedAlgo.writeMs.toFixed(3)} ms ({writePct.toFixed(1)}%)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#EEF1FA]">
                <div className="h-full rounded-full bg-amber-500" style={{ width: `${Math.max(2, writePct)}%` }} />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Detailed timing table */}
      <div className="overflow-x-auto rounded-3xl border border-indigo-950/5 bg-white shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
        <table className="w-full min-w-[820px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-100 bg-[#F7F8FD] text-xs font-semibold text-slate-500">
              <th className="px-5 py-3.5">Folder</th>
              <th className="px-5 py-3.5">Algorithm</th>
              <th className="px-5 py-3.5">Avg / Worst</th>
              <th className="px-5 py-3.5">Space</th>
              <th className="px-5 py-3.5 text-right">Read (ms)</th>
              <th className="px-5 py-3.5 text-right">Pure Sort</th>
              <th className="px-5 py-3.5 text-right">Write (ms)</th>
              <th className="px-5 py-3.5 text-right">Total</th>
              <th className="px-5 py-3.5 text-right">Deliverables</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {orderedByFolder.map((algo) => {
              const isFastest = algo.rank === 1;
              const isSlowest = algo.rank === 6;

              return (
                <tr
                  key={algo.id}
                  onClick={() => setSelectedAlgoId(algo.id)}
                  className={`cursor-pointer transition-colors ${
                    algo.id === selectedAlgo.id ? 'bg-[#F3F1FE]/55' : 'hover:bg-[#F7F8FD]'
                  }`}
                >
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-500">{algo.id}</td>
                  <td className="px-5 py-3.5 font-semibold text-slate-900">
                    {algo.name}
                    {isFastest && (
                      <span className="ml-2 text-xs font-semibold text-emerald-600">· Fastest</span>
                    )}
                    {isSlowest && (
                      <span className="ml-2 text-xs font-semibold text-rose-600">· Slowest</span>
                    )}
                    {algo.isProjected && (
                      <span className="ml-2 text-xs font-normal text-amber-700">· Projected</span>
                    )}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-500">
                    {algo.avgComplexity} / {algo.worstComplexity}
                  </td>
                  <td className="px-5 py-3.5 font-mono text-xs text-slate-500">{algo.spaceComplexity}</td>
                  <td className="px-5 py-3.5 text-right font-mono text-xs text-slate-600 tabular-nums">
                    {algo.readMs.toFixed(3)}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                    {formatDuration(algo.sortMs)}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono text-xs text-slate-600 tabular-nums">
                    {algo.writeMs.toFixed(3)}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono font-semibold text-[#5B46F6] tabular-nums">
                    {formatDuration(algo.totalMs)}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onInspectFolder(algo.id);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-[#F3F1FE] px-3 py-1.5 text-xs font-semibold text-[#5B46F6] hover:bg-[#5B46F6] hover:text-white transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
