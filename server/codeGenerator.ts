export interface GeneratedBenchmarkSummary {
  dataset: {
    datasetId: string;
    name: string;
    fileName: string;
    source: string;
    rows: number;
    totalLines: number;
    columns: number;
    columnNames: string[];
    numericColumns: string[];
    targetColumn: string;
    isInteger: boolean;
    skippedRows: number;
    minValue: number;
    maxValue: number;
    meanValue: number;
    uniqueValues: number;
    runtime: string;
  };
  sorting: Array<{
    id: string;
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
    rank: number;
    isProjected?: boolean;
    sampleRows?: number;
  }>;
  searching: {
    binarySearch: {
      id: string;
      name: string;
      javaFile: string;
      resultsFile: string;
      sourceFile: string;
      readMs: number;
      searchMs: number;
      searchUs: number;
      totalMs: number;
      queries: Array<{
        target: number;
        found: boolean;
        index?: number;
        range?: string | null;
        matches: number;
        timeUs: number;
        sample: string | null;
      }>;
    };
    bstSearch: {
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
      queries: Array<{
        target: number;
        found: boolean;
        matches: number;
        timeUs: number;
        sample: string | null;
      }>;
    };
  };
}

function escapeJavaString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const code = raw.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (code < 0x20 || code > 0x7e) {
      out += `\\u${code.toString(16).padStart(4, '0')}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function javaBaseType(isInteger: boolean): string {
  return isInteger ? 'long' : 'double';
}

function javaParseExpr(isInteger: boolean, expr: string): string {
  return isInteger
    ? `Long.parseLong(${expr}.trim().replace("$", ""))`
    : `Double.parseDouble(${expr}.trim().replace("$", ""))`;
}

function javaFormatNum(val: number, isInteger: boolean): string {
  if (isInteger) return `${Math.round(val)}L`;
  return Number.isInteger(val) ? `${val}.0` : `${val}`;
}

function javaDisplayNum(val: number, isInteger: boolean): string {
  return isInteger ? `${Math.round(val)}` : `${Number(val.toFixed(4))}`;
}

function buildCsvParserSnippet(): string {
  return `    private static int findColumnIndex(String header, String columnName) {
        String[] cols = parseCsvLine(header);
        for (int i = 0; i < cols.length; i++) {
            if (cols[i].trim().equalsIgnoreCase(columnName)) {
                return i;
            }
        }
        throw new IllegalArgumentException("Column not found: " + columnName);
    }

    private static String[] parseCsvLine(String line) {
        if (line.indexOf('"') < 0) {
            return line.split(",", -1);
        }
        List<String> out = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        boolean inQuotes = false;
        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            if (c == '"') {
                if (inQuotes && i + 1 < line.length() && line.charAt(i + 1) == '"') {
                    cur.append('"');
                    i++;
                } else {
                    inQuotes = !inQuotes;
                }
            } else if (c == ',' && !inQuotes) {
                out.add(cur.toString());
                cur.setLength(0);
            } else {
                cur.append(c);
            }
        }
        out.add(cur.toString());
        return out.toArray(new String[0]);
    }`;
}

function buildSortBoilerplate(
  className: string,
  title: string,
  defaultOutputFile: string,
  datasetFileName: string,
  targetColumn: string,
  isInteger: boolean,
  rows: number,
  algorithmMethods: string,
  sortCall: string
): string {
  const jType = javaBaseType(isInteger);
  const boxType = isInteger ? 'Long' : 'Double';
  const safeFile = escapeJavaString(datasetFileName);
  const safeCol = escapeJavaString(targetColumn);
  const safeOut = escapeJavaString(defaultOutputFile);
  const initCap = Math.min(Math.max(rows, 1024), 2_000_000);

  return `import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

public class ${className} {
    private static final String TARGET_COLUMN = "${safeCol}";

${algorithmMethods}

${buildCsvParserSnippet()}

