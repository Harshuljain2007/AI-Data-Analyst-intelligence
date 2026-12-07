import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eraser,
  History,
  Search,
  CheckCircle2,
  AlertTriangle,
  Upload,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { computeCleanDataset } from '../services/api';
import { replaceDatasetRowsInFirestore } from '../services/firestoreService';
import type {
  CleaningOperation,
  ColumnType,
  DataRow,
  DatasetProfile,
  DatasetSummary,
  ReproducibilityStep,
} from '../types/analytics';

interface DatasetStudioViewProps {
  dataset: DatasetSummary;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  reproducibilityLog: ReproducibilityStep[];
  loading: boolean;
  profile: DatasetProfile | null;
  onDatasetMutated: (
    updated: DatasetSummary,
    newRows: DataRow[],
    profile: DatasetProfile,
    step: ReproducibilityStep
  ) => void;
  onOpenUpload: () => void;
}

const CLEANING_ACTIONS: Array<{
  op: CleaningOperation;
  label: string;
  description: string;
}> = [
  {
    op: 'remove_duplicates',
    label: 'Remove Duplicates',
    description: 'Drop exact duplicate rows while preserving the first occurrence.',
  },
  {
    op: 'impute_numeric_median',
    label: 'Impute Numeric (Median)',
    description: 'Replace missing numeric cells with each column median (outlier-resistant).',
  },
  {
    op: 'impute_numeric_mean',
    label: 'Impute Numeric (Mean)',
    description: 'Replace missing numeric cells with each column arithmetic mean.',
  },
  {
    op: 'fill_categorical_mode',
    label: 'Fill Categorical (Mode)',
    description: 'Populate missing text/category fields with the most frequent value.',
  },
  {
    op: 'trim_whitespace',
    label: 'Trim Whitespace',
    description: 'Normalize leading, trailing, and repeated spaces in text fields.',
  },
  {
    op: 'drop_missing_rows',
    label: 'Drop Incomplete Rows',
    description: 'Remove any record containing one or more empty or null values.',
  },
];

const PAGE_SIZE = 25;

