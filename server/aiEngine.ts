import { FunctionDeclaration, GoogleGenAI, Type } from '@google/genai';
import type {
  ChatMessage,
  ChatToolTrace,
  ColumnType,
  DataRow,
  DatasetProfile,
  GeneratedReport,
  ModelEvaluationResult,
} from '../src/types/analytics.ts';
import { executeValidatedAnalysisTool } from './dataEngine.ts';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured on the server. Add your Gemini API key in Settings > Secrets to enable AI Data Chat and Report Generation.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const MODEL_NAME = 'gemini-4-hydrogen';

const filterArraySchema = {
  type: Type.ARRAY,
  description: 'Optional filter conditions to subset rows before computing.',
  items: {
    type: Type.OBJECT,
    properties: {
      column: { type: Type.STRING, description: 'Exact column name.' },
      operator: {
        type: Type.STRING,
        description: 'One of: eq, neq, gt, gte, lt, lte, contains.',
      },
      value: { type: Type.STRING, description: 'Value to compare against.' },
    },
    required: ['column', 'operator', 'value'],
  },
};

const analysisTools: FunctionDeclaration[] = [
  {
    name: 'compute_summary_stats',
    description:
      'Calculate exact descriptive statistics (sum, mean, median, stdDev, min, Q1, Q3, max, count) for a numeric column, or frequency counts for a categorical column.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        column: { type: Type.STRING, description: 'Exact column name from the dataset.' },
        filters: filterArraySchema,
      },
      required: ['column'],
    },
  },
  {
    name: 'aggregate_by_group',
    description:
      'Group rows by a categorical or date column and compute sum, avg, count, min, or max of a numeric metric column. Use this for "which product had highest revenue", "sales by region", or "lowest performing category".',
    parameters: {
      type: Type.OBJECT,
      properties: {
        groupBy: { type: Type.STRING, description: 'Column to group by.' },
        metricColumn: { type: Type.STRING, description: 'Numeric column to aggregate.' },
        operation: { type: Type.STRING, description: 'One of: sum, avg, count, min, max.' },
        sortOrder: { type: Type.STRING, description: 'asc or desc.' },
        limit: { type: Type.INTEGER, description: 'Maximum groups to return (default 12).' },
        filters: filterArraySchema,
      },
      required: ['groupBy', 'operation'],
    },
  },
  {
    name: 'analyze_time_trend',
    description:
      'Compute a chronological time series (grouped by month or period) for a numeric metric, identifying peak period, lowest period, and overall percentage change.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        timeColumn: { type: Type.STRING, description: 'Date or month column.' },
        metricColumn: { type: Type.STRING, description: 'Numeric column to aggregate over time.' },
        operation: { type: Type.STRING, description: 'sum, avg, or count.' },
        filters: filterArraySchema,
      },
      required: ['timeColumn', 'metricColumn'],
    },
  },
  {
    name: 'forecast_linear_trend',
    description:
      'Predict future periods of a numeric metric using ordinary least squares linear trend regression over historical time periods.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        timeColumn: { type: Type.STRING, description: 'Date or month column.' },
        metricColumn: { type: Type.STRING, description: 'Numeric metric column to forecast.' },
        periodsAhead: { type: Type.INTEGER, description: 'Number of future periods to predict (1 to 6).' },
        filters: filterArraySchema,
      },
      required: ['timeColumn', 'metricColumn'],
    },
  },
  {
    name: 'detect_outliers',
    description:
      'Detect anomalous or unusual records in a numeric column using the 1.5x interquartile range (IQR) fence and Z-scores.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        column: { type: Type.STRING, description: 'Numeric column to inspect for anomalies.' },
        filters: filterArraySchema,
      },
      required: ['column'],
    },
  },
  {
    name: 'compute_correlation',
    description:
      'Compute the exact Pearson correlation coefficient r and R-squared between two numeric columns.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        columnA: { type: Type.STRING, description: 'First numeric column.' },
        columnB: { type: Type.STRING, description: 'Second numeric column.' },
        filters: filterArraySchema,
      },
      required: ['columnA', 'columnB'],
    },
  },
  {
    name: 'filter_and_sort_rows',
    description:
      'Filter and sort individual dataset records to inspect top or bottom transactions/entities.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        sortBy: { type: Type.STRING, description: 'Column to sort records by.' },
        sortOrder: { type: Type.STRING, description: 'asc or desc.' },
        limit: { type: Type.INTEGER, description: 'Number of rows to inspect (up to 20).' },
        filters: filterArraySchema,
      },
      required: ['sortBy'],
    },
  },
];

