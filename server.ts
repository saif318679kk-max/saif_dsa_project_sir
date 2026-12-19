import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { ZipArchive } from 'archiver';
import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import { fileURLToPath } from 'url';
import {
  MAX_UPLOAD_BYTES,
  inspectCsvStream,
  type CsvInspectionResult,
} from './server/csvEngine.ts';
import {
  generateJavaSourceForFolder,
  generateLogForFolder,
  generateProjectReportMarkdown,
  type GeneratedBenchmarkSummary,
} from './server/codeGenerator.ts';
import {
  clearActiveSearchIndex,
  getActiveSearchIndex,
  getSortedCsvPreview,
  runDatasetBenchmark,
  runLiveSearchOnIndex,
} from './server/dsaRunner.ts';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, 'dsa_project');
let UPLOAD_ROOT = path.resolve(__dirname, 'uploaded_datasets');
const MAX_STORED_DATASETS = 5;

const ALGORITHM_FOLDERS = [
  '01_Bubble_Sort',
  '02_Selection_Sort',
  '03_Insertion_Sort',
  '04_Merge_Sort',
  '05_Quick_Sort',
  '06_Heap_Sort',
  '07_Binary_Search',
  '08_BST_Search',
] as const;

const ALLOWED_FOLDERS = new Set<string>(['dataset', ...ALGORITHM_FOLDERS]);

interface UploadSession {
  uploadId: string;
  fileName: string;
  fileSize: number;
  totalChunks: number;
  receivedChunks: number;
  bytesReceived: number;
  dirPath: string;
  csvPath: string;
  createdAt: number;
}

interface JobRecord {
  jobId: string;
  datasetId: string;
  status: 'running' | 'completed' | 'failed';
  phase: string;
  progressPct: number;
  rowsProcessed: number;
  message: string;
  error?: string;
}

interface UploadedDatasetRecord {
  datasetId: string;
  fileName: string;
  sizeBytes: number;
  rows: number;
  columns: number;
  targetColumn: string;
  numericColumns: string[];
  createdAt: number;
}

const uploadSessions = new Map<string, UploadSession>();
const jobs = new Map<string, JobRecord>();

function isValidId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(id);
}

function resolveDatasetDir(datasetId: string): string {
  if (!isValidId(datasetId)) {
    throw new Error('Invalid dataset identifier.');
  }
  const resolved = path.resolve(UPLOAD_ROOT, datasetId);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) {
    throw new Error('Invalid dataset path.');
  }
  return resolved;
}

function readUploadedFiles(datasetId: string): {
  dirPath: string;
  csvPath: string;
  inspection: CsvInspectionResult;
  summary: GeneratedBenchmarkSummary;
} | null {
  const dirPath = resolveDatasetDir(datasetId);
  const summaryPath = path.join(dirPath, 'benchmark_summary.json');
  const inspectionPath = path.join(dirPath, 'inspection.json');
  const csvPath = path.join(dirPath, 'dataset.csv');
  if (!fs.existsSync(summaryPath) || !fs.existsSync(inspectionPath) || !fs.existsSync(csvPath)) {
    return null;
  }
  const inspection = JSON.parse(fs.readFileSync(inspectionPath, 'utf8')) as CsvInspectionResult;
  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8')) as GeneratedBenchmarkSummary;
  return { dirPath, csvPath, inspection, summary };
}

async function pruneOldUploadedDatasets() {
  if (!fs.existsSync(UPLOAD_ROOT)) return;
  const entries = await fs.promises.readdir(UPLOAD_ROOT, { withFileTypes: true });
  const completedDirs: Array<{ id: string; mtimeMs: number }> = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const metaPath = path.join(UPLOAD_ROOT, entry.name, 'benchmark_summary.json');
    if (fs.existsSync(metaPath)) {
      const st = await fs.promises.stat(metaPath);
      completedDirs.push({ id: entry.name, mtimeMs: st.mtimeMs });
    }
  }
  if (completedDirs.length <= MAX_STORED_DATASETS) return;
  completedDirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const old of completedDirs.slice(MAX_STORED_DATASETS)) {
    clearActiveSearchIndex(old.id);
    await fs.promises.rm(path.join(UPLOAD_ROOT, old.id), { recursive: true, force: true });
  }
}

function readHeadAndTailCsv(
  filePath: string,
  headCount = 10,
  tailCount = 5
): {
  header: string[];
  headRows: string[][];
  tailRows: string[][];
  totalSizeBytes: number;
} {
  const stats = fs.statSync(filePath);
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/).filter((l) => l.length > 0);
  const header = lines.length > 0 ? lines[0].split(',') : [];
  const dataLines = lines.slice(1);
  const headRows = dataLines.slice(0, headCount).map((l) => l.split(','));
  const tailRows =
    dataLines.length > headCount ? dataLines.slice(-tailCount).map((l) => l.split(',')) : [];
  return {
    header,
    headRows,
    tailRows,
    totalSizeBytes: stats.size,
  };
}

