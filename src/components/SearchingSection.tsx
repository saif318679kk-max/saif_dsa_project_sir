import { useEffect, useState } from 'react';
import { Search, ArrowUpRight, Loader2 } from 'lucide-react';
import type { BinarySearchBenchmark, BstSearchBenchmark, LiveSearchResponse } from '../types';

interface SearchingSectionProps {
  datasetId: string;
  binarySearch: BinarySearchBenchmark;
  bstSearch: BstSearchBenchmark;
  rowCount: number;
  targetColumn: string;
  isInteger?: boolean;
  onInspectFolder: (folderId: string) => void;
}

export function SearchingSection({
  datasetId,
  binarySearch,
  bstSearch,
  rowCount,
  targetColumn,
  isInteger = true,
  onInspectFolder,
}: SearchingSectionProps) {
  const quickValues = binarySearch.queries.map((q) => q.target);
  const defaultTarget = quickValues[2] ?? quickValues[0] ?? 0;

  const [targetInput, setTargetInput] = useState(String(defaultTarget));
  const [liveResult, setLiveResult] = useState<LiveSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTargetInput(String(defaultTarget));
    setLiveResult(null);
    setError(null);
  }, [datasetId, targetColumn, defaultTarget]);

  async function runLiveSearch(targetValue?: number) {
    const val = targetValue !== undefined ? targetValue : Number(targetInput.trim());
    if (!Number.isFinite(val)) {
      setError(`Please enter a valid number for ${targetColumn}.`);
      return;
    }
    if (datasetId === 'default' && !Number.isInteger(val)) {
      setError(`Please enter a valid integer for ${targetColumn}.`);
      return;
    }
    if (targetValue !== undefined) {
      setTargetInput(String(targetValue));
    }
    setError(null);
    setLoading(true);
    try {
      const resp = await fetch('/api/live-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: val, datasetId }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setError(data.error || 'Search failed.');
      } else {
        setLiveResult(data);
      }
    } catch {
      setError('Could not connect to the search runner.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section id="searching" className="scroll-mt-20 space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">
          02. Binary Search &amp; Binary Search Tree (BST)
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          Comparing pre-sorted array Binary Search against an in-memory BST built from the unsorted {rowCount.toLocaleString()}-row dataset.
        </p>
      </div>

      {/* Side-by-side timing & structure comparison */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Binary Search */}
        <div className="flex flex-col justify-between rounded-3xl border border-indigo-950/5 bg-white p-6 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Binary Search</h3>
                <p className="mt-0.5 font-mono text-xs text-slate-400">
                  Source: {binarySearch.sourceFile}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onInspectFolder(binarySearch.id)}
                className="inline-flex items-center gap-1 rounded-full bg-[#F3F1FE] px-3.5 py-1.5 text-xs font-semibold text-[#5B46F6] hover:bg-[#5B46F6] hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <span>Open Folder</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <dl className="mt-5 grid grid-cols-3 gap-3 rounded-2xl bg-[#F7F8FD] p-4">
              <div>
                <dt className="text-xs text-slate-500">Read Sorted</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {binarySearch.readMs.toFixed(3)} ms
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Search (5)</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-[#5B46F6] tabular-nums">
                  {binarySearch.searchUs.toFixed(2)} µs
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Total Time</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {binarySearch.totalMs.toFixed(3)} ms
                </dd>
              </div>
            </dl>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400">
                    <th className="py-2.5 pr-3 font-semibold">Target</th>
                    <th className="py-2.5 pr-3 font-semibold">Result</th>
                    <th className="py-2.5 pr-3 text-right font-semibold">Matches</th>
                    <th className="py-2.5 pr-3 font-semibold">Range</th>
                    <th className="py-2.5 text-right font-semibold">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {binarySearch.queries.map((q) => (
                    <tr key={q.target} className="hover:bg-[#F7F8FD]/70 transition-colors">
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{q.target.toLocaleString()}</td>
                      <td className={`py-2.5 pr-3 font-semibold ${q.found ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {q.found ? 'FOUND' : 'NOT FOUND'}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-slate-700">{q.matches.toLocaleString()}</td>
                      <td className="py-2.5 pr-3 text-slate-500">{q.range ? `[${q.range}]` : '—'}</td>
                      <td className="py-2.5 text-right font-semibold text-slate-900">{q.timeUs.toFixed(3)} µs</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* BST Search */}
        <div className="flex flex-col justify-between rounded-3xl border border-indigo-950/5 bg-white p-6 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
          <div>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Binary Search Tree (BST)</h3>
                <p className="mt-0.5 font-mono text-xs text-slate-400">
                  Nodes: {bstSearch.uniqueNodes.toLocaleString()} unique · Height: {bstSearch.treeHeight}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onInspectFolder(bstSearch.id)}
                className="inline-flex items-center gap-1 rounded-full bg-[#F3F1FE] px-3.5 py-1.5 text-xs font-semibold text-[#5B46F6] hover:bg-[#5B46F6] hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <span>Open Folder</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <dl className="mt-5 grid grid-cols-4 gap-3 rounded-2xl bg-[#F7F8FD] p-4">
              <div>
                <dt className="text-xs text-slate-500">Read CSV</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {bstSearch.readMs.toFixed(1)} ms
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Build Tree</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {bstSearch.buildMs.toFixed(2)} ms
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Search (5)</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-[#5B46F6] tabular-nums">
                  {bstSearch.searchUs.toFixed(2)} µs
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Total</dt>
                <dd className="mt-1 font-mono text-sm font-bold text-slate-900 tabular-nums">
                  {bstSearch.totalMs.toFixed(1)} ms
                </dd>
              </div>
            </dl>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400">
                    <th className="py-2.5 pr-3 font-semibold">Target</th>
                    <th className="py-2.5 pr-3 font-semibold">Result</th>
                    <th className="py-2.5 pr-3 text-right font-semibold">Matches</th>
                    <th className="py-2.5 text-right font-semibold">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {bstSearch.queries.map((q) => (
                    <tr key={q.target} className="hover:bg-[#F7F8FD]/70 transition-colors">
                      <td className="py-2.5 pr-3 font-semibold text-slate-900">{q.target.toLocaleString()}</td>
                      <td className={`py-2.5 pr-3 font-semibold ${q.found ? 'text-emerald-600' : 'text-rose-600'}`}>
                        {q.found ? 'FOUND' : 'NOT FOUND'}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-slate-700">{q.matches.toLocaleString()}</td>
                      <td className="py-2.5 text-right font-semibold text-slate-900">{q.timeUs.toFixed(3)} µs</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* Live Search Runner (Image 1 pill search input + circular royal indigo button) */}
      <div id="live-search" className="scroll-mt-20 rounded-3xl border border-indigo-950/5 bg-white p-6 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)]">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Live Search Explorer ({rowCount.toLocaleString()} Records)
            </h3>
            <p className="mt-0.5 text-sm text-slate-500">
              Query <span className="font-mono text-slate-800">BinarySearch</span> and{' '}
              <span className="font-mono text-slate-800">BSTSearch</span> in real time for any{' '}
              <span className="font-mono text-slate-800">{targetColumn}</span>.
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              runLiveSearch();
            }}
            className="flex items-center rounded-full bg-[#F4F5FA] p-1.5 pl-4 border border-indigo-950/5"
          >
            <label htmlFor="target-search-input" className="sr-only">
              Target {targetColumn}
            </label>
            <input
              id="target-search-input"
              type="number"
              step={isInteger ? '1' : 'any'}
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              placeholder={`e.g. ${defaultTarget}`}
              className="w-36 bg-transparent font-mono text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none tabular-nums"
            />
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-full bg-[#5B46F6] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#4C38E0] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              <span>{loading ? 'Searching...' : 'Run Search'}</span>
            </button>
          </form>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>Quick values:</span>
          {quickValues.map((val) => (
            <button
              key={val}
              type="button"
              onClick={() => runLiveSearch(val)}
              disabled={loading}
              className="rounded-full bg-[#F3F1FE] px-3 py-1 font-mono text-xs font-semibold text-[#5B46F6] hover:bg-[#5B46F6] hover:text-white transition-colors tabular-nums"
            >
              {val.toLocaleString()}
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-4 rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}

        {liveResult && (
          <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-700">
                BinarySearch Output (Target: {liveResult.target.toLocaleString()})
              </div>
              <pre className="overflow-x-auto rounded-2xl bg-[#151324] p-4 font-mono text-xs leading-relaxed text-indigo-100">
                {liveResult.binarySearchOutput}
              </pre>
            </div>
            <div>
              <div className="mb-1.5 text-xs font-semibold text-slate-700">
                BSTSearch Output (Target: {liveResult.target.toLocaleString()})
              </div>
              <pre className="overflow-x-auto rounded-2xl bg-[#151324] p-4 font-mono text-xs leading-relaxed text-indigo-100">
                {liveResult.bstSearchOutput}
              </pre>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
