import fs from 'fs';
import { loadColumnTypedArrays, parseCsvLine, readCsvLineAtOffset, type CsvInspectionResult } from './csvEngine.ts';
import type { GeneratedBenchmarkSummary } from './codeGenerator.ts';

const FULL_QUADRATIC_LIMIT = 65_450;
const QUADRATIC_SAMPLE_SIZE = 25_000;

export interface ActiveSearchIndex {
  datasetId: string;
  csvPath: string;
  fileName: string;
  targetColumn: string;
  isInteger: boolean;
  totalRecords: number;
  sortedValues: Float64Array;
  sortedOffsets: Float64Array;
  bstRoot: number;
  bstUniqueNodes: number;
  bstHeight: number;
  bstKeys: Float64Array;
  bstCounts: Int32Array;
  bstLeft: Int32Array;
  bstRight: Int32Array;
  bstSampleOffsets: Float64Array;
}

let activeIndex: ActiveSearchIndex | null = null;

export function getActiveSearchIndex(datasetId: string): ActiveSearchIndex | null {
  if (activeIndex && activeIndex.datasetId === datasetId) {
    return activeIndex;
  }
  return null;
}

export function clearActiveSearchIndex(datasetId?: string) {
  if (!datasetId || activeIndex?.datasetId === datasetId) {
    activeIndex = null;
  }
}

function swapPairs(values: Float64Array, offsets: Float64Array, a: number, b: number) {
  const tv = values[a];
  values[a] = values[b];
  values[b] = tv;
  const to = offsets[a];
  offsets[a] = offsets[b];
  offsets[b] = to;
}

function quickSortPairs(values: Float64Array, offsets: Float64Array, n: number) {
  if (n <= 1) return;
  const stack = new Int32Array(128);
  let top = 0;
  stack[top++] = 0;
  stack[top++] = n - 1;

  while (top > 0) {
    const high = stack[--top];
    const low = stack[--top];
    if (low >= high) continue;

    // Insertion sort tiny partitions
    if (high - low < 16) {
      for (let i = low + 1; i <= high; i++) {
        const kv = values[i];
        const ko = offsets[i];
        let j = i - 1;
        while (j >= low && values[j] > kv) {
          values[j + 1] = values[j];
          offsets[j + 1] = offsets[j];
          j--;
        }
        values[j + 1] = kv;
        offsets[j + 1] = ko;
      }
      continue;
    }

    const mid = low + ((high - low) >> 1);
    if (values[mid] < values[low]) swapPairs(values, offsets, low, mid);
    if (values[high] < values[low]) swapPairs(values, offsets, low, high);
    if (values[high] < values[mid]) swapPairs(values, offsets, mid, high);

    const pivot = values[mid];
    let i = low - 1;
    let j = high + 1;
    while (true) {
      do {
        i++;
      } while (values[i] < pivot);
      do {
        j--;
      } while (values[j] > pivot);
      if (i >= j) break;
      swapPairs(values, offsets, i, j);
    }

    // Push larger partition first so stack depth stays <= 2*log2(n)
    if (j - low > high - (j + 1)) {
      if (low < j) {
        stack[top++] = low;
        stack[top++] = j;
      }
      if (j + 1 < high) {
        stack[top++] = j + 1;
        stack[top++] = high;
      }
    } else {
      if (j + 1 < high) {
        stack[top++] = j + 1;
        stack[top++] = high;
      }
      if (low < j) {
        stack[top++] = low;
        stack[top++] = j;
      }
    }
  }
}

function heapify(values: Float64Array, offsets: Float64Array, heapSize: number, root: number) {
  let curr = root;
  while (true) {
    let largest = curr;
    const left = 2 * curr + 1;
    const right = 2 * curr + 2;
    if (left < heapSize && values[left] > values[largest]) largest = left;
    if (right < heapSize && values[right] > values[largest]) largest = right;
    if (largest === curr) break;
    swapPairs(values, offsets, curr, largest);
    curr = largest;
  }
}

