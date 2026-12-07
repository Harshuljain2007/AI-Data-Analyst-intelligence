export type ColumnType = 'numeric' | 'categorical' | 'date' | 'boolean';

export type DataRow = Record<string, string | number | boolean | null>;

export interface ColumnProfile {
  name: string;
  type: ColumnType;
  count: number;
  missingCount: number;
  missingPct: number;
  uniqueCount: number;
  sampleValues: Array<string | number | boolean>;
  // Numeric statistics
  mean?: number;
  median?: number;
  mode?: string | number | null;
  variance?: number;
  stdDev?: number;
  min?: number;
  q1?: number;
  q3?: number;
  max?: number;
  iqr?: number;
  skewness?: number;
  outlierCount?: number;
  outlierBounds?: { lower: number; upper: number };
  histogram?: Array<{ bin: string; count: number; min: number; max: number }>;
  // Categorical statistics
  topValues?: Array<{ value: string; count: number; pct: number }>;
}

export interface DataQualityBreakdown {
  overallScore: number; // 0 - 100
  completenessScore: number;
  uniquenessScore: number;
  consistencyScore: number;
  totalCells: number;
  missingCells: number;
  duplicateRows: number;
  outlierCount: number;
  issues: string[];
}

export interface CorrelationMatrix {
  columns: string[];
  matrix: number[][];
  strongestPairs: Array<{
    colA: string;
    colB: string;
    r: number;
    strength: 'Strong Positive' | 'Moderate Positive' | 'Weak' | 'Moderate Negative' | 'Strong Negative';
  }>;
}

export interface OutlierRecord {
  rowIndex: number;
  column: string;
  value: number;
  zScore: number;
  bound: 'high' | 'low';
  contextRow: DataRow;
}

export interface DatasetProfile {
  datasetId: string;
  rowCount: number;
  columnCount: number;
  columns: ColumnProfile[];
  quality: DataQualityBreakdown;
  correlations: CorrelationMatrix;
  topOutliers: OutlierRecord[];
  autoHighlights: string[];
}

export interface ReproducibilityStep {
  id: string;
  timestamp: string;
  category: 'upload' | 'cleaning' | 'query' | 'visualization' | 'ml' | 'report';
  action: string;
  parameters: Record<string, unknown>;
  resultSummary: string;
}

export interface DatasetSummary {
  id: string;
  name: string;
  description: string;
  sourceFile: string;
  createdAt: string;
  updatedAt: string;
  rowCount: number;
  columnCount: number;
  qualityScore: number;
  isSample: boolean;
  reproducibilityCount: number;
}

export interface DatasetPreviewResponse {
  dataset: DatasetSummary;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  totalRows: number;
  page: number;
  pageSize: number;
  reproducibilityLog: ReproducibilityStep[];
}

export type ChartType = 'bar' | 'line' | 'pie' | 'scatter' | 'histogram' | 'heatmap';
export type AggregationOp = 'sum' | 'avg' | 'count' | 'min' | 'max';

export interface ChartConfig {
  id?: string;
  title: string;
  chartType: ChartType;
  xColumn: string;
  yColumn?: string;
  aggregation?: AggregationOp;
  groupBy?: string;
  topN?: number;
}

export interface ChartDataResponse {
  config: ChartConfig;
  data: Array<Record<string, string | number>>;
  seriesKeys: string[];
  summaryNote: string;
}

export interface PinnedChart {
  id: string;
  title: string;
  chartType: ChartType;
  data: Array<Record<string, string | number>>;
  xKey: string;
  yKey: string;
  seriesKeys: string[];
  summaryNote: string;
  createdAt: string;
}

export interface ChatToolTrace {
  toolName: string;
  arguments: Record<string, unknown>;
  summary: string;
  rows?: Array<Record<string, string | number | null>>;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  traces?: ChatToolTrace[];
  chart?: {
    title: string;
    chartType: 'bar' | 'line' | 'pie' | 'scatter';
    xKey: string;
    yKey: string;
    data: Array<Record<string, string | number>>;
  };
  followUps?: string[];
  error?: string;
}

export type MLTaskType = 'regression' | 'classification' | 'clustering';
export type MLAlgorithm =
  | 'linear_regression'
  | 'decision_tree_regressor'
  | 'logistic_regression'
  | 'decision_tree_classifier'
  | 'kmeans';

export interface MLTrainRequest {
  task: MLTaskType;
  algorithm: MLAlgorithm;
  features: string[];
  target?: string;
  testSplit?: number; // e.g. 0.2
  kClusters?: number; // for kmeans
  maxDepth?: number; // for decision trees
  compareModels?: boolean;
}

export interface FeatureImportanceItem {
  feature: string;
  importance: number; // normalized 0..100
  coefficient?: number;
}

export interface ModelEvaluationResult {
  algorithm: MLAlgorithm;
  algorithmLabel: string;
  task: MLTaskType;
  trainSamples: number;
  testSamples: number;
  features: string[];
  target?: string;
  metrics: Record<string, number>;
  featureImportance: FeatureImportanceItem[];
  // Regression diagnostics
  predictions?: Array<{ actual: number; predicted: number; residual: number; index: number }>;
  // Classification diagnostics
  confusionMatrix?: {
    labels: string[];
    matrix: number[][];
  };
  // Clustering diagnostics
  clusters?: {
    k: number;
    xFeature: string;
    yFeature: string;
    centroids: Array<Record<string, number | string>>;
    points: Array<{ x: number; y: number; cluster: number }>;
    sizes: Array<{ cluster: number; count: number; pct: number }>;
  };
  // Prediction parameters for interactive what-if predictor
  modelArtifact: {
    task: MLTaskType;
    algorithm: MLAlgorithm;
    features: string[];
    featureMeans: number[];
    featureStds: number[];
    weights?: number[];
    bias?: number;
    positiveLabel?: string;
    negativeLabel?: string;
    centroidsRaw?: number[][];
    treeJson?: unknown;
  };
  summaryExplanation: string;
}

export interface MLTrainResponse {
  primary: ModelEvaluationResult;
  comparison?: ModelEvaluationResult;
  trainedAt: string;
}

export interface GeneratedReport {
  id: string;
  datasetId: string;
  datasetName: string;
  generatedAt: string;
  title: string;
  executiveSummary: string;
  keyFindings: Array<{ heading: string; detail: string; metric: string }>;
  dataQualityAssessment: string;
  statisticalObservations: string[];
  strategicRecommendations: Array<{ action: string; rationale: string; priority: 'High' | 'Medium' | 'Low' }>;
}

export type CleaningOperation =
  | 'remove_duplicates'
  | 'impute_numeric_mean'
  | 'impute_numeric_median'
  | 'fill_categorical_mode'
  | 'drop_missing_rows'
  | 'trim_whitespace';
