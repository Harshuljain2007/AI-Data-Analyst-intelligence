import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, RefreshCw, Wand2 } from 'lucide-react';
import { fetchAIInsights } from '../services/api';
import type { ColumnProfile, DatasetProfile, DatasetSummary } from '../types/analytics';

interface EDAViewProps {
  dataset: DatasetSummary;
  profile: DatasetProfile | null;
  loading: boolean;
}

function fmt(val: number | undefined | null, digits = 2): string {
  if (val === undefined || val === null || Number.isNaN(val)) return '—';
  return val.toLocaleString(undefined, { maximumFractionDigits: digits });
}

function correlationBg(r: number): string {
  const abs = Math.abs(r);
  if (abs >= 0.85) return r > 0 ? 'bg-[#1D4ED8] text-white' : 'bg-rose-700 text-white';
  if (abs >= 0.6) return r > 0 ? 'bg-blue-500 text-white' : 'bg-rose-500 text-white';
  if (abs >= 0.35) return r > 0 ? 'bg-blue-200 text-slate-900' : 'bg-rose-200 text-slate-900';
  if (abs >= 0.15) return r > 0 ? 'bg-blue-50 text-slate-800' : 'bg-rose-50 text-slate-800';
  return 'bg-slate-50 text-slate-500';
}

