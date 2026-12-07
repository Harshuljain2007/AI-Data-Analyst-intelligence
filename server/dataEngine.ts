import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import type {
  AggregationOp,
  ChartConfig,
  ChartDataResponse,
  CleaningOperation,
  ColumnProfile,
  ColumnType,
  CorrelationMatrix,
  DataQualityBreakdown,
  DataRow,
  DatasetProfile,
  GeneratedReport,
  OutlierRecord,
  ReproducibilityStep,
} from '../src/types/analytics.ts';

function isMissing(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'number' && Number.isNaN(val)) return true;
  if (typeof val === 'string') {
    const t = val.trim();
    return t === '' || t.toLowerCase() === 'null' || t.toLowerCase() === 'na' || t.toLowerCase() === 'n/a' || t.toLowerCase() === 'nan';
  }
  return false;
}

function parseNumeric(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val === 'string') {
    const cleaned = val.trim().replace(/[$,%\s]/g, '').replace(/,/g, '');
    if (cleaned === '') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isLikelyDate(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const s = val.trim();
  if (s.length < 6 || s.length > 32) return false;
  if (/^\d{4}-\d{2}(-\d{2})?/.test(s) || /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(s)) {
    const parsed = Date.parse(s);
    return !Number.isNaN(parsed);
  }
  return false;
}

function isLikelyBoolean(val: unknown): boolean {
  if (typeof val === 'boolean') return true;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    return s === 'true' || s === 'false' || s === 'yes' || s === 'no';
  }
  return false;
}

export function normalizeRawRows(rawRows: Record<string, unknown>[]): {
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
} {
  if (!rawRows.length) {
    return { columns: [], rows: [] };
  }

  const colNames = Array.from(
    new Set(
      rawRows.slice(0, 50).flatMap((r) => Object.keys(r)).map((k) => k.trim()).filter(Boolean)
    )
  );

  // Infer column types from non-missing values
  const columns: Array<{ name: string; type: ColumnType }> = colNames.map((name) => {
    const sample: unknown[] = [];
    for (let i = 0; i < rawRows.length && sample.length < 300; i++) {
      const v = rawRows[i][name];
      if (!isMissing(v)) sample.push(v);
    }
    if (sample.length === 0) return { name, type: 'categorical' };

    const boolCount = sample.filter(isLikelyBoolean).length;
    if (boolCount / sample.length >= 0.9) return { name, type: 'boolean' };

    const numCount = sample.filter((v) => parseNumeric(v) !== null).length;
    if (numCount / sample.length >= 0.85) return { name, type: 'numeric' };

    const dateCount = sample.filter(isLikelyDate).length;
    if (dateCount / sample.length >= 0.8) return { name, type: 'date' };

    return { name, type: 'categorical' };
  });

  const typeMap = new Map(columns.map((c) => [c.name, c.type]));

  const rows: DataRow[] = rawRows.map((raw) => {
    const out: DataRow = {};
    for (const col of columns) {
      const v = raw[col.name];
      if (isMissing(v)) {
        out[col.name] = null;
        continue;
      }
      const cType = typeMap.get(col.name);
      if (cType === 'numeric') {
        const n = parseNumeric(v);
        out[col.name] = n !== null ? Number(n.toFixed(6)) : String(v).trim();
      } else if (cType === 'boolean') {
        if (typeof v === 'boolean') {
          out[col.name] = v;
        } else {
          const s = String(v).trim().toLowerCase();
          out[col.name] = s === 'true' || s === 'yes';
        }
      } else {
        out[col.name] = String(v).trim();
      }
    }
    return out;
  });

  return { columns, rows };
}

function extractExcelCellValue(val: ExcelJS.CellValue): unknown {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('result' in val && val.result !== undefined) return val.result;
    if ('text' in val && typeof val.text === 'string') return val.text;
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text).join('');
    }
    return String(val);
  }
  return val;
}

export async function parseUploadedFile(buffer: Buffer, originalName: string): Promise<{
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
}> {
  const lower = originalName.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    const text = buffer.toString('utf-8');
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });
    if (!parsed.data || parsed.data.length === 0) {
      throw new Error('The CSV file does not contain any parseable data rows.');
    }
    return normalizeRawRows(parsed.data.slice(0, 25000));
  }

  if (lower.endsWith('.xlsx')) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as Parameters<ExcelJS.Xlsx['load']>[0]);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
      throw new Error('The Excel workbook contains no sheets.');
    }
    const headers: string[] = [];
    const headerRow = sheet.getRow(1);
    headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      headers[colNumber] = String(extractExcelCellValue(cell.value) ?? `Column_${colNumber}`).trim();
    });

    const jsonRows: Record<string, unknown>[] = [];
    sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber === 1 || jsonRows.length >= 25000) return;
      const obj: Record<string, unknown> = {};
      let hasValue = false;
      headers.forEach((h, colIdx) => {
        if (!h) return;
        const val = extractExcelCellValue(row.getCell(colIdx).value);
        if (val !== null && val !== undefined && String(val).trim() !== '') hasValue = true;
        obj[h] = val;
      });
      if (hasValue) jsonRows.push(obj);
    });

    if (!jsonRows.length) {
      throw new Error('The first worksheet in the Excel file is empty.');
    }
    return normalizeRawRows(jsonRows);
  }

  throw new Error('Unsupported file format. Upload a .csv, .tsv, or .xlsx file.');
}

