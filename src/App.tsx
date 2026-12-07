import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BrainCircuit,
  Database,
  FileSpreadsheet,
  FileText,
  LineChart,
  LogOut,
  Menu,
  MessageSquareText,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AIChatView } from './components/AIChatView';
import { DatasetStudioView } from './components/DatasetStudioView';
import { EDAView } from './components/EDAView';
import { LoginScreen } from './components/LoginScreen';
import { MLLabView } from './components/MLLabView';
import { ReportView } from './components/ReportView';
import { UploadModal, type UploadedDatasetPayload } from './components/UploadModal';
import { VisualizationView } from './components/VisualizationView';
import { useAuth } from './context/AuthContext';
import { computeDatasetProfile } from './services/api';
import {
  appendReproducibilityStep,
  clearAllUserDatasets,
  deleteUserDataset,
  listUserDatasets,
  loadFullDatasetFromFirestore,
} from './services/firestoreService';
import type {
  ChatMessage,
  ColumnType,
  DataRow,
  DatasetProfile,
  DatasetSummary,
  GeneratedReport,
  MLTrainResponse,
  PinnedChart,
  ReproducibilityStep,
} from './types/analytics';

type ModuleId = 'datasets' | 'eda' | 'visualize' | 'chat' | 'ml' | 'reports';

interface LoadedDatasetData {
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile;
  reproducibilityLog: ReproducibilityStep[];
}

const NAV_ITEMS: Array<{
  id: ModuleId;
  label: string;
  breadcrumb: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'datasets', label: 'Dataset Studio', breadcrumb: 'Dataset Management & Cleaning', icon: Database },
  { id: 'eda', label: 'Exploratory EDA', breadcrumb: 'Automated Statistical Profile', icon: BarChart3 },
  { id: 'visualize', label: 'Visualizations', breadcrumb: 'Smart Visualization Studio', icon: LineChart },
  { id: 'chat', label: 'AI Data Chat', breadcrumb: 'Conversational Query Engine', icon: MessageSquareText },
  { id: 'ml', label: 'Machine Learning', breadcrumb: 'Model Training & Evaluation', icon: BrainCircuit },
  { id: 'reports', label: 'Executive Reports', breadcrumb: 'Automated PDF & Excel Export', icon: FileText },
];

