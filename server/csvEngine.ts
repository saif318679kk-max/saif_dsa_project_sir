import fs from 'fs';
import { StringDecoder } from 'string_decoder';

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024; // 5 GB
export const MAX_UPLOAD_ROWS = 10_000_000; // 10 Million rows

export interface CsvInspectionResult {
  rows: number;
  totalLines: number;
  columns: number;
  columnNames: string[];
  numericColumns: string[];
  integerColumns: Record<string, boolean>;
  suggestedTargetColumn: string;
  headerRow: string[];
  headRows: string[][];
  tailRows: string[][];
  totalSizeBytes: number;
}

export function parseCsvLine(line: string): string[] {
  if (!line.includes('"')) {
    return line.split(',');
  }
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}

function isNumericValue(raw: string): { ok: boolean; isInt: boolean; value: number } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, isInt: false, value: NaN };
  const cleaned = trimmed.replace(/[$,\s]/g, '');
  if (!cleaned) return { ok: false, isInt: false, value: NaN };
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return { ok: false, isInt: false, value: NaN };
  return { ok: true, isInt: Number.isInteger(num), value: num };
}

export async function inspectCsvStream(
  filePath: string,
  onProgress?: (bytesRead: number, totalBytes: number, rows: number) => void
): Promise<CsvInspectionResult> {
  const stats = await fs.promises.stat(filePath);
  const totalBytes = stats.size;

  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    const decoder = new StringDecoder('utf8');
    let leftover = '';
    let bytesRead = 0;
    let isHeader = true;
    let headerRow: string[] = [];
    let rows = 0;
    let totalLines = 0;

    const headRows: string[][] = [];
    const tailBuffer: string[][] = [];
    const TAIL_LIMIT = 5;
    const HEAD_LIMIT = 10;
    const SAMPLE_LIMIT = 1000;

    let colNumericHits: number[] = [];
    let colSampleCounts: number[] = [];
    let colAllInts: boolean[] = [];
    let lastProgressReport = 0;

    const processLine = (rawLine: string) => {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (!line) return;
      totalLines++;

      if (isHeader) {
        isHeader = false;
        const cleanHeader = line.charCodeAt(0) === 0xfeff ? line.slice(1) : line;
        headerRow = parseCsvLine(cleanHeader).map((c) => c.trim());
        colNumericHits = new Array(headerRow.length).fill(0);
        colSampleCounts = new Array(headerRow.length).fill(0);
        colAllInts = new Array(headerRow.length).fill(true);
        return;
      }

      rows++;
      if (rows > MAX_UPLOAD_ROWS) {
        stream.destroy(
          new Error(`Dataset exceeds the 10,000,000 row limit (stopped at ${rows.toLocaleString()} rows).`)
        );
        return;
      }

      if (rows <= SAMPLE_LIMIT) {
        const parsed = parseCsvLine(line);
        if (headRows.length < HEAD_LIMIT) {
          headRows.push(parsed);
        }
        for (let c = 0; c < headerRow.length; c++) {
          const cell = parsed[c] ?? '';
          if (cell.trim().length > 0) {
            colSampleCounts[c]++;
            const check = isNumericValue(cell);
            if (check.ok) {
              colNumericHits[c]++;
              if (!check.isInt) colAllInts[c] = false;
            }
          }
        }
      }

      // Keep rolling tail buffer of raw lines; parse only last 5 at the end
      if (rows > HEAD_LIMIT) {
        if (tailBuffer.length >= TAIL_LIMIT) {
          tailBuffer.shift();
        }
        tailBuffer.push([line]);
      }
    };

    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      bytesRead += buf.length;
      const text = leftover + decoder.write(buf);
      let start = 0;
      let nlIdx = text.indexOf('\n', start);
      while (nlIdx !== -1) {
        processLine(text.slice(start, nlIdx));
        start = nlIdx + 1;
        nlIdx = text.indexOf('\n', start);
      }
      leftover = text.slice(start);

      const now = Date.now();
      if (onProgress && now - lastProgressReport > 150) {
        lastProgressReport = now;
        onProgress(bytesRead, totalBytes, rows);
      }
    });

    stream.on('end', () => {
      const trailing = leftover + decoder.end();
      if (trailing.length > 0) {
        processLine(trailing);
      }

      if (headerRow.length === 0 || rows === 0) {
        reject(new Error('CSV file must include a header row and at least one data row.'));
        return;
      }

      const numericColumns: string[] = [];
      const integerColumns: Record<string, boolean> = {};
      for (let c = 0; c < headerRow.length; c++) {
        const samples = colSampleCounts[c];
        if (samples > 0 && colNumericHits[c] / samples >= 0.8) {
          numericColumns.push(headerRow[c]);
          integerColumns[headerRow[c]] = colAllInts[c];
        }
      }

      if (numericColumns.length === 0) {
        reject(new Error('No numeric columns were detected in this CSV file for sorting and searching.'));
        return;
      }

      const nonIdNumeric = numericColumns.find(
        (col) => !/(?:^|[_-\s])id$|^index$|^unnamed:? ?0$/i.test(col.trim())
      );
      const suggestedTargetColumn = nonIdNumeric ?? numericColumns[0];

      const tailRows = tailBuffer.map((entry) => parseCsvLine(entry[0]));

      if (onProgress) {
        onProgress(totalBytes, totalBytes, rows);
      }

      resolve({
        rows,
        totalLines,
        columns: headerRow.length,
        columnNames: headerRow,
        numericColumns,
        integerColumns,
        suggestedTargetColumn,
        headerRow,
        headRows,
        tailRows,
        totalSizeBytes: totalBytes,
      });
    });

    stream.on('error', (err) => {
      reject(err);
    });
  });
}