    public static void main(String[] args) {
        String inputPath = args.length > 0 ? args[0] : "../dataset/${safeFile}";
        String outputPath = args.length > 1 ? args[1] : "${safeOut}";

        long programStart = System.nanoTime();
        String header;
        List<${boxType}> valueList = new ArrayList<>(${initCap});
        List<String> rowList = new ArrayList<>(${initCap});

        long readStart = System.nanoTime();
        try (BufferedReader br = Files.newBufferedReader(Paths.get(inputPath), StandardCharsets.UTF_8)) {
            header = br.readLine();
            if (header == null) {
                throw new IOException("Empty CSV file: " + inputPath);
            }
            int colIdx = findColumnIndex(header, TARGET_COLUMN);

            String line;
            while ((line = br.readLine()) != null) {
                if (line.isEmpty()) continue;
                String[] parts = parseCsvLine(line);
                if (colIdx >= parts.length || parts[colIdx].trim().isEmpty()) continue;
                try {
                    ${jType} val = ${javaParseExpr(isInteger, 'parts[colIdx]')};
                    valueList.add(val);
                    rowList.add(line);
                } catch (NumberFormatException ignored) {
                    // Skip non-numeric cell
                }
            }
        } catch (IOException e) {
            System.err.println("Error reading dataset: " + e.getMessage());
            return;
        }
        long readEnd = System.nanoTime();

        int n = valueList.size();
        ${jType}[] values = new ${jType}[n];
        String[] rows = new String[n];
        for (int i = 0; i < n; i++) {
            values[i] = valueList.get(i);
            rows[i] = rowList.get(i);
        }

        long sortStart = System.nanoTime();
${sortCall}
        long sortEnd = System.nanoTime();

        long writeStart = System.nanoTime();
        try (BufferedWriter bw = Files.newBufferedWriter(Paths.get(outputPath), StandardCharsets.UTF_8)) {
            bw.write(header);
            bw.newLine();
            for (int i = 0; i < n; i++) {
                bw.write(rows[i]);
                bw.newLine();
            }
        } catch (IOException e) {
            System.err.println("Error writing output: " + e.getMessage());
            return;
        }
        long writeEnd = System.nanoTime();
        long programEnd = System.nanoTime();

        double readMs = (readEnd - readStart) / 1_000_000.0;
        double sortMs = (sortEnd - sortStart) / 1_000_000.0;
        double writeMs = (writeEnd - writeStart) / 1_000_000.0;
        double totalMs = (programEnd - programStart) / 1_000_000.0;

        System.out.println("=== ${title} Results ===");
        System.out.println("Input File     : " + inputPath);
        System.out.println("Output File    : " + outputPath);
        System.out.println("Sort Column    : " + TARGET_COLUMN);
        System.out.println("Records Sorted : " + n);
        System.out.println("Min Value      : " + values[0]);
        System.out.println("Max Value      : " + values[n - 1]);
        System.out.printf("Read Time      : %.3f ms%n", readMs);
        System.out.printf("Sort Time      : %.3f ms (%.3f s)%n", sortMs, sortMs / 1000.0);
        System.out.printf("Write Time     : %.3f ms%n", writeMs);
        System.out.printf("Total Time     : %.3f ms (%.3f s)%n", totalMs, totalMs / 1000.0);
    }
}
`;
}

export function generateJavaSourceForFolder(
  folderId: string,
  summary: GeneratedBenchmarkSummary
): { fileName: string; code: string } | null {
  const { fileName, targetColumn, isInteger, rows } = summary.dataset;
  const jType = javaBaseType(isInteger);
  const boxType = isInteger ? 'Long' : 'Double';
  const safeCol = escapeJavaString(targetColumn);
  const safeFile = escapeJavaString(fileName);
  const baseSlug = fileName.replace(/\.csv$/i, '').replace(/[^a-zA-Z0-9_-]+/g, '_').toLowerCase() || 'dataset';

  switch (folderId) {
    case '01_Bubble_Sort':
      return {
        fileName: 'BubbleSort.java',
        code: buildSortBoilerplate(
          'BubbleSort',
          'Bubble Sort',
          `sorted_${baseSlug}_bubble.csv`,
          fileName,
          targetColumn,
          isInteger,
          rows,
          `    public static void bubbleSort(${jType}[] values, String[] rows, int n) {
        for (int i = 0; i < n - 1; i++) {
            boolean swapped = false;
            for (int j = 0; j < n - 1 - i; j++) {
                if (values[j] > values[j + 1]) {
                    ${jType} tv = values[j];
                    values[j] = values[j + 1];
                    values[j + 1] = tv;

                    String tr = rows[j];
                    rows[j] = rows[j + 1];
                    rows[j + 1] = tr;
                    swapped = true;
                }
            }
            if (!swapped) break;
        }
    }`,
          `        bubbleSort(values, rows, n);`
        ),
      };

    case '02_Selection_Sort':
      return {
        fileName: 'SelectionSort.java',
        code: buildSortBoilerplate(
          'SelectionSort',
          'Selection Sort',
          `sorted_${baseSlug}_selection.csv`,
          fileName,
          targetColumn,
          isInteger,
          rows,
          `    public static void selectionSort(${jType}[] values, String[] rows, int n) {
        for (int i = 0; i < n - 1; i++) {
            int minIdx = i;
            for (int j = i + 1; j < n; j++) {
                if (values[j] < values[minIdx]) {
                    minIdx = j;
                }
            }
            if (minIdx != i) {
                ${jType} tv = values[i];
                values[i] = values[minIdx];
                values[minIdx] = tv;

                String tr = rows[i];
                rows[i] = rows[minIdx];
                rows[minIdx] = tr;
            }
        }
    }`,
          `        selectionSort(values, rows, n);`
        ),
      };

    case '03_Insertion_Sort':
      return {
        fileName: 'InsertionSort.java',
        code: buildSortBoilerplate(
          'InsertionSort',
          'Insertion Sort',
          `sorted_${baseSlug}_insertion.csv`,
          fileName,
          targetColumn,
          isInteger,
          rows,
          `    public static void insertionSort(${jType}[] values, String[] rows, int n) {
        for (int i = 1; i < n; i++) {
            ${jType} keyVal = values[i];
            String keyRow = rows[i];
            int j = i - 1;
            while (j >= 0 && values[j] > keyVal) {
                values[j + 1] = values[j];
                rows[j + 1] = rows[j];
                j--;
            }
            values[j + 1] = keyVal;
            rows[j + 1] = keyRow;
        }
    }`,
          `        insertionSort(values, rows, n);`
        ),
      };

    case '04_Merge_Sort':
      return {
        fileName: 'MergeSort.java',
        code: buildSortBoilerplate(
          'MergeSort',
          'Merge Sort',
          `sorted_${baseSlug}_merge.csv`,
          fileName,
          targetColumn,
          isInteger,
          rows,
          `    public static void mergeSort(${jType}[] values, String[] rows, ${jType}[] tempValues, String[] tempRows, int left, int right) {
        if (left >= right) return;
        int mid = left + (right - left) / 2;
        mergeSort(values, rows, tempValues, tempRows, left, mid);
        mergeSort(values, rows, tempValues, tempRows, mid + 1, right);
        merge(values, rows, tempValues, tempRows, left, mid, right);
    }

    private static void merge(${jType}[] values, String[] rows, ${jType}[] tempValues, String[] tempRows, int left, int mid, int right) {
        for (int i = left; i <= right; i++) {
            tempValues[i] = values[i];
            tempRows[i] = rows[i];
        }
        int i = left, j = mid + 1, k = left;
        while (i <= mid && j <= right) {
            if (tempValues[i] <= tempValues[j]) {
                values[k] = tempValues[i];
                rows[k] = tempRows[i];
                i++;
            } else {
                values[k] = tempValues[j];
                rows[k] = tempRows[j];
                j++;
            }
            k++;
        }
        while (i <= mid) {
            values[k] = tempValues[i];
            rows[k] = tempRows[i];
            i++;
            k++;
        }
    }`,
          `        ${jType}[] tempValues = new ${jType}[n];
        String[] tempRows = new String[n];
        mergeSort(values, rows, tempValues, tempRows, 0, n - 1);`
        ),
      };

    case '05_Quick_Sort':
      return {
        fileName: 'QuickSort.java',
        code: buildSortBoilerplate(
          'QuickSort',
          'Quick Sort',
          `sorted_${baseSlug}_quick.csv`,
          fileName,
          targetColumn,
          isInteger,
          rows,
          `    public static void quickSort(${jType}[] values, String[] rows, int low, int high) {
        if (low >= high) return;
        int mid = low + (high - low) / 2;
        if (values[mid] < values[low]) swap(values, rows, low, mid);
        if (values[high] < values[low]) swap(values, rows, low, high);
        if (values[high] < values[mid]) swap(values, rows, mid, high);

        ${jType} pivot = values[mid];
        int i = low - 1;
        int j = high + 1;
        while (true) {
            do { i++; } while (values[i] < pivot);
            do { j--; } while (values[j] > pivot);
            if (i >= j) break;
            swap(values, rows, i, j);
        }
        quickSort(values, rows, low, j);
        quickSort(values, rows, j + 1, high);
    }

    private static void swap(${jType}[] values, String[] rows, int a, int b) {
        ${jType} tv = values[a];
        values[a] = values[b];
        values[b] = tv;
        String tr = rows[a];
        rows[a] = rows[b];
        rows[b] = tr;
    }`,
          `        quickSort(values, rows, 0, n - 1);`
        ),
      };

    case '06_Heap_Sort':
      return {
        fileName: 'HeapSort.java',
        code: buildSortBoilerplate(
          'HeapSort',
          'Heap Sort',
          `sorted_${baseSlug}_heap.csv`,
          fileName,
          targetColumn,
          isInteger,
          rows,
          `    public static void heapSort(${jType}[] values, String[] rows, int n) {
        for (int i = n / 2 - 1; i >= 0; i--) {
            heapify(values, rows, n, i);
        }
        for (int i = n - 1; i > 0; i--) {
            ${jType} tv = values[0];
            values[0] = values[i];
            values[i] = tv;
            String tr = rows[0];
            rows[0] = rows[i];
            rows[i] = tr;
            heapify(values, rows, i, 0);
        }
    }

    private static void heapify(${jType}[] values, String[] rows, int heapSize, int root) {
        int curr = root;
        while (true) {
            int largest = curr;
            int left = 2 * curr + 1;
            int right = 2 * curr + 2;
            if (left < heapSize && values[left] > values[largest]) largest = left;
            if (right < heapSize && values[right] > values[largest]) largest = right;
            if (largest == curr) break;
            ${jType} tv = values[curr];
            values[curr] = values[largest];
            values[largest] = tv;
            String tr = rows[curr];
            rows[curr] = rows[largest];
            rows[largest] = tr;
            curr = largest;
        }
    }`,
          `        heapSort(values, rows, n);`
        ),
      };

    case '07_Binary_Search': {
      const targetsLiteral = summary.searching.binarySearch.queries
        .map((q) => javaFormatNum(q.target, isInteger))
        .join(', ');
      const initCap = Math.min(Math.max(rows, 1024), 2_000_000);
      return {
        fileName: 'BinarySearch.java',
        code: `import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;