export async function buildExcelWorkbookBuffer(params: {
  datasetName: string;
  rows: DataRow[];
  profile: DatasetProfile;
  report?: GeneratedReport | null;
  reproducibilityLog: ReproducibilityStep[];
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Meridian AI Data Analyst';
  wb.created = new Date();

  const addSheetFromObjects = (sheetName: string, records: Array<Record<string, unknown>>) => {
    const ws = wb.addWorksheet(sheetName.slice(0, 31));
    if (!records.length) return;
    const keys = Object.keys(records[0]);
    ws.columns = keys.map((k) => ({ header: k, key: k, width: Math.min(36, Math.max(14, k.length + 4)) }));
    ws.getRow(1).font = { bold: true };
    for (const rec of records) {
      ws.addRow(rec);
    }
  };

  if (params.report) {
    addSheetFromObjects('Executive Summary', [
      { Section: 'Title', Content: params.report.title },
      { Section: 'Dataset', Content: params.datasetName },
      { Section: 'Generated', Content: params.report.generatedAt },
      { Section: 'Quality Score', Content: `${params.profile.quality.overallScore}/100` },
      { Section: 'Executive Summary', Content: params.report.executiveSummary },
      { Section: 'Data Quality', Content: params.report.dataQualityAssessment },
      ...params.report.keyFindings.map((f, i) => ({
        Section: `Key Finding ${i + 1}: ${f.heading}`,
        Content: `[${f.metric}] ${f.detail}`,
      })),
      ...params.report.strategicRecommendations.map((r, i) => ({
        Section: `Recommendation ${i + 1} (${r.priority})`,
        Content: `${r.action} — ${r.rationale}`,
      })),
    ]);
  }

  addSheetFromObjects(
    'Statistical Profile',
    params.profile.columns.map((c) => ({
      Column: c.name,
      Type: c.type,
      Valid_Count: c.count,
      Missing_Count: c.missingCount,
      Missing_Pct: c.missingPct,
      Unique_Values: c.uniqueCount,
      Mean: c.mean ?? '',
      Median: c.median ?? '',
      Mode: c.mode ?? '',
      Std_Dev: c.stdDev ?? '',
      Variance: c.variance ?? '',
      Min: c.min ?? '',
      Q1: c.q1 ?? '',
      Q3: c.q3 ?? '',
      Max: c.max ?? '',
      Outliers_IQR: c.outlierCount ?? '',
    }))
  );

  if (params.profile.correlations.strongestPairs.length > 0) {
    addSheetFromObjects(
      'Correlations',
      params.profile.correlations.strongestPairs.map((p) => ({
        Column_A: p.colA,
        Column_B: p.colB,
        Pearson_R: p.r,
        Strength: p.strength,
      }))
    );
  }

  addSheetFromObjects('Dataset', params.rows.slice(0, 10000));

  if (params.reproducibilityLog.length > 0) {
    addSheetFromObjects(
      'Reproducibility Log',
      params.reproducibilityLog.map((s) => ({
        Timestamp: s.timestamp,
        Category: s.category,
        Action: s.action,
        Result: s.resultSummary,
      }))
    );
  }

  const arrBuf = await wb.xlsx.writeBuffer();
  return Buffer.from(arrBuf);
}

function round(n: number, digits = 4): number {
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

function quantile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function pearsonCorrelation(xs: number[], ys: number[]): number {
  const n = xs.length;
  if (n < 3) return 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const denom = Math.sqrt(denX * denY);
  if (denom === 0) return 0;
  return round(num / denom, 4);
}

export function countDuplicateRows(rows: DataRow[]): number {
  const seen = new Set<string>();
  let dupes = 0;
  for (const row of rows) {
    const sig = JSON.stringify(row);
    if (seen.has(sig)) dupes++;
    else seen.add(sig);
  }
  return dupes;
}

export function profileDataset(
  datasetId: string,
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[]
): DatasetProfile {
  const rowCount = rows.length;
  const columnCount = columns.length;
  let totalMissingCells = 0;
  let inconsistentCells = 0;
  const allOutliers: OutlierRecord[] = [];

  const columnProfiles: ColumnProfile[] = columns.map((col) => {
    let missingCount = 0;
    const nonNullValues: Array<string | number | boolean> = [];
    const freqMap = new Map<string, number>();

    for (let i = 0; i < rowCount; i++) {
      const val = rows[i][col.name];
      if (val === null || val === undefined || val === '') {
        missingCount++;
      } else {
        nonNullValues.push(val);
        const key = String(val);
        freqMap.set(key, (freqMap.get(key) || 0) + 1);
      }
    }

    totalMissingCells += missingCount;
    const count = nonNullValues.length;
    const missingPct = rowCount > 0 ? round((missingCount / rowCount) * 100, 2) : 0;
    const uniqueCount = freqMap.size;
    const sampleValues = nonNullValues.slice(0, 5);

    const sortedFreq = Array.from(freqMap.entries()).sort((a, b) => b[1] - a[1]);
    const modeVal = sortedFreq.length > 0 ? sortedFreq[0][0] : null;

    if (col.type === 'numeric') {
      const nums: number[] = [];
      const rowNumPairs: Array<{ rowIndex: number; val: number }> = [];
      for (let i = 0; i < rowCount; i++) {
        const raw = rows[i][col.name];
        if (raw === null || raw === undefined || raw === '') continue;
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          nums.push(raw);
          rowNumPairs.push({ rowIndex: i, val: raw });
        } else {
          const parsed = parseNumeric(raw);
          if (parsed !== null) {
            nums.push(parsed);
            rowNumPairs.push({ rowIndex: i, val: parsed });
          } else {
            inconsistentCells++;
          }
        }
      }

      if (nums.length > 0) {
        const sorted = [...nums].sort((a, b) => a - b);
        const sum = nums.reduce((a, b) => a + b, 0);
        const mean = sum / nums.length;
        const median = quantile(sorted, 0.5);
        const q1 = quantile(sorted, 0.25);
        const q3 = quantile(sorted, 0.75);
        const iqr = q3 - q1;
        const min = sorted[0];
        const max = sorted[sorted.length - 1];

        let sumSq = 0;
        let sumCube = 0;
        for (const x of nums) {
          const d = x - mean;
          sumSq += d * d;
          sumCube += d * d * d;
        }
        const variance = nums.length > 1 ? sumSq / (nums.length - 1) : 0;
        const stdDev = Math.sqrt(variance);
        const skewness = stdDev > 0 ? (sumCube / nums.length) / Math.pow(stdDev, 3) : 0;

        const lowerBound = q1 - 1.5 * iqr;
        const upperBound = q3 + 1.5 * iqr;
        let outlierCount = 0;

        if (iqr > 0) {
          for (const pair of rowNumPairs) {
            if (pair.val < lowerBound || pair.val > upperBound) {
              outlierCount++;
              const zScore = stdDev > 0 ? round((pair.val - mean) / stdDev, 2) : 0;
              allOutliers.push({
                rowIndex: pair.rowIndex,
                column: col.name,
                value: round(pair.val, 2),
                zScore,
                bound: pair.val > upperBound ? 'high' : 'low',
                contextRow: rows[pair.rowIndex],
              });
            }
          }
        }

        // Build 10-bin histogram
        const binCount = Math.min(10, Math.max(4, Math.ceil(Math.sqrt(nums.length))));
        const span = max - min;
        const histogram: Array<{ bin: string; count: number; min: number; max: number }> = [];
        if (span === 0) {
          histogram.push({ bin: `${round(min, 2)}`, count: nums.length, min, max });
        } else {
          const width = span / binCount;
          for (let b = 0; b < binCount; b++) {
            const bMin = min + b * width;
            const bMax = b === binCount - 1 ? max : min + (b + 1) * width;
            histogram.push({
              bin: `${formatCompact(bMin)}–${formatCompact(bMax)}`,
              count: 0,
              min: round(bMin, 2),
              max: round(bMax, 2),
            });
          }
          for (const x of nums) {
            let idx = Math.floor((x - min) / width);
            if (idx >= binCount) idx = binCount - 1;
            if (idx < 0) idx = 0;
            histogram[idx].count++;
          }
        }

        return {
          name: col.name,
          type: col.type,
          count,
          missingCount,
          missingPct,
          uniqueCount,
          sampleValues,
          mean: round(mean, 3),
          median: round(median, 3),
          mode: modeVal !== null && !Number.isNaN(Number(modeVal)) ? Number(modeVal) : modeVal,
          variance: round(variance, 3),
          stdDev: round(stdDev, 3),
          min: round(min, 3),
          q1: round(q1, 3),
          q3: round(q3, 3),
          max: round(max, 3),
          iqr: round(iqr, 3),
          skewness: round(skewness, 3),
          outlierCount,
          outlierBounds: { lower: round(lowerBound, 2), upper: round(upperBound, 2) },
          histogram,
        };
      }
    }

    const topValues = sortedFreq.slice(0, 8).map(([value, c]) => ({
      value,
      count: c,
      pct: count > 0 ? round((c / count) * 100, 1) : 0,
    }));

    return {
      name: col.name,
      type: col.type,
      count,
      missingCount,
      missingPct,
      uniqueCount,
      sampleValues,
      mode: modeVal,
      topValues,
    };
  });

  // Correlation matrix for numeric columns
  const numericCols = columnProfiles.filter((c) => c.type === 'numeric' && (c.stdDev ?? 0) > 0).map((c) => c.name);
  const matrix: number[][] = [];
  const strongestPairs: CorrelationMatrix['strongestPairs'] = [];

  for (let i = 0; i < numericCols.length; i++) {
    const rowArr: number[] = [];
    for (let j = 0; j < numericCols.length; j++) {
      if (i === j) {
        rowArr.push(1);
      } else if (j < i) {
        rowArr.push(matrix[j][i]);
      } else {
        const xs: number[] = [];
        const ys: number[] = [];
        for (const r of rows) {
          const a = r[numericCols[i]];
          const b = r[numericCols[j]];
          if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
            xs.push(a);
            ys.push(b);
          }
        }
        const corr = pearsonCorrelation(xs, ys);
        rowArr.push(corr);
        const absR = Math.abs(corr);
        const strength: CorrelationMatrix['strongestPairs'][number]['strength'] =
          corr >= 0.65
            ? 'Strong Positive'
            : corr >= 0.35
              ? 'Moderate Positive'
              : corr <= -0.65
                ? 'Strong Negative'
                : corr <= -0.35
                  ? 'Moderate Negative'
                  : 'Weak';
        if (absR >= 0.25) {
          strongestPairs.push({ colA: numericCols[i], colB: numericCols[j], r: corr, strength });
        }
      }
    }
    matrix.push(rowArr);
  }
  strongestPairs.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));

  // Data quality score
  const totalCells = Math.max(1, rowCount * columnCount);
  const duplicateRows = countDuplicateRows(rows);
  const completenessScore = round(Math.max(0, 100 - (totalMissingCells / totalCells) * 100), 1);
  const uniquenessScore = round(rowCount > 0 ? Math.max(0, 100 - (duplicateRows / rowCount) * 100) : 100, 1);
  const consistencyScore = round(Math.max(0, 100 - (inconsistentCells / totalCells) * 200), 1);
  const overallScore = round(completenessScore * 0.5 + uniquenessScore * 0.3 + consistencyScore * 0.2, 1);

  const issues: string[] = [];
  if (totalMissingCells > 0) {
    const missingCols = columnProfiles.filter((c) => c.missingCount > 0);
    issues.push(`${totalMissingCells} missing values across ${missingCols.length} column(s) (${missingCols.slice(0, 3).map((c) => c.name).join(', ')}).`);
  }
  if (duplicateRows > 0) {
    issues.push(`${duplicateRows} exact duplicate record(s) detected.`);
  }
  if (allOutliers.length > 0) {
    issues.push(`${allOutliers.length} statistical outlier(s) identified via 1.5×IQR rule.`);
  }
  if (issues.length === 0) {
    issues.push('No missing values, duplicates, or type inconsistencies detected.');
  }

  const quality: DataQualityBreakdown = {
    overallScore,
    completenessScore,
    uniquenessScore,
    consistencyScore,
    totalCells,
    missingCells: totalMissingCells,
    duplicateRows,
    outlierCount: allOutliers.length,
    issues,
  };

  // Sort outliers by absolute Z-score
  allOutliers.sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));

  // Deterministic automatic highlights
  const autoHighlights: string[] = [];
  if (strongestPairs.length > 0) {
    const top = strongestPairs[0];
    autoHighlights.push(
      `Strongest linear relationship: ${top.colA} and ${top.colB} exhibit a ${top.strength.toLowerCase()} correlation (r = ${top.r.toFixed(2)}).`
    );
  }
  const skewedCols = columnProfiles
    .filter((c) => c.type === 'numeric' && Math.abs(c.skewness ?? 0) > 1.0)
    .sort((a, b) => Math.abs(b.skewness ?? 0) - Math.abs(a.skewness ?? 0));
  if (skewedCols.length > 0) {
    const sc = skewedCols[0];
    autoHighlights.push(
      `${sc.name} has a notably ${(sc.skewness ?? 0) > 0 ? 'right-skewed' : 'left-skewed'} distribution (skewness = ${sc.skewness?.toFixed(2)}, median ${formatCompact(sc.median ?? 0)} vs. mean ${formatCompact(sc.mean ?? 0)}).`
    );
  }
  const dominantCat = columnProfiles.find((c) => c.type === 'categorical' && c.topValues && c.topValues.length > 0 && c.uniqueCount < rowCount * 0.5);
  if (dominantCat && dominantCat.topValues) {
    const top = dominantCat.topValues[0];
    autoHighlights.push(
      `In ${dominantCat.name}, "${top.value}" is the most frequent category, representing ${top.pct}% of valid records (${top.count} rows).`
    );
  }
  if (allOutliers.length > 0) {
    const topOut = allOutliers[0];
    autoHighlights.push(
      `Largest anomaly occurs in row #${topOut.rowIndex + 1} for ${topOut.column} (${formatCompact(topOut.value)}, z-score ${topOut.zScore > 0 ? '+' : ''}${topOut.zScore}).`
    );
  }

  return {
    datasetId,
    rowCount,
    columnCount,
    columns: columnProfiles,
    quality,
    correlations: {
      columns: numericCols,
      matrix,
      strongestPairs: strongestPairs.slice(0, 12),
    },
    topOutliers: allOutliers.slice(0, 25),
    autoHighlights,
  };
}

function formatCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  if (Number.isInteger(n)) return String(n);
  return n.toFixed(1);
}

export function cleanDatasetRows(
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[],
  operation: CleaningOperation
): { rows: DataRow[]; summary: string; affectedCount: number } {
  const cloned = rows.map((r) => ({ ...r }));

  if (operation === 'remove_duplicates') {
    const seen = new Set<string>();
    const unique: DataRow[] = [];
    for (const r of cloned) {
      const sig = JSON.stringify(r);
      if (!seen.has(sig)) {
        seen.add(sig);
        unique.push(r);
      }
    }
    const removed = cloned.length - unique.length;
    return {
      rows: unique,
      affectedCount: removed,
      summary: removed > 0 ? `Removed ${removed} duplicate row(s).` : 'No duplicate rows found to remove.',
    };
  }

  if (operation === 'trim_whitespace') {
    let trimmed = 0;
    for (const r of cloned) {
      for (const key of Object.keys(r)) {
        const v = r[key];
        if (typeof v === 'string') {
          const t = v.trim().replace(/\s+/g, ' ');
          if (t !== v) {
            r[key] = t;
            trimmed++;
          }
        }
      }
    }
    return {
      rows: cloned,
      affectedCount: trimmed,
      summary: trimmed > 0 ? `Normalized whitespace in ${trimmed} text cell(s).` : 'All text cells already had clean whitespace.',
    };
  }

  if (operation === 'drop_missing_rows') {
    const kept = cloned.filter((r) =>
      columns.every((c) => r[c.name] !== null && r[c.name] !== undefined && r[c.name] !== '')
    );
    const removed = cloned.length - kept.length;
    return {
      rows: kept,
      affectedCount: removed,
      summary: removed > 0 ? `Dropped ${removed} row(s) containing missing values.` : 'No rows with missing values found.',
    };
  }

  if (operation === 'impute_numeric_mean' || operation === 'impute_numeric_median') {
    let imputed = 0;
    const numericCols = columns.filter((c) => c.type === 'numeric');
    for (const col of numericCols) {
      const vals = cloned
        .map((r) => r[col.name])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (!vals.length) continue;
      let fillVal = 0;
      if (operation === 'impute_numeric_mean') {
        fillVal = round(vals.reduce((a, b) => a + b, 0) / vals.length, 2);
      } else {
        const sorted = [...vals].sort((a, b) => a - b);
        fillVal = round(quantile(sorted, 0.5), 2);
      }
      for (const r of cloned) {
        if (r[col.name] === null || r[col.name] === undefined || r[col.name] === '') {
          r[col.name] = fillVal;
          imputed++;
        }
      }
    }
    const label = operation === 'impute_numeric_mean' ? 'column mean' : 'column median';
    return {
      rows: cloned,
      affectedCount: imputed,
      summary: imputed > 0 ? `Imputed ${imputed} missing numeric cell(s) using ${label}.` : 'No missing numeric cells to impute.',
    };
  }

  if (operation === 'fill_categorical_mode') {
    let filled = 0;
    const catCols = columns.filter((c) => c.type !== 'numeric');
    for (const col of catCols) {
      const counts = new Map<string, number>();
      for (const r of cloned) {
        const v = r[col.name];
        if (v !== null && v !== undefined && v !== '') {
          const s = String(v);
          counts.set(s, (counts.get(s) || 0) + 1);
        }
      }
      const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Unknown';
      for (const r of cloned) {
        if (r[col.name] === null || r[col.name] === undefined || r[col.name] === '') {
          r[col.name] = top;
          filled++;
        }
      }
    }
    return {
      rows: cloned,
      affectedCount: filled,
      summary: filled > 0 ? `Filled ${filled} missing categorical cell(s) using column mode.` : 'No missing categorical cells found.',
    };
  }

  throw new Error(`Unsupported cleaning operation: ${operation}`);
}