export async function loadColumnTypedArrays(
  filePath: string,
  colIdx: number,
  expectedRows: number,
  onProgress?: (rowsLoaded: number, totalRows: number) => void
): Promise<{
  values: Float64Array;
  offsets: Float64Array;
  count: number;
  skippedRows: number;
  isInteger: boolean;
}> {
  const values = new Float64Array(expectedRows);
  const offsets = new Float64Array(expectedRows);
  let count = 0;
  let skippedRows = 0;
  let isInteger = true;
  let isHeader = true;
  let lineStartByteOffset = 0;
  let lastReport = 0;

  return new Promise((resolve, reject) => {
    const stream = fs.createReadStream(filePath, { highWaterMark: 1024 * 1024 });
    let leftoverBytes: Buffer = Buffer.alloc(0);

    const handleLineBuffer = (lineBuf: Buffer, offset: number) => {
      const len = lineBuf.length;
      const trimmedEnd = len > 0 && lineBuf[len - 1] === 0x0d ? len - 1 : len;
      if (trimmedEnd === 0) return;

      const line = lineBuf.subarray(0, trimmedEnd).toString('utf8');
      if (isHeader) {
        isHeader = false;
        return;
      }

      let cellRaw: string | undefined;
      if (!line.includes('"')) {
        // Fast path: scan commas without allocating array of all columns
        let currentCol = 0;
        let start = 0;
        for (let i = 0; i <= line.length; i++) {
          if (i === line.length || line[i] === ',') {
            if (currentCol === colIdx) {
              cellRaw = line.slice(start, i);
              break;
            }
            currentCol++;
            start = i + 1;
          }
        }
      } else {
        const parts = parseCsvLine(line);
        cellRaw = parts[colIdx];
      }

      if (cellRaw === undefined) {
        skippedRows++;
        return;
      }

      const trimmed = cellRaw.trim();
      if (!trimmed) {
        skippedRows++;
        return;
      }
      const num = Number(trimmed.includes('$') || trimmed.includes(',') ? trimmed.replace(/[$,\s]/g, '') : trimmed);
      if (!Number.isFinite(num)) {
        skippedRows++;
        return;
      }

      if (count >= values.length) {
        skippedRows++;
        return;
      }

      values[count] = num;
      offsets[count] = offset;
      if (isInteger && !Number.isInteger(num)) {
        isInteger = false;
      }
      count++;
    };

    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      const combined = leftoverBytes.length > 0 ? Buffer.concat([leftoverBytes, buf]) : buf;
      let start = 0;
      let nlIdx = combined.indexOf(0x0a, start);
      while (nlIdx !== -1) {
        const lineBuf = combined.subarray(start, nlIdx);
        handleLineBuffer(lineBuf, lineStartByteOffset);
        lineStartByteOffset += nlIdx - start + 1;
        start = nlIdx + 1;
        nlIdx = combined.indexOf(0x0a, start);
      }
      leftoverBytes = combined.subarray(start);

      const now = Date.now();
      if (onProgress && now - lastReport > 150) {
        lastReport = now;
        onProgress(count, expectedRows);
      }
    });

    stream.on('end', () => {
      if (leftoverBytes.length > 0) {
        handleLineBuffer(leftoverBytes, lineStartByteOffset);
      }
      if (onProgress) {
        onProgress(count, expectedRows);
      }
      if (count === 0) {
        reject(new Error('No valid numeric rows found in the selected column.'));
        return;
      }
      resolve({
        values: count === values.length ? values : values.subarray(0, count),
        offsets: count === offsets.length ? offsets : offsets.subarray(0, count),
        count,
        skippedRows,
        isInteger,
      });
    });

    stream.on('error', (err) => reject(err));
  });
}

export async function readCsvLineAtOffset(filePath: string, offset: number): Promise<string> {
  const fh = await fs.promises.open(filePath, 'r');
  try {
    const chunkSize = 4096;
    const chunks: Buffer[] = [];
    let pos = offset;
    while (true) {
      const buf = Buffer.allocUnsafe(chunkSize);
      const { bytesRead } = await fh.read(buf, 0, chunkSize, pos);
      if (bytesRead === 0) break;
      const slice = buf.subarray(0, bytesRead);
      const nlIdx = slice.indexOf(0x0a);
      if (nlIdx !== -1) {
        chunks.push(slice.subarray(0, nlIdx));
        break;
      }
      chunks.push(slice);
      pos += bytesRead;
      if (chunks.length > 16) break; // guard against absurdly long line > 64KB
    }
    const line = Buffer.concat(chunks).toString('utf8');
    return line.endsWith('\r') ? line.slice(0, -1) : line;
  } finally {
    await fh.close();
  }
}
