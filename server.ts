import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import type {
  ChartConfig,
  CleaningOperation,
  ColumnType,
  DataRow,
  DatasetProfile,
  MLTrainRequest,
} from './src/types/analytics.ts';
import { generateEDAInsights, generateExecutiveReport, runConversationalAnalysis } from './server/aiEngine.ts';
import { requireAuth } from './server/authMiddleware.ts';
import {
  buildChartData,
  buildExcelWorkbookBuffer,
  cleanDatasetRows,
  parseUploadedFile,
  profileDataset,
} from './server/dataEngine.ts';
import { trainMLModels } from './server/mlEngine.ts';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Optional explicit-origin CORS for split frontend/backend hosting (e.g. GitHub Pages + Render/Cloud Run)
const allowedOrigins = (process.env.CORS_ALLOWED_ORIGIN ?? '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

if (allowedOrigins.length > 0) {
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin?.replace(/\/+$/, '');
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });
}

app.use(express.json({ limit: '25mb' }));

// File upload middleware (memory-buffered, max 15 MB, CSV/TSV/XLSX only)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const lower = file.originalname.toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.xlsx')) {
      cb(null, true);
    } else {
      cb(new Error('Only .csv, .tsv, and .xlsx files are accepted.'));
    }
  },
});

// ============================================================================
// Authenticated Stateless Compute & AI REST API
// (All persistent user data lives cleanly in normalized Firestore collections)
// ============================================================================

app.post('/api/parse', requireAuth, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'File upload failed.' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Please select a CSV or Excel file to upload.' });
    }
    try {
      const parsed = await parseUploadedFile(req.file.buffer, req.file.originalname);
      const rawName =
        typeof req.body?.name === 'string' && req.body.name.trim()
          ? req.body.name.trim().slice(0, 120)
          : req.file.originalname.replace(/\.(csv|tsv|xlsx)$/i, '').replace(/[_-]+/g, ' ');
      const profile = profileDataset('pending', parsed.columns, parsed.rows);
      return res.status(200).json({
        name: rawName,
        sourceFile: req.file.originalname,
        columns: parsed.columns,
        rows: parsed.rows,
        profile,
      });
    } catch (parseErr) {
      return res.status(400).json({
        error: parseErr instanceof Error ? parseErr.message : 'Unable to parse uploaded file.',
      });
    }
  });
});

app.post('/api/compute/profile', requireAuth, (req, res) => {
  const { datasetId, columns, rows } = req.body as {
    datasetId?: string;
    columns?: Array<{ name: string; type: ColumnType }>;
    rows?: DataRow[];
  };
  if (!Array.isArray(columns) || !Array.isArray(rows)) {
    return res.status(400).json({ error: 'Columns and rows arrays are required.' });
  }
  try {
    const profile = profileDataset(datasetId || 'ds', columns, rows);
    return res.json({ profile });
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Profiling failed.' });
  }
});

app.post('/api/compute/clean', requireAuth, (req, res) => {
  const { datasetId, columns, rows, operation } = req.body as {
    datasetId?: string;
    columns?: Array<{ name: string; type: ColumnType }>;
    rows?: DataRow[];
    operation?: CleaningOperation;
  };
  const allowed: CleaningOperation[] = [
    'remove_duplicates',
    'impute_numeric_mean',
    'impute_numeric_median',
    'fill_categorical_mode',
    'drop_missing_rows',
    'trim_whitespace',
  ];
  if (!Array.isArray(columns) || !Array.isArray(rows) || !operation || !allowed.includes(operation)) {
    return res.status(400).json({ error: 'Valid dataset records and cleaning operation are required.' });
  }
  try {
    const result = cleanDatasetRows(columns, rows, operation);
    const profile = profileDataset(datasetId || 'ds', columns, result.rows);
    return res.json({
      rows: result.rows,
      summary: result.summary,
      affectedCount: result.affectedCount,
      profile,
    });
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Cleaning failed.' });
  }
});