function buildSchemaPrompt(
  datasetName: string,
  columns: Array<{ name: string; type: ColumnType }>,
  profile: DatasetProfile
): string {
  const colLines = profile.columns.map((c) => {
    if (c.type === 'numeric') {
      return `- "${c.name}" (numeric): min=${c.min}, median=${c.median}, mean=${c.mean}, max=${c.max}, missing=${c.missingCount}`;
    }
    const vals = (c.topValues ?? []).slice(0, 5).map((v) => v.value).join(', ');
    return `- "${c.name}" (${c.type}): ${c.uniqueCount} unique values (e.g. ${vals}), missing=${c.missingCount}`;
  });
  return [
    `Dataset: "${datasetName}" (${profile.rowCount} rows, ${columns.length} columns, Quality Score: ${profile.quality.overallScore}/100).`,
    'Available Columns:',
    ...colLines,
  ].join('\n');
}

export async function runConversationalAnalysis(params: {
  datasetName: string;
  question: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile;
}): Promise<Omit<ChatMessage, 'id' | 'role' | 'timestamp'>> {
  const ai = getGeminiClient();
  const schemaContext = buildSchemaPrompt(params.datasetName, params.columns, params.profile);

  const systemInstruction = `You are Meridian, a senior quantitative data analyst.
Rules:
1. ALWAYS call one or more of the provided deterministic analysis functions to calculate answers directly from the dataset. Never invent, estimate, or guess numbers.
2. Only pass exact column names listed in the schema below.
3. After receiving tool results, provide a clear, concise executive explanation grounded strictly in the computed figures. Format key figures cleanly (e.g., commas, 2 decimal places where appropriate).
4. Keep prose crisp and direct (2-4 short paragraphs or concise takeaways). Do not output markdown code blocks or raw JSON.
5. At the very end of your response, add a single line starting with "FOLLOW_UPS:" followed by 3 short suggested follow-up questions separated by " | ".

${schemaContext}`;

  const conversationContents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];
  for (const msg of params.history.slice(-6)) {
    conversationContents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    });
  }
  conversationContents.push({
    role: 'user',
    parts: [{ text: params.question }],
  });

  const traces: ChatToolTrace[] = [];
  let suggestedChart: ChatMessage['chart'] | undefined;

  // Step 1: Ask Gemini which deterministic tool(s) to run
  const firstResponse = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: conversationContents,
    config: {
      systemInstruction,
      tools: [{ functionDeclarations: analysisTools }],
    },
  });

  let finalResponseText = firstResponse.text ?? '';
  const calls = firstResponse.functionCalls;

  if (calls && calls.length > 0) {
    const modelContent = firstResponse.candidates?.[0]?.content;
    const functionResponseParts: Array<Record<string, unknown>> = [];

    for (const call of calls) {
      const toolName = call.name ?? '';
      const toolArgs = (call.args ?? {}) as Record<string, unknown>;
      const execResult = executeValidatedAnalysisTool(toolName, toolArgs, params.columns, params.rows);

      traces.push({
        toolName,
        arguments: toolArgs,
        summary: execResult.summary,
        rows: execResult.tableRows?.slice(0, 10),
      });

      if (execResult.suggestedChart && !suggestedChart) {
        suggestedChart = execResult.suggestedChart;
      }

      functionResponseParts.push({
        functionResponse: {
          id: call.id,
          name: toolName,
          response: { result: execResult.data },
        },
      });
    }

    // Step 2: Send exact computed numbers back to Gemini to explain
    const secondContents = [
      ...conversationContents,
      ...(modelContent ? [modelContent] : []),
      {
        role: 'user',
        parts: functionResponseParts,
      },
    ];

    const secondResponse = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: secondContents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: analysisTools }],
      },
    });

    finalResponseText = secondResponse.text ?? 'Analysis completed using deterministic dataset functions.';
  }

  // Extract FOLLOW_UPS line cleanly
  let content = finalResponseText.trim();
  let followUps: string[] = [];
  const followUpMatch = content.match(/FOLLOW_UPS:\s*(.+)$/im);
  if (followUpMatch) {
    followUps = followUpMatch[1]
      .split('|')
      .map((s) => s.trim())
      .filter((s) => s.length > 4)
      .slice(0, 3);
    content = content.replace(/FOLLOW_UPS:\s*(.+)$/im, '').trim();
  }

  return {
    content,
    traces,
    chart: suggestedChart,
    followUps,
  };
}