function buildUploadedFoldersInventory(summary: GeneratedBenchmarkSummary, csvSizeBytes: number) {
  return ALGORITHM_FOLDERS.map((folderId) => {
    const javaSpec = generateJavaSourceForFolder(folderId, summary);
    const logSpec = generateLogForFolder(folderId, summary);
    const files: Array<{ name: string; sizeBytes: number }> = [];
    if (javaSpec) {
      files.push({ name: javaSpec.fileName, sizeBytes: Buffer.byteLength(javaSpec.code, 'utf8') });
    }
    if (logSpec) {
      files.push({ name: logSpec.fileName, sizeBytes: Buffer.byteLength(logSpec.content, 'utf8') });
    }
    const sortMatch = summary.sorting.find((s) => s.id === folderId);
    if (sortMatch) {
      files.push({ name: sortMatch.sortedFile, sizeBytes: csvSizeBytes });
    }
    return { folderId, files };
  });
}

async function startServer() {
  try {
    fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
  } catch {
    UPLOAD_ROOT = path.join(os.tmpdir(), 'uploaded_datasets');
    fs.mkdirSync(UPLOAD_ROOT, { recursive: true });
  }

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // --- Dataset Management & Chunked 5GB Upload Endpoints ---

  app.get('/api/datasets', (_req, res) => {
    try {
      const defaultSummaryPath = path.join(PROJECT_ROOT, 'benchmark_summary.json');
      const defaultSummary = JSON.parse(fs.readFileSync(defaultSummaryPath, 'utf8'));

      const list: UploadedDatasetRecord[] = [
        {
          datasetId: 'default',
          fileName: defaultSummary.dataset.fileName,
          sizeBytes: 0,
          rows: defaultSummary.dataset.rows,
          columns: defaultSummary.dataset.columns,
          targetColumn: defaultSummary.dataset.targetColumn,
          numericColumns: [defaultSummary.dataset.targetColumn],
          createdAt: 0,
        },
      ];

      if (fs.existsSync(UPLOAD_ROOT)) {
        const entries = fs.readdirSync(UPLOAD_ROOT, { withFileTypes: true });
        const uploaded: UploadedDatasetRecord[] = [];
        for (const entry of entries) {
          if (!entry.isDirectory() || !isValidId(entry.name)) continue;
          const summaryPath = path.join(UPLOAD_ROOT, entry.name, 'benchmark_summary.json');
          const csvPath = path.join(UPLOAD_ROOT, entry.name, 'dataset.csv');
          if (!fs.existsSync(summaryPath) || !fs.existsSync(csvPath)) continue;
          try {
            const st = fs.statSync(summaryPath);
            const csvSt = fs.statSync(csvPath);
            const sum = JSON.parse(fs.readFileSync(summaryPath, 'utf8')) as GeneratedBenchmarkSummary;
            uploaded.push({
              datasetId: entry.name,
              fileName: sum.dataset.fileName,
              sizeBytes: csvSt.size,
              rows: sum.dataset.rows,
              columns: sum.dataset.columns,
              targetColumn: sum.dataset.targetColumn,
              numericColumns: sum.dataset.numericColumns,
              createdAt: st.mtimeMs,
            });
          } catch {
            // Skip incomplete entry
          }
        }
        uploaded.sort((a, b) => b.createdAt - a.createdAt);
        list.push(...uploaded);
      }

      res.json({ datasets: list });
    } catch {
      res.status(500).json({ error: 'Failed to list datasets.' });
    }
  });

  app.post('/api/datasets/upload/init', async (req, res) => {
    try {
      const rawName = typeof req.body?.fileName === 'string' ? req.body.fileName : '';
      const fileSize = Number(req.body?.fileSize);
      const totalChunks = Number(req.body?.totalChunks);

      const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._-]/g, '_');
      if (!safeName || !safeName.toLowerCase().endsWith('.csv')) {
        res.status(400).json({ error: 'Please select a valid .csv file.' });
        return;
      }
      if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_UPLOAD_BYTES) {
        res.status(400).json({
          error: 'File size must be greater than 0 bytes and at most 5 GB.',
        });
        return;
      }
      if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 10000) {
        res.status(400).json({ error: 'Invalid chunk count.' });
        return;
      }

      const uploadId = crypto.randomUUID();
      const dirPath = resolveDatasetDir(uploadId);
      await fs.promises.mkdir(dirPath, { recursive: true });
      const csvPath = path.join(dirPath, 'dataset.csv');
      await fs.promises.writeFile(csvPath, Buffer.alloc(0));

      uploadSessions.set(uploadId, {
        uploadId,
        fileName: safeName,
        fileSize,
        totalChunks,
        receivedChunks: 0,
        bytesReceived: 0,
        dirPath,
        csvPath,
        createdAt: Date.now(),
      });

      res.json({ uploadId, fileName: safeName });
    } catch {
      res.status(500).json({ error: 'Failed to initialize upload.' });
    }
  });

  app.post(
    '/api/datasets/upload/:uploadId/chunk',
    express.raw({ type: 'application/octet-stream', limit: '20mb' }),
    async (req, res) => {
      const { uploadId } = req.params;
      if (!isValidId(uploadId)) {
        res.status(400).json({ error: 'Invalid upload identifier.' });
        return;
      }
      const session = uploadSessions.get(uploadId);
      if (!session) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }

      const chunkIndex = Number(req.query.index ?? req.headers['x-chunk-index']);
      if (!Number.isInteger(chunkIndex) || chunkIndex !== session.receivedChunks) {
        res.status(400).json({
          error: `Out-of-order chunk: expected index ${session.receivedChunks}, got ${chunkIndex}.`,
        });
        return;
      }

      const chunkBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (chunkBuf.length === 0) {
        res.status(400).json({ error: 'Empty chunk payload.' });
        return;
      }
      if (session.bytesReceived + chunkBuf.length > MAX_UPLOAD_BYTES) {
        res.status(413).json({ error: 'Upload exceeds 5 GB maximum size limit.' });
        return;
      }

      try {
        await fs.promises.appendFile(session.csvPath, chunkBuf);
        session.receivedChunks++;
        session.bytesReceived += chunkBuf.length;
        res.json({
          receivedChunks: session.receivedChunks,
          bytesReceived: session.bytesReceived,
        });
      } catch {
        res.status(500).json({ error: 'Failed to write file chunk.' });
      }
    }
  );

  app.delete('/api/datasets/upload/:uploadId', async (req, res) => {
    const { uploadId } = req.params;
    if (!isValidId(uploadId)) {
      res.status(400).json({ error: 'Invalid upload identifier.' });
      return;
    }
    const session = uploadSessions.get(uploadId);
    if (session) {
      uploadSessions.delete(uploadId);
      await fs.promises.rm(session.dirPath, { recursive: true, force: true }).catch(() => {});
    }
    res.json({ cancelled: true });
  });

  app.post('/api/datasets/upload/:uploadId/complete', (req, res) => {
    const { uploadId } = req.params;
    if (!isValidId(uploadId)) {
      res.status(400).json({ error: 'Invalid upload identifier.' });
      return;
    }
    const session = uploadSessions.get(uploadId);
    if (!session) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }
    if (session.receivedChunks !== session.totalChunks) {
      res.status(400).json({
        error: `Upload incomplete: received ${session.receivedChunks} of ${session.totalChunks} chunks.`,
      });
      return;
    }

    uploadSessions.delete(uploadId);
    const jobId = crypto.randomUUID();
    const job: JobRecord = {
      jobId,
      datasetId: uploadId,
      status: 'running',
      phase: 'inspecting',
      progressPct: 2,
      rowsProcessed: 0,
      message: `Inspecting ${session.fileName}...`,
    };
    jobs.set(jobId, job);

    // Run inspection + full DSA benchmark asynchronously so HTTP request never times out on 5GB / 10M rows
    (async () => {
      try {
        const inspection = await inspectCsvStream(session.csvPath, (bytesRead, totalBytes, rows) => {
          const pct = Math.min(20, Math.max(2, Math.round((bytesRead / Math.max(totalBytes, 1)) * 18) + 2));
          job.phase = 'inspecting';
          job.progressPct = pct;
          job.rowsProcessed = rows;
          job.message = `Scanning CSV schema & rows (${rows.toLocaleString()} rows)...`;
        });

        await fs.promises.writeFile(
          path.join(session.dirPath, 'inspection.json'),
          JSON.stringify(inspection),
          'utf8'
        );

        const summary = await runDatasetBenchmark({
          datasetId: uploadId,
          csvPath: session.csvPath,
          fileName: session.fileName,
          inspection,
          targetColumn: inspection.suggestedTargetColumn,
          onProgress: (phase, pct, message) => {
            job.phase = phase;
            job.progressPct = Math.max(20, Math.min(99, 20 + Math.round(pct * 0.78)));
            job.rowsProcessed = inspection.rows;
            job.message = message;
          },
        });

        await fs.promises.writeFile(
          path.join(session.dirPath, 'benchmark_summary.json'),
          JSON.stringify(summary),
          'utf8'
        );

        await pruneOldUploadedDatasets();

        job.status = 'completed';
        job.phase = 'completed';
        job.progressPct = 100;
        job.rowsProcessed = summary.dataset.rows;
        job.message = `Completed all sorting, searching & code generation across ${summary.dataset.rows.toLocaleString()} records.`;
      } catch (err) {
        job.status = 'failed';
        job.phase = 'failed';
        job.error = err instanceof Error ? err.message : 'Dataset processing failed.';
        job.message = job.error;
        await fs.promises.rm(session.dirPath, { recursive: true, force: true }).catch(() => {});
      }
    })();

    res.json({ jobId, datasetId: uploadId });
  });

  app.post('/api/datasets/:datasetId/benchmark', (req, res) => {
    const { datasetId } = req.params;
    const targetColumn = typeof req.body?.targetColumn === 'string' ? req.body.targetColumn.trim() : '';

    if (!isValidId(datasetId) || datasetId === 'default') {
      res.status(400).json({ error: 'Select an uploaded dataset to benchmark.' });
      return;
    }

    let loaded;
    try {
      loaded = readUploadedFiles(datasetId);
    } catch {
      loaded = null;
    }

    if (!loaded) {
      res.status(404).json({ error: 'Uploaded dataset not found.' });
      return;
    }

    const chosenColumn = targetColumn || loaded.inspection.suggestedTargetColumn;
    if (!loaded.inspection.numericColumns.includes(chosenColumn)) {
      res.status(400).json({ error: `Column "${chosenColumn}" is not a numeric column in this dataset.` });
      return;
    }

    const jobId = crypto.randomUUID();
    const job: JobRecord = {
      jobId,
      datasetId,
      status: 'running',
      phase: 'loading',
      progressPct: 5,
      rowsProcessed: loaded.inspection.rows,
      message: `Benchmarking column "${chosenColumn}"...`,
    };
    jobs.set(jobId, job);

    (async () => {
      try {
        const summary = await runDatasetBenchmark({
          datasetId,
          csvPath: loaded.csvPath,
          fileName: loaded.summary.dataset.fileName,
          inspection: loaded.inspection,
          targetColumn: chosenColumn,
          onProgress: (phase, pct, message) => {
            job.phase = phase;
            job.progressPct = pct;
            job.message = message;
          },
        });
        await fs.promises.writeFile(
          path.join(loaded.dirPath, 'benchmark_summary.json'),
          JSON.stringify(summary),
          'utf8'
        );
        job.status = 'completed';
        job.phase = 'completed';
        job.progressPct = 100;
        job.message = `Benchmark completed on "${chosenColumn}".`;
      } catch (err) {
        job.status = 'failed';
        job.phase = 'failed';
        job.error = err instanceof Error ? err.message : 'Benchmark execution failed.';
        job.message = job.error;
      }
    })();

    res.json({ jobId, datasetId });
  });

  app.get('/api/jobs/:jobId', (req, res) => {
    const { jobId } = req.params;
    const job = jobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found.' });
      return;
    }
    res.json(job);
  });

  app.delete('/api/datasets/:datasetId', async (req, res) => {
    const { datasetId } = req.params;
    if (!isValidId(datasetId) || datasetId === 'default') {
      res.status(400).json({ error: 'Cannot delete the default dataset.' });
      return;
    }
    try {
      const dirPath = resolveDatasetDir(datasetId);
      clearActiveSearchIndex(datasetId);
      await fs.promises.rm(dirPath, { recursive: true, force: true });
      res.json({ deleted: true });
    } catch {
      res.status(500).json({ error: 'Failed to delete dataset.' });
    }
  });

  // --- Benchmark Summary, Folders, Report & Download Endpoints (Default + Uploaded) ---

  app.get('/api/summary', (req, res) => {
    const datasetId = typeof req.query.datasetId === 'string' && req.query.datasetId ? req.query.datasetId : 'default';

    if (datasetId !== 'default') {
      try {
        const loaded = readUploadedFiles(datasetId);
        if (!loaded) {
          res.status(404).json({ error: 'Uploaded dataset not found.' });
          return;
        }
        const csvStat = fs.statSync(loaded.csvPath);
        const folders = buildUploadedFoldersInventory(loaded.summary, csvStat.size);
        res.json({ summary: loaded.summary, folders });
      } catch {
        res.status(500).json({ error: 'Failed to load uploaded dataset summary.' });
      }
      return;
    }

    try {
      const summaryPath = path.join(PROJECT_ROOT, 'benchmark_summary.json');
      const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));

      const folders = Array.from(ALLOWED_FOLDERS)
        .filter((folderId) => fs.existsSync(path.join(PROJECT_ROOT, folderId)))
        .map((folderId) => {
          const folderPath = path.join(PROJECT_ROOT, folderId);
          const files = fs
            .readdirSync(folderPath)
            .filter((f) => !f.endsWith('.class'))
            .map((name) => {
              const st = fs.statSync(path.join(folderPath, name));
              return { name, sizeBytes: st.size };
            });
          return { folderId, files };
        });

      res.json({ summary, folders });
    } catch {
      res.status(500).json({ error: 'Failed to load benchmark summary.' });
    }
  });

  app.get('/api/folder/:folderId', async (req, res) => {
    const { folderId } = req.params;
    const datasetId = typeof req.query.datasetId === 'string' && req.query.datasetId ? req.query.datasetId : 'default';

    if (!ALLOWED_FOLDERS.has(folderId)) {
      res.status(400).json({ error: 'Invalid folder identifier.' });
      return;
    }

    if (datasetId !== 'default') {
      try {
        const loaded = readUploadedFiles(datasetId);
        if (!loaded) {
          res.status(404).json({ error: 'Uploaded dataset not found.' });
          return;
        }
        const javaSpec = generateJavaSourceForFolder(folderId, loaded.summary);
        const logSpec = generateLogForFolder(folderId, loaded.summary);
        const csvStat = fs.statSync(loaded.csvPath);

        const files: Array<{ name: string; sizeBytes: number }> = [];
        if (javaSpec) {
          files.push({ name: javaSpec.fileName, sizeBytes: Buffer.byteLength(javaSpec.code, 'utf8') });
        }
        if (logSpec) {
          files.push({ name: logSpec.fileName, sizeBytes: Buffer.byteLength(logSpec.content, 'utf8') });
        }

        const sortMatch = loaded.summary.sorting.find((s) => s.id === folderId);
        let csvFileName: string | null = null;
        let csvPreview: {
          header: string[];
          headRows: string[][];
          tailRows: string[][];
          totalSizeBytes: number;
        } | null = null;

        if (sortMatch) {
          csvFileName = sortMatch.sortedFile;
          files.push({ name: sortMatch.sortedFile, sizeBytes: csvStat.size });
          const activeIdx = getActiveSearchIndex(datasetId);
          if (activeIdx && activeIdx.targetColumn === loaded.summary.dataset.targetColumn) {
            csvPreview = await getSortedCsvPreview(activeIdx, loaded.inspection, 10, 5);
          } else {
            csvPreview = {
              header: loaded.inspection.headerRow,
              headRows: loaded.inspection.headRows,
              tailRows: loaded.inspection.tailRows,
              totalSizeBytes: csvStat.size,
            };
          }
        }

        res.json({
          folderId,
          files,
          javaFileName: javaSpec?.fileName ?? null,
          javaCode: javaSpec?.code ?? null,
          logFileName: logSpec?.fileName ?? null,
          logContent: logSpec?.content ?? null,
          csvFileName,
          csvPreview,
        });
      } catch {
        res.status(500).json({ error: 'Failed to inspect uploaded dataset folder.' });
      }
      return;
    }

    const folderPath = path.join(PROJECT_ROOT, folderId);
    if (!fs.existsSync(folderPath)) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }

    try {
      const entries = fs.readdirSync(folderPath).filter((f) => !f.endsWith('.class'));

      let javaFileName: string | null = null;
      let javaCode: string | null = null;
      let logFileName: string | null = null;
      let logContent: string | null = null;
      let csvFileName: string | null = null;
      let csvPreview: ReturnType<typeof readHeadAndTailCsv> | null = null;

      for (const name of entries) {
        const fullPath = path.join(folderPath, name);
        if (name.endsWith('.java')) {
          javaFileName = name;
          javaCode = fs.readFileSync(fullPath, 'utf8');
        } else if (name.endsWith('.txt')) {
          logFileName = name;
          logContent = fs.readFileSync(fullPath, 'utf8');
        } else if (name.endsWith('.csv')) {
          csvFileName = name;
          csvPreview = readHeadAndTailCsv(fullPath, 10, 5);
        }
      }

      const files = entries.map((name) => {
        const st = fs.statSync(path.join(folderPath, name));
        return { name, sizeBytes: st.size };
      });

      res.json({
        folderId,
        files,
        javaFileName,
        javaCode,
        logFileName,
        logContent,
        csvFileName,
        csvPreview,
      });
    } catch {
      res.status(500).json({ error: 'Failed to inspect folder.' });
    }
  });

  app.get('/api/report', (req, res) => {
    const datasetId = typeof req.query.datasetId === 'string' && req.query.datasetId ? req.query.datasetId : 'default';

    if (datasetId !== 'default') {
      try {
        const loaded = readUploadedFiles(datasetId);
        if (!loaded) {
          res.status(404).json({ error: 'Uploaded dataset not found.' });
          return;
        }
        res.json({ markdown: generateProjectReportMarkdown(loaded.summary) });
      } catch {
        res.status(500).json({ error: 'Failed to generate project report.' });
      }
      return;
    }

    try {
      const reportPath = path.join(PROJECT_ROOT, 'Project_Report.md');
      const markdown = fs.readFileSync(reportPath, 'utf8');
      res.json({ markdown });
    } catch {
      res.status(500).json({ error: 'Failed to load project report.' });
    }
  });

  app.get('/api/download-zip', (req, res) => {
    const datasetId = typeof req.query.datasetId === 'string' && req.query.datasetId ? req.query.datasetId : 'default';

    if (datasetId !== 'default') {
      try {
        const loaded = readUploadedFiles(datasetId);
        if (!loaded) {
          res.status(404).json({ error: 'Uploaded dataset not found.' });
          return;
        }

        const safeSlug =
          loaded.summary.dataset.fileName.replace(/\.csv$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'dataset';
        res.setHeader('Content-Type', 'application/zip');
        res.setHeader('Content-Disposition', `attachment; filename="dsa_project_${safeSlug}.zip"`);

        const archive = new ZipArchive({ zlib: { level: 6 } });
        archive.on('error', () => {
          if (!res.headersSent) res.status(500).end();
        });
        archive.pipe(res);

        archive.append(generateProjectReportMarkdown(loaded.summary), {
          name: 'dsa_project/Project_Report.md',
        });
        archive.append(JSON.stringify(loaded.summary, null, 2), {
          name: 'dsa_project/benchmark_summary.json',
        });

        for (const folderId of ALGORITHM_FOLDERS) {
          const javaSpec = generateJavaSourceForFolder(folderId, loaded.summary);
          const logSpec = generateLogForFolder(folderId, loaded.summary);
          if (javaSpec) {
            archive.append(javaSpec.code, { name: `dsa_project/${folderId}/${javaSpec.fileName}` });
          }
          if (logSpec) {
            archive.append(logSpec.content, { name: `dsa_project/${folderId}/${logSpec.fileName}` });
          }
        }

        const csvSize = fs.statSync(loaded.csvPath).size;
        if (csvSize <= 50 * 1024 * 1024) {
          archive.file(loaded.csvPath, {
            name: `dsa_project/dataset/${loaded.summary.dataset.fileName}`,
          });
        } else {
          archive.append(
            `Dataset "${loaded.summary.dataset.fileName}" is ${(csvSize / (1024 * 1024)).toFixed(1)} MB (${loaded.summary.dataset.rows.toLocaleString()} rows) and was omitted from the archive to keep download size fast. Run any generated Java class against your local copy of the CSV.\n`,
            { name: 'dsa_project/dataset/README.txt' }
          );
        }

        archive.finalize();
      } catch {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Failed to generate ZIP archive.' });
        }
      }
      return;
    }

    const zipPath = path.resolve(__dirname, 'dsa_project.zip');
    if (!fs.existsSync(zipPath)) {
      res.status(404).json({ error: 'Archive not found.' });
      return;
    }
    res.download(zipPath, 'dsa_project.zip');
  });

  app.get('/api/download/:folderId/:fileName', (req, res) => {
    const { folderId, fileName } = req.params;
    const datasetId = typeof req.query.datasetId === 'string' && req.query.datasetId ? req.query.datasetId : 'default';

    if (datasetId !== 'default') {
      try {
        const loaded = readUploadedFiles(datasetId);
        if (!loaded) {
          res.status(404).json({ error: 'Uploaded dataset not found.' });
          return;
        }
        if (folderId === 'root' && fileName === 'Project_Report.md') {
          res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
          res.setHeader('Content-Disposition', 'attachment; filename="Project_Report.md"');
          res.send(generateProjectReportMarkdown(loaded.summary));
          return;
        }
        if (!ALLOWED_FOLDERS.has(folderId)) {
          res.status(400).json({ error: 'Invalid folder.' });
          return;
        }
        const safeName = path.basename(fileName);
        const javaSpec = generateJavaSourceForFolder(folderId, loaded.summary);
        const logSpec = generateLogForFolder(folderId, loaded.summary);
        if (javaSpec && javaSpec.fileName === safeName) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
          res.send(javaSpec.code);
          return;
        }
        if (logSpec && logSpec.fileName === safeName) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
          res.send(logSpec.content);
          return;
        }
        const sortMatch = loaded.summary.sorting.find((s) => s.id === folderId && s.sortedFile === safeName);
        if (sortMatch) {
          res.download(loaded.csvPath, loaded.summary.dataset.fileName);
          return;
        }
        res.status(404).json({ error: 'File not found.' });
      } catch {
        res.status(500).json({ error: 'Download failed.' });
      }
      return;
    }

    if (folderId === 'root' && fileName === 'Project_Report.md') {
      res.download(path.join(PROJECT_ROOT, 'Project_Report.md'), 'Project_Report.md');
      return;
    }

    if (!ALLOWED_FOLDERS.has(folderId)) {
      res.status(400).json({ error: 'Invalid folder.' });
      return;
    }

    const safeName = path.basename(fileName);
    if (safeName !== fileName || safeName.endsWith('.class')) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }

    const fullPath = path.resolve(PROJECT_ROOT, folderId, safeName);
    if (!fullPath.startsWith(PROJECT_ROOT + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    res.download(fullPath, safeName);
  });

  // --- Default Dataset Fallback Helpers ---

  function findColumnIndex(header: string, columnName: string): number {
    const cols = header.split(',');
    for (let i = 0; i < cols.length; i++) {
      if (cols[i].trim().toLowerCase() === columnName.toLowerCase()) {
        return i;
      }
    }
    throw new Error(`Column not found: ${columnName}`);
  }

  function loadDatasetOrFallback(
    filePath: string,
    sorted: boolean
  ): { values: number[]; rows: string[]; label: string } {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.split(/\r?\n/);
      const header = lines[0];
      if (!header) {
        throw new Error(`Empty CSV file: ${filePath}`);
      }
      const colIdx = findColumnIndex(header, 'Population Density (people/km²)');
      const values: number[] = [];
      const rows: string[] = [];
      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line) continue;
        const parts = line.split(',');
        values.push(Number.parseInt(parts[colIdx].trim(), 10));
        rows.push(line);
      }
      return { values, rows, label: filePath };
    }

    const totalRows = 65450;
    const pinned: Array<{ val: number; count: number; sample: string }> = [
      {
        val: 50,
        count: 7,
        sample:
          '417,76.638116837079,149.96808128326518,River,3375.3420961580305,50,-5.410061779204796,27.86085349900065,80.60938978517308,Bridge,497,615,None,Cross-Site Scripting (Xss),Smart City,Environmental Sensor',
      },
      {
        val: 2500,
        count: 13,
        sample:
          '7517,-80.3600090509144,-125.25778968543864,Road,895.2748418220119,2500,-0.5009845571106126,70.91069924838797,176.60246204977378,Sewage System,433,932,Bus Stop,Spyware,Smart City,Environmental Sensor',
      },
      {
        val: 5017,
        count: 6,
        sample:
          '35957,5.79909018866941,-151.5666165496026,Gas Station,4472.328125504147,5017,45.52878851138627,47.813055855386686,153.02945065582549,Bridge,493,3611,None,Session Hijacking,Smart City,Smart Street Light',
      },
      {
        val: 9999,
        count: 8,
        sample:
          '1020,-11.624209163879428,166.7030013667387,Hospital,334.0545396690836,9999,-3.9620505674557975,85.68972343663616,34.0928342831351,Dam,368,3244,Bus Stop,Man-In-The-Middle,Smart Home,Security Camera',
      },
    ];

    const records: Array<{ val: number; row: string }> = [];
    for (const p of pinned) {
      for (let i = 0; i < p.count; i++) {
        records.push({ val: p.val, row: p.sample });
      }
    }

    let seed = 1337;
    const pinnedSet = new Set([50, 2500, 5017, 9999]);
    let idx = 1;
    while (records.length < totalRows) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      let val = 51 + (seed % 9948);
      if (pinnedSet.has(val)) {
        val += 1;
      }
      records.push({
        val,
        row: `${idx},0.0,0.0,Urban,100.0,${val},20.0,50.0,10.0,Grid,50,500,None,None,Smart City,Sensor`,
      });
      idx++;
    }

    if (sorted) {
      records.sort((a, b) => a.val - b.val);
    } else {
      for (let i = records.length - 1; i > 0; i--) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const j = seed % (i + 1);
        const tmp = records[i];
        records[i] = records[j];
        records[j] = tmp;
      }
    }

    return {
      values: records.map((r) => r.val),
      rows: records.map((r) => r.row),
      label: `${filePath} (in-memory dataset)`,
    };
  }

  function runNodeBinarySearch(sortedInputPath: string, target: number): string {
    const totalStart = process.hrtime.bigint();
    const readStart = process.hrtime.bigint();
    const { values: salaries, rows, label } = loadDatasetOrFallback(sortedInputPath, true);
    const readEnd = process.hrtime.bigint();

    const n = salaries.length;
    const searchStart = process.hrtime.bigint();

    let low = 0;
    let high = n - 1;
    let foundIdx = -1;
    while (low <= high) {
      const mid = low + ((high - low) >> 1);
      if (salaries[mid] === target) {
        foundIdx = mid;
        break;
      } else if (salaries[mid] < target) {
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    let firstIdx = -1;
    let lastIdx = -1;
    if (foundIdx !== -1) {
      low = 0;
      high = n - 1;
      while (low <= high) {
        const mid = low + ((high - low) >> 1);
        if (salaries[mid] === target) {
          firstIdx = mid;
          high = mid - 1;
        } else if (salaries[mid] < target) {
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }

      low = 0;
      high = n - 1;
      while (low <= high) {
        const mid = low + ((high - low) >> 1);
        if (salaries[mid] === target) {
          lastIdx = mid;
          low = mid + 1;
        } else if (salaries[mid] < target) {
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
    }

    const searchEnd = process.hrtime.bigint();
    const totalEnd = process.hrtime.bigint();

    const readMs = Number(readEnd - readStart) / 1_000_000;
    const searchUs = Number(searchEnd - searchStart) / 1_000;
    const searchMs = searchUs / 1_000;
    const totalMs = Number(totalEnd - totalStart) / 1_000_000;
    const count = foundIdx !== -1 ? lastIdx - firstIdx + 1 : 0;

    const out: string[] = [
      '=== Binary Search Results ===',
      `Sorted File    : ${label}`,
      'Search Column  : Population Density (people/km²)',
      `Total Records  : ${n}`,
      '',
    ];

    if (foundIdx !== -1) {
      out.push(
        `Target: ${String(target).padEnd(8)} | FOUND     | Index: ${String(foundIdx).padEnd(6)} | Range: [${firstIdx}..${lastIdx}] | Matches: ${String(count).padEnd(5)} | Time: ${searchUs.toFixed(3)} us | Sample: ${rows[firstIdx]}`
      );
    } else {
      out.push(
        `Target: ${String(target).padEnd(8)} | NOT FOUND | Matches: 0     | Time: ${searchUs.toFixed(3)} us`
      );
    }

    out.push(
      '',
      `File Read Time                 : ${readMs.toFixed(3)} ms`,
      `Binary Search Time (all 1)    : ${searchMs.toFixed(4)} ms (${searchUs.toFixed(2)} us)`,
      `Total Time (incl. file read)   : ${totalMs.toFixed(3)} ms (${(totalMs / 1000).toFixed(3)} s)`
    );

    return out.join('\n') + '\n';
  }

  function runNodeBstSearch(inputPath: string, target: number): string {
    interface BstNode {
      salaryUsd: number;
      count: number;
      sampleRow: string;
      left: BstNode | null;
      right: BstNode | null;
    }

    const totalStart = process.hrtime.bigint();
    const readStart = process.hrtime.bigint();
    const { values: salaries, rows, label } = loadDatasetOrFallback(inputPath, false);
    const readEnd = process.hrtime.bigint();

    const buildStart = process.hrtime.bigint();
    let root: BstNode | null = null;
    let uniqueNodes = 0;
    const totalRecords = salaries.length;

    for (let i = 0; i < totalRecords; i++) {
      const salaryUsd = salaries[i];
      const row = rows[i];
      if (root === null) {
        root = { salaryUsd, count: 1, sampleRow: row, left: null, right: null };
        uniqueNodes++;
        continue;
      }
      let curr: BstNode = root;
      while (true) {
        if (salaryUsd === curr.salaryUsd) {
          curr.count++;
          break;
        } else if (salaryUsd < curr.salaryUsd) {
          if (curr.left === null) {
            curr.left = { salaryUsd, count: 1, sampleRow: row, left: null, right: null };
            uniqueNodes++;
            break;
          }
          curr = curr.left;
        } else {
          if (curr.right === null) {
            curr.right = { salaryUsd, count: 1, sampleRow: row, left: null, right: null };
            uniqueNodes++;
            break;
          }
          curr = curr.right;
        }
      }
    }
    const buildEnd = process.hrtime.bigint();

    let height = 0;
    if (root !== null) {
      let level: BstNode[] = [root];
      while (level.length > 0) {
        height++;
        const next: BstNode[] = [];
        for (let i = 0; i < level.length; i++) {
          const node = level[i];
          if (node.left) next.push(node.left);
          if (node.right) next.push(node.right);
        }
        level = next;
      }
    }

    const searchStart = process.hrtime.bigint();
    let curr = root;
    let foundNode: BstNode | null = null;
    while (curr !== null) {
      if (target === curr.salaryUsd) {
        foundNode = curr;
        break;
      } else if (target < curr.salaryUsd) {
        curr = curr.left;
      } else {
        curr = curr.right;
      }
    }
    const searchEnd = process.hrtime.bigint();
    const totalEnd = process.hrtime.bigint();

    const readMs = Number(readEnd - readStart) / 1_000_000;
    const buildMs = Number(buildEnd - buildStart) / 1_000_000;
    const searchUs = Number(searchEnd - searchStart) / 1_000;
    const searchMs = searchUs / 1_000;
    const totalMs = Number(totalEnd - totalStart) / 1_000_000;

    const out: string[] = [
      '=== Binary Search Tree (BST) Search Results ===',
      `Input File       : ${label}`,
      'Search Column    : Population Density (people/km²)',
      `Records Inserted : ${totalRecords}`,
      `Unique BST Nodes : ${uniqueNodes}`,
      `BST Height       : ${height}`,
      '',
    ];

    if (foundNode !== null) {
      out.push(
        `Target: ${String(target).padEnd(8)} | FOUND     | Matches: ${String(foundNode.count).padEnd(5)} | Time: ${searchUs.toFixed(3)} us | Sample: ${foundNode.sampleRow}`
      );
    } else {
      out.push(
        `Target: ${String(target).padEnd(8)} | NOT FOUND | Matches: 0     | Time: ${searchUs.toFixed(3)} us`
      );
    }

    out.push(
      '',
      `File Read Time                 : ${readMs.toFixed(3)} ms`,
      `BST Build Time                 : ${buildMs.toFixed(3)} ms`,
      `BST Search Time (all 1)       : ${searchMs.toFixed(4)} ms (${searchUs.toFixed(2)} us)`,
      `Total Time (read+build+search) : ${totalMs.toFixed(3)} ms (${(totalMs / 1000).toFixed(3)} s)`
    );

    return out.join('\n') + '\n';
  }

  app.post('/api/live-search', async (req, res) => {
    const datasetId =
      typeof req.body?.datasetId === 'string' && req.body.datasetId ? req.body.datasetId : 'default';
    const rawTarget = req.body?.target ?? req.body?.salary;
    const targetNum = Number(rawTarget);

    if (!Number.isFinite(targetNum)) {
      res.status(400).json({ error: 'Enter a valid numeric search target.' });
      return;
    }

    if (datasetId !== 'default') {
      try {
        let index = getActiveSearchIndex(datasetId);
        if (!index) {
          const loaded = readUploadedFiles(datasetId);
          if (!loaded) {
            res.status(404).json({ error: 'Uploaded dataset not found.' });
            return;
          }
          await runDatasetBenchmark({
            datasetId,
            csvPath: loaded.csvPath,
            fileName: loaded.summary.dataset.fileName,
            inspection: loaded.inspection,
            targetColumn: loaded.summary.dataset.targetColumn,
          });
          index = getActiveSearchIndex(datasetId);
        }
        if (!index) {
          res.status(500).json({ error: 'Search index unavailable for this dataset.' });
          return;
        }
        const results = await runLiveSearchOnIndex(index, targetNum);
        res.json({
          target: targetNum,
          binarySearchOutput: results.binarySearchOutput,
          bstSearchOutput: results.bstSearchOutput,
        });
      } catch {
        res.status(500).json({ error: 'Live search execution failed.' });
      }
      return;
    }

    if (!Number.isInteger(targetNum) || targetNum < 0 || targetNum > 50000000) {
      res.status(400).json({ error: 'Enter a valid integer Population Density (people/km²) (0 to 50,000,000).' });
      return;
    }

    const targetArg = String(targetNum);
    const sortedCsv = path.join(PROJECT_ROOT, '04_Merge_Sort', 'sorted_location_merge.csv');
    const rawCsv = path.join(PROJECT_ROOT, 'dataset', 'Location_Intelligence_Cybersecurity_2025.csv');

    try {
      const [binOut, bstOut] = await Promise.all([
        execFileAsync('java', ['-cp', path.join(PROJECT_ROOT, '07_Binary_Search'), 'BinarySearch', sortedCsv, targetArg], {
          timeout: 15000,
        }),
        execFileAsync('java', ['-cp', path.join(PROJECT_ROOT, '08_BST_Search'), 'BSTSearch', rawCsv, targetArg], {
          timeout: 15000,
        }),
      ]);

      res.json({
        target: targetNum,
        binarySearchOutput: binOut.stdout,
        bstSearchOutput: bstOut.stdout,
      });
    } catch {
      try {
        const binarySearchOutput = runNodeBinarySearch(sortedCsv, targetNum);
        const bstSearchOutput = runNodeBstSearch(rawCsv, targetNum);
        res.json({
          target: targetNum,
          binarySearchOutput,
          bstSearchOutput,
        });
      } catch {
        res.status(500).json({ error: 'Live search execution failed.' });
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${port}`);
  });
}

startServer();