export function buildChartData(
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[],
  config: ChartConfig
): ChartDataResponse {
  const validCols = new Set(columns.map((c) => c.name));
  if (!validCols.has(config.xColumn)) {
    throw new Error(`Column "${config.xColumn}" does not exist in dataset.`);
  }
  if (config.yColumn && !validCols.has(config.yColumn)) {
    throw new Error(`Column "${config.yColumn}" does not exist in dataset.`);
  }
  if (config.groupBy && !validCols.has(config.groupBy)) {
    throw new Error(`Column "${config.groupBy}" does not exist in dataset.`);
  }

  const agg: AggregationOp = config.aggregation || 'sum';
  const topN = Math.min(Math.max(config.topN || 15, 3), 50);

  if (config.chartType === 'histogram') {
    const nums = rows
      .map((r) => r[config.xColumn])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (!nums.length) {
      throw new Error(`Column "${config.xColumn}" has no numeric values for a histogram.`);
    }
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const binCount = Math.min(12, Math.max(5, Math.ceil(Math.sqrt(nums.length))));
    const width = max === min ? 1 : (max - min) / binCount;
    const bins = Array.from({ length: binCount }, (_, i) => {
      const bMin = min + i * width;
      const bMax = i === binCount - 1 ? max : min + (i + 1) * width;
      return {
        label: `${formatCompact(bMin)}–${formatCompact(bMax)}`,
        count: 0,
      };
    });
    for (const v of nums) {
      let idx = max === min ? 0 : Math.floor((v - min) / width);
      if (idx >= binCount) idx = binCount - 1;
      if (idx < 0) idx = 0;
      bins[idx].count++;
    }
    return {
      config,
      data: bins,
      seriesKeys: ['count'],
      summaryNote: `Distribution of ${config.xColumn} across ${binCount} equal-width bins (n = ${nums.length}).`,
    };
  }

  if (config.chartType === 'scatter') {
    const scatterYCol = config.yColumn;
    if (!scatterYCol) throw new Error('Scatter plot requires a numeric Y-axis column.');
    const points: Array<Record<string, string | number>> = [];
    const stride = Math.max(1, Math.floor(rows.length / 400));
    for (let i = 0; i < rows.length; i += stride) {
      const r = rows[i];
      const xv = r[config.xColumn];
      const yv = r[scatterYCol];
      if (typeof xv === 'number' && typeof yv === 'number' && Number.isFinite(xv) && Number.isFinite(yv)) {
        const pt: Record<string, string | number> = {
          [config.xColumn]: round(xv, 3),
          [scatterYCol]: round(yv, 3),
        };
        if (config.groupBy && r[config.groupBy] !== null) {
          pt[config.groupBy] = String(r[config.groupBy]);
        }
        points.push(pt);
      }
    }
    const xs = points.map((p) => Number(p[config.xColumn]));
    const ys = points.map((p) => Number(p[scatterYCol]));
    const rVal = pearsonCorrelation(xs, ys);
    return {
      config,
      data: points,
      seriesKeys: [scatterYCol],
      summaryNote: `${points.length} plotted observations · Pearson r = ${rVal.toFixed(3)}.`,
    };
  }

  // Grouped / aggregated Bar, Line, or Pie chart
  const yCol = config.yColumn;
  const xColMeta = columns.find((c) => c.name === config.xColumn);
  const isDateOrOrdered = xColMeta?.type === 'date' || config.chartType === 'line';

  if (config.groupBy && config.chartType !== 'pie') {
    // Pivot: x -> { groupVal -> values[] }
    const pivot = new Map<string, Map<string, number[]>>();
    const groupTotals = new Map<string, number>();

    for (const r of rows) {
      const xRaw = r[config.xColumn];
      const gRaw = r[config.groupBy];
      if (xRaw === null || xRaw === undefined || xRaw === '') continue;
      const xKey = String(xRaw);
      const gKey = gRaw === null || gRaw === undefined || gRaw === '' ? 'Other' : String(gRaw);
      const yVal = agg === 'count' || !yCol ? 1 : typeof r[yCol] === 'number' ? (r[yCol] as number) : null;
      if (yVal === null) continue;

      if (!pivot.has(xKey)) pivot.set(xKey, new Map());
      const gMap = pivot.get(xKey)!;
      if (!gMap.has(gKey)) gMap.set(gKey, []);
      gMap.get(gKey)!.push(yVal);
      groupTotals.set(gKey, (groupTotals.get(gKey) || 0) + yVal);
    }

    const topGroups = Array.from(groupTotals.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([g]) => g);

    let data: Array<Record<string, string | number>> = Array.from(pivot.entries()).map(([xKey, gMap]) => {
      const rowObj: Record<string, string | number> = { label: xKey };
      let rowTotal = 0;
      for (const g of topGroups) {
        const vals = gMap.get(g) || [];
        const v = aggregateNumbers(vals, agg);
        rowObj[g] = v;
        rowTotal += v;
      }
      rowObj.__total = rowTotal;
      return rowObj;
    });

    if (isDateOrOrdered) {
      data.sort((a, b) => String(a.label).localeCompare(String(b.label)));
    } else {
      data.sort((a, b) => Number(b.__total) - Number(a.__total));
      data = data.slice(0, topN);
    }
    data = data.map(({ __total: _unused, ...rest }) => rest);

    return {
      config,
      data,
      seriesKeys: topGroups,
      summaryNote: `${agg.toUpperCase()} of ${yCol || 'records'} by ${config.xColumn}, segmented by ${config.groupBy}.`,
    };
  }

  // Single-series aggregation
  const buckets = new Map<string, number[]>();
  for (const r of rows) {
    const xRaw = r[config.xColumn];
    if (xRaw === null || xRaw === undefined || xRaw === '') continue;
    const xKey = String(xRaw);
    const yVal = agg === 'count' || !yCol ? 1 : typeof r[yCol] === 'number' ? (r[yCol] as number) : null;
    if (yVal === null) continue;
    if (!buckets.has(xKey)) buckets.set(xKey, []);
    buckets.get(xKey)!.push(yVal);
  }

  const metricKey = agg === 'count' || !yCol ? 'count' : yCol;
  let data: Array<Record<string, string | number>> = Array.from(buckets.entries()).map(([label, vals]) => ({
    label,
    [metricKey]: aggregateNumbers(vals, agg),
  }));

  if (isDateOrOrdered) {
    data.sort((a, b) => String(a.label).localeCompare(String(b.label)));
  } else {
    data.sort((a, b) => Number(b[metricKey]) - Number(a[metricKey]));
    data = data.slice(0, config.chartType === 'pie' ? Math.min(topN, 8) : topN);
  }

  return {
    config,
    data,
    seriesKeys: [metricKey],
    summaryNote: `${agg.toUpperCase()} of ${metricKey} grouped by ${config.xColumn} (${data.length} groups shown).`,
  };
}

