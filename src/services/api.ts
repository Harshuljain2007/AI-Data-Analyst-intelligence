import { auth } from '../lib/firebase';
import type {
  ChartConfig,
  ChartDataResponse,
  ChatMessage,
  CleaningOperation,
  ColumnType,
  DataRow,
  DatasetProfile,
  GeneratedReport,
  MLTrainRequest,
  MLTrainResponse,
  ModelEvaluationResult,
  ReproducibilityStep,
} from '../types/analytics';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function getBearerHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required. Please sign in.');
  const token = await user.getIdToken();
  return {
    Authorization: `Bearer ${token}`,
    ...(extra ?? {}),
  };
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = await getBearerHeaders(
    init?.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' }
  );
  const res = await fetch(apiUrl(url), {
    ...init,
    headers: {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if ((res.status === 404 || res.status === 405) && !API_BASE && url.startsWith('/api/')) {
      throw new Error(
        'Backend API (/api) is not running on this static host. Deploy the Node server (Render/Cloud Run/Railway) and set VITE_API_BASE_URL, or open the full-stack app URL.'
      );
    }
    throw new Error(typeof data?.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}

export async function parseUploadedSpreadsheet(
  file: File,
  customName?: string
): Promise<{
  name: string;
  sourceFile: string;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile;
}> {
  const form = new FormData();
  form.append('file', file);
  if (customName?.trim()) form.append('name', customName.trim());
  return apiJson('/api/parse', {
    method: 'POST',
    body: form,
  });
}

export async function computeDatasetProfile(
  datasetId: string,
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[]
): Promise<DatasetProfile> {
  const res = await apiJson<{ profile: DatasetProfile }>('/api/compute/profile', {
    method: 'POST',
    body: JSON.stringify({ datasetId, columns, rows }),
  });
  return res.profile;
}

export async function computeCleanDataset(
  datasetId: string,
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[],
  operation: CleaningOperation
): Promise<{
  rows: DataRow[];
  summary: string;
  affectedCount: number;
  profile: DatasetProfile;
}> {
  return apiJson('/api/compute/clean', {
    method: 'POST',
    body: JSON.stringify({ datasetId, columns, rows, operation }),
  });
}

export async function computeChartData(
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[],
  config: ChartConfig
): Promise<ChartDataResponse> {
  return apiJson<ChartDataResponse>('/api/compute/visualize', {
    method: 'POST',
    body: JSON.stringify({ columns, rows, config }),
  });
}

export async function askDatasetAI(params: {
  datasetName: string;
  question: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile;
}): Promise<Omit<ChatMessage, 'id' | 'role' | 'timestamp'>> {
  const res = await apiJson<{ answer: Omit<ChatMessage, 'id' | 'role' | 'timestamp'> }>(
    '/api/compute/ask',
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
  return res.answer;
}

export async function fetchAIInsights(
  datasetName: string,
  profile: DatasetProfile
): Promise<Array<{ title: string; finding: string; impact: string }>> {
  const res = await apiJson<{ insights: Array<{ title: string; finding: string; impact: string }> }>(
    '/api/compute/insights',
    {
      method: 'POST',
      body: JSON.stringify({ datasetName, profile }),
    }
  );
  return res.insights;
}

export async function trainMLModel(
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[],
  request: MLTrainRequest
): Promise<MLTrainResponse> {
  return apiJson<MLTrainResponse>('/api/compute/predict', {
    method: 'POST',
    body: JSON.stringify({ columns, rows, request }),
  });
}

export async function generateReportAPI(payload: {
  datasetId: string;
  datasetName: string;
  profile: DatasetProfile;
  mlSummary?: ModelEvaluationResult | null;
  chatHighlights?: string[];
}): Promise<GeneratedReport> {
  const res = await apiJson<{ report: GeneratedReport }>('/api/compute/report', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.report;
}

export async function downloadExcelWorkbook(payload: {
  datasetName: string;
  rows: DataRow[];
  profile: DatasetProfile;
  report?: GeneratedReport | null;
  reproducibilityLog: ReproducibilityStep[];
}): Promise<void> {
  const headers = await getBearerHeaders({ 'Content-Type': 'application/json' });
  const res = await fetch(apiUrl('/api/compute/export-excel'), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(typeof err?.error === 'string' ? err.error : 'Excel export failed.');
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeSlug = payload.datasetName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) || 'dataset';
  a.href = url;
  a.download = `${safeSlug}_meridian_export.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