app.post('/api/compute/visualize', requireAuth, (req, res) => {
  const { columns, rows, config } = req.body as {
    columns?: Array<{ name: string; type: ColumnType }>;
    rows?: DataRow[];
    config?: ChartConfig;
  };
  if (!Array.isArray(columns) || !Array.isArray(rows) || !config?.chartType || !config?.xColumn) {
    return res.status(400).json({ error: 'Columns, rows, and valid chart configuration are required.' });
  }
  try {
    const chartData = buildChartData(columns, rows, config);
    return res.json(chartData);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Chart generation failed.' });
  }
});

app.post('/api/compute/ask', requireAuth, async (req, res) => {
  const { datasetName, question, history, columns, rows, profile } = req.body as {
    datasetName?: string;
    question?: string;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
    columns?: Array<{ name: string; type: ColumnType }>;
    rows?: DataRow[];
    profile?: DatasetProfile;
  };
  const cleanQuestion = typeof question === 'string' ? question.trim() : '';
  if (!cleanQuestion || !Array.isArray(columns) || !Array.isArray(rows)) {
    return res.status(400).json({ error: 'Dataset context and question are required.' });
  }
  try {
    const computedProfile = profile ?? profileDataset('ds', columns, rows);
    const answer = await runConversationalAnalysis({
      datasetName: datasetName || 'Dataset',
      question: cleanQuestion,
      history: Array.isArray(history) ? history : [],
      columns,
      rows,
      profile: computedProfile,
    });
    return res.json({ answer });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'AI analysis failed.' });
  }
});

app.post('/api/compute/insights', requireAuth, async (req, res) => {
  const { datasetName, profile } = req.body as {
    datasetName?: string;
    profile?: DatasetProfile;
  };
  if (!profile) {
    return res.status(400).json({ error: 'Computed statistical profile is required.' });
  }
  try {
    const insights = await generateEDAInsights(datasetName || 'Dataset', profile);
    return res.json({ insights });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to generate AI insights.' });
  }
});

app.post('/api/compute/predict', requireAuth, (req, res) => {
  const { columns, rows, request } = req.body as {
    columns?: Array<{ name: string; type: ColumnType }>;
    rows?: DataRow[];
    request?: MLTrainRequest;
  };
  if (!Array.isArray(columns) || !Array.isArray(rows) || !request?.task || !Array.isArray(request.features)) {
    return res.status(400).json({ error: 'Dataset columns, rows, and valid ML configuration are required.' });
  }
  try {
    const result = trainMLModels(columns, rows, request);
    return res.json(result);
  } catch (err) {
    return res.status(400).json({ error: err instanceof Error ? err.message : 'Model training failed.' });
  }
});

app.post('/api/compute/report', requireAuth, async (req, res) => {
  const { datasetId, datasetName, profile, mlSummary, chatHighlights } = req.body;
  if (!profile) {
    return res.status(400).json({ error: 'Dataset statistical profile is required for report generation.' });
  }
  try {
    const report = await generateExecutiveReport({
      datasetId: String(datasetId || 'ds'),
      datasetName: String(datasetName || 'Dataset'),
      profile,
      mlSummary: mlSummary ?? null,
      chatHighlights: Array.isArray(chatHighlights) ? chatHighlights : [],
    });
    return res.json({ report });
  } catch (err) {
    return res.status(502).json({ error: err instanceof Error ? err.message : 'Report generation failed.' });
  }
});

app.post('/api/compute/export-excel', requireAuth, async (req, res) => {
  const { datasetName, rows, profile, report, reproducibilityLog } = req.body;
  if (!Array.isArray(rows) || !profile) {
    return res.status(400).json({ error: 'Dataset rows and statistical profile are required.' });
  }
  try {
    const safeName = String(datasetName || 'dataset');
    const buffer = await buildExcelWorkbookBuffer({
      datasetName: safeName,
      rows,
      profile,
      report: report ?? null,
      reproducibilityLog: Array.isArray(reproducibilityLog) ? reproducibilityLog : [],
    });
    const safeSlug = safeName.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) || 'dataset';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}_meridian_export.xlsx"`);
    return res.send(buffer);
  } catch (err) {
    return res.status(500).json({ error: err instanceof Error ? err.message : 'Excel export failed.' });
  }
});

// ============================================================================
// Vite Dev Middleware / Production Static Asset Serving
// ============================================================================

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian AI Data Analyst server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
