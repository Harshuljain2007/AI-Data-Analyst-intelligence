import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertCircle,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  CornerDownLeft,
  Terminal,
  Trash2,
} from 'lucide-react';
import { askDatasetAI } from '../services/api';
import type {
  ChatMessage,
  ColumnType,
  DataRow,
  DatasetProfile,
  DatasetSummary,
  PinnedChart,
  ReproducibilityStep,
} from '../types/analytics';

interface AIChatViewProps {
  dataset: DatasetSummary;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile | null;
  messages: ChatMessage[];
  onMessagesChange: (messages: ChatMessage[]) => void;
  onPinChart: (chart: PinnedChart) => void;
  onLogStep: (step: {
    category: ReproducibilityStep['category'];
    action: string;
    resultSummary: string;
  }) => void;
}

export function AIChatView({
  dataset,
  columns,
  rows,
  profile,
  messages,
  onMessagesChange,
  onPinChart,
  onLogStep,
}: AIChatViewProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  // Tailored starter questions based on actual dataset columns
  const starterPrompts = useMemo(() => {
    if (!profile) return [];
    const cols = profile.columns;
    const names = cols.map((c) => c.name.toLowerCase());
    if (names.includes('revenue') && names.includes('product')) {
      return [
        'Which product generated the highest total revenue and profit?',
        'Which month had the lowest sales, and how did revenue trend overall?',
        'Predict the next 3 months of revenue using linear trend forecasting.',
        'Find unusual outlier transactions in Revenue and explain what stands out.',
      ];
    }
    if (names.includes('churned')) {
      return [
        'Compare average Usage_Score and Support_Tickets between churned and retained accounts.',
        'Which Contract_Type has the highest count of churned customers?',
        'What is the correlation between Usage_Score and NPS_Score?',
        'Find outlier accounts with unusually high Monthly_Spend or Support_Tickets.',
      ];
    }
    const numCol = cols.find((c) => c.type === 'numeric')?.name;
    const catCol = cols.find((c) => c.type === 'categorical' && c.uniqueCount <= 20)?.name;
    const secondNum = cols.filter((c) => c.type === 'numeric')[1]?.name;
    return [
      numCol && catCol ? `Which ${catCol} has the highest average ${numCol}?` : `Summarize the main statistics of this dataset.`,
      numCol ? `Detect statistical outliers in ${numCol}.` : `Show the top 10 records.`,
      numCol && secondNum ? `What is the Pearson correlation between ${numCol} and ${secondNum}?` : `Show value counts for the key categories.`,
    ];
  }, [profile]);

  const sendQuestion = async (questionText: string) => {
    const q = questionText.trim();
    if (!q || sending || !profile) return;

    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: q,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = [...messages, userMsg];
    onMessagesChange(nextHistory);
    setInput('');
    setSending(true);

    try {
      const compactHistory = messages.map((m) => ({ role: m.role, content: m.content }));
      const reply = await askDatasetAI({
        datasetName: dataset.name,
        question: q,
        history: compactHistory,
        columns,
        rows,
        profile,
      });
      const aiMsg: ChatMessage = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        timestamp: new Date().toISOString(),
        ...reply,
      };
      onMessagesChange([...nextHistory, aiMsg]);
      if (reply.traces && reply.traces.length > 0) {
        onLogStep({
          category: 'query',
          action: `AI Data Query: "${q.slice(0, 100)}"`,
          resultSummary: `Executed ${reply.traces.map((t) => t.toolName).join(', ')}`,
        });
      }
    } catch (err) {
      const errMsg: ChatMessage = {
        id: `e_${Date.now()}`,
        role: 'assistant',
        content: '',
        error: err instanceof Error ? err.message : 'Unable to complete AI analysis.',
        timestamp: new Date().toISOString(),
      };
      onMessagesChange([...nextHistory, errMsg]);
    } finally {
      setSending(false);
    }
  };

  const toggleTrace = (id: string) => {
    setExpandedTraces((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="flex h-[calc(100vh-8.5rem)] flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            AI Data Analyst Chat
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Ask questions in natural language. Gemini routes each query to validated statistical functions and explains the exact computed figures.
          </p>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={() => onMessagesChange([])}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear Conversation
          </button>
        )}
      </div>

      {/* Conversation Stream */}
      <div className="flex-1 overflow-y-auto py-6">
        {messages.length === 0 ? (
          <div className="mx-auto max-w-2xl py-8">
            <h2 className="font-display text-base font-semibold text-slate-900">
              Query {dataset.name}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              {dataset.rowCount.toLocaleString()} records · {dataset.columnCount} columns ready for deterministic aggregation, filtering, anomaly detection, and trend forecasting.
            </p>
            <div className="mt-5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {starterPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => sendQuestion(prompt)}
                  className="rounded-lg border border-slate-200 bg-white p-4 text-left text-xs leading-relaxed text-slate-800 transition-colors hover:border-[#1D4ED8] hover:bg-blue-50/30"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-6">
            {messages.map((msg) => (
              <div key={msg.id} className={msg.role === 'user' ? 'flex justify-end' : ''}>
                {msg.role === 'user' ? (
                  <div className="max-w-xl rounded-lg bg-[#0F172A] px-4 py-3 text-sm text-white">
                    {msg.content}
                  </div>
                ) : (
                  <div className="space-y-4 rounded-lg border border-slate-200 bg-white p-5">
                    {msg.error ? (
                      <div className="flex items-start gap-2 text-xs text-red-700">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{msg.error}</span>
                      </div>
                    ) : (
                      <div className="space-y-2.5 text-sm leading-relaxed text-slate-800 whitespace-pre-line">
                        {msg.content}
                      </div>
                    )}

                    {/* Inline Chart from Deterministic Tool */}
                    {msg.chart && msg.chart.data.length > 0 && (
                      <div className="border-t border-slate-100 pt-4">
                        <div className="mb-3 flex items-center justify-between gap-2">
                          <h3 className="font-display text-xs font-semibold text-slate-800">
                            {msg.chart.title}
                          </h3>
                          <button
                            type="button"
                            onClick={() =>
                              onPinChart({
                                id: `chat_pin_${Date.now()}`,
                                title: msg.chart!.title,
                                chartType: msg.chart!.chartType,
                                data: msg.chart!.data.map((d) => ({
                                  label: String(d[msg.chart!.xKey]),
                                  [msg.chart!.yKey]: Number(d[msg.chart!.yKey]),
                                })),
                                xKey: 'label',
                                yKey: msg.chart!.yKey,
                                seriesKeys: [msg.chart!.yKey],
                                summaryNote: 'Generated via AI Data Chat deterministic analysis',
                                createdAt: new Date().toISOString(),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#1D4ED8] hover:text-[#1D4ED8] whitespace-nowrap"
                          >
                            <BookmarkPlus className="h-3 w-3" />
                            Pin to Report
                          </button>
                        </div>
                        <div className="h-56 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            {msg.chart.chartType === 'line' ? (
                              <LineChart data={msg.chart.data} margin={{ top: 6, right: 16, left: 4, bottom: 20 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                                <XAxis dataKey={msg.chart.xKey} tick={{ fontSize: 10, fill: '#64748B' }} />
                                <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                                <Line
                                  type="monotone"
                                  dataKey={msg.chart.yKey}
                                  stroke="#1D4ED8"
                                  strokeWidth={2}
                                  dot={{ r: 3 }}
                                />
                              </LineChart>
                            ) : msg.chart.chartType === 'scatter' ? (
                              <ScatterChart margin={{ top: 8, right: 16, left: 4, bottom: 16 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                                <XAxis type="number" dataKey={msg.chart.xKey} tick={{ fontSize: 10, fill: '#64748B' }} />
                                <YAxis type="number" dataKey={msg.chart.yKey} tick={{ fontSize: 10, fill: '#64748B' }} />
                                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                                <Scatter data={msg.chart.data} fill="#1D4ED8" fillOpacity={0.75} />
                              </ScatterChart>
                            ) : (
                              <BarChart data={msg.chart.data} margin={{ top: 6, right: 16, left: 4, bottom: 24 }}>
                                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                                <XAxis
                                  dataKey={msg.chart.xKey}
                                  tick={{ fontSize: 10, fill: '#64748B' }}
                                  angle={msg.chart.data.length > 5 ? -20 : 0}
                                  textAnchor={msg.chart.data.length > 5 ? 'end' : 'middle'}
                                />
                                <YAxis tick={{ fontSize: 10, fill: '#64748B' }} />
                                <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                                <Bar dataKey={msg.chart.yKey} fill="#1D4ED8" radius={[3, 3, 0, 0]} />
                              </BarChart>
                            )}
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}

                    {/* Expandable Computation Proof */}
                    {msg.traces && msg.traces.length > 0 && (
                      <div className="border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          onClick={() => toggleTrace(msg.id)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 transition-colors hover:text-slate-900"
                        >
                          <Terminal className="h-3.5 w-3.5" />
                          Verified Computation ({msg.traces.length}{' '}
                          {msg.traces.length === 1 ? 'function' : 'functions'} executed)
                          {expandedTraces[msg.id] ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {expandedTraces[msg.id] && (
                          <div className="mt-3 space-y-3">
                            {msg.traces.map((tr, i) => (
                              <div key={i} className="rounded-md bg-slate-50 p-3 text-xs">
                                <div className="font-mono text-[11px] font-medium text-[#1D4ED8]">
                                  {tr.toolName}({JSON.stringify(tr.arguments)})
                                </div>
                                <p className="mt-1 text-slate-600">{tr.summary}</p>
                                {tr.rows && tr.rows.length > 0 && (
                                  <div className="mt-2 overflow-x-auto">
                                    <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                                      <thead>
                                        <tr className="border-b border-slate-200 text-slate-500">
                                          {Object.keys(tr.rows[0]).map((k) => (
                                            <th key={k} className="px-2 py-1 text-left font-medium">
                                              {k}
                                            </th>
                                          ))}
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200/60">
                                        {tr.rows.map((r, rIdx) => (
                                          <tr key={rIdx}>
                                            {Object.values(r).map((v, cIdx) => (
                                              <td key={cIdx} className="px-2 py-1 text-slate-800">
                                                {typeof v === 'number' ? v.toLocaleString() : String(v ?? '—')}
                                              </td>
                                            ))}
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Follow-up suggestions */}
                    {msg.followUps && msg.followUps.length > 0 && (
                      <div className="border-t border-slate-100 pt-3">
                        <p className="text-[11px] font-medium text-slate-400">Suggested follow-ups</p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {msg.followUps.map((f, idx) => (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => sendQuestion(f)}
                              className="rounded-md border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-left text-xs text-slate-700 transition-colors hover:border-[#1D4ED8] hover:bg-white hover:text-[#1D4ED8]"
                            >
                              {f}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {sending && (
              <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 text-xs text-slate-500">
                Routing query to validated dataset functions and synthesizing results...
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Input Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendQuestion(input);
        }}
        className="border-t border-slate-200 bg-[#F8FAFC] pt-4"
      >
        <div className="mx-auto flex max-w-3xl items-center gap-2 rounded-lg border border-slate-300 bg-white p-1.5 focus-within:border-[#1D4ED8]">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask a question about ${dataset.name}...`}
            disabled={sending}
            className="flex-1 bg-transparent px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            <span>Analyze</span>
            <CornerDownLeft className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
}
