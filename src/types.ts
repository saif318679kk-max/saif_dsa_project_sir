export interface DatasetMeta {
  datasetId?: string;
  name: string;
  fileName: string;
  source: string;
  rows: number;
  totalLines: number;
  columns: number;
  columnNames: string[];
  numericColumns?: string[];
  targetColumn: string;
  isInteger?: boolean;
  skippedRows?: number;
  minValue: number;
  maxValue: number;
  meanValue: number;
  uniqueValues: number;
  runtime: string;
}

export interface SortingBenchmark {
  id: string;
  rank: number;
  name: string;
  variant: string;
  avgComplexity: string;
  worstComplexity: string;
  spaceComplexity: string;
  stable: boolean;
  javaFile: string;
  sortedFile: string;
  timingFile: string;
  readMs: number;
  sortMs: number;
  writeMs: number;
  totalMs: number;
  isProjected?: boolean;
  sampleRows?: number;
}

export interface SearchQueryResult {
  target: number;
  found: boolean;
  index?: number;
  range?: string | null;
  matches: number;
  timeUs: number;
  sample: string | null;
}

export interface BinarySearchBenchmark {
  id: string;
  name: string;
  javaFile: string;
  resultsFile: string;
  sourceFile: string;
  readMs: number;
  searchMs: number;
  searchUs: number;
  totalMs: number;
  queries: SearchQueryResult[];
}

export interface BstSearchBenchmark {
  id: string;
  name: string;
  javaFile: string;
  resultsFile: string;
  sourceFile: string;
  uniqueNodes: number;
  treeHeight: number;
  readMs: number;
  buildMs: number;
  searchMs: number;
  searchUs: number;
  totalMs: number;
  queries: SearchQueryResult[];
}

export interface BenchmarkSummary {
  dataset: DatasetMeta;
  sorting: SortingBenchmark[];
  searching: {
    binarySearch: BinarySearchBenchmark;
    bstSearch: BstSearchBenchmark;
  };
}

export interface FolderFileInfo {
  name: string;
  sizeBytes: number;
}

export interface FolderInventoryItem {
  folderId: string;
  files: FolderFileInfo[];
}

export interface CsvPreview {
  header: string[];
  headRows: string[][];
  tailRows: string[][];
  totalSizeBytes: number;
}

export interface FolderDetail {
  folderId: string;
  files: FolderFileInfo[];
  javaFileName: string | null;
  javaCode: string | null;
  logFileName: string | null;
  logContent: string | null;
  csvFileName: string | null;
  csvPreview: CsvPreview | null;
}

export interface LiveSearchResponse {
  target: number;
  binarySearchOutput: string;
  bstSearchOutput: string;
}

export interface DatasetListEntry {
  datasetId: string;
  fileName: string;
  sizeBytes: number;
  rows: number;
  columns: number;
  targetColumn: string;
  numericColumns: string[];
  createdAt: number;
}

export interface JobStatusResponse {
  jobId: string;
  datasetId: string;
  status: 'running' | 'completed' | 'failed';
  phase: string;
  progressPct: number;
  rowsProcessed: number;
  message: string;
  error?: string;
}
