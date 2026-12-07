import React, { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { downloadExcelWorkbook, generateReportAPI } from '../services/api';
import { saveReportToFirestore } from '../services/firestoreService';
import type {
  ChatMessage,
  DataRow,
  DatasetProfile,
  DatasetSummary,
  GeneratedReport,
  ModelEvaluationResult,
  PinnedChart,
  ReproducibilityStep,
} from '../types/analytics';
import { exportReportAsPDF } from '../utils/exportReport';

interface ReportViewProps {
  dataset: DatasetSummary;
  rows: DataRow[];
  profile: DatasetProfile | null;
  report: GeneratedReport | null;
  onReportGenerated: (report: GeneratedReport) => void;
  pinnedCharts: PinnedChart[];
  onRemovePinnedChart: (id: string) => void;
  latestML: ModelEvaluationResult | null;
  chatMessages: ChatMessage[];
  reproducibilityLog: ReproducibilityStep[];
  onLogStep: (step: {
    category: ReproducibilityStep['category'];
    action: string;
    resultSummary: string;
  }) => void;
}

export function ReportView({
  dataset,
  rows,
  profile,
  report,
  onReportGenerated,
  pinnedCharts,
  onRemovePinnedChart,
  latestML,
  chatMessages,
  reproducibilityLog,
  onLogStep,
}: ReportViewProps) {
  const { user } = useAuth();
  const [generating, setGenerating] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleGenerate = async () => {
    if (!profile || !user) return;
    setGenerating(true);
    setError(null);
    try {
      const chatHighlights = chatMessages
        .filter((m) => m.role === 'assistant' && m.content && !m.error)
        .slice(-4)
        .map((m) => m.content.slice(0, 260));
      const created = await generateReportAPI({
        datasetId: dataset.id,
        datasetName: dataset.name,
        profile,
        mlSummary: latestML,
        chatHighlights,
      });
      const saved = await saveReportToFirestore(user.uid, dataset.id, created);
      onReportGenerated(saved);
      onLogStep({
        category: 'report',
        action: 'Generated Executive Report',
        resultSummary: saved.title,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate executive report.');
    } finally {
      setGenerating(false);
    }
  };

  const handleExportPDF = () => {
    if (!report || !profile) return;
    exportReportAsPDF({
      report,
      profile,
      mlResult: latestML,
      reproducibilityLog,
    });
  };

  const handleExportExcel = async () => {
    if (!profile) return;
    setExportingExcel(true);
    setError(null);
    try {
      await downloadExcelWorkbook({
        datasetName: dataset.name,
        rows,
        profile,
        report,
        reproducibilityLog,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel export failed.');
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Executive Report Generator
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Synthesize statistical profiles, pinned charts, ML benchmarks, and reproducibility logs into downloadable PDF and Excel deliverables.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={exportingExcel || !profile}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            {exportingExcel ? 'Building Workbook...' : 'Export Excel (.xlsx)'}
          </button>

          {report && (
            <button
              type="button"
              onClick={handleExportPDF}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FileText className="h-3.5 w-3.5 text-[#1D4ED8]" />
              Export PDF
            </button>
          )}

          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating || !profile}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {generating ? (
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Wand2 className="h-3.5 w-3.5" />
            )}
            {generating ? 'Drafting Report...' : report ? 'Regenerate Report' : 'Generate AI Report'}
          </button>
        </div>
      </div>

      {/* Included Inputs Summary Strip */}
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
        <span className="font-medium text-slate-900">Report context:</span>
        <span className="font-mono tabular-nums">{dataset.rowCount.toLocaleString()} records</span>
        <span aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">
          Quality {profile ? `${profile.quality.overallScore}/100` : '—'}
        </span>
        <span aria-hidden="true">·</span>
        <span>{pinnedCharts.length} pinned chart(s)</span>
        <span aria-hidden="true">·</span>
        <span>{latestML ? `ML model: ${latestML.algorithmLabel}` : 'No ML model trained yet'}</span>
        <span aria-hidden="true">·</span>
        <span>{reproducibilityLog.length} logged audit steps</span>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Report Document Canvas */}
      {!report ? (
        <div className="rounded-lg border border-slate-200 bg-white px-8 py-16 text-center">
          <FileText className="mx-auto h-8 w-8 text-slate-400" />
          <h2 className="mt-4 font-display text-base font-semibold text-slate-900">
            Generate a Boardroom-Ready Analytical Report
          </h2>
          <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
            Click Generate AI Report to synthesize an Executive Summary, Key Findings with exact figures, Data Quality Assessment, and Strategic Recommendations directly from your computed dataset profile. You can also export the multi-sheet Excel workbook immediately at any time.
          </p>
        </div>
      ) : (
        <article className="mx-auto max-w-4xl space-y-8 rounded-lg border border-slate-200 bg-white p-8 lg:p-10">
          {/* Document Title Header */}
          <header className="border-b border-slate-200 pb-6">
            <p className="font-mono text-xs font-medium text-[#1D4ED8]">
              MERIDIAN EXECUTIVE ANALYTICAL REPORT
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 text-balance">
              {report.title}
            </h2>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 font-mono text-xs text-slate-500 tabular-nums">
              <span>{report.datasetName}</span>
              <span aria-hidden="true">·</span>
              <span>{profile?.rowCount.toLocaleString()} rows × {profile?.columnCount} columns</span>
              <span aria-hidden="true">·</span>
              <span>Quality {profile?.quality.overallScore}/100</span>
              <span aria-hidden="true">·</span>
              <span>Generated {new Date(report.generatedAt).toLocaleString()}</span>
            </div>
          </header>

          {/* 01. Executive Summary */}
          <section>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              01. Executive Summary
            </h3>
            <p className="mt-2.5 text-sm leading-7 text-slate-700">{report.executiveSummary}</p>
          </section>

          {/* 02. Key Findings */}
          <section>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              02. Key Analytical Findings
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
              {report.keyFindings.map((item, idx) => (
                <div key={idx} className="rounded-lg border border-slate-200 bg-slate-50/50 p-4">
                  <p className="font-mono text-sm font-semibold text-[#1D4ED8] tabular-nums">
                    {item.metric}
                  </p>
                  <p className="mt-1 font-display text-sm font-semibold text-slate-900">
                    {item.heading}
                  </p>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{item.detail}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 03. Pinned Visualizations */}
          {pinnedCharts.length > 0 && (
            <section>
              <h3 className="font-display text-sm font-semibold text-slate-900">
                03. Attached Visualizations
              </h3>
              <div className="mt-3 grid grid-cols-1 gap-5 md:grid-cols-2">
                {pinnedCharts.map((ch) => (
                  <div key={ch.id} className="rounded-lg border border-slate-200 p-4">
                    <div className="mb-3 flex items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">{ch.title}</p>
                        <p className="text-[11px] text-slate-500">{ch.summaryNote}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemovePinnedChart(ch.id)}
                        className="text-slate-400 hover:text-red-600"
                        aria-label="Remove pinned chart"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="h-44 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        {ch.chartType === 'line' ? (
                          <LineChart data={ch.data}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                            <XAxis dataKey={ch.xKey} tick={{ fontSize: 9, fill: '#64748B' }} />
                            <YAxis tick={{ fontSize: 9, fill: '#64748B' }} />
                            <Tooltip contentStyle={{ fontSize: '11px' }} />
                            <Line type="monotone" dataKey={ch.yKey} stroke="#1D4ED8" strokeWidth={2} dot={false} />
                          </LineChart>
                        ) : (
                          <BarChart data={ch.data}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                            <XAxis dataKey={ch.xKey} tick={{ fontSize: 9, fill: '#64748B' }} />
                            <YAxis tick={{ fontSize: 9, fill: '#64748B' }} />
                            <Tooltip contentStyle={{ fontSize: '11px' }} />
                            <Bar dataKey={ch.yKey} fill="#1D4ED8" radius={[2, 2, 0, 0]} />
                          </BarChart>
                        )}
                      </ResponsiveContainer>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 04. Data Quality & Statistical Observations */}
          <section>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              {pinnedCharts.length > 0 ? '04' : '03'}. Data Quality & Statistical Observations
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-700">
              {report.dataQualityAssessment}
            </p>
            <ul className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-xs leading-relaxed text-slate-700">
              {report.statisticalObservations.map((obs, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="font-mono text-slate-400 tabular-nums">0{idx + 1}.</span>
                  <span>{obs}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* 05. Strategic Recommendations */}
          <section>
            <h3 className="font-display text-sm font-semibold text-slate-900">
              {pinnedCharts.length > 0 ? '05' : '04'}. Strategic Recommendations
            </h3>
            <div className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200">
              {report.strategicRecommendations.map((rec, idx) => (
                <div key={idx} className="flex flex-wrap items-start justify-between gap-4 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-slate-900">{rec.action}</p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">{rec.rationale}</p>
                  </div>
                  <span
                    className={`font-mono text-xs font-medium whitespace-nowrap shrink-0 ${
                      rec.priority === 'High'
                        ? 'text-red-700'
                        : rec.priority === 'Medium'
                          ? 'text-amber-700'
                          : 'text-slate-500'
                    }`}
                  >
                    {rec.priority} Priority
                  </span>
                </div>
              ))}
            </div>
          </section>
        </article>
      )}
    </div>
  );
}