export async function generateEDAInsights(
  datasetName: string,
  profile: DatasetProfile
): Promise<Array<{ title: string; finding: string; impact: string }>> {
  const ai = getGeminiClient();

  const digest = {
    datasetName,
    rowCount: profile.rowCount,
    columnCount: profile.columnCount,
    quality: profile.quality,
    numericColumns: profile.columns
      .filter((c) => c.type === 'numeric')
      .map((c) => ({
        name: c.name,
        mean: c.mean,
        median: c.median,
        stdDev: c.stdDev,
        min: c.min,
        max: c.max,
        skewness: c.skewness,
        outliers: c.outlierCount,
      })),
    categoricalColumns: profile.columns
      .filter((c) => c.type !== 'numeric')
      .map((c) => ({
        name: c.name,
        uniqueCount: c.uniqueCount,
        topValues: (c.topValues ?? []).slice(0, 4),
      })),
    strongestCorrelations: profile.correlations.strongestPairs.slice(0, 6),
    autoHighlights: profile.autoHighlights,
  };

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `Analyze this computed statistical profile and produce 4 concise, high-signal business insights grounded strictly in the provided numbers.\n\n${JSON.stringify(digest)}`,
    config: {
      systemInstruction:
        'You are a lead data scientist writing crisp analytical insights for executives. Cite exact numbers from the provided statistical digest. Never invent values.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: 'Short 4-7 word insight headline.' },
            finding: { type: Type.STRING, description: '2-sentence statistical finding citing exact numbers.' },
            impact: { type: Type.STRING, description: '1-sentence actionable business implication.' },
          },
          required: ['title', 'finding', 'impact'],
        },
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '[]').trim());
  return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
}

export async function generateExecutiveReport(params: {
  datasetId: string;
  datasetName: string;
  profile: DatasetProfile;
  mlSummary?: ModelEvaluationResult | null;
  chatHighlights?: string[];
}): Promise<GeneratedReport> {
  const ai = getGeminiClient();

  const reportContext = {
    datasetName: params.datasetName,
    rows: params.profile.rowCount,
    columns: params.profile.columnCount,
    quality: params.profile.quality,
    numericSummary: params.profile.columns
      .filter((c) => c.type === 'numeric')
      .map((c) => ({
        name: c.name,
        mean: c.mean,
        median: c.median,
        stdDev: c.stdDev,
        min: c.min,
        max: c.max,
        outliers: c.outlierCount,
      })),
    topCategories: params.profile.columns
      .filter((c) => c.type === 'categorical')
      .map((c) => ({ name: c.name, unique: c.uniqueCount, top: (c.topValues ?? []).slice(0, 3) })),
    correlations: params.profile.correlations.strongestPairs.slice(0, 6),
    outliersCount: params.profile.topOutliers.length,
    mlModel: params.mlSummary
      ? {
          algorithm: params.mlSummary.algorithmLabel,
          task: params.mlSummary.task,
          target: params.mlSummary.target,
          metrics: params.mlSummary.metrics,
          topFeatures: params.mlSummary.featureImportance.slice(0, 4),
        }
      : null,
    chatHighlights: (params.chatHighlights ?? []).slice(0, 5),
  };

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `Generate a structured executive data analysis report from this computed statistical digest.\n\n${JSON.stringify(reportContext)}`,
    config: {
      systemInstruction:
        'You are a Principal Data Scientist authoring an executive business report. Every statistic you cite must come directly from the supplied JSON digest. Write crisp, clear, boardroom-ready prose.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Formal report title.' },
          executiveSummary: { type: Type.STRING, description: '3-4 sentence executive overview.' },
          keyFindings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                heading: { type: Type.STRING },
                detail: { type: Type.STRING },
                metric: { type: Type.STRING, description: 'Single concise quantitative headline figure, e.g. "$4.82M Total Revenue" or "r = 0.91".' },
              },
              required: ['heading', 'detail', 'metric'],
            },
          },
          dataQualityAssessment: { type: Type.STRING, description: '2-3 sentence assessment of completeness, duplicates, and outliers.' },
          statisticalObservations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          strategicRecommendations: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                action: { type: Type.STRING },
                rationale: { type: Type.STRING },
                priority: { type: Type.STRING, description: 'High, Medium, or Low.' },
              },
              required: ['action', 'rationale', 'priority'],
            },
          },
        },
        required: [
          'title',
          'executiveSummary',
          'keyFindings',
          'dataQualityAssessment',
          'statisticalObservations',
          'strategicRecommendations',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim());
  const normalizedRecs = Array.isArray(parsed.strategicRecommendations)
    ? parsed.strategicRecommendations.map((r: { action?: string; rationale?: string; priority?: string }) => ({
        action: String(r.action ?? ''),
        rationale: String(r.rationale ?? ''),
        priority: (['High', 'Medium', 'Low'].includes(String(r.priority)) ? r.priority : 'Medium') as
          | 'High'
          | 'Medium'
          | 'Low',
      }))
    : [];

  return {
    id: `rpt_${Date.now()}`,
    datasetId: params.datasetId,
    datasetName: params.datasetName,
    generatedAt: new Date().toISOString(),
    title: String(parsed.title || `${params.datasetName} — Analytical Report`),
    executiveSummary: String(parsed.executiveSummary || ''),
    keyFindings: Array.isArray(parsed.keyFindings) ? parsed.keyFindings : [],
    dataQualityAssessment: String(parsed.dataQualityAssessment || ''),
    statisticalObservations: Array.isArray(parsed.statisticalObservations) ? parsed.statisticalObservations : [],
    strategicRecommendations: normalizedRecs,
  };
}
