import { useEffect, useRef, useState, type DragEvent } from 'react';
import { Upload, Play, Trash2, X, FileSpreadsheet, RotateCcw } from 'lucide-react';
import type { DatasetListEntry, JobStatusResponse } from '../types';

const MAX_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB
const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB chunks

interface DatasetUploaderProps {
  activeDatasetId: string;
  activeTargetColumn: string;
  datasets: DatasetListEntry[];
  onSelectDataset: (datasetId: string) => void;
  onDatasetReady: (datasetId: string) => void;
  onRefreshDatasets: () => void;
  fileInputExternalRef?: React.RefObject<HTMLInputElement | null>;
}

function formatByteSize(bytes: number): string {
  if (bytes === 0) return 'Built-in';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function DatasetUploader({
  activeDatasetId,
  activeTargetColumn,
  datasets,
  onSelectDataset,
  onDatasetReady,
  onRefreshDatasets,
  fileInputExternalRef,
}: DatasetUploaderProps) {
  const internalInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = fileInputExternalRef ?? internalInputRef;
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeUploadIdRef = useRef<string | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [stage, setStage] = useState<'idle' | 'uploading' | 'processing'>('idle');
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadBytesDone, setUploadBytesDone] = useState(0);
  const [uploadBytesTotal, setUploadBytesTotal] = useState(0);
  const [uploadSpeedMBps, setUploadSpeedMBps] = useState(0);
  const [jobStatus, setJobStatus] = useState<JobStatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeEntry = datasets.find((d) => d.datasetId === activeDatasetId);
  const [selectedColumn, setSelectedColumn] = useState(activeTargetColumn);

  useEffect(() => {
    setSelectedColumn(activeTargetColumn);
  }, [activeTargetColumn, activeDatasetId]);

  async function pollJobUntilDone(jobId: string, targetDatasetId: string) {
    while (true) {
      await new Promise((r) => setTimeout(r, 400));
      const resp = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
      if (!resp.ok) {
        throw new Error('Lost connection to benchmark progress tracker.');
      }
      const status: JobStatusResponse = await resp.json();
      setJobStatus(status);
      if (status.status === 'completed') {
        setStage('idle');
        setJobStatus(null);
        onRefreshDatasets();
        onDatasetReady(targetDatasetId);
        return;
      }
      if (status.status === 'failed') {
        throw new Error(status.error || 'Dataset processing failed.');
      }
    }
  }

  async function handleFileSelected(file: File) {
    setError(null);
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Only .csv files are supported. Export or convert your dataset to CSV and try again.');
      return;
    }
    if (file.size <= 0) {
      setError('The selected CSV file is empty.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setError('File exceeds the 5 GB maximum upload limit.');
      return;
    }

    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStage('uploading');
    setUploadFileName(file.name);
    setUploadBytesDone(0);
    setUploadBytesTotal(file.size);
    setUploadSpeedMBps(0);
    setJobStatus(null);

    try {
      const initResp = await fetch('/api/datasets/upload/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          fileSize: file.size,
          totalChunks,
        }),
        signal: controller.signal,
      });

      const initData = await initResp.json();
      if (!initResp.ok) {
        throw new Error(initData.error || 'Failed to start upload.');
      }

      const uploadId: string = initData.uploadId;
      activeUploadIdRef.current = uploadId;

      const startTime = performance.now();
      let bytesUploaded = 0;

      for (let index = 0; index < totalChunks; index++) {
        if (controller.signal.aborted) {
          throw new Error('Upload cancelled.');
        }
        const start = index * CHUNK_SIZE;
        const end = Math.min(file.size, start + CHUNK_SIZE);
        const slice = file.slice(start, end);
        const buffer = await slice.arrayBuffer();

        const chunkResp = await fetch(
          `/api/datasets/upload/${encodeURIComponent(uploadId)}/chunk?index=${index}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: buffer,
            signal: controller.signal,
          }
        );

        if (!chunkResp.ok) {
          const chunkErr = await chunkResp.json().catch(() => ({}));
          throw new Error(chunkErr.error || `Failed uploading chunk ${index + 1}.`);
        }

        bytesUploaded += buffer.byteLength;
        const elapsedSec = Math.max((performance.now() - startTime) / 1000, 0.05);
        setUploadBytesDone(bytesUploaded);
        setUploadSpeedMBps(bytesUploaded / (1024 * 1024) / elapsedSec);
      }

      setStage('processing');
      activeUploadIdRef.current = null;

      const completeResp = await fetch(
        `/api/datasets/upload/${encodeURIComponent(uploadId)}/complete`,
        {
          method: 'POST',
        }
      );
      const completeData = await completeResp.json();
      if (!completeResp.ok) {
        throw new Error(completeData.error || 'Failed to finalize upload.');
      }

      await pollJobUntilDone(completeData.jobId, completeData.datasetId);
    } catch (err) {
      if (activeUploadIdRef.current) {
        fetch(`/api/datasets/upload/${encodeURIComponent(activeUploadIdRef.current)}`, {
          method: 'DELETE',
        }).catch(() => {});
        activeUploadIdRef.current = null;
      }
      setStage('idle');
      setJobStatus(null);
      if (err instanceof Error && err.name === 'AbortError') {
        setError('Upload cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'Upload failed.');
      }
    } finally {
      abortControllerRef.current = null;
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  function handleCancelUpload() {
    abortControllerRef.current?.abort();
  }

  async function handleRunColumnBenchmark() {
    if (activeDatasetId === 'default' || !selectedColumn) return;
    setError(null);
    setStage('processing');
    setJobStatus({
      jobId: '',
      datasetId: activeDatasetId,
      status: 'running',
      phase: 'loading',
      progressPct: 5,
      rowsProcessed: activeEntry?.rows ?? 0,
      message: `Starting benchmark on "${selectedColumn}"...`,
    });

    try {
      const resp = await fetch(`/api/datasets/${encodeURIComponent(activeDatasetId)}/benchmark`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetColumn: selectedColumn }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to run benchmark on selected column.');
      }
      await pollJobUntilDone(data.jobId, activeDatasetId);
    } catch (err) {
      setStage('idle');
      setJobStatus(null);
      setError(err instanceof Error ? err.message : 'Benchmark failed.');
    }
  }

  async function handleDeleteDataset(datasetId: string) {
    if (datasetId === 'default') return;
    setError(null);
    try {
      const resp = await fetch(`/api/datasets/${encodeURIComponent(datasetId)}`, {
        method: 'DELETE',
      });
      if (!resp.ok) throw new Error('Failed to remove dataset.');
      if (activeDatasetId === datasetId) {
        onSelectDataset('default');
      }
      onRefreshDatasets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete dataset.');
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (stage !== 'idle') return;
    const file = e.dataTransfer.files?.[0];
    if (file) handleFileSelected(file);
  }

  const uploadPct =
    uploadBytesTotal > 0 ? Math.min(100, Math.round((uploadBytesDone / uploadBytesTotal) * 100)) : 0;

  return (
    <div className="flex h-full flex-col justify-between rounded-3xl border border-indigo-950/5 bg-white p-6 shadow-[0_10px_30px_-10px_rgba(79,70,229,0.08)] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">Dataset Input Studio</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            CSV up to 5 GB · Up to 10,000,000 rows
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleFileSelected(file);
            }}
          />
          <button
            type="button"
            disabled={stage !== 'idle'}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#5B46F6] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#4C38E0] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>Upload CSV</span>
          </button>

          {activeDatasetId !== 'default' && (
            <button
              type="button"
              disabled={stage !== 'idle'}
              onClick={() => onSelectDataset('default')}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Default</span>
            </button>
          )}
        </div>
      </div>

      {/* Dropzone & Upload / Processing Progress */}
      {stage === 'idle' ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex flex-1 cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-6 text-center transition-colors ${
            isDragging
              ? 'border-[#5B46F6] bg-[#F3F1FE]'
              : 'border-indigo-200/80 bg-[#F7F8FD] hover:border-[#5B46F6]/60 hover:bg-[#F3F1FE]/60'
          }`}
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#EDE9FE] text-[#5B46F6]">
            <FileSpreadsheet className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            Drop any CSV dataset here, or browse
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Auto-runs all 6 sorts, search trees, Java generator &amp; report
          </p>
        </div>
      ) : stage === 'uploading' ? (
        <div className="rounded-2xl bg-[#F7F8FD] p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="truncate text-xs font-semibold text-slate-900">
              Uploading {uploadFileName}
            </div>
            <button
              type="button"
              onClick={handleCancelUpload}
              className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <X className="h-3 w-3" />
              <span>Cancel</span>
            </button>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-indigo-100">
            <div
              className="h-full rounded-full bg-[#5B46F6] transition-all duration-150"
              style={{ width: `${uploadPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between font-mono text-xs text-slate-600 tabular-nums">
            <span>
              {formatByteSize(uploadBytesDone)} / {formatByteSize(uploadBytesTotal)}
            </span>
            <span>
              {uploadPct}% · {uploadSpeedMBps.toFixed(1)} MB/s
            </span>
          </div>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#F7F8FD] p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs font-semibold text-slate-900">
              {jobStatus?.message || 'Processing dataset & running benchmarks...'}
            </div>
            <span className="font-mono text-xs font-bold text-[#5B46F6] tabular-nums shrink-0">
              {jobStatus?.progressPct ?? 5}%
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-indigo-100">
            <div
              className="h-full rounded-full bg-[#5B46F6] transition-all duration-200"
              style={{ width: `${jobStatus?.progressPct ?? 5}%` }}
            />
          </div>
        </div>
      )}

      {/* Active Dataset & Column Selector Bar */}
      {(datasets.length > 1 || (activeEntry && activeEntry.numericColumns.length > 1)) && (
        <div className="space-y-2.5 border-t border-slate-100 pt-4">
          {datasets.length > 1 && (
            <div className="flex items-center gap-2">
              <label htmlFor="dataset-switcher" className="text-xs font-medium text-slate-500 shrink-0">
                Dataset:
              </label>
              <select
                id="dataset-switcher"
                disabled={stage !== 'idle'}
                value={activeDatasetId}
                onChange={(e) => onSelectDataset(e.target.value)}
                className="min-w-0 flex-1 rounded-full border border-slate-200 bg-[#F7F8FD] px-3.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#5B46F6] focus:outline-none"
              >
                {datasets.map((ds) => (
                  <option key={ds.datasetId} value={ds.datasetId}>
                    {ds.fileName} ({ds.rows.toLocaleString()} rows · {formatByteSize(ds.sizeBytes)})
                  </option>
                ))}
              </select>
              {activeDatasetId !== 'default' && (
                <button
                  type="button"
                  disabled={stage !== 'idle'}
                  onClick={() => handleDeleteDataset(activeDatasetId)}
                  title="Delete uploaded dataset"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-rose-50 text-rose-600 hover:bg-rose-100 disabled:opacity-50 shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {activeEntry && activeEntry.numericColumns.length > 1 && activeDatasetId !== 'default' && (
            <div className="flex items-center gap-2">
              <label htmlFor="column-switcher" className="text-xs font-medium text-slate-500 shrink-0">
                Column:
              </label>
              <select
                id="column-switcher"
                disabled={stage !== 'idle'}
                value={selectedColumn}
                onChange={(e) => setSelectedColumn(e.target.value)}
                className="min-w-0 flex-1 rounded-full border border-slate-200 bg-[#F7F8FD] px-3.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#5B46F6] focus:outline-none"
              >
                {activeEntry.numericColumns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={stage !== 'idle' || selectedColumn === activeTargetColumn}
                onClick={handleRunColumnBenchmark}
                className="inline-flex items-center gap-1 rounded-full bg-[#18181B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Play className="h-3 w-3" />
                <span>Run</span>
              </button>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-2xl bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
    </div>
  );
}
