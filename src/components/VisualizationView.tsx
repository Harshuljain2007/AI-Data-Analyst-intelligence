import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { BookmarkPlus, Check, Download, AlertCircle } from 'lucide-react';
import { computeChartData } from '../services/api';
import type {
  AggregationOp,
  ChartConfig,
  ChartDataResponse,
  ChartType,
  ColumnType,
  DataRow,
  DatasetProfile,
  DatasetSummary,
  PinnedChart,
} from '../types/analytics';
import { downloadChartContainerAsPNG } from '../utils/exportReport';

interface VisualizationViewProps {
  dataset: DatasetSummary;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile | null;
  onPinChart: (chart: PinnedChart) => void;
}

const CHART_PALETTE = ['#1D4ED8', '#0F766E', '#D97706', '#7C3AED', '#DC2626', '#475569'];

const CHART_TYPES: Array<{ id: ChartType; label: string }> = [
  { id: 'bar', label: 'Bar' },
  { id: 'line', label: 'Line' },
  { id: 'pie', label: 'Pie' },
  { id: 'scatter', label: 'Scatter' },
  { id: 'histogram', label: 'Histogram' },
  { id: 'heatmap', label: 'Heatmap' },
];

export function VisualizationView({
  dataset,
  columns: schemaColumns,
  rows,
  profile,
  onPinChart,
}: VisualizationViewProps) {
  const chartContainerRef = useRef<HTMLDivElement>(null);

  const columns = profile?.columns ?? [];
  const numericCols = useMemo(() => columns.filter((c) => c.type === 'numeric'), [columns]);
  const categoricalCols = useMemo(() => columns.filter((c) => c.type !== 'numeric'), [columns]);

  const [chartType, setChartType] = useState<ChartType>('bar');
  const [xColumn, setXColumn] = useState<string>('');
  const [yColumn, setYColumn] = useState<string>('');
  const [aggregation, setAggregation] = useState<AggregationOp>('sum');
  const [groupBy, setGroupBy] = useState<string>('');
  const [topN, setTopN] = useState<number>(12);

  const [chartRes, setChartRes] = useState<ChartDataResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinnedFeedback, setPinnedFeedback] = useState(false);

  // Initialize sensible defaults whenever dataset changes
  useEffect(() => {
    if (!columns.length) return;
    const defaultCat = categoricalCols.find((c) => c.uniqueCount > 1 && c.uniqueCount <= 25)?.name ?? categoricalCols[0]?.name ?? columns[0].name;
    const defaultNum = numericCols[numericCols.length - 1]?.name ?? numericCols[0]?.name ?? '';
    setChartType('bar');
    setXColumn(defaultCat);
    setYColumn(defaultNum);
    setAggregation('sum');
    setGroupBy('');
    setTopN(12);
    setPinnedFeedback(false);
  }, [dataset.id, columns.length]);

  // Adjust axis selections when switching chart type
  const handleSelectChartType = (next: ChartType) => {
    setChartType(next);
    setPinnedFeedback(false);
    if (next === 'scatter' && numericCols.length >= 2) {
      if (!numericCols.some((c) => c.name === xColumn)) setXColumn(numericCols[0].name);
      if (!numericCols.some((c) => c.name === yColumn) || yColumn === xColumn) {
        setYColumn(numericCols[1].name);
      }
    } else if (next === 'histogram' && numericCols.length >= 1) {
      if (!numericCols.some((c) => c.name === xColumn)) setXColumn(numericCols[0].name);
    } else if (next === 'line') {
      const dateCol = columns.find((c) => c.type === 'date' || c.name.toLowerCase().includes('month') || c.name.toLowerCase().includes('date'));
      if (dateCol) setXColumn(dateCol.name);
      if (!yColumn && numericCols[0]) setYColumn(numericCols[0].name);
    }
  };

  // Fetch chart data from backend whenever config changes (except heatmap which reads profile.correlations directly)
  useEffect(() => {
    if (!xColumn || chartType === 'heatmap' || rows.length === 0 || schemaColumns.length === 0) return;
    let cancelled = false;
    setLoading(true);
    setError(null);

    const config: ChartConfig = {
      title: buildTitle(chartType, xColumn, yColumn, aggregation, groupBy),
      chartType,
      xColumn,
      yColumn: chartType === 'histogram' ? undefined : yColumn || undefined,
      aggregation,
      groupBy: groupBy || undefined,
      topN,
    };

    computeChartData(schemaColumns, rows, config)
      .then((res) => {
        if (!cancelled) setChartRes(res);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to compute chart.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [dataset.id, schemaColumns, rows, chartType, xColumn, yColumn, aggregation, groupBy, topN]);

  // Smart presets tailored to current dataset schema
  const smartPresets = useMemo(() => {
    const presets: Array<{ label: string; apply: () => void }> = [];
    const dateCol = columns.find((c) => c.type === 'date' || c.name.toLowerCase().includes('month'));
    const topCat = categoricalCols.find((c) => c.uniqueCount >= 2 && c.uniqueCount <= 12);
    const revLike = numericCols.find((c) => /rev|sales|profit|spend|income|value/i.test(c.name)) ?? numericCols[0];
    const secondNum = numericCols.find((c) => c.name !== revLike?.name);

    if (topCat && revLike) {
      presets.push({
        label: `${revLike.name} by ${topCat.name}`,
        apply: () => {
          setChartType('bar');
          setXColumn(topCat.name);
          setYColumn(revLike.name);
          setAggregation('sum');
          setGroupBy('');
        },
      });
    }
    if (dateCol && revLike) {
      presets.push({
        label: `${revLike.name} Trend`,
        apply: () => {
          setChartType('line');
          setXColumn(dateCol.name);
          setYColumn(revLike.name);
          setAggregation('sum');
          setGroupBy('');
        },
      });
    }
    if (revLike && secondNum) {
      presets.push({
        label: `${secondNum.name} vs ${revLike.name}`,
        apply: () => {
          setChartType('scatter');
          setXColumn(secondNum.name);
          setYColumn(revLike.name);
          setGroupBy('');
        },
      });
    }
    if (revLike) {
      presets.push({
        label: `${revLike.name} Distribution`,
        apply: () => {
          setChartType('histogram');
          setXColumn(revLike.name);
          setGroupBy('');
        },
      });
    }
    return presets;
  }, [columns, categoricalCols, numericCols]);

  const handlePin = () => {
    if (!chartRes) return;
    onPinChart({
      id: `pin_${Date.now()}`,
      title: chartRes.config.title,
      chartType: chartRes.config.chartType,
      data: chartRes.data,
      xKey: chartType === 'scatter' ? xColumn : 'label',
      yKey: chartRes.seriesKeys[0] ?? 'value',
      seriesKeys: chartRes.seriesKeys,
      summaryNote: chartRes.summaryNote,
      createdAt: new Date().toISOString(),
    });
    setPinnedFeedback(true);
    setTimeout(() => setPinnedFeedback(false), 2200);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900 text-balance">
            Smart Visualization Studio
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Build interactive charts with server-side aggregation, download high-resolution PNGs, or pin visuals to your report.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {chartType !== 'heatmap' && chartRes && (
            <button
              type="button"
              onClick={handlePin}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {pinnedFeedback ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <BookmarkPlus className="h-3.5 w-3.5 text-slate-500" />
              )}
              {pinnedFeedback ? 'Pinned to Report' : 'Pin to Report'}
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              downloadChartContainerAsPNG(
                chartContainerRef.current,
                chartRes?.config.title || `${dataset.name}_chart`
              )
            }
            disabled={chartType === 'heatmap' || !chartRes}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            Export PNG
          </button>
        </div>
      </div>

      {/* Smart Presets Bar */}
      {smartPresets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Suggested views:</span>
          {smartPresets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={p.apply}
              className="rounded-md border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-700 transition-colors hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap shrink-0"
            >
              {p.label}
            </button>
          ))}
        </div>
      )}

      {/* Main Split: Configuration Panel + Chart Stage */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">Chart Type</label>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {CHART_TYPES.map((ct) => (
                <button
                  key={ct.id}
                  type="button"
                  onClick={() => handleSelectChartType(ct.id)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    chartType === ct.id
                      ? 'bg-[#1D4ED8] text-white'
                      : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {ct.label}
                </button>
              ))}
            </div>
          </div>

          {chartType !== 'heatmap' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  {chartType === 'histogram'
                    ? 'Numeric Column'
                    : chartType === 'pie'
                      ? 'Category Slice'
                      : 'X-Axis Column'}
                </label>
                <select
                  value={xColumn}
                  onChange={(e) => setXColumn(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                >
                  {(chartType === 'scatter' || chartType === 'histogram' ? numericCols : columns).map((c) => (
                    <option key={c.name} value={c.name}>
                      {c.name} ({c.type})
                    </option>
                  ))}
                </select>
              </div>

              {chartType !== 'histogram' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    {chartType === 'pie' ? 'Slice Metric' : 'Y-Axis Metric'}
                  </label>
                  <select
                    value={yColumn}
                    onChange={(e) => setYColumn(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                  >
                    {chartType !== 'scatter' && <option value="">Row Count</option>}
                    {numericCols.map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(chartType === 'bar' || chartType === 'line' || chartType === 'pie') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">Aggregation</label>
                  <select
                    value={aggregation}
                    onChange={(e) => setAggregation(e.target.value as AggregationOp)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                  >
                    <option value="sum">Sum</option>
                    <option value="avg">Average (Mean)</option>
                    <option value="count">Record Count</option>
                    <option value="max">Maximum</option>
                    <option value="min">Minimum</option>
                  </select>
                </div>
              )}

              {(chartType === 'bar' || chartType === 'line') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Segment / Color By (Optional)
                  </label>
                  <select
                    value={groupBy}
                    onChange={(e) => setGroupBy(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
                  >
                    <option value="">None (Single Series)</option>
                    {categoricalCols
                      .filter((c) => c.name !== xColumn && c.uniqueCount <= 12)
                      .map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {(chartType === 'bar' || chartType === 'pie') && (
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-medium text-slate-700">Top Categories</label>
                    <span className="font-mono text-slate-500 tabular-nums">{topN}</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={24}
                    value={topN}
                    onChange={(e) => setTopN(Number(e.target.value))}
                    className="mt-2 w-full accent-[#1D4ED8]"
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Chart Viewport */}
        <div className="flex flex-col rounded-lg border border-slate-200 bg-white p-6 lg:col-span-9">
          <div className="border-b border-slate-100 pb-4">
            <h2 className="font-display text-base font-semibold text-slate-900">
              {chartType === 'heatmap'
                ? 'Correlation Matrix Heatmap'
                : chartRes?.config.title || 'Interactive Chart'}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {chartType === 'heatmap'
                ? 'Pairwise Pearson correlations across all numeric columns.'
                : chartRes?.summaryNote || 'Configure axes on the left to inspect data.'}
            </p>
          </div>

          {error && (
            <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div ref={chartContainerRef} className="mt-6 flex-1 min-h-[420px] w-full">
            {chartType === 'heatmap' ? (
              profile && profile.correlations.columns.length >= 2 ? (
                <div className="overflow-x-auto">
                  <table className="border-collapse font-mono text-xs tabular-nums">
                    <thead>
                      <tr>
                        <th className="p-2" />
                        {profile.correlations.columns.map((c) => (
                          <th key={c} className="px-2 py-2 text-center font-sans text-xs font-medium text-slate-700">
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {profile.correlations.columns.map((rowCol, i) => (
                        <tr key={rowCol}>
                          <td className="pr-3 py-2 font-sans text-xs font-medium text-slate-700">{rowCol}</td>
                          {profile.correlations.columns.map((col, j) => {
                            const r = profile.correlations.matrix[i]?.[j] ?? 0;
                            const abs = Math.abs(r);
                            const bg =
                              abs >= 0.75
                                ? r > 0
                                  ? '#1D4ED8'
                                  : '#BE123C'
                                : abs >= 0.45
                                  ? r > 0
                                    ? '#60A5FA'
                                    : '#FB7185'
                                  : abs >= 0.2
                                    ? r > 0
                                      ? '#DBEAFE'
                                      : '#FFE4E6'
                                    : '#F8FAFC';
                            const color = abs >= 0.65 ? '#FFFFFF' : '#0F172A';
                            return (
                              <td key={col} className="p-1">
                                <div
                                  className="flex h-11 w-16 items-center justify-center rounded font-medium"
                                  style={{ backgroundColor: bg, color }}
                                >
                                  {r.toFixed(2)}
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="py-24 text-center text-xs text-slate-500">
                  At least two numeric columns are required to render a correlation heatmap.
                </p>
              )
            ) : loading ? (
              <div className="flex h-[400px] items-center justify-center text-xs text-slate-500">
                Computing chart aggregation...
              </div>
            ) : !chartRes || chartRes.data.length === 0 ? (
              <div className="flex h-[400px] items-center justify-center text-xs text-slate-500">
                No chartable data points for the current selection.
              </div>
            ) : chartType === 'bar' || chartType === 'histogram' ? (
              <ResponsiveContainer width="100%" height={420}>
                <BarChart data={chartRes.data} margin={{ top: 10, right: 20, left: 10, bottom: 40 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    angle={chartRes.data.length > 7 ? -25 : 0}
                    textAnchor={chartRes.data.length > 7 ? 'end' : 'middle'}
                    interval={0}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  {chartRes.seriesKeys.length > 1 && <Legend wrapperStyle={{ fontSize: '12px' }} />}
                  {chartRes.seriesKeys.map((key, idx) => (
                    <Bar
                      key={key}
                      dataKey={key}
                      fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                      radius={[3, 3, 0, 0]}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            ) : chartType === 'line' ? (
              <ResponsiveContainer width="100%" height={420}>
                <LineChart data={chartRes.data} margin={{ top: 10, right: 20, left: 10, bottom: 32 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    angle={chartRes.data.length > 10 ? -25 : 0}
                    textAnchor={chartRes.data.length > 10 ? 'end' : 'middle'}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  {chartRes.seriesKeys.length > 1 && <Legend wrapperStyle={{ fontSize: '12px' }} />}
                  {chartRes.seriesKeys.map((key, idx) => (
                    <Line
                      key={key}
                      type="monotone"
                      dataKey={key}
                      stroke={CHART_PALETTE[idx % CHART_PALETTE.length]}
                      strokeWidth={2}
                      dot={{ r: 3 }}
                      activeDot={{ r: 5 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            ) : chartType === 'pie' ? (
              <ResponsiveContainer width="100%" height={420}>
                <PieChart>
                  <Pie
                    data={chartRes.data}
                    dataKey={chartRes.seriesKeys[0]}
                    nameKey="label"
                    cx="50%"
                    cy="50%"
                    innerRadius={75}
                    outerRadius={148}
                    paddingAngle={2}
                    label={({ name, percent }) => `${name} (${((percent ?? 0) * 100).toFixed(1)}%)`}
                  >
                    {chartRes.data.map((_, idx) => (
                      <Cell key={idx} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height={420}>
                <ScatterChart margin={{ top: 16, right: 24, left: 12, bottom: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    type="number"
                    dataKey={xColumn}
                    name={xColumn}
                    tick={{ fontSize: 11, fill: '#475569' }}
                    label={{ value: xColumn, position: 'insideBottom', offset: -12, fontSize: 11, fill: '#475569' }}
                  />
                  <YAxis
                    type="number"
                    dataKey={yColumn}
                    name={yColumn}
                    tick={{ fontSize: 11, fill: '#475569' }}
                  />
                  <ZAxis range={[36, 36]} />
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3' }}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E2E8F0',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                  />
                  <Scatter name={`${xColumn} vs ${yColumn}`} data={chartRes.data} fill="#1D4ED8" fillOpacity={0.72} />
                </ScatterChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function buildTitle(
  type: ChartType,
  x: string,
  y: string,
  agg: AggregationOp,
  groupBy: string
): string {
  if (type === 'histogram') return `Distribution of ${x}`;
  if (type === 'scatter') return `${y} vs. ${x}`;
  const metric = agg === 'count' || !y ? 'Record Count' : `${agg.toUpperCase()} of ${y}`;
  return groupBy ? `${metric} by ${x} (Segmented by ${groupBy})` : `${metric} by ${x}`;
}