export function EDAView({ dataset, profile, loading }: EDAViewProps) {
  const numericCols = profile?.columns.filter((c) => c.type === 'numeric') ?? [];
  const categoricalCols = profile?.columns.filter((c) => c.type !== 'numeric') ?? [];

  const [selectedDistCol, setSelectedDistCol] = useState<string>('');
  const [selectedPair, setSelectedPair] = useState<{ a: string; b: string; r: number } | null>(null);
  const [aiInsights, setAiInsights] = useState<Array<{ title: string; finding: string; impact: string }>>([]);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);

  useEffect(() => {
    setAiInsights([]);
    setInsightsError(null);
    setSelectedPair(null);
    if (numericCols.length > 0) {
      setSelectedDistCol(numericCols[0].name);
    } else {
      setSelectedDistCol('');
    }
  }, [dataset.id, profile?.datasetId]);

  const activeNumericCol: ColumnProfile | undefined =
    numericCols.find((c) => c.name === selectedDistCol) ?? numericCols[0];

  const handleGenerateInsights = async () => {
    if (!profile) return;
    setInsightsLoading(true);
    setInsightsError(null);
    try {
      const result = await fetchAIInsights(dataset.name, profile);
      setAiInsights(result);
    } catch (err) {
      setInsightsError(err instanceof Error ? err.message : 'Unable to generate AI insights.');
    } finally {
      setInsightsLoading(false);
    }
  };

  if (loading || !profile) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-64 animate-pulse rounded bg-slate-200" />
        <div className="h-64 animate-pulse rounded-lg border border-slate-200 bg-white" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 text-balance">
            Exploratory Data Analysis
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Descriptive statistics, probability distributions, Pearson correlations, and 1.5×IQR anomaly detection.
          </p>
        </div>
        <button
          type="button"
          onClick={handleGenerateInsights}
          disabled={insightsLoading}
          className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {insightsLoading ? (
            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Wand2 className="h-3.5 w-3.5" />
          )}
          {insightsLoading ? 'Analyzing Profile...' : 'Generate AI Insights'}
        </button>
      </div>

      {/* Deterministic Highlights + Optional AI Narrative Insights */}
      <div className="space-y-4">
        {insightsError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{insightsError}</span>
          </div>
        )}

        {aiInsights.length > 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="border-b border-slate-200 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                AI Statistical Synthesis
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Executive takeaways grounded strictly in computed dataset statistics.
              </p>
            </div>
            <div className="grid grid-cols-1 divide-y divide-slate-100 md:grid-cols-2 md:divide-x md:divide-y-0">
              {aiInsights.map((ins, i) => (
                <div key={i} className="border-b border-slate-100 p-5 last:border-b-0">
                  <p className="font-display text-sm font-semibold text-slate-900">{ins.title}</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-700">{ins.finding}</p>
                  <p className="mt-2 text-xs font-medium text-[#1D4ED8]">{ins.impact}</p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-slate-200 bg-white px-5 py-4">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Automatic Statistical Highlights
            </h2>
            <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-700">
              {profile.autoHighlights.map((h, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="font-mono text-slate-400 tabular-nums">0{i + 1}.</span>
                  <span>{h}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Descriptive Statistics Table */}
      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Numeric Descriptive Statistics
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {numericCols.length} numeric features · Central tendency, dispersion, quartiles, skewness, and IQR outliers.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-4 py-2.5 text-left font-medium">Column</th>
                <th className="px-3 py-2.5 text-right font-medium">Mean</th>
                <th className="px-3 py-2.5 text-right font-medium">Median</th>
                <th className="px-3 py-2.5 text-right font-medium">Mode</th>
                <th className="px-3 py-2.5 text-right font-medium">Std Dev</th>
                <th className="px-3 py-2.5 text-right font-medium">Variance</th>
                <th className="px-3 py-2.5 text-right font-medium">Min</th>
                <th className="px-3 py-2.5 text-right font-medium">Q1 / Q3</th>
                <th className="px-3 py-2.5 text-right font-medium">Max</th>
                <th className="px-3 py-2.5 text-right font-medium">Skew</th>
                <th className="px-4 py-2.5 text-right font-medium">Outliers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
              {numericCols.map((col) => (
                <tr
                  key={col.name}
                  onClick={() => setSelectedDistCol(col.name)}
                  className={`h-10 cursor-pointer transition-colors hover:bg-slate-50 ${
                    activeNumericCol?.name === col.name ? 'bg-blue-50/40' : ''
                  }`}
                >
                  <td className="px-4 py-2 font-sans font-medium text-slate-900">{col.name}</td>
                  <td className="px-3 py-2 text-right text-slate-800">{fmt(col.mean)}</td>
                  <td className="px-3 py-2 text-right text-slate-800">{fmt(col.median)}</td>
                  <td className="px-3 py-2 text-right text-slate-600">
                    {col.mode !== null && col.mode !== undefined ? String(col.mode) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-700">{fmt(col.stdDev)}</td>
                  <td className="px-3 py-2 text-right text-slate-500">{fmt(col.variance, 1)}</td>
                  <td className="px-3 py-2 text-right text-slate-600">{fmt(col.min)}</td>
                  <td className="px-3 py-2 text-right text-slate-600">
                    {fmt(col.q1, 1)} / {fmt(col.q3, 1)}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-600">{fmt(col.max)}</td>
                  <td className="px-3 py-2 text-right text-slate-600">{fmt(col.skewness)}</td>
                  <td
                    className={`px-4 py-2 text-right font-medium ${
                      (col.outlierCount ?? 0) > 0 ? 'text-amber-700' : 'text-slate-400'
                    }`}
                  >
                    {col.outlierCount ?? 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Distribution Inspector + Categorical Summary */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Distribution Histogram
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Click any row above or choose a numeric column to inspect frequency bins.
              </p>
            </div>
            <select
              value={activeNumericCol?.name ?? ''}
              onChange={(e) => setSelectedDistCol(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#1D4ED8] focus:outline-none"
            >
              {numericCols.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {activeNumericCol?.histogram && activeNumericCol.histogram.length > 0 ? (
            <>
              <div className="mt-5 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={activeNumericCol.histogram}
                    margin={{ top: 8, right: 12, left: 0, bottom: 24 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis
                      dataKey="bin"
                      tick={{ fontSize: 11, fill: '#64748B' }}
                      angle={-25}
                      textAnchor="end"
                      interval={0}
                    />
                    <YAxis tick={{ fontSize: 11, fill: '#64748B' }} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#FFFFFF',
                        borderColor: '#E2E8F0',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="count" name="Records" fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 font-mono text-[11px] text-slate-500 tabular-nums">
                <span>IQR: {fmt(activeNumericCol.iqr)}</span>
                <span>·</span>
                <span>
                  Normal Fence: [{fmt(activeNumericCol.outlierBounds?.lower)},{' '}
                  {fmt(activeNumericCol.outlierBounds?.upper)}]
                </span>
                <span>·</span>
                <span>Skewness: {fmt(activeNumericCol.skewness)}</span>
              </div>
            </>
          ) : (
            <p className="py-16 text-center text-xs text-slate-500">
              No numeric columns available for histogram binning.
            </p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-5 lg:col-span-5">
          <h2 className="font-display text-sm font-semibold text-slate-900">
            Categorical Frequency Breakdown
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Top values and cardinality across non-numeric columns.
          </p>
          <div className="mt-4 max-h-80 space-y-5 overflow-y-auto pr-1">
            {categoricalCols.length === 0 ? (
              <p className="py-12 text-center text-xs text-slate-500">
                No categorical columns in this dataset.
              </p>
            ) : (
              categoricalCols.map((col) => (
                <div key={col.name} className="border-b border-slate-100 pb-4 last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-900">{col.name}</span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {col.uniqueCount.toLocaleString()} unique · {col.missingCount} null
                    </span>
                  </div>
                  <div className="mt-2.5 space-y-2">
                    {(col.topValues ?? []).slice(0, 4).map((tv) => (
                      <div key={tv.value}>
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="max-w-[200px] truncate text-slate-700">{tv.value}</span>
                          <span className="font-mono text-slate-500 tabular-nums">
                            {tv.count} ({tv.pct}%)
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-slate-700"
                            style={{ width: `${Math.min(100, tv.pct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Correlation Matrix Heatmap */}
      {profile.correlations.columns.length >= 2 && (
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Pearson Correlation Matrix
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Linear correlation coefficients (r from -1.00 to +1.00). Click any cell to inspect pair details.
              </p>
            </div>
            {selectedPair && (
              <div className="font-mono text-xs text-slate-700 tabular-nums">
                {selectedPair.a} × {selectedPair.b}:{' '}
                <strong className="text-[#1D4ED8]">r = {selectedPair.r.toFixed(3)}</strong> (R² ={' '}
                {(selectedPair.r * selectedPair.r).toFixed(3)})
              </div>
            )}
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="border-collapse font-mono text-[11px] tabular-nums">
              <thead>
                <tr>
                  <th className="px-2 py-2 text-left font-sans text-xs font-medium text-slate-500" />
                  {profile.correlations.columns.map((c) => (
                    <th
                      key={c}
                      className="max-w-[100px] truncate px-2 py-2 text-center font-sans text-[11px] font-medium text-slate-700"
                      title={c}
                    >
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {profile.correlations.columns.map((rowCol, i) => (
                  <tr key={rowCol}>
                    <td className="max-w-[140px] truncate pr-3 py-1.5 font-sans text-xs font-medium text-slate-700">
                      {rowCol}
                    </td>
                    {profile.correlations.columns.map((colName, j) => {
                      const r = profile.correlations.matrix[i]?.[j] ?? 0;
                      return (
                        <td key={colName} className="p-0.5">
                          <button
                            type="button"
                            onClick={() => setSelectedPair({ a: rowCol, b: colName, r })}
                            className={`flex h-9 w-16 items-center justify-center rounded text-[11px] font-medium transition-opacity hover:opacity-85 ${correlationBg(
                              r
                            )}`}
                            title={`${rowCol} vs ${colName}: r = ${r.toFixed(3)}`}
                          >
                            {r.toFixed(2)}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Outlier Inspector */}
      {profile.topOutliers.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              Anomaly & Outlier Inspector
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Records exceeding 1.5×IQR fences ranked by absolute Z-score.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-4 py-2.5 text-left font-medium">Row</th>
                  <th className="px-4 py-2.5 text-left font-medium">Column</th>
                  <th className="px-4 py-2.5 text-right font-medium">Observed Value</th>
                  <th className="px-4 py-2.5 text-right font-medium">Z-Score</th>
                  <th className="px-4 py-2.5 text-left font-medium">Direction</th>
                  <th className="px-4 py-2.5 text-left font-medium">Record Context</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {profile.topOutliers.slice(0, 12).map((o, idx) => (
                  <tr key={idx} className="h-9 hover:bg-slate-50/70">
                    <td className="px-4 py-2 font-mono text-slate-500 tabular-nums">#{o.rowIndex + 1}</td>
                    <td className="px-4 py-2 font-medium text-slate-900">{o.column}</td>
                    <td className="px-4 py-2 text-right font-mono font-medium text-slate-900 tabular-nums">
                      {o.value.toLocaleString()}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-amber-700 tabular-nums">
                      {o.zScore > 0 ? `+${o.zScore.toFixed(2)}` : o.zScore.toFixed(2)}
                    </td>
                    <td className="px-4 py-2 text-slate-600">
                      {o.bound === 'high' ? 'Upper Fence' : 'Lower Fence'}
                    </td>
                    <td className="max-w-md truncate px-4 py-2 text-slate-500">
                      {Object.entries(o.contextRow)
                        .filter(([k]) => k !== o.column)
                        .slice(0, 3)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