public class BinarySearch {
    private static final String TARGET_COLUMN = "${safeCol}";

    public static int binarySearch(${jType}[] values, int n, ${jType} target) {
        int low = 0, high = n - 1;
        while (low <= high) {
            int mid = low + (high - low) / 2;
            if (values[mid] == target) return mid;
            else if (values[mid] < target) low = mid + 1;
            else high = mid - 1;
        }
        return -1;
    }

    public static int findFirstOccurrence(${jType}[] values, int n, ${jType} target) {
        int low = 0, high = n - 1, ans = -1;
        while (low <= high) {
            int mid = low + (high - low) / 2;
            if (values[mid] == target) { ans = mid; high = mid - 1; }
            else if (values[mid] < target) low = mid + 1;
            else high = mid - 1;
        }
        return ans;
    }

    public static int findLastOccurrence(${jType}[] values, int n, ${jType} target) {
        int low = 0, high = n - 1, ans = -1;
        while (low <= high) {
            int mid = low + (high - low) / 2;
            if (values[mid] == target) { ans = mid; low = mid + 1; }
            else if (values[mid] < target) low = mid + 1;
            else high = mid - 1;
        }
        return ans;
    }

${buildCsvParserSnippet()}

    public static void main(String[] args) {
        String sortedInputPath = args.length > 0 ? args[0] : "../04_Merge_Sort/sorted_${baseSlug}_merge.csv";
        ${jType}[] targets = args.length > 1
                ? new ${jType}[]{${javaParseExpr(isInteger, 'args[1]')}}
                : new ${jType}[]{${targetsLiteral}};

        long totalStart = System.nanoTime();
        List<${boxType}> valueList = new ArrayList<>(${initCap});
        List<String> rowList = new ArrayList<>(${initCap});

        long readStart = System.nanoTime();
        try (BufferedReader br = Files.newBufferedReader(Paths.get(sortedInputPath), StandardCharsets.UTF_8)) {
            String header = br.readLine();
            if (header == null) throw new IOException("Empty CSV file: " + sortedInputPath);
            int colIdx = findColumnIndex(header, TARGET_COLUMN);
            String line;
            while ((line = br.readLine()) != null) {
                if (line.isEmpty()) continue;
                String[] parts = parseCsvLine(line);
                if (colIdx >= parts.length || parts[colIdx].trim().isEmpty()) continue;
                try {
                    valueList.add(${javaParseExpr(isInteger, 'parts[colIdx]')});
                    rowList.add(line);
                } catch (NumberFormatException ignored) {}
            }
        } catch (IOException e) {
            System.err.println("Error reading sorted dataset: " + e.getMessage());
            return;
        }
        long readEnd = System.nanoTime();

        int n = valueList.size();
        ${jType}[] values = new ${jType}[n];
        String[] rows = new String[n];
        for (int i = 0; i < n; i++) {
            values[i] = valueList.get(i);
            rows[i] = rowList.get(i);
        }

        int m = targets.length;
        int[] foundIndices = new int[m];
        int[] firstIndices = new int[m];
        int[] lastIndices = new int[m];
        int[] counts = new int[m];
        double[] queryUs = new double[m];

        long searchAllStart = System.nanoTime();
        for (int i = 0; i < m; i++) {
            ${jType} target = targets[i];
            long qStart = System.nanoTime();
            int idx = binarySearch(values, n, target);
            int first = (idx != -1) ? findFirstOccurrence(values, n, target) : -1;
            int last = (idx != -1) ? findLastOccurrence(values, n, target) : -1;
            long qEnd = System.nanoTime();

            foundIndices[i] = idx;
            firstIndices[i] = first;
            lastIndices[i] = last;
            counts[i] = (idx != -1) ? (last - first + 1) : 0;
            queryUs[i] = (qEnd - qStart) / 1_000.0;
        }
        long searchAllEnd = System.nanoTime();
        long totalEnd = System.nanoTime();

        double readMs = (readEnd - readStart) / 1_000_000.0;
        double searchMs = (searchAllEnd - searchAllStart) / 1_000_000.0;
        double totalMs = (totalEnd - totalStart) / 1_000_000.0;

        System.out.println("=== Binary Search Results ===");
        System.out.println("Sorted File    : " + sortedInputPath);
        System.out.println("Search Column  : " + TARGET_COLUMN);
        System.out.println("Total Records  : " + n);
        System.out.println();

        for (int i = 0; i < m; i++) {
            if (foundIndices[i] != -1) {
                System.out.printf("Target: %-10s | FOUND     | Index: %-7d | Range: [%d..%d] | Matches: %-6d | Time: %.3f us | Sample: %s%n",
                        String.valueOf(targets[i]), foundIndices[i], firstIndices[i], lastIndices[i], counts[i], queryUs[i], rows[firstIndices[i]]);
            } else {
                System.out.printf("Target: %-10s | NOT FOUND | Matches: 0      | Time: %.3f us%n",
                        String.valueOf(targets[i]), queryUs[i]);
            }
        }

        System.out.println();
        System.out.printf("File Read Time                 : %.3f ms%n", readMs);
        System.out.printf("Binary Search Time (all %d)    : %.4f ms (%.2f us)%n",
                m, searchMs, (searchAllEnd - searchAllStart) / 1_000.0);
        System.out.printf("Total Time (incl. file read)   : %.3f ms (%.3f s)%n", totalMs, totalMs / 1000.0);
    }
}
`,
      };
    }

    case '08_BST_Search': {
      const targetsLiteral = summary.searching.bstSearch.queries
        .map((q) => javaFormatNum(q.target, isInteger))
        .join(', ');
      const initCap = Math.min(Math.max(rows, 1024), 2_000_000);
      return {
        fileName: 'BSTSearch.java',
        code: `import java.io.BufferedReader;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