function aggregateNumbers(vals: number[], op: AggregationOp): number {
  if (!vals.length) return 0;
  if (op === 'count') return vals.length;
  if (op === 'sum') return round(vals.reduce((a, b) => a + b, 0), 2);
  if (op === 'avg') return round(vals.reduce((a, b) => a + b, 0) / vals.length, 2);
  if (op === 'min') return round(Math.min(...vals), 2);
  if (op === 'max') return round(Math.max(...vals), 2);
  return 0;
}

// ============================================================================
// Validated Deterministic Analysis Tools (Called by Gemini Function Calling)
// Never executes arbitrary AI-generated code.
// ============================================================================

export interface FilterClause {
  column: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'contains';
  value: string | number;
}

function applyFilters(rows: DataRow[], validCols: Set<string>, filters?: FilterClause[]): DataRow[] {
  if (!filters || !filters.length) return rows;
  return rows.filter((row) =>
    filters.every((f) => {
      if (!validCols.has(f.column)) return true;
      const cell = row[f.column];
      if (cell === null || cell === undefined) return false;
      const numCell = typeof cell === 'number' ? cell : parseNumeric(cell);
      const numVal = typeof f.value === 'number' ? f.value : parseNumeric(f.value);

      switch (f.operator) {
        case 'eq':
          return String(cell).toLowerCase() === String(f.value).toLowerCase();
        case 'neq':
          return String(cell).toLowerCase() !== String(f.value).toLowerCase();
        case 'contains':
          return String(cell).toLowerCase().includes(String(f.value).toLowerCase());
        case 'gt':
          return numCell !== null && numVal !== null ? numCell > numVal : String(cell) > String(f.value);
        case 'gte':
          return numCell !== null && numVal !== null ? numCell >= numVal : String(cell) >= String(f.value);
        case 'lt':
          return numCell !== null && numVal !== null ? numCell < numVal : String(cell) < String(f.value);
        case 'lte':
          return numCell !== null && numVal !== null ? numCell <= numVal : String(cell) <= String(f.value);
        default:
          return true;
      }
    })
  );
}