export default function App() {
  const { user, authReady, logout } = useAuth();

  const [activeModule, setActiveModule] = useState<ModuleId>('datasets');
  const [datasets, setDatasets] = useState<DatasetSummary[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [activeDatasetId, setActiveDatasetId] = useState<string>('');
  const [loadedByDataset, setLoadedByDataset] = useState<Record<string, LoadedDatasetData>>({});
  const [datasetLoading, setDatasetLoading] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  // Per-dataset session state for Chat, Pinned Charts, ML Models, and Reports
  const [chatByDataset, setChatByDataset] = useState<Record<string, ChatMessage[]>>({});
  const [pinnedByDataset, setPinnedByDataset] = useState<Record<string, PinnedChart[]>>({});
  const [mlByDataset, setMlByDataset] = useState<Record<string, MLTrainResponse | null>>({});
  const [reportByDataset, setReportByDataset] = useState<Record<string, GeneratedReport | null>>({});

  // Reset all workspace state whenever user changes / signs out
  useEffect(() => {
    if (!user) {
      setDatasets([]);
      setActiveDatasetId('');
      setLoadedByDataset({});
      setChatByDataset({});
      setPinnedByDataset({});
      setMlByDataset({});
      setReportByDataset({});
      setGlobalError(null);
      setConfirmClearAll(false);
      return;
    }

    let cancelled = false;
    setDatasetsLoading(true);
    setGlobalError(null);
    listUserDatasets(user.uid)
      .then((list) => {
        if (cancelled) return;
        setDatasets(list);
        setActiveDatasetId(list[0]?.id ?? '');
      })
      .catch((err) => {
        if (!cancelled) {
          setGlobalError(err instanceof Error ? err.message : 'Unable to load workspace datasets.');
        }
      })
      .finally(() => {
        if (!cancelled) setDatasetsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user]);

  // Load dataset chunks + statistical profile from Firestore when selecting an uncached dataset
  useEffect(() => {
    if (!user || !activeDatasetId) return;
    if (loadedByDataset[activeDatasetId]) return;

    let cancelled = false;
    setDatasetLoading(true);
    setGlobalError(null);

    loadFullDatasetFromFirestore(user.uid, activeDatasetId)
      .then(async (loaded) => {
        const computedProfile = await computeDatasetProfile(
          activeDatasetId,
          loaded.columns,
          loaded.rows
        );
        if (cancelled) return;
        setLoadedByDataset((prev) => ({
          ...prev,
          [activeDatasetId]: {
            columns: loaded.columns,
            rows: loaded.rows,
            profile: computedProfile,
            reproducibilityLog: loaded.reproducibilityLog,
          },
        }));
        if (loaded.latestReport) {
          setReportByDataset((prev) => ({
            ...prev,
            [activeDatasetId]: loaded.latestReport,
          }));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setGlobalError(err instanceof Error ? err.message : 'Unable to load dataset records.');
        }
      })
      .finally(() => {
        if (!cancelled) setDatasetLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, activeDatasetId, loadedByDataset]);

  const handleLogStep = useCallback(
    async (step: {
      category: ReproducibilityStep['category'];
      action: string;
      resultSummary: string;
    }) => {
      if (!user || !activeDatasetId) return;
      try {
        const saved = await appendReproducibilityStep(user.uid, activeDatasetId, step);
        setLoadedByDataset((prev) => {
          const curr = prev[activeDatasetId];
          if (!curr) return prev;
          return {
            ...prev,
            [activeDatasetId]: {
              ...curr,
              reproducibilityLog: [saved, ...curr.reproducibilityLog],
            },
          };
        });
      } catch (err) {
        console.error('Failed to persist audit step:', err);
      }
    },
    [user, activeDatasetId]
  );

  // Auth loading gate
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] text-slate-600">
        <div className="text-center">
          <p className="font-display text-lg font-bold tracking-tight text-slate-900">Meridian</p>
          <p className="mt-2 text-xs text-slate-500">Verifying workspace session...</p>
        </div>
      </div>
    );
  }

  // Require Google Sign-In before showing workspace
  if (!user) {
    return <LoginScreen />;
  }

  const activeDataset = datasets.find((d) => d.id === activeDatasetId) ?? null;
  const activeLoaded = activeDatasetId ? loadedByDataset[activeDatasetId] ?? null : null;
  const activeNav = NAV_ITEMS.find((n) => n.id === activeModule) ?? NAV_ITEMS[0];

  const handleDatasetUploaded = (payload: UploadedDatasetPayload) => {
    setDatasets((prev) => [payload.summary, ...prev]);
    setLoadedByDataset((prev) => ({
      ...prev,
      [payload.summary.id]: {
        columns: payload.columns,
        rows: payload.rows,
        profile: payload.profile,
        reproducibilityLog: [payload.step],
      },
    }));
    setActiveDatasetId(payload.summary.id);
    setActiveModule('datasets');
    setGlobalError(null);
  };

  const handleDatasetMutated = (
    updated: DatasetSummary,
    newRows: DataRow[],
    updatedProfile: DatasetProfile,
    step: ReproducibilityStep
  ) => {
    setDatasets((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    setLoadedByDataset((prev) => {
      const curr = prev[updated.id];
      if (!curr) return prev;
      return {
        ...prev,
        [updated.id]: {
          ...curr,
          rows: newRows,
          profile: updatedProfile,
          reproducibilityLog: [step, ...curr.reproducibilityLog],
        },
      };
    });
  };

  const handleDeleteDataset = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteUserDataset(user.uid, id);
      const remaining = datasets.filter((d) => d.id !== id);
      setDatasets(remaining);
      setLoadedByDataset((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (activeDatasetId === id) {
        setActiveDatasetId(remaining[0]?.id ?? '');
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to delete dataset.');
    }
  };

  const handleClearAllDatasets = async () => {
    setClearingAll(true);
    setGlobalError(null);
    try {
      await clearAllUserDatasets(user.uid);
      setDatasets([]);
      setActiveDatasetId('');
      setLoadedByDataset({});
      setChatByDataset({});
      setPinnedByDataset({});
      setMlByDataset({});
      setReportByDataset({});
      setConfirmClearAll(false);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to clear workspace database.');
    } finally {
      setClearingAll(false);
    }
  };

  const handlePinChart = (chart: PinnedChart) => {
    if (!activeDatasetId) return;
    setPinnedByDataset((prev) => ({
      ...prev,
      [activeDatasetId]: [chart, ...(prev[activeDatasetId] ?? [])],
    }));
  };

  const handleRemovePinnedChart = (chartId: string) => {
    if (!activeDatasetId) return;
    setPinnedByDataset((prev) => ({
      ...prev,
      [activeDatasetId]: (prev[activeDatasetId] ?? []).filter((c) => c.id !== chartId),
    }));
  };

  const userInitial = (user.displayName ?? user.email ?? 'A').slice(0, 1).toUpperCase();

  const sidebarContent = (
    <div className="flex h-full flex-col bg-white">
      {/* Wordmark */}
      <div className="flex h-14 items-center justify-between border-b border-slate-200 px-5">
        <span className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
          Meridian
        </span>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-md p-1 text-slate-500 hover:bg-slate-100 lg:hidden"
          aria-label="Close navigation menu"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Module Navigation */}
      <nav className="space-y-1 px-3 py-4" aria-label="Analytics modules">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveModule(item.id);
                setMobileMenuOpen(false);
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-blue-50/80 text-[#1D4ED8]'
                  : 'text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#1D4ED8]' : 'text-slate-400'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Dataset Switcher */}
      <div className="flex flex-1 flex-col overflow-hidden border-t border-slate-200 px-3 py-4">
        <div className="flex items-center justify-between px-2 pb-2">
          <span className="text-[11px] font-semibold text-slate-500">
            Your Datasets ({datasets.length})
          </span>
          <button
            type="button"
            onClick={() => setUploadOpen(true)}
            className="text-[11px] font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
          >
            + Upload
          </button>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
          {datasetsLoading ? (
            <p className="px-2 py-4 text-xs text-slate-400">Loading workspace...</p>
          ) : datasets.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center">
              <p className="text-xs font-medium text-slate-700">No datasets yet</p>
              <p className="mt-1 text-[11px] text-slate-500">
                Upload a CSV or Excel file to start analyzing.
              </p>
            </div>
          ) : (
            datasets.map((ds) => {
              const selected = ds.id === activeDatasetId;
              return (
                <div
                  key={ds.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setActiveDatasetId(ds.id);
                    setMobileMenuOpen(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      setActiveDatasetId(ds.id);
                      setMobileMenuOpen(false);
                    }
                  }}
                  className={`group flex cursor-pointer items-start justify-between gap-2 rounded-lg px-2.5 py-2 transition-colors ${
                    selected ? 'bg-slate-100 text-slate-900' : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{ds.name}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                      {ds.rowCount.toLocaleString()} rows · {ds.qualityScore}%
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleDeleteDataset(ds.id, e)}
                    className="rounded p-1 text-slate-400 opacity-0 transition-opacity hover:text-red-600 group-hover:opacity-100"
                    aria-label={`Delete ${ds.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Inline-confirmed Clear All Datasets control */}
        {datasets.length > 0 && (
          <div className="mt-3 border-t border-slate-100 pt-3">
            {confirmClearAll ? (
              <div className="space-y-2 rounded-lg border border-red-200 bg-red-50/70 p-2.5">
                <p className="text-[11px] font-medium text-red-800">
                  Delete all {datasets.length} datasets permanently?
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={clearingAll}
                    onClick={handleClearAllDatasets}
                    className="flex-1 rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {clearingAll ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                  <button
                    type="button"
                    disabled={clearingAll}
                    onClick={() => setConfirmClearAll(false)}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-700"
              >
                <Trash2 className="h-3 w-3" />
                Clear Workspace Database
              </button>
            )}
          </div>
        )}
      </div>

      {/* Signed-in User Account Footer */}
      <div className="border-t border-slate-200 px-3.5 py-3">
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName ?? 'User avatar'}
                referrerPolicy="no-referrer"
                className="h-7 w-7 shrink-0 rounded-full border border-slate-200 object-cover"
              />
            ) : (
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
                {userInitial}
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-slate-900">
                {user.displayName ?? 'Analyst'}
              </p>
              <p className="truncate text-[11px] text-slate-500">{user.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => logout()}
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-900"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Fixed Sidebar (252px) */}
      <aside className="hidden w-[252px] shrink-0 border-r border-slate-200 lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-[264px] border-r border-slate-200 bg-white shadow-xl">
            {sidebarContent}
          </div>
          <button
            type="button"
            className="flex-1 bg-slate-900/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation backdrop"
          />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Contextual Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-5 backdrop-blur-xs lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs text-slate-500">
              <span className="max-w-[200px] truncate font-medium text-slate-900 sm:max-w-[280px]">
                {activeDataset?.name ?? 'Empty Workspace'}
              </span>
              <span aria-hidden="true">/</span>
              <span className="truncate text-slate-500">{activeNav.breadcrumb}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5 text-slate-500" />
              Upload Dataset
            </button>
            {activeDataset && (
              <button
                type="button"
                onClick={() => setActiveModule('reports')}
                className="hidden items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] whitespace-nowrap shrink-0 sm:inline-flex"
              >
                <FileText className="h-3.5 w-3.5" />
                Export Report
              </button>
            )}
          </div>
        </header>

        {/* Main Viewport */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-5 py-6 lg:px-8 lg:py-8">
          {globalError && (
            <div className="mb-5 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              <span>{globalError}</span>
              <button
                type="button"
                onClick={() => setGlobalError(null)}
                className="font-medium underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {datasetsLoading ? (
            <div className="rounded-lg border border-slate-200 bg-white px-8 py-16 text-center">
              <p className="text-sm text-slate-600">Loading your private cloud workspace...</p>
            </div>
          ) : !activeDataset ? (
            <div className="mx-auto mt-8 max-w-xl rounded-xl border border-slate-200 bg-white px-8 py-14 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 text-[#1D4ED8]">
                <FileSpreadsheet className="h-6 w-6" />
              </div>
              <h1 className="mt-5 font-display text-xl font-semibold tracking-tight text-slate-900">
                Your Workspace Database Is Clean
              </h1>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-600">
                Upload a CSV, TSV, or Excel workbook to begin automated exploratory data analysis,
                interactive charting, natural-language querying, machine learning, and report exports.
              </p>
              <div className="mt-6 flex items-center justify-center">
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF]"
                >
                  <Upload className="h-4 w-4" />
                  Upload CSV or Excel File
                </button>
              </div>
              <p className="mt-5 font-mono text-[11px] text-slate-400">
                Stored privately under {user.email}
              </p>
            </div>
          ) : (
            <>
              {activeModule === 'datasets' && (
                <DatasetStudioView
                  dataset={activeDataset}
                  columns={activeLoaded?.columns ?? []}
                  rows={activeLoaded?.rows ?? []}
                  reproducibilityLog={activeLoaded?.reproducibilityLog ?? []}
                  loading={datasetLoading && !activeLoaded}
                  profile={activeLoaded?.profile ?? null}
                  onDatasetMutated={handleDatasetMutated}
                  onOpenUpload={() => setUploadOpen(true)}
                />
              )}

              {activeModule === 'eda' && (
                <EDAView
                  dataset={activeDataset}
                  profile={activeLoaded?.profile ?? null}
                  loading={datasetLoading && !activeLoaded}
                />
              )}

              {activeModule === 'visualize' && (
                <VisualizationView
                  dataset={activeDataset}
                  columns={activeLoaded?.columns ?? []}
                  rows={activeLoaded?.rows ?? []}
                  profile={activeLoaded?.profile ?? null}
                  onPinChart={handlePinChart}
                />
              )}

              {activeModule === 'chat' && (
                <AIChatView
                  dataset={activeDataset}
                  columns={activeLoaded?.columns ?? []}
                  rows={activeLoaded?.rows ?? []}
                  profile={activeLoaded?.profile ?? null}
                  messages={chatByDataset[activeDataset.id] ?? []}
                  onMessagesChange={(msgs) =>
                    setChatByDataset((prev) => ({ ...prev, [activeDataset.id]: msgs }))
                  }
                  onPinChart={handlePinChart}
                  onLogStep={handleLogStep}
                />
              )}

              {activeModule === 'ml' && (
                <MLLabView
                  dataset={activeDataset}
                  columns={activeLoaded?.columns ?? []}
                  rows={activeLoaded?.rows ?? []}
                  profile={activeLoaded?.profile ?? null}
                  latestResult={mlByDataset[activeDataset.id] ?? null}
                  onModelTrained={(res) =>
                    setMlByDataset((prev) => ({ ...prev, [activeDataset.id]: res }))
                  }
                  onLogStep={handleLogStep}
                />
              )}

              {activeModule === 'reports' && (
                <ReportView
                  dataset={activeDataset}
                  rows={activeLoaded?.rows ?? []}
                  profile={activeLoaded?.profile ?? null}
                  report={reportByDataset[activeDataset.id] ?? null}
                  onReportGenerated={(rpt) =>
                    setReportByDataset((prev) => ({ ...prev, [activeDataset.id]: rpt }))
                  }
                  pinnedCharts={pinnedByDataset[activeDataset.id] ?? []}
                  onRemovePinnedChart={handleRemovePinnedChart}
                  latestML={mlByDataset[activeDataset.id]?.primary ?? null}
                  chatMessages={chatByDataset[activeDataset.id] ?? []}
                  reproducibilityLog={activeLoaded?.reproducibilityLog ?? []}
                  onLogStep={handleLogStep}
                />
              )}
            </>
          )}
        </main>
      </div>

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={handleDatasetUploaded}
      />
    </div>
  );
}