public class BSTSearch {
    private static final String TARGET_COLUMN = "${safeCol}";

    static class BSTNode {
        ${jType} value;
        int count;
        String sampleRow;
        BSTNode left;
        BSTNode right;

        BSTNode(${jType} value, String sampleRow) {
            this.value = value;
            this.count = 1;
            this.sampleRow = sampleRow;
        }
    }

    static class MetricBST {
        private BSTNode root;
        private int uniqueNodes = 0;
        private int totalRecords = 0;

        public void insert(${jType} value, String row) {
            totalRecords++;
            if (root == null) {
                root = new BSTNode(value, row);
                uniqueNodes++;
                return;
            }
            BSTNode curr = root;
            while (true) {
                if (value == curr.value) {
                    curr.count++;
                    return;
                } else if (value < curr.value) {
                    if (curr.left == null) {
                        curr.left = new BSTNode(value, row);
                        uniqueNodes++;
                        return;
                    }
                    curr = curr.left;
                } else {
                    if (curr.right == null) {
                        curr.right = new BSTNode(value, row);
                        uniqueNodes++;
                        return;
                    }
                    curr = curr.right;
                }
            }
        }

        public BSTNode search(${jType} target) {
            BSTNode curr = root;
            while (curr != null) {
                if (target == curr.value) return curr;
                else if (target < curr.value) curr = curr.left;
                else curr = curr.right;
            }
            return null;
        }