export interface ToolExecutionResult {
  summary: string;
  data: unknown;
  tableRows?: Array<Record<string, string | number | null>>;
  suggestedChart?: {
    title: string;
    chartType: 'bar' | 'line' | 'pie' | 'scatter';
    xKey: string;
    yKey: string;
    data: Array<Record<string, string | number>>;
  };
}

export function executeValidatedAnalysisTool(
  toolName: string,
  args: Record<string, unknown>,
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[]
): ToolExecutionResult {
  const validCols = new Set(columns.map((c) => c.name));
  const filters = Array.isArray(args.filters) ? (args.filters as FilterClause[]) : undefined;
  const filteredRows = applyFilters(rows, validCols, filters);

  const resolveColumn = (input: unknown): string | null => {
    if (typeof input !== 'string') return null;
    if (validCols.has(input)) return input;
    const lower = input.toLowerCase();
    return columns.find((c) => c.name.toLowerCase() === lower)?.name ?? null;
  };

  if (toolName === 'compute_summary_stats') {
    const col = resolveColumn(args.column);
    if (!col) return { summary: `Invalid column "${args.column}". Available: ${Array.from(validCols).join(', ')}`, data: { error: 'Column not found' } };
    const nums = filteredRows
      .map((r) => r[col])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (!nums.length) {
      const counts = new Map<string, number>();
      for (const r of filteredRows) {
        const v = r[col];
        if (v !== null && v !== undefined) counts.set(String(v), (counts.get(String(v)) || 0) + 1);
      }
      const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10);
      return {
        summary: `Computed categorical counts for ${col} across ${filteredRows.length} rows (${counts.size} unique values).`,
        data: { column: col, rowCount: filteredRows.length, uniqueCount: counts.size, topValues: top.map(([v, c]) => ({ value: v, count: c })) },
        tableRows: top.map(([value, count]) => ({ [col]: value, count })),
      };
    }
    const sorted = [...nums].sort((a, b) => a - b);
    const sum = nums.reduce((a, b) => a + b, 0);
    const mean = sum / nums.length;
    const median = quantile(sorted, 0.5);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const variance = nums.length > 1 ? nums.reduce((acc, x) => acc + (x - mean) ** 2, 0) / (nums.length - 1) : 0;
    const stdDev = Math.sqrt(variance);
    const stats = {
      column: col,
      count: nums.length,
      sum: round(sum, 2),
      mean: round(mean, 2),
      median: round(median, 2),
      stdDev: round(stdDev, 2),
      min: round(sorted[0], 2),
      q1: round(q1, 2),
      q3: round(q3, 2),
      max: round(sorted[sorted.length - 1], 2),
    };
    return {
      summary: `Computed descriptive statistics for ${col} (n = ${nums.length}, sum = ${stats.sum.toLocaleString()}, mean = ${stats.mean.toLocaleString()}).`,
      data: stats,
      tableRows: [stats],
    };
  }

  if (toolName === 'aggregate_by_group') {
    const groupCol = resolveColumn(args.groupBy);
    const metricCol = args.metricColumn ? resolveColumn(args.metricColumn) : null;
    const operation = (['sum', 'avg', 'count', 'min', 'max'].includes(String(args.operation)) ? String(args.operation) : 'sum') as AggregationOp;
    const sortOrder = args.sortOrder === 'asc' ? 'asc' : 'desc';
    const limit = Math.min(Math.max(Number(args.limit) || 12, 1), 30);

    if (!groupCol) {
      return { summary: `Invalid groupBy column "${args.groupBy}".`, data: { error: 'Invalid column' } };
    }

    const buckets = new Map<string, number[]>();
    for (const r of filteredRows) {
      const g = r[groupCol];
      if (g === null || g === undefined || g === '') continue;
      const gKey = String(g);
      const val = operation === 'count' || !metricCol ? 1 : typeof r[metricCol] === 'number' ? (r[metricCol] as number) : null;
      if (val === null) continue;
      if (!buckets.has(gKey)) buckets.set(gKey, []);
      buckets.get(gKey)!.push(val);
    }

    const metricLabel = operation === 'count' || !metricCol ? 'record_count' : `${operation}_${metricCol}`;
    const results = Array.from(buckets.entries()).map(([group, vals]) => ({
      [groupCol]: group,
      [metricLabel]: aggregateNumbers(vals, operation),
      records: vals.length,
    }));

    results.sort((a, b) =>
      sortOrder === 'asc'
        ? Number(a[metricLabel]) - Number(b[metricLabel])
        : Number(b[metricLabel]) - Number(a[metricLabel])
    );

    const sliced = results.slice(0, limit);
    const totalAll = results.reduce((acc, r) => acc + Number(r[metricLabel]), 0);

    return {
      summary: `Grouped ${filteredRows.length} rows by ${groupCol} computing ${operation}(${metricCol || 'rows'}), returning top ${sliced.length} (${sortOrder}).`,
      data: {
        groupBy: groupCol,
        metric: metricLabel,
        operation,
        sortOrder,
        totalAcrossGroups: round(totalAll, 2),
        results: sliced,
      },
      tableRows: sliced,
      suggestedChart: {
        title: `${operation.toUpperCase()} of ${metricCol || 'Records'} by ${groupCol}`,
        chartType: sliced.length <= 6 && operation === 'sum' ? 'bar' : 'bar',
        xKey: groupCol,
        yKey: metricLabel,
        data: sliced.map((r) => ({ [groupCol]: String(r[groupCol]), [metricLabel]: Number(r[metricLabel]) })),
      },
    };
  }

  if (toolName === 'analyze_time_trend') {
    const timeCol = resolveColumn(args.timeColumn);
    const metricCol = resolveColumn(args.metricColumn);
    const operation = (['sum', 'avg', 'count'].includes(String(args.operation)) ? String(args.operation) : 'sum') as AggregationOp;

    if (!timeCol || !metricCol) {
      return { summary: `Invalid columns for time trend (${args.timeColumn}, ${args.metricColumn}).`, data: { error: 'Invalid column' } };
    }

    const buckets = new Map<string, number[]>();
    for (const r of filteredRows) {
      const tRaw = r[timeCol];
      const vRaw = r[metricCol];
      if (tRaw === null || tRaw === undefined || typeof vRaw !== 'number') continue;
      // Group ISO dates by YYYY-MM if they look like YYYY-MM-DD
      const s = String(tRaw);
      const period = /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 7) : s;
      if (!buckets.has(period)) buckets.set(period, []);
      buckets.get(period)!.push(vRaw);
    }

    const series = Array.from(buckets.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([period, vals]) => ({
        period,
        value: aggregateNumbers(vals, operation),
        count: vals.length,
      }));

    if (!series.length) {
      return { summary: 'No valid time series points found.', data: { series: [] } };
    }

    const minPt = [...series].sort((a, b) => a.value - b.value)[0];
    const maxPt = [...series].sort((a, b) => b.value - a.value)[0];
    const first = series[0].value;
    const last = series[series.length - 1].value;
    const pctChange = first !== 0 ? round(((last - first) / Math.abs(first)) * 100, 2) : 0;

    return {
      summary: `Analyzed ${operation}(${metricCol}) across ${series.length} periods in ${timeCol}. Peak: ${maxPt.period} (${maxPt.value.toLocaleString()}), Lowest: ${minPt.period} (${minPt.value.toLocaleString()}).`,
      data: {
        timeColumn: timeCol,
        metricColumn: metricCol,
        operation,
        periods: series.length,
        highestPeriod: maxPt,
        lowestPeriod: minPt,
        startToEndChangePct: pctChange,
        series,
      },
      tableRows: series.map((s) => ({ Period: s.period, [metricCol]: s.value, Records: s.count })),
      suggestedChart: {
        title: `${metricCol} Trend by ${timeCol} (${operation.toUpperCase()})`,
        chartType: 'line',
        xKey: 'period',
        yKey: 'value',
        data: series.map((s) => ({ period: s.period, value: s.value })),
      },
    };
  }

  if (toolName === 'forecast_linear_trend') {
    const timeCol = resolveColumn(args.timeColumn);
    const metricCol = resolveColumn(args.metricColumn);
    const horizon = Math.min(Math.max(Number(args.periodsAhead) || 3, 1), 6);

    if (!timeCol || !metricCol) {
      return { summary: 'Invalid columns for forecasting.', data: { error: 'Invalid column' } };
    }

    const buckets = new Map<string, number[]>();
    for (const r of filteredRows) {
      const tRaw = r[timeCol];
      const vRaw = r[metricCol];
      if (tRaw === null || tRaw === undefined || typeof vRaw !== 'number') continue;
      const s = String(tRaw);
      const period = /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 7) : s;
      if (!buckets.has(period)) buckets.set(period, []);
      buckets.get(period)!.push(vRaw);
    }

    const series = Array.from(buckets.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([period, vals], idx) => ({
        idx,
        period,
        actual: round(vals.reduce((a, b) => a + b, 0), 2),
      }));

    if (series.length < 3) {
      return { summary: 'Need at least 3 historical time periods to fit a linear trend forecast.', data: { error: 'Insufficient periods' } };
    }

    // Ordinary least squares y = a + b * t
    const n = series.length;
    const meanX = (n - 1) / 2;
    const meanY = series.reduce((a, s) => a + s.actual, 0) / n;
    let num = 0;
    let den = 0;
    for (const s of series) {
      num += (s.idx - meanX) * (s.actual - meanY);
      den += (s.idx - meanX) ** 2;
    }
    const slope = den === 0 ? 0 : num / den;
    const intercept = meanY - slope * meanX;

    // R² of trend
    let ssRes = 0;
    let ssTot = 0;
    for (const s of series) {
      const pred = intercept + slope * s.idx;
      ssRes += (s.actual - pred) ** 2;
      ssTot += (s.actual - meanY) ** 2;
    }
    const rSquared = ssTot === 0 ? 0 : round(1 - ssRes / ssTot, 4);

    const lastPeriod = series[series.length - 1].period;
    const forecastPoints: Array<{ period: string; value: number; kind: string }> = series.map((s) => ({
      period: s.period,
      value: s.actual,
      kind: 'Historical',
    }));

    const futureOnly: Array<{ period: string; predicted: number }> = [];
    for (let h = 1; h <= horizon; h++) {
      const nextIdx = n - 1 + h;
      const pred = round(Math.max(0, intercept + slope * nextIdx), 2);
      const nextLabel = incrementPeriodLabel(lastPeriod, h);
      forecastPoints.push({ period: nextLabel, value: pred, kind: 'Forecast' });
      futureOnly.push({ period: nextLabel, predicted: pred });
    }

    return {
      summary: `Fit OLS linear trend on ${n} periods of ${metricCol} (slope = ${round(slope, 2)}/period, R² = ${rSquared}). Next period (${futureOnly[0].period}) forecast: ${futureOnly[0].predicted.toLocaleString()}.`,
      data: {
        metricColumn: metricCol,
        historicalPeriods: n,
        slopePerPeriod: round(slope, 2),
        rSquared,
        forecasts: futureOnly,
      },
      tableRows: forecastPoints.slice(-8).map((p) => ({ Period: p.period, [metricCol]: p.value, Type: p.kind })),
      suggestedChart: {
        title: `${metricCol} Historical & ${horizon}-Period Linear Forecast`,
        chartType: 'line',
        xKey: 'period',
        yKey: 'value',
        data: forecastPoints.map((p) => ({ period: p.period, value: p.value })),
      },
    };
  }

  if (toolName === 'detect_outliers') {
    const col = resolveColumn(args.column);
    if (!col) return { summary: `Invalid column "${args.column}".`, data: { error: 'Column not found' } };
    const entries: Array<{ rowIndex: number; val: number; row: DataRow }> = [];
    for (let i = 0; i < filteredRows.length; i++) {
      const v = filteredRows[i][col];
      if (typeof v === 'number' && Number.isFinite(v)) entries.push({ rowIndex: i, val: v, row: filteredRows[i] });
    }
    if (entries.length < 4) return { summary: `Not enough numeric values in ${col} to compute IQR outliers.`, data: { outliers: [] } };

    const sorted = entries.map((e) => e.val).sort((a, b) => a - b);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;
    const lower = q1 - 1.5 * iqr;
    const upper = q3 + 1.5 * iqr;
    const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const stdDev = Math.sqrt(sorted.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, sorted.length - 1));

    const outliers = entries
      .filter((e) => e.val < lower || e.val > upper)
      .map((e) => ({
        rowNumber: e.rowIndex + 1,
        [col]: round(e.val, 2),
        zScore: stdDev > 0 ? round((e.val - mean) / stdDev, 2) : 0,
        direction: e.val > upper ? 'Above Upper Fence' : 'Below Lower Fence',
        context: Object.entries(e.row)
          .filter(([k]) => k !== col)
          .slice(0, 3)
          .map(([k, v]) => `${k}: ${v}`)
          .join(' · '),
      }))
      .sort((a, b) => Math.abs(b.zScore) - Math.abs(a.zScore));

    return {
      summary: `Found ${outliers.length} IQR outlier(s) in ${col} (normal fence: ${round(lower, 2)} to ${round(upper, 2)}).`,
      data: { column: col, lowerFence: round(lower, 2), upperFence: round(upper, 2), totalOutliers: outliers.length, topOutliers: outliers.slice(0, 10) },
      tableRows: outliers.slice(0, 10),
    };
  }

  if (toolName === 'compute_correlation') {
    const colA = resolveColumn(args.columnA);
    const colB = resolveColumn(args.columnB);
    if (!colA || !colB) return { summary: 'Invalid columns for correlation.', data: { error: 'Column not found' } };
    const xs: number[] = [];
    const ys: number[] = [];
    const scatterPts: Array<Record<string, string | number>> = [];
    for (const r of filteredRows) {
      const a = r[colA];
      const b = r[colB];
      if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
        xs.push(a);
        ys.push(b);
        if (scatterPts.length < 150) scatterPts.push({ [colA]: round(a, 2), [colB]: round(b, 2) });
      }
    }
    const rVal = pearsonCorrelation(xs, ys);
    return {
      summary: `Pearson correlation between ${colA} and ${colB} is r = ${rVal.toFixed(4)} across ${xs.length} paired records.`,
      data: { columnA: colA, columnB: colB, pearsonR: rVal, rSquared: round(rVal * rVal, 4), pairedCount: xs.length },
      suggestedChart: {
        title: `${colA} vs. ${colB} (r = ${rVal.toFixed(2)})`,
        chartType: 'scatter',
        xKey: colA,
        yKey: colB,
        data: scatterPts,
      },
    };
  }

  if (toolName === 'filter_and_sort_rows') {
    const sortBy = resolveColumn(args.sortBy);
    const sortOrder = args.sortOrder === 'asc' ? 'asc' : 'desc';
    const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 20);
    const working = [...filteredRows];
    if (sortBy) {
      working.sort((a, b) => {
        const av = a[sortBy];
        const bv = b[sortBy];
        if (typeof av === 'number' && typeof bv === 'number') {
          return sortOrder === 'asc' ? av - bv : bv - av;
        }
        return sortOrder === 'asc' ? String(av ?? '').localeCompare(String(bv ?? '')) : String(bv ?? '').localeCompare(String(av ?? ''));
      });
    }
    const topRows = working.slice(0, limit).map((r) => {
      const compact: Record<string, string | number | null> = {};
      for (const col of columns.slice(0, 6)) {
        const v = r[col.name];
        compact[col.name] = typeof v === 'boolean' ? String(v) : v;
      }
      return compact;
    });
    return {
      summary: `Matched ${filteredRows.length} rows; returning ${topRows.length} sorted by ${sortBy || 'original order'} (${sortOrder}).`,
      data: { matchedCount: filteredRows.length, rows: topRows },
      tableRows: topRows,
    };
  }

  return { summary: `Unknown analysis tool: ${toolName}`, data: { error: 'Unsupported tool' } };
}

function incrementPeriodLabel(last: string, offset: number): string {
  const ym = /^(\d{4})-(\d{2})$/.exec(last);
  if (ym) {
    let year = Number(ym[1]);
    let month = Number(ym[2]) + offset;
    while (month > 12) {
      month -= 12;
      year += 1;
    }
    return `${year}-${String(month).padStart(2, '0')} (Proj)`;
  }
  return `T+${offset} (Proj)`;
}