export function DatasetStudioView({
  dataset,
  columns,
  rows,
  reproducibilityLog,
  loading,
  profile,
  onDatasetMutated,
  onOpenUpload,
}: DatasetStudioViewProps) {
  const { user } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [activeTab, setActiveTab] = useState<'grid' | 'cleaning' | 'reproducibility'>('grid');
  const [cleaningOp, setCleaningOp] = useState<CleaningOperation | null>(null);
  const [cleaningNotice, setCleaningNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 180);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
    setCleaningNotice(null);
    setError(null);
  }, [dataset.id]);

  const filteredRows = useMemo(() => {
    let list = rows;
    if (missingOnly) {
      list = list.filter((row) =>
        columns.some((col) => {
          const v = row[col.name];
          return v === null || v === undefined || v === '';
        })
      );
    }
    const q = debouncedSearch.trim().toLowerCase();
    if (q) {
      list = list.filter((row) =>
        columns.some((col) => {
          const v = row[col.name];
          return v !== null && v !== undefined && String(v).toLowerCase().includes(q);
        })
      );
    }
    return list;
  }, [rows, columns, missingOnly, debouncedSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pagedRows = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, page]);

  const handleClean = async (op: CleaningOperation) => {
    if (!user) return;
    setCleaningOp(op);
    setCleaningNotice(null);
    setError(null);
    try {
      const res = await computeCleanDataset(dataset.id, columns, rows, op);
      const label = CLEANING_ACTIONS.find((a) => a.op === op)?.label ?? op.replace(/_/g, ' ');
      const step = await replaceDatasetRowsInFirestore(
        user.uid,
        dataset.id,
        columns,
        res.rows,
        res.profile.quality.overallScore,
        label,
        res.summary
      );
      const updatedSummary: DatasetSummary = {
        ...dataset,
        rowCount: res.rows.length,
        qualityScore: res.profile.quality.overallScore,
        updatedAt: new Date().toISOString(),
        reproducibilityCount: reproducibilityLog.length + 1,
      };
      setCleaningNotice(res.summary);
      onDatasetMutated(updatedSummary, res.rows, res.profile, step);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cleaning failed.');
    } finally {
      setCleaningOp(null);
    }
  };

  const quality = profile?.quality;

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="max-w-3xl">
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 text-balance">
            {dataset.name}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">{dataset.description}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 tabular-nums">
            <span>{dataset.sourceFile}</span>
            <span aria-hidden="true">·</span>
            <span>{dataset.rowCount.toLocaleString()} rows</span>
            <span aria-hidden="true">·</span>
            <span>{dataset.columnCount} columns</span>
            <span aria-hidden="true">·</span>
            <span>Private Cloud Dataset</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onOpenUpload}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Upload className="h-3.5 w-3.5 text-slate-500" />
          Import CSV / Excel
        </button>
      </div>

      {/* KPI & Data Quality Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Data Quality Score</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {quality ? `${quality.overallScore.toFixed(1)}%` : '—'}
            </span>
            {quality && (
              <span
                className={`text-xs font-medium ${
                  quality.overallScore >= 95
                    ? 'text-emerald-700'
                    : quality.overallScore >= 85
                      ? 'text-amber-700'
                      : 'text-red-700'
                }`}
              >
                {quality.overallScore >= 95 ? 'Healthy' : quality.overallScore >= 85 ? 'Needs Review' : 'Action Required'}
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
            {quality
              ? `Complete ${quality.completenessScore}% · Unique ${quality.uniquenessScore}%`
              : 'Calculating profile...'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Missing Values</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {quality ? quality.missingCells.toLocaleString() : '—'}
            </span>
            <span className="text-xs text-slate-500">
              {quality && quality.missingCells === 0 ? 'None' : 'cells'}
            </span>
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
            {quality
              ? `${((quality.missingCells / quality.totalCells) * 100).toFixed(2)}% of ${quality.totalCells.toLocaleString()} cells`
              : '—'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Duplicate Records</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {quality ? quality.duplicateRows.toLocaleString() : '—'}
            </span>
            <span className={`text-xs font-medium ${quality && quality.duplicateRows > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
              {quality && quality.duplicateRows > 0 ? 'Detected' : 'Clean'}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">Exact row match detection</p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Statistical Outliers</p>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {quality ? quality.outlierCount.toLocaleString() : '—'}
            </span>
            <span className="text-xs text-slate-500">1.5×IQR rule</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-500">
            {profile ? `${profile.columns.filter((c) => c.type === 'numeric').length} numeric columns scanned` : '—'}
          </p>
        </div>
      </div>

      {/* Sub-navigation segmented tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveTab('grid')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'grid' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Data Preview
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cleaning')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'cleaning' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Cleaning Workbench
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reproducibility')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'reproducibility'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Reproducibility Log ({reproducibilityLog.length})
          </button>
        </div>

        {activeTab === 'grid' && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={missingOnly}
                onChange={(e) => {
                  setMissingOnly(e.target.checked);
                  setPage(1);
                }}
                className="h-3.5 w-3.5 rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
              />
              Rows with missing values only
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search records..."
                className="w-56 rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {cleaningNotice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{cleaningNotice}</span>
        </div>
      )}

      {/* TAB 1: High-Density Data Grid */}
      {activeTab === 'grid' && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80">
                  <th className="w-12 px-3 py-2.5 font-mono text-[11px] font-medium text-slate-400">#</th>
                  {columns.map((col) => (
                    <th
                      key={col.name}
                      className={`px-3.5 py-2.5 font-medium text-slate-700 whitespace-nowrap ${
                        col.type === 'numeric' ? 'text-right' : 'text-left'
                      }`}
                    >
                      <div>{col.name}</div>
                      <div className="mt-0.5 font-mono text-[10px] font-normal text-slate-400">
                        {col.type}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 8 }).map((_, idx) => (
                    <tr key={idx} className="h-10">
                      <td colSpan={Math.max(2, columns.length + 1)} className="px-4 py-2.5">
                        <div className="h-3.5 w-full animate-pulse rounded bg-slate-100" />
                      </td>
                    </tr>
                  ))
                ) : pagedRows.length > 0 ? (
                  pagedRows.map((row, idx) => (
                    <tr key={idx} className="h-9 transition-colors hover:bg-slate-50/75">
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-400 tabular-nums">
                        {(page - 1) * PAGE_SIZE + idx + 1}
                      </td>
                      {columns.map((col) => {
                        const val = row[col.name];
                        const isNull = val === null || val === undefined || val === '';
                        return (
                          <td
                            key={col.name}
                            className={`max-w-[220px] truncate px-3.5 py-2 whitespace-nowrap ${
                              col.type === 'numeric' ? 'text-right font-mono tabular-nums' : 'text-left'
                            } ${isNull ? 'bg-amber-50/70 font-mono text-amber-700' : 'text-slate-800'}`}
                          >
                            {isNull
                              ? 'NULL'
                              : typeof val === 'number'
                                ? val.toLocaleString(undefined, { maximumFractionDigits: 3 })
                                : String(val)}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan={Math.max(2, columns.length + 1)}
                      className="px-6 py-12 text-center text-sm text-slate-500"
                    >
                      No records match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/50 px-4 py-3 text-xs text-slate-600">
            <span className="font-mono tabular-nums">
              {loading
                ? 'Loading records...'
                : `Showing ${filteredRows.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–${Math.min(
                    page * PAGE_SIZE,
                    filteredRows.length
                  )} of ${filteredRows.length.toLocaleString()} records`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Previous
              </button>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                Page {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Interactive Cleaning Workbench */}
      {activeTab === 'cleaning' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-5 py-3.5">
                <h2 className="font-display text-sm font-semibold text-slate-900">
                  Preprocessing & Cleaning Actions
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Every transformation recalculates statistical profiles immediately and appends an entry to the reproducibility log.
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {CLEANING_ACTIONS.map((item) => (
                  <div
                    key={item.op}
                    className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-900">{item.label}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{item.description}</p>
                    </div>
                    <button
                      type="button"
                      disabled={cleaningOp !== null}
                      onClick={() => handleClean(item.op)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Eraser className="h-3.5 w-3.5" />
                      {cleaningOp === item.op ? 'Applying...' : 'Apply'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Detected Quality Diagnostics
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Real-time audit computed across all {dataset.rowCount.toLocaleString()} records.
            </p>
            <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              {(quality?.issues ?? []).map((issue, idx) => (
                <p key={idx} className="text-xs leading-relaxed text-slate-700">
                  {issue}
                </p>
              ))}
            </div>
            {profile && (
              <div className="mt-5 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-medium text-slate-700">Column Completeness</h3>
                <div className="mt-3 space-y-2.5">
                  {profile.columns.map((c) => {
                    const completePct = Math.max(0, 100 - c.missingPct);
                    return (
                      <div key={c.name}>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="truncate font-medium text-slate-700">{c.name}</span>
                          <span className="font-mono text-slate-500 tabular-nums">
                            {completePct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full ${
                              completePct === 100 ? 'bg-emerald-600' : 'bg-amber-500'
                            }`}
                            style={{ width: `${completePct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Reproducibility Audit Trail */}
      {activeTab === 'reproducibility' && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Analysis Reproducibility Audit Trail
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Chronological ledger of dataset imports, cleaning transforms, AI tool executions, ML runs, and reports.
              </p>
            </div>
            <History className="h-4 w-4 text-slate-400" />
          </div>
          <div className="divide-y divide-slate-100">
            {reproducibilityLog.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-slate-500">
                No audit steps recorded yet.
              </div>
            ) : (
              reproducibilityLog.map((step) => (
                <div key={step.id} className="flex flex-wrap items-start justify-between gap-4 px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono uppercase text-[#1D4ED8]">{step.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {new Date(step.timestamp).toLocaleString()}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-slate-900">{step.action}</p>
                    <p className="mt-0.5 text-xs text-slate-600">{step.resultSummary}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