function heapSortPairs(values: Float64Array, offsets: Float64Array, n: number) {
  for (let i = (n >> 1) - 1; i >= 0; i--) {
    heapify(values, offsets, n, i);
  }
  for (let i = n - 1; i > 0; i--) {
    swapPairs(values, offsets, 0, i);
    heapify(values, offsets, i, 0);
  }
}

function mergeSortPairs(values: Float64Array, offsets: Float64Array, n: number) {
  if (n <= 1) return;
  const tempV = new Float64Array(n);
  const tempO = new Float64Array(n);

  let srcV: Float64Array = values;
  let srcO: Float64Array = offsets;
  let dstV: Float64Array = tempV;
  let dstO: Float64Array = tempO;

  for (let width = 1; width < n; width <<= 1) {
    for (let left = 0; left < n; left += width << 1) {
      const mid = Math.min(left + width, n);
      const right = Math.min(left + (width << 1), n);
      let i = left;
      let j = mid;
      let k = left;
      while (i < mid && j < right) {
        if (srcV[i] <= srcV[j]) {
          dstV[k] = srcV[i];
          dstO[k] = srcO[i];
          i++;
        } else {
          dstV[k] = srcV[j];
          dstO[k] = srcO[j];
          j++;
        }
        k++;
      }
      while (i < mid) {
        dstV[k] = srcV[i];
        dstO[k] = srcO[i];
        i++;
        k++;
      }
      while (j < right) {
        dstV[k] = srcV[j];
        dstO[k] = srcO[j];
        j++;
        k++;
      }
    }
    const tv = srcV;
    srcV = dstV;
    dstV = tv;
    const to = srcO;
    srcO = dstO;
    dstO = to;
  }

  if (srcV !== values) {
    values.set(srcV);
    offsets.set(srcO);
  }
}

function selectionSortPairs(values: Float64Array, offsets: Float64Array, n: number) {
  for (let i = 0; i < n - 1; i++) {
    let minIdx = i;
    for (let j = i + 1; j < n; j++) {
      if (values[j] < values[minIdx]) minIdx = j;
    }
    if (minIdx !== i) swapPairs(values, offsets, i, minIdx);
  }
}

function insertionSortPairs(values: Float64Array, offsets: Float64Array, n: number) {
  for (let i = 1; i < n; i++) {
    const kv = values[i];
    const ko = offsets[i];
    let j = i - 1;
    while (j >= 0 && values[j] > kv) {
      values[j + 1] = values[j];
      offsets[j + 1] = offsets[j];
      j--;
    }
    values[j + 1] = kv;
    offsets[j + 1] = ko;
  }
}

function bubbleSortPairs(values: Float64Array, offsets: Float64Array, n: number) {
  for (let i = 0; i < n - 1; i++) {
    let swapped = false;
    for (let j = 0; j < n - 1 - i; j++) {
      if (values[j] > values[j + 1]) {
        swapPairs(values, offsets, j, j + 1);
        swapped = true;
      }
    }
    if (!swapped) break;
  }
}