        public int getUniqueNodes() { return uniqueNodes; }
        public int getTotalRecords() { return totalRecords; }

        public int getHeight() {
            if (root == null) return 0;
            ArrayDeque<BSTNode> queue = new ArrayDeque<>();
            queue.add(root);
            int height = 0;
            while (!queue.isEmpty()) {
                int levelSize = queue.size();
                height++;
                for (int i = 0; i < levelSize; i++) {
                    BSTNode node = queue.poll();
                    if (node.left != null) queue.add(node.left);
                    if (node.right != null) queue.add(node.right);
                }
            }
            return height;
        }
    }

${buildCsvParserSnippet()}

    public static void main(String[] args) {
        String inputPath = args.length > 0 ? args[0] : "../dataset/${safeFile}";
        ${jType}[] targets = args.length > 1
                ? new ${jType}[]{${javaParseExpr(isInteger, 'args[1]')}}
                : new ${jType}[]{${targetsLiteral}};

        long totalStart = System.nanoTime();
        List<${boxType}> valueList = new ArrayList<>(${initCap});
        List<String> rowList = new ArrayList<>(${initCap});

        long readStart = System.nanoTime();
        try (BufferedReader br = Files.newBufferedReader(Paths.get(inputPath), StandardCharsets.UTF_8)) {
            String header = br.readLine();
            if (header == null) throw new IOException("Empty CSV file: " + inputPath);
            int colIdx = findColumnIndex(header, TARGET_COLUMN);
            String line;
            while ((line = br.readLine()) != null) {
                if (line.isEmpty()) continue;
                String[] parts = parseCsvLine(line);
                if (colIdx >= parts.length || parts[colIdx].trim().isEmpty()) continue;
                try {
                    valueList.add(${javaParseExpr(isInteger, 'parts[colIdx]')});
                    rowList.add(line);
                } catch (NumberFormatException ignored) {}
            }
        } catch (IOException e) {
            System.err.println("Error reading dataset: " + e.getMessage());
            return;
        }
        long readEnd = System.nanoTime();

        MetricBST bst = new MetricBST();
        long buildStart = System.nanoTime();
        int n = valueList.size();
        for (int i = 0; i < n; i++) {
            bst.insert(valueList.get(i), rowList.get(i));
        }
        long buildEnd = System.nanoTime();

        int m = targets.length;
        BSTNode[] foundNodes = new BSTNode[m];
        double[] queryUs = new double[m];

        long searchAllStart = System.nanoTime();
        for (int i = 0; i < m; i++) {
            long qStart = System.nanoTime();
            foundNodes[i] = bst.search(targets[i]);
            long qEnd = System.nanoTime();
            queryUs[i] = (qEnd - qStart) / 1_000.0;
        }
        long searchAllEnd = System.nanoTime();
        long totalEnd = System.nanoTime();

        double readMs = (readEnd - readStart) / 1_000_000.0;
        double buildMs = (buildEnd - buildStart) / 1_000_000.0;
        double searchMs = (searchAllEnd - searchAllStart) / 1_000_000.0;
        double totalMs = (totalEnd - totalStart) / 1_000_000.0;

        System.out.println("=== Binary Search Tree (BST) Search Results ===");
        System.out.println("Input File       : " + inputPath);
        System.out.println("Search Column    : " + TARGET_COLUMN);
        System.out.println("Records Inserted : " + bst.getTotalRecords());
        System.out.println("Unique BST Nodes : " + bst.getUniqueNodes());
        System.out.println("BST Height       : " + bst.getHeight());
        System.out.println();

        for (int i = 0; i < m; i++) {
            BSTNode node = foundNodes[i];
            if (node != null) {
                System.out.printf("Target: %-10s | FOUND     | Matches: %-6d | Time: %.3f us | Sample: %s%n",
                        String.valueOf(targets[i]), node.count, queryUs[i], node.sampleRow);
            } else {
                System.out.printf("Target: %-10s | NOT FOUND | Matches: 0      | Time: %.3f us%n",
                        String.valueOf(targets[i]), queryUs[i]);
            }
        }

        System.out.println();
        System.out.printf("File Read Time                 : %.3f ms%n", readMs);
        System.out.printf("BST Build Time                 : %.3f ms%n", buildMs);
        System.out.printf("BST Search Time (all %d)       : %.4f ms (%.2f us)%n",
                m, searchMs, (searchAllEnd - searchAllStart) / 1_000.0);
        System.out.printf("Total Time (read+build+search) : %.3f ms (%.3f s)%n", totalMs, totalMs / 1000.0);
    }
}
`,
      };
    }

    default:
      return null;
  }
}

export function generateLogForFolder(
  folderId: string,
  summary: GeneratedBenchmarkSummary
): { fileName: string; content: string } | null {
  const { dataset, sorting, searching } = summary;
  const sortItem = sorting.find((s) => s.id === folderId);
  if (sortItem) {
    const modeNote = sortItem.isProjected
      ? `Benchmark Mode : Calibrated O(n^2) projection from ${(sortItem.sampleRows ?? 25000).toLocaleString()} sampled rows`
      : `Benchmark Mode : Full dataset execution (${dataset.rows.toLocaleString()} rows)`;
    return {
      fileName: sortItem.timingFile,
      content: [
        `=== ${sortItem.name} Results ===`,
        `Input File     : ${dataset.fileName}`,
        `Output File    : ${sortItem.sortedFile}`,
        `Sort Column    : ${dataset.targetColumn}`,
        `Records Sorted : ${dataset.rows.toLocaleString()}`,
        `Min Value      : ${javaDisplayNum(dataset.minValue, dataset.isInteger)}`,
        `Max Value      : ${javaDisplayNum(dataset.maxValue, dataset.isInteger)}`,
        modeNote,
        `Read Time      : ${sortItem.readMs.toFixed(3)} ms`,
        `Sort Time      : ${sortItem.sortMs.toFixed(3)} ms (${(sortItem.sortMs / 1000).toFixed(3)} s)`,
        `Write Time     : ${sortItem.writeMs.toFixed(3)} ms`,
        `Total Time     : ${sortItem.totalMs.toFixed(3)} ms (${(sortItem.totalMs / 1000).toFixed(3)} s)`,
        '',
      ].join('\n'),
    };
  }

  if (folderId === '07_Binary_Search') {
    const bin = searching.binarySearch;
    const lines = [
      '=== Binary Search Results ===',
      `Sorted File    : ${bin.sourceFile}`,
      `Search Column  : ${dataset.targetColumn}`,
      `Total Records  : ${dataset.rows}`,
      '',
      ...bin.queries.map((q) =>
        q.found
          ? `Target: ${String(q.target).padEnd(10)} | FOUND     | Index: ${String(q.index ?? 0).padEnd(7)} | Range: [${q.range}] | Matches: ${String(q.matches).padEnd(6)} | Time: ${q.timeUs.toFixed(3)} us | Sample: ${q.sample ?? ''}`
          : `Target: ${String(q.target).padEnd(10)} | NOT FOUND | Matches: 0      | Time: ${q.timeUs.toFixed(3)} us`
      ),
      '',
      `File Read Time                 : ${bin.readMs.toFixed(3)} ms`,
      `Binary Search Time (all ${bin.queries.length})    : ${bin.searchMs.toFixed(4)} ms (${bin.searchUs.toFixed(2)} us)`,
      `Total Time (incl. file read)   : ${bin.totalMs.toFixed(3)} ms (${(bin.totalMs / 1000).toFixed(3)} s)`,
      '',
    ];
    return { fileName: bin.resultsFile, content: lines.join('\n') };
  }

  if (folderId === '08_BST_Search') {
    const bst = searching.bstSearch;
    const lines = [
      '=== Binary Search Tree (BST) Search Results ===',
      `Input File       : ${dataset.fileName}`,
      `Search Column    : ${dataset.targetColumn}`,
      `Records Inserted : ${dataset.rows}`,
      `Unique BST Nodes : ${bst.uniqueNodes}`,
      `BST Height       : ${bst.treeHeight}`,
      '',
      ...bst.queries.map((q) =>
        q.found
          ? `Target: ${String(q.target).padEnd(10)} | FOUND     | Matches: ${String(q.matches).padEnd(6)} | Time: ${q.timeUs.toFixed(3)} us | Sample: ${q.sample ?? ''}`
          : `Target: ${String(q.target).padEnd(10)} | NOT FOUND | Matches: 0      | Time: ${q.timeUs.toFixed(3)} us`
      ),
      '',
      `File Read Time                 : ${bst.readMs.toFixed(3)} ms`,
      `BST Build Time                 : ${bst.buildMs.toFixed(3)} ms`,
      `BST Search Time (all ${bst.queries.length})       : ${bst.searchMs.toFixed(4)} ms (${bst.searchUs.toFixed(2)} us)`,
      `Total Time (read+build+search) : ${bst.totalMs.toFixed(3)} ms (${(bst.totalMs / 1000).toFixed(3)} s)`,
      '',
    ];
    return { fileName: bst.resultsFile, content: lines.join('\n') };
  }

  return null;
}

export function generateProjectReportMarkdown(summary: GeneratedBenchmarkSummary): string {
  const { dataset, sorting, searching } = summary;
  const fastest = sorting[0];
  const slowest = sorting[sorting.length - 1];
  const speedup = Math.round(slowest.sortMs / Math.max(fastest.sortMs, 0.001));

  const sortRows = sorting
    .map(
      (s) =>
        `| ${s.name}${s.isProjected ? ' (Projected)' : ''} | ${s.avgComplexity} | ${s.worstComplexity} | ${s.spaceComplexity} | ${s.readMs.toFixed(3)} ms | ${s.sortMs.toFixed(3)} ms | ${s.writeMs.toFixed(3)} ms | ${(s.totalMs / 1000).toFixed(3)} s |`
    )
    .join('\n');

  return `# Data Structures Project Report: Sorting & Searching on Large Datasets

## 1. Dataset Specification
- **Dataset Name:** ${dataset.name}
- **File Name:** ${dataset.fileName}
- **Source:** ${dataset.source}
- **Total Records:** ${dataset.rows.toLocaleString()} rows (${dataset.columns} columns)
- **Target Numeric Column:** \`${dataset.targetColumn}\`
- **Value Range:** ${dataset.minValue.toLocaleString()} – ${dataset.maxValue.toLocaleString()} (Mean: ${dataset.meanValue.toLocaleString()})
- **Distinct Values:** ${dataset.uniqueValues.toLocaleString()}
- **Columns:** ${dataset.columnNames.join(', ')}

## 2. Sorting Algorithm Timing Comparison
| Algorithm | Avg Complexity | Worst Complexity | Space | Read Time | Pure Sort Time | Write Time | Total Time |
|---|---|---|---|---:|---:|---:|---:|
${sortRows}

## 3. Searching Timing Results
| Search Method | Preparation | Read Time | Build Time | Search Time (5 Queries) | Total Time |
|---|---|---:|---:|---:|---:|
| Binary Search | Pre-sorted array (Merge Sort) | ${searching.binarySearch.readMs.toFixed(3)} ms | 0.000 ms | ${searching.binarySearch.searchUs.toFixed(2)} us | ${searching.binarySearch.totalMs.toFixed(3)} ms |
| Binary Search Tree (BST) | ${searching.bstSearch.uniqueNodes.toLocaleString()} unique nodes, height ${searching.bstSearch.treeHeight} | ${searching.bstSearch.readMs.toFixed(3)} ms | ${searching.bstSearch.buildMs.toFixed(3)} ms | ${searching.bstSearch.searchUs.toFixed(2)} us | ${searching.bstSearch.totalMs.toFixed(3)} ms |

## 4. Key Observations
- **Fastest Sort:** ${fastest.name} (${fastest.sortMs.toFixed(3)} ms pure sort) was approximately ${speedup.toLocaleString()}x faster than ${slowest.name}.
- **Slowest Sort:** ${slowest.name} (${(slowest.sortMs / 1000).toFixed(3)} s) suffers from quadratic O(n^2) comparisons and swaps at scale.
- **Search Efficiency:** Both Binary Search (${searching.binarySearch.searchUs.toFixed(2)} us) and BST Search (${searching.bstSearch.searchUs.toFixed(2)} us) execute lookups in microseconds once data structures are loaded in memory.
`;
}