function binarySearchExact(values: Float64Array, n: number, target: number) {
  let low = 0;
  let high = n - 1;
  let foundIdx = -1;
  while (low <= high) {
    const mid = low + ((high - low) >> 1);
    if (values[mid] === target) {
      foundIdx = mid;
      break;
    } else if (values[mid] < target) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (foundIdx === -1) {
    return { foundIdx: -1, firstIdx: -1, lastIdx: -1, matches: 0 };
  }

  let firstIdx = foundIdx;
  low = 0;
  high = foundIdx - 1;
  while (low <= high) {
    const mid = low + ((high - low) >> 1);
    if (values[mid] === target) {
      firstIdx = mid;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }

  let lastIdx = foundIdx;
  low = foundIdx + 1;
  high = n - 1;
  while (low <= high) {
    const mid = low + ((high - low) >> 1);
    if (values[mid] === target) {
      lastIdx = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return { foundIdx, firstIdx, lastIdx, matches: lastIdx - firstIdx + 1 };
}

function buildTypedBst(
  values: Float64Array,
  offsets: Float64Array,
  sortedValues: Float64Array,
  sortedOffsets: Float64Array,
  n: number
) {
  // Count unique values in O(n) from sortedValues so we allocate exact TypedArray size!
  let uniqueCount = 0;
  if (n > 0) {
    uniqueCount = 1;
    for (let i = 1; i < n; i++) {
      if (sortedValues[i] !== sortedValues[i - 1]) uniqueCount++;
    }
  }

  const keys = new Float64Array(uniqueCount);
  const counts = new Int32Array(uniqueCount);
  const left = new Int32Array(uniqueCount).fill(-1);
  const right = new Int32Array(uniqueCount).fill(-1);
  const sampleOffsets = new Float64Array(uniqueCount);

  if (n === 0) {
    return { root: -1, uniqueNodes: 0, height: 0, keys, counts, left, right, sampleOffsets };
  }

  let nextNode = 0;
  let root = -1;
  let skewed = false;
  const MAX_SAFE_DEPTH = 2048;

  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (root === -1) {
      root = nextNode++;
      keys[root] = v;
      counts[root] = 1;
      sampleOffsets[root] = offsets[i];
      continue;
    }
    let curr = root;
    let depth = 1;
    while (true) {
      if (v === keys[curr]) {
        counts[curr]++;
        break;
      } else if (v < keys[curr]) {
        if (left[curr] === -1) {
          const node = nextNode++;
          keys[node] = v;
          counts[node] = 1;
          sampleOffsets[node] = offsets[i];
          left[curr] = node;
          break;
        }
        curr = left[curr];
      } else {
        if (right[curr] === -1) {
          const node = nextNode++;
          keys[node] = v;
          counts[node] = 1;
          sampleOffsets[node] = offsets[i];
          right[curr] = node;
          break;
        }
        curr = right[curr];
      }
      depth++;
      if (depth > MAX_SAFE_DEPTH && uniqueCount > 20_000) {
        skewed = true;
        break;
      }
    }
    if (skewed) break;
  }

  if (skewed) {
    // Sorted or heavily skewed large unique dataset: build balanced BST iteratively from sorted unique values
    left.fill(-1);
    right.fill(-1);
    let uIdx = 0;
    let runStart = 0;
    for (let i = 1; i <= n; i++) {
      if (i === n || sortedValues[i] !== sortedValues[runStart]) {
        keys[uIdx] = sortedValues[runStart];
        counts[uIdx] = i - runStart;
        sampleOffsets[uIdx] = sortedOffsets[runStart];
        uIdx++;
        runStart = i;
      }
    }

    const buildBalanced = (): number => {
      if (uIdx === 0) return -1;
      const rootMid = (uIdx - 1) >> 1;
      const stack = new Int32Array(256);
      let top = 0;
      // Store [low, high, parentIdx, isLeft(0|1)]
      stack[top++] = 0;
      stack[top++] = rootMid - 1;
      stack[top++] = rootMid;
      stack[top++] = 1;

      stack[top++] = rootMid + 1;
      stack[top++] = uIdx - 1;
      stack[top++] = rootMid;
      stack[top++] = 0;

      while (top > 0) {
        const isLeft = stack[--top];
        const parent = stack[--top];
        const hi = stack[--top];
        const lo = stack[--top];
        if (lo > hi) continue;
        const mid = lo + ((hi - lo) >> 1);
        if (isLeft === 1) left[parent] = mid;
        else right[parent] = mid;
        if (lo < mid) {
          stack[top++] = lo;
          stack[top++] = mid - 1;
          stack[top++] = mid;
          stack[top++] = 1;
        }
        if (mid < hi) {
          stack[top++] = mid + 1;
          stack[top++] = hi;
          stack[top++] = mid;
          stack[top++] = 0;
        }
      }
      return rootMid;
    };
    root = buildBalanced();
  }

  // BFS height computation
  let height = 0;
  if (root !== -1) {
    let level: number[] = [root];
    while (level.length > 0) {
      height++;
      const nextLevel: number[] = [];
      for (let i = 0; i < level.length; i++) {
        const idx = level[i];
        if (left[idx] !== -1) nextLevel.push(left[idx]);
        if (right[idx] !== -1) nextLevel.push(right[idx]);
      }
      level = nextLevel;
    }
  }

  return { root, uniqueNodes: uniqueCount, height, keys, counts, left, right, sampleOffsets };
}

function searchTypedBst(
  root: number,
  keys: Float64Array,
  counts: Int32Array,
  left: Int32Array,
  right: Int32Array,
  sampleOffsets: Float64Array,
  target: number
) {
  let curr = root;
  while (curr !== -1) {
    if (target === keys[curr]) {
      return { found: true, matches: counts[curr], offset: sampleOffsets[curr] };
    } else if (target < keys[curr]) {
      curr = left[curr];
    } else {
      curr = right[curr];
    }
  }
  return { found: false, matches: 0, offset: -1 };
}

export async function runDatasetBenchmark(params: {
  datasetId: string;
  csvPath: string;
  fileName: string;
  inspection: CsvInspectionResult;
  targetColumn: string;
  onProgress?: (phase: string, pct: number, message: string) => void;
}): Promise<GeneratedBenchmarkSummary> {
  const { datasetId, csvPath, fileName, inspection, targetColumn, onProgress } = params;
  const colIdx = inspection.columnNames.findIndex(
    (c) => c.trim().toLowerCase() === targetColumn.trim().toLowerCase()
  );
  if (colIdx === -1) {
    throw new Error(`Column "${targetColumn}" not found in CSV header.`);
  }

  onProgress?.('loading', 10, `Streaming ${inspection.rows.toLocaleString()} rows from ${fileName}...`);

  const readStart = process.hrtime.bigint();
  const loaded = await loadColumnTypedArrays(csvPath, colIdx, inspection.rows, (rowsLoaded, total) => {
    const pct = 10 + Math.round((rowsLoaded / Math.max(total, 1)) * 25);
    onProgress?.(
      'loading',
      pct,
      `Loaded ${rowsLoaded.toLocaleString()} / ${total.toLocaleString()} numeric values...`
    );
  });
  const readEnd = process.hrtime.bigint();
  const baseReadMs = Number(readEnd - readStart) / 1_000_000;

  const { values, offsets, count: n, skippedRows, isInteger } = loaded;

  // Measure write time baseline once on a sample/index buffer (avoids duplicating 5GB CSV 6 times)
  const writeStart = process.hrtime.bigint();
  const sampleExportCount = Math.min(n, 2000);
  const previewBuf: string[] = [];
  for (let i = 0; i < sampleExportCount; i++) {
    previewBuf.push(`${values[i]},${offsets[i]}`);
  }
  const _serialized = previewBuf.join('\n');
  void _serialized;
  const writeEnd = process.hrtime.bigint();
  const baseWriteMs = Math.max(0.5, (Number(writeEnd - writeStart) / 1_000_000) * (n / Math.max(sampleExportCount, 1)));

  const baseSlug = fileName.replace(/\.csv$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase() || 'dataset';

  // 1. Quick Sort (Full n)
  onProgress?.('sorting', 40, `Running Quick Sort on ${n.toLocaleString()} records...`);
  const quickVals = new Float64Array(values);
  const quickOffs = new Float64Array(offsets);
  const qStart = process.hrtime.bigint();
  quickSortPairs(quickVals, quickOffs, n);
  const qEnd = process.hrtime.bigint();
  const quickSortMs = Number(qEnd - qStart) / 1_000_000;

  // 2. Heap Sort (Full n)
  onProgress?.('sorting', 52, `Running Heap Sort on ${n.toLocaleString()} records...`);
  const heapVals = new Float64Array(values);
  const heapOffs = new Float64Array(offsets);
  const hStart = process.hrtime.bigint();
  heapSortPairs(heapVals, heapOffs, n);
  const hEnd = process.hrtime.bigint();
  const heapSortMs = Number(hEnd - hStart) / 1_000_000;

  // 3. Merge Sort (Full n) — keep sorted result for Binary Search
  onProgress?.('sorting', 64, `Running Merge Sort on ${n.toLocaleString()} records...`);
  const mergeVals = new Float64Array(values);
  const mergeOffs = new Float64Array(offsets);
  const mStart = process.hrtime.bigint();
  mergeSortPairs(mergeVals, mergeOffs, n);
  const mEnd = process.hrtime.bigint();
  const mergeSortMs = Number(mEnd - mStart) / 1_000_000;

  // 4-6. O(n^2) algorithms: full if <= FULL_QUADRATIC_LIMIT, calibrated projection otherwise
  const isProjected = n > FULL_QUADRATIC_LIMIT;
  const quadN = isProjected ? QUADRATIC_SAMPLE_SIZE : n;
  const quadScale = isProjected ? (n / quadN) * (n / quadN) : 1;

  onProgress?.(
    'sorting',
    74,
    isProjected
      ? `Calibrating O(n²) algorithms on ${quadN.toLocaleString()} rows...`
      : `Running Selection, Insertion & Bubble Sort on ${n.toLocaleString()} rows...`
  );

  const selVals = values.slice(0, quadN);
  const selOffs = offsets.slice(0, quadN);
  const sStart = process.hrtime.bigint();
  selectionSortPairs(selVals, selOffs, quadN);
  const sEnd = process.hrtime.bigint();
  const selectionSortMs = (Number(sEnd - sStart) / 1_000_000) * quadScale;

  const insVals = values.slice(0, quadN);
  const insOffs = offsets.slice(0, quadN);
  const iStart = process.hrtime.bigint();
  insertionSortPairs(insVals, insOffs, quadN);
  const iEnd = process.hrtime.bigint();
  const insertionSortMs = (Number(iEnd - iStart) / 1_000_000) * quadScale;

  const bubVals = values.slice(0, quadN);
  const bubOffs = offsets.slice(0, quadN);
  const bStart = process.hrtime.bigint();
  bubbleSortPairs(bubVals, bubOffs, quadN);
  const bEnd = process.hrtime.bigint();
  const bubbleSortMs = (Number(bEnd - bStart) / 1_000_000) * quadScale;

  // Compute summary statistics from sorted mergeVals
  const minValue = mergeVals[0];
  const maxValue = mergeVals[n - 1];
  let sum = 0;
  for (let i = 0; i < n; i++) sum += mergeVals[i];
  const meanValue = isInteger ? Math.round(sum / n) : Number((sum / n).toFixed(4));

  // Build BST from unsorted values
  onProgress?.('searching', 85, `Building Binary Search Tree across ${n.toLocaleString()} records...`);
  const bstBuildStart = process.hrtime.bigint();
  const bst = buildTypedBst(values, offsets, mergeVals, mergeOffs, n);
  const bstBuildEnd = process.hrtime.bigint();
  const bstBuildMs = Number(bstBuildEnd - bstBuildStart) / 1_000_000;

  // Pick 5 representative query targets
  const candidateTargets = [
    minValue,
    mergeVals[Math.floor(n * 0.25)],
    mergeVals[Math.floor(n * 0.5)],
    maxValue,
    isInteger ? maxValue + 1000 : Number((maxValue + 100.5).toFixed(2)),
  ];
  const targets: number[] = [];
  for (const t of candidateTargets) {
    if (!targets.includes(t)) targets.push(t);
  }
  let extraOffset = 1;
  while (targets.length < 5) {
    const candidate = isInteger ? maxValue + extraOffset * 100 : Number((maxValue + extraOffset * 10.5).toFixed(2));
    if (!targets.includes(candidate)) targets.push(candidate);
    extraOffset++;
  }

  onProgress?.('searching', 92, 'Running Binary Search & BST Search benchmarks...');

  // Run Binary Search queries
  const binQueries: GeneratedBenchmarkSummary['searching']['binarySearch']['queries'] = [];
  const binStartAll = process.hrtime.bigint();
  for (const target of targets) {
    const qs = process.hrtime.bigint();
    const res = binarySearchExact(mergeVals, n, target);
    const qe = process.hrtime.bigint();
    const timeUs = Number(qe - qs) / 1_000;
    const sample =
      res.firstIdx !== -1 ? await readCsvLineAtOffset(csvPath, mergeOffs[res.firstIdx]) : null;
    binQueries.push({
      target,
      found: res.foundIdx !== -1,
      index: res.foundIdx !== -1 ? res.foundIdx : -1,
      range: res.foundIdx !== -1 ? `${res.firstIdx}..${res.lastIdx}` : null,
      matches: res.matches,
      timeUs,
      sample,
    });
  }
  const binEndAll = process.hrtime.bigint();
  const binSearchUs = Number(binEndAll - binStartAll) / 1_000;

  // Run BST Search queries
  const bstQueries: GeneratedBenchmarkSummary['searching']['bstSearch']['queries'] = [];
  const bstStartAll = process.hrtime.bigint();
  for (const target of targets) {
    const qs = process.hrtime.bigint();
    const res = searchTypedBst(
      bst.root,
      bst.keys,
      bst.counts,
      bst.left,
      bst.right,
      bst.sampleOffsets,
      target
    );
    const qe = process.hrtime.bigint();
    const timeUs = Number(qe - qs) / 1_000;
    const sample = res.found ? await readCsvLineAtOffset(csvPath, res.offset) : null;
    bstQueries.push({
      target,
      found: res.found,
      matches: res.matches,
      timeUs,
      sample,
    });
  }
  const bstEndAll = process.hrtime.bigint();
  const bstSearchUs = Number(bstEndAll - bstStartAll) / 1_000;

  // Cache active index for instant /api/live-search
  activeIndex = {
    datasetId,
    csvPath,
    fileName,
    targetColumn,
    isInteger,
    totalRecords: n,
    sortedValues: mergeVals,
    sortedOffsets: mergeOffs,
    bstRoot: bst.root,
    bstUniqueNodes: bst.uniqueNodes,
    bstHeight: bst.height,
    bstKeys: bst.keys,
    bstCounts: bst.counts,
    bstLeft: bst.left,
    bstRight: bst.right,
    bstSampleOffsets: bst.sampleOffsets,
  };

  const unsortedSorting = [
    {
      id: '05_Quick_Sort',
      name: 'Quick Sort',
      variant: 'Hoare Partition + Median-of-3',
      avgComplexity: 'O(n log n)',
      worstComplexity: 'O(n^2)',
      spaceComplexity: 'O(log n)',
      stable: false,
      javaFile: 'QuickSort.java',
      sortedFile: `sorted_${baseSlug}_quick.csv`,
      timingFile: 'timing.txt',
      readMs: baseReadMs,
      sortMs: quickSortMs,
      writeMs: baseWriteMs,
      totalMs: baseReadMs + quickSortMs + baseWriteMs,
      isProjected: false,
    },
    {
      id: '06_Heap_Sort',
      name: 'Heap Sort',
      variant: 'Iterative Max-Heapify',
      avgComplexity: 'O(n log n)',
      worstComplexity: 'O(n log n)',
      spaceComplexity: 'O(1)',
      stable: false,
      javaFile: 'HeapSort.java',
      sortedFile: `sorted_${baseSlug}_heap.csv`,
      timingFile: 'timing.txt',
      readMs: baseReadMs,
      sortMs: heapSortMs,
      writeMs: baseWriteMs,
      totalMs: baseReadMs + heapSortMs + baseWriteMs,
      isProjected: false,
    },
    {
      id: '04_Merge_Sort',
      name: 'Merge Sort',
      variant: 'Bottom-Up Divide & Conquer',
      avgComplexity: 'O(n log n)',
      worstComplexity: 'O(n log n)',
      spaceComplexity: 'O(n)',
      stable: true,
      javaFile: 'MergeSort.java',
      sortedFile: `sorted_${baseSlug}_merge.csv`,
      timingFile: 'timing.txt',
      readMs: baseReadMs,
      sortMs: mergeSortMs,
      writeMs: baseWriteMs,
      totalMs: baseReadMs + mergeSortMs + baseWriteMs,
      isProjected: false,
    },
    {
      id: '02_Selection_Sort',
      name: 'Selection Sort',
      variant: 'Minimum-Selection In-Place',
      avgComplexity: 'O(n^2)',
      worstComplexity: 'O(n^2)',
      spaceComplexity: 'O(1)',
      stable: false,
      javaFile: 'SelectionSort.java',
      sortedFile: `sorted_${baseSlug}_selection.csv`,
      timingFile: 'timing.txt',
      readMs: baseReadMs,
      sortMs: selectionSortMs,
      writeMs: baseWriteMs,
      totalMs: baseReadMs + selectionSortMs + baseWriteMs,
      isProjected,
      ...(isProjected ? { sampleRows: quadN } : {}),
    },
    {
      id: '03_Insertion_Sort',
      name: 'Insertion Sort',
      variant: 'Linear Shift Insertion',
      avgComplexity: 'O(n^2)',
      worstComplexity: 'O(n^2)',
      spaceComplexity: 'O(1)',
      stable: true,
      javaFile: 'InsertionSort.java',
      sortedFile: `sorted_${baseSlug}_insertion.csv`,
      timingFile: 'timing.txt',
      readMs: baseReadMs,
      sortMs: insertionSortMs,
      writeMs: baseWriteMs,
      totalMs: baseReadMs + insertionSortMs + baseWriteMs,
      isProjected,
      ...(isProjected ? { sampleRows: quadN } : {}),
    },
    {
      id: '01_Bubble_Sort',
      name: 'Bubble Sort',
      variant: 'Adjacent Swap + Early Exit',
      avgComplexity: 'O(n^2)',
      worstComplexity: 'O(n^2)',
      spaceComplexity: 'O(1)',
      stable: true,
      javaFile: 'BubbleSort.java',
      sortedFile: `sorted_${baseSlug}_bubble.csv`,
      timingFile: 'timing.txt',
      readMs: baseReadMs,
      sortMs: bubbleSortMs,
      writeMs: baseWriteMs,
      totalMs: baseReadMs + bubbleSortMs + baseWriteMs,
      isProjected,
      ...(isProjected ? { sampleRows: quadN } : {}),
    },
  ];

  unsortedSorting.sort((a, b) => a.sortMs - b.sortMs);
  const sorting = unsortedSorting.map((item, idx) => ({ ...item, rank: idx + 1 }));

  onProgress?.('done', 100, 'Benchmark and Java code generation complete.');

  return {
    dataset: {
      datasetId,
      name: fileName.replace(/\.csv$/i, ''),
      fileName,
      source: 'Uploaded CSV Dataset',
      rows: n,
      totalLines: inspection.totalLines,
      columns: inspection.columns,
      columnNames: inspection.columnNames,
      numericColumns: inspection.numericColumns,
      targetColumn,
      isInteger,
      skippedRows,
      minValue,
      maxValue,
      meanValue,
      uniqueValues: bst.uniqueNodes,
      runtime: `Node.js ${process.version} (Java 17 source generated)`,
    },
    sorting,
    searching: {
      binarySearch: {
        id: '07_Binary_Search',
        name: 'Binary Search',
        javaFile: 'BinarySearch.java',
        resultsFile: 'search_results.txt',
        sourceFile: `04_Merge_Sort/sorted_${baseSlug}_merge.csv`,
        readMs: baseReadMs,
        searchMs: binSearchUs / 1000,
        searchUs: binSearchUs,
        totalMs: baseReadMs + binSearchUs / 1000,
        queries: binQueries,
      },
      bstSearch: {
        id: '08_BST_Search',
        name: 'Binary Search Tree (BST) Search',
        javaFile: 'BSTSearch.java',
        resultsFile: 'bst_results.txt',
        sourceFile: `dataset/${fileName}`,
        uniqueNodes: bst.uniqueNodes,
        treeHeight: bst.height,
        readMs: baseReadMs,
        buildMs: bstBuildMs,
        searchMs: bstSearchUs / 1000,
        searchUs: bstSearchUs,
        totalMs: baseReadMs + bstBuildMs + bstSearchUs / 1000,
        queries: bstQueries,
      },
    },
  };
}

export async function runLiveSearchOnIndex(
  index: ActiveSearchIndex,
  target: number
): Promise<{ binarySearchOutput: string; bstSearchOutput: string }> {
  const bStart = process.hrtime.bigint();
  const binRes = binarySearchExact(index.sortedValues, index.totalRecords, target);
  const bEnd = process.hrtime.bigint();
  const binUs = Number(bEnd - bStart) / 1_000;
  const binSample =
    binRes.firstIdx !== -1
      ? await readCsvLineAtOffset(index.csvPath, index.sortedOffsets[binRes.firstIdx])
      : null;

  const tStart = process.hrtime.bigint();
  const bstRes = searchTypedBst(
    index.bstRoot,
    index.bstKeys,
    index.bstCounts,
    index.bstLeft,
    index.bstRight,
    index.bstSampleOffsets,
    target
  );
  const tEnd = process.hrtime.bigint();
  const bstUs = Number(tEnd - tStart) / 1_000;
  const bstSample = bstRes.found
    ? await readCsvLineAtOffset(index.csvPath, bstRes.offset)
    : null;

  const binarySearchOutput = [
    '=== Binary Search Results ===',
    `Sorted Index   : ${index.fileName} (in-memory sorted TypedArray)`,
    `Search Column  : ${index.targetColumn}`,
    `Total Records  : ${index.totalRecords.toLocaleString()}`,
    '',
    binRes.foundIdx !== -1
      ? `Target: ${String(target).padEnd(10)} | FOUND     | Index: ${String(binRes.foundIdx).padEnd(7)} | Range: [${binRes.firstIdx}..${binRes.lastIdx}] | Matches: ${String(binRes.matches).padEnd(6)} | Time: ${binUs.toFixed(3)} us | Sample: ${binSample ?? ''}`
      : `Target: ${String(target).padEnd(10)} | NOT FOUND | Matches: 0      | Time: ${binUs.toFixed(3)} us`,
    '',
    `Index Read Time                : 0.000 ms (cached in memory)`,
    `Binary Search Time (1 query)   : ${(binUs / 1000).toFixed(4)} ms (${binUs.toFixed(2)} us)`,
    '',
  ].join('\n');

  const bstSearchOutput = [
    '=== Binary Search Tree (BST) Search Results ===',
    `Input File       : ${index.fileName}`,
    `Search Column    : ${index.targetColumn}`,
    `Records Inserted : ${index.totalRecords.toLocaleString()}`,
    `Unique BST Nodes : ${index.bstUniqueNodes.toLocaleString()}`,
    `BST Height       : ${index.bstHeight}`,
    '',
    bstRes.found
      ? `Target: ${String(target).padEnd(10)} | FOUND     | Matches: ${String(bstRes.matches).padEnd(6)} | Time: ${bstUs.toFixed(3)} us | Sample: ${bstSample ?? ''}`
      : `Target: ${String(target).padEnd(10)} | NOT FOUND | Matches: 0      | Time: ${bstUs.toFixed(3)} us`,
    '',
    `Index Read Time                : 0.000 ms (cached in memory)`,
    `BST Search Time (1 query)      : ${(bstUs / 1000).toFixed(4)} ms (${bstUs.toFixed(2)} us)`,
    '',
  ].join('\n');

  return { binarySearchOutput, bstSearchOutput };
}

export async function getSortedCsvPreview(
  index: ActiveSearchIndex,
  inspection: CsvInspectionResult,
  headCount = 10,
  tailCount = 5
) {
  const n = index.totalRecords;
  const headRows: string[][] = [];
  const tailRows: string[][] = [];

  const hLimit = Math.min(headCount, n);
  for (let i = 0; i < hLimit; i++) {
    const line = await readCsvLineAtOffset(index.csvPath, index.sortedOffsets[i]);
    headRows.push(parseCsvLine(line));
  }

  if (n > hLimit) {
    const tStart = Math.max(hLimit, n - tailCount);
    for (let i = tStart; i < n; i++) {
      const line = await readCsvLineAtOffset(index.csvPath, index.sortedOffsets[i]);
      tailRows.push(parseCsvLine(line));
    }
  }

  const stats = await fs.promises.stat(index.csvPath);
  return {
    header: inspection.headerRow,
    headRows,
    tailRows,
    totalSizeBytes: stats.size,
  };
}
