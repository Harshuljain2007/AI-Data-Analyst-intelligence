import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import { AlertCircle, Play, Sliders } from 'lucide-react';
import { trainMLModel } from '../services/api';
import type {
  ColumnType,
  DataRow,
  DatasetProfile,
  DatasetSummary,
  MLAlgorithm,
  MLTaskType,
  MLTrainResponse,
  ModelEvaluationResult,
  ReproducibilityStep,
} from '../types/analytics';

interface MLLabViewProps {
  dataset: DatasetSummary;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile | null;
  latestResult: MLTrainResponse | null;
  onModelTrained: (res: MLTrainResponse) => void;
  onLogStep: (step: {
    category: ReproducibilityStep['category'];
    action: string;
    resultSummary: string;
  }) => void;
}

const CLUSTER_COLORS = ['#1D4ED8', '#0F766E', '#D97706', '#7C3AED', '#DC2626', '#0284C7', '#4F46E5', '#475569'];

interface TreeNodeLike {
  leaf: boolean;
  value: number;
  featureIdx?: number;
  threshold?: number;
  left?: TreeNodeLike;
  right?: TreeNodeLike;
}

function runClientPrediction(
  artifact: ModelEvaluationResult['modelArtifact'],
  rawValues: Record<string, number>
): { label: string; detail: string } {
  const scaled = artifact.features.map((f, idx) => {
    const v = rawValues[f] ?? artifact.featureMeans[idx];
    return (v - artifact.featureMeans[idx]) / (artifact.featureStds[idx] || 1);
  });

  if (artifact.task === 'regression') {
    let pred = 0;
    if (artifact.algorithm === 'linear_regression' && artifact.weights) {
      pred = (artifact.bias ?? 0) + scaled.reduce((acc, v, i) => acc + v * artifact.weights![i], 0);
    } else if (artifact.treeJson) {
      let curr = artifact.treeJson as TreeNodeLike;
      while (!curr.leaf && curr.featureIdx !== undefined && curr.threshold !== undefined) {
        curr = scaled[curr.featureIdx] <= curr.threshold ? (curr.left ?? curr) : (curr.right ?? curr);
        if (curr.leaf) break;
      }
      pred = curr.value;
    }
    return {
      label: pred.toLocaleString(undefined, { maximumFractionDigits: 2 }),
      detail: 'Predicted numeric target value',
    };
  }

  if (artifact.task === 'classification') {
    let prob = 0.5;
    if (artifact.algorithm === 'logistic_regression' && artifact.weights) {
      const z = (artifact.bias ?? 0) + scaled.reduce((acc, v, i) => acc + v * artifact.weights![i], 0);
      prob = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
    } else if (artifact.treeJson) {
      let curr = artifact.treeJson as TreeNodeLike;
      while (!curr.leaf && curr.featureIdx !== undefined && curr.threshold !== undefined) {
        curr = scaled[curr.featureIdx] <= curr.threshold ? (curr.left ?? curr) : (curr.right ?? curr);
        if (curr.leaf) break;
      }
      prob = curr.value;
    }
    const isPos = prob >= 0.5;
    return {
      label: isPos ? (artifact.positiveLabel ?? 'Positive') : (artifact.negativeLabel ?? 'Negative'),
      detail: `Estimated probability of "${artifact.positiveLabel}": ${(prob * 100).toFixed(1)}%`,
    };
  }

  // K-Means nearest centroid
  if (artifact.centroidsRaw && artifact.centroidsRaw.length > 0) {
    let bestC = 0;
    let bestD = Infinity;
    artifact.centroidsRaw.forEach((c, idx) => {
      const d2 = c.reduce((acc, cv, j) => acc + (scaled[j] - cv) ** 2, 0);
      if (d2 < bestD) {
        bestD = d2;
        bestC = idx;
      }
    });
    return {
      label: `Cluster ${bestC + 1}`,
      detail: `Nearest centroid Euclidean distance (standardized): ${Math.sqrt(bestD).toFixed(2)}`,
    };
  }

  return { label: '—', detail: '' };
}

export function MLLabView({
  dataset,
  columns: schemaColumns,
  rows,
  profile,
  latestResult,
  onModelTrained,
  onLogStep,
}: MLLabViewProps) {
  const columns = profile?.columns ?? [];
  const numericCols = useMemo(() => columns.filter((c) => c.type === 'numeric'), [columns]);
  const binaryOrCatCols = useMemo(
    () =>
      columns.filter(
        (c) => (c.type === 'categorical' || c.type === 'boolean') && c.uniqueCount >= 2 && c.uniqueCount <= 10
      ),
    [columns]
  );

  const [task, setTask] = useState<MLTaskType>('regression');
  const [algorithm, setAlgorithm] = useState<MLAlgorithm>('linear_regression');
  const [target, setTarget] = useState<string>('');
  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  const [testSplit, setTestSplit] = useState<number>(0.2);
  const [kClusters, setKClusters] = useState<number>(3);
  const [maxDepth, setMaxDepth] = useState<number>(4);
  const [compareModels, setCompareModels] = useState<boolean>(true);

  const [training, setTraining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [whatIfInputs, setWhatIfInputs] = useState<Record<string, number>>({});

  // Smart default setup per dataset
  useEffect(() => {
    if (!columns.length) return;
    const churnCol = binaryOrCatCols.find((c) => /churn|status|default|fraud/i.test(c.name));
    if (churnCol && numericCols.length >= 2) {
      setTask('classification');
      setAlgorithm('logistic_regression');
      setTarget(churnCol.name);
      setSelectedFeatures(numericCols.slice(0, 5).map((c) => c.name));
    } else if (numericCols.length >= 2) {
      setTask('regression');
      setAlgorithm('linear_regression');
      const revTarget = numericCols.find((c) => /revenue|profit|sales|price|value/i.test(c.name)) ?? numericCols[numericCols.length - 1];
      setTarget(revTarget.name);
      setSelectedFeatures(numericCols.filter((c) => c.name !== revTarget.name).slice(0, 5).map((c) => c.name));
    }
    setError(null);
  }, [dataset.id, columns.length]);

  // Populate what-if inputs from trained model feature means
  useEffect(() => {
    if (!latestResult) return;
    const art = latestResult.primary.modelArtifact;
    const init: Record<string, number> = {};
    art.features.forEach((f, idx) => {
      init[f] = Number(art.featureMeans[idx].toFixed(2));
    });
    setWhatIfInputs(init);
  }, [latestResult]);

  const handleTaskChange = (nextTask: MLTaskType) => {
    setTask(nextTask);
    setError(null);
    if (nextTask === 'regression') {
      setAlgorithm('linear_regression');
      const t = numericCols[numericCols.length - 1]?.name ?? '';
      setTarget(t);
      setSelectedFeatures(numericCols.filter((c) => c.name !== t).slice(0, 5).map((c) => c.name));
    } else if (nextTask === 'classification') {
      setAlgorithm('logistic_regression');
      const t = binaryOrCatCols[0]?.name ?? numericCols[numericCols.length - 1]?.name ?? '';
      setTarget(t);
      setSelectedFeatures(numericCols.filter((c) => c.name !== t).slice(0, 5).map((c) => c.name));
    } else {
      setAlgorithm('kmeans');
      setTarget('');
      setSelectedFeatures(numericCols.slice(0, 5).map((c) => c.name));
    }
  };

  const toggleFeature = (name: string) => {
    setSelectedFeatures((prev) =>
      prev.includes(name) ? prev.filter((f) => f !== name) : [...prev, name]
    );
  };

  const handleTrain = async () => {
    setTraining(true);
    setError(null);
    try {
      const res = await trainMLModel(schemaColumns, rows, {
        task,
        algorithm,
        features: selectedFeatures.filter((f) => f !== target),
        target: task === 'clustering' ? undefined : target,
        testSplit,
        kClusters,
        maxDepth,
        compareModels: task !== 'clustering' && compareModels,
      });
      onModelTrained(res);
      onLogStep({
        category: 'ml',
        action: `Trained ${res.primary.algorithmLabel}`,
        resultSummary: res.primary.summaryExplanation,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Model training failed.');
    } finally {
      setTraining(false);
    }
  };

  const primary = latestResult?.primary ?? null;
  const comparison = latestResult?.comparison ?? null;
  const livePred = primary ? runClientPrediction(primary.modelArtifact, whatIfInputs) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Machine Learning Lab
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Train, benchmark, and interpret regression, classification, and clustering models with train/test splits and live what-if predictions.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Control Rail */}
        <div className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          <div>
            <label className="block text-xs font-medium text-slate-700">Learning Task</label>
            <div className="mt-2 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
              {(['regression', 'classification', 'clustering'] as MLTaskType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleTaskChange(t)}
                  className={`rounded-md py-1.5 text-xs font-medium capitalize transition-colors ${
                    task === t ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700">Primary Algorithm</label>
            <select
              value={algorithm}
              onChange={(e) => setAlgorithm(e.target.value as MLAlgorithm)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
            >
              {task === 'regression' && (
                <>
                  <option value="linear_regression">Linear Regression (Ridge OLS)</option>
                  <option value="decision_tree_regressor">Decision Tree Regressor (CART)</option>
                </>
              )}
              {task === 'classification' && (
                <>
                  <option value="logistic_regression">Logistic Regression (L2)</option>
                  <option value="decision_tree_classifier">Decision Tree Classifier (CART)</option>
                </>
              )}
              {task === 'clustering' && <option value="kmeans">K-Means++ Clustering</option>}
            </select>
          </div>

          {task !== 'clustering' && (
            <div>
              <label className="block text-xs font-medium text-slate-700">Target Column (y)</label>
              <select
                value={target}
                onChange={(e) => {
                  const nextT = e.target.value;
                  setTarget(nextT);
                  setSelectedFeatures((prev) => prev.filter((f) => f !== nextT));
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#1D4ED8] focus:outline-none"
              >
                {(task === 'regression' ? numericCols : [...binaryOrCatCols, ...numericCols]).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name} ({c.type})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between text-xs">
              <label className="font-medium text-slate-700">Input Features (X)</label>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {selectedFeatures.filter((f) => f !== target).length} selected
              </span>
            </div>
            <div className="mt-2 max-h-44 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
              {numericCols
                .filter((c) => c.name !== target)
                .map((c) => {
                  const checked = selectedFeatures.includes(c.name);
                  return (
                    <label
                      key={c.name}
                      className="flex cursor-pointer items-center justify-between rounded px-2 py-1 text-xs hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-2 text-slate-800">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleFeature(c.name)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-[#1D4ED8]"
                        />
                        {c.name}
                      </span>
                      <span className="font-mono text-[10px] text-slate-400">num</span>
                    </label>
                  );
                })}
            </div>
          </div>

          {task !== 'clustering' ? (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <label className="font-medium text-slate-700">Test Set Holdout</label>
                  <span className="font-mono text-slate-600 tabular-nums">
                    {Math.round(testSplit * 100)}% test / {Math.round((1 - testSplit) * 100)}% train
                  </span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={40}
                  step={5}
                  value={Math.round(testSplit * 100)}
                  onChange={(e) => setTestSplit(Number(e.target.value) / 100)}
                  className="mt-1.5 w-full accent-[#1D4ED8]"
                />
              </div>

              {(algorithm.includes('tree') || compareModels) && (
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-medium text-slate-700">Tree Max Depth</label>
                    <span className="font-mono text-slate-600 tabular-nums">{maxDepth}</span>
                  </div>
                  <input
                    type="range"
                    min={2}
                    max={7}
                    value={maxDepth}
                    onChange={(e) => setMaxDepth(Number(e.target.value))}
                    className="mt-1.5 w-full accent-[#1D4ED8]"
                  />
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={compareModels}
                  onChange={(e) => setCompareModels(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-[#1D4ED8]"
                />
                Benchmark side-by-side against alternative algorithm
              </label>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-slate-700">Number of Clusters (k)</label>
                <span className="font-mono text-slate-600 tabular-nums">{kClusters}</span>
              </div>
              <input
                type="range"
                min={2}
                max={7}
                value={kClusters}
                onChange={(e) => setKClusters(Number(e.target.value))}
                className="mt-1.5 w-full accent-[#1D4ED8]"
              />
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="button"
            onClick={handleTrain}
            disabled={training || selectedFeatures.length === 0}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {training ? 'Training & Evaluating...' : 'Train Model'}
          </button>
        </div>

        {/* Right Evaluation & Explainability Stage */}
        <div className="space-y-6 lg:col-span-8">
          {!primary ? (
            <div className="flex h-full min-h-[420px] flex-col items-center justify-center rounded-lg border border-slate-200 bg-white px-8 py-16 text-center">
              <Sliders className="h-7 w-7 text-slate-400" />
              <h2 className="mt-4 font-display text-base font-semibold text-slate-900">
                Ready to Train on {dataset.name}
              </h2>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-500">
                Choose a modeling task, target variable, and input features on the left, then click Train Model to run standardized fitting, holdout evaluation, feature importance, and interactive predictions.
              </p>
            </div>
          ) : (
            <>
              {/* Model Summary + Evaluation Metrics */}
              <div className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3.5">
                  <div>
                    <h2 className="font-display text-base font-semibold text-slate-900">
                      {primary.algorithmLabel}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-600">{primary.summaryExplanation}</p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    Train n = {primary.trainSamples}
                    {primary.testSamples > 0 ? ` · Test n = ${primary.testSamples}` : ''}
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
                  {Object.entries(primary.metrics).map(([key, val]) => (
                    <div key={key} className="rounded-md bg-slate-50 px-3.5 py-3">
                      <p className="text-[11px] font-medium text-slate-500">{formatMetricLabel(key)}</p>
                      <p className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                        {formatMetricValue(key, val)}
                      </p>
                    </div>
                  ))}
                </div>

                {/* Side-by-Side Model Benchmark Table */}
                {comparison && (
                  <div className="mt-5 border-t border-slate-100 pt-4">
                    <h3 className="text-xs font-semibold text-slate-800">Model Comparison Benchmark</h3>
                    <div className="mt-2.5 overflow-x-auto">
                      <table className="w-full border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2 text-left font-medium">Algorithm</th>
                            {Object.keys(primary.metrics).map((m) => (
                              <th key={m} className="px-3 py-2 text-right font-medium">
                                {formatMetricLabel(m)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                          {[primary, comparison].map((model, idx) => (
                            <tr key={model.algorithm} className={idx === 0 ? 'bg-blue-50/35' : ''}>
                              <td className="py-2 font-sans font-medium text-slate-900">
                                {model.algorithmLabel}
                              </td>
                              {Object.keys(primary.metrics).map((m) => (
                                <td key={m} className="px-3 py-2 text-right text-slate-800">
                                  {model.metrics[m] !== undefined ? formatMetricValue(m, model.metrics[m]) : '—'}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              {/* Diagnostics Charts: Prediction Scatter / Confusion Matrix / Clusters + Feature Importance */}
              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                {/* Task-specific Diagnostic Chart */}
                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  {primary.task === 'regression' && primary.predictions && (
                    <>
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        Actual vs. Predicted ({primary.target})
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Holdout test observations compared against model predictions.
                      </p>
                      <div className="mt-4 h-64 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <ScatterChart margin={{ top: 10, right: 16, left: 4, bottom: 20 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                            <XAxis
                              type="number"
                              dataKey="actual"
                              name="Actual"
                              tick={{ fontSize: 10, fill: '#64748B' }}
                              label={{ value: 'Actual', position: 'insideBottom', offset: -12, fontSize: 10, fill: '#64748B' }}
                            />
                            <YAxis
                              type="number"
                              dataKey="predicted"
                              name="Predicted"
                              tick={{ fontSize: 10, fill: '#64748B' }}
                            />
                            <ZAxis range={[32, 32]} />
                            <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                            <ReferenceLine stroke="#94A3B8" strokeDasharray="4 4" segment={[
                              { x: Math.min(...primary.predictions.map((p) => p.actual)), y: Math.min(...primary.predictions.map((p) => p.actual)) },
                              { x: Math.max(...primary.predictions.map((p) => p.actual)), y: Math.max(...primary.predictions.map((p) => p.actual)) },
                            ]} />
                            <Scatter data={primary.predictions} fill="#1D4ED8" fillOpacity={0.75} />
                          </ScatterChart>
                        </ResponsiveContainer>
                      </div>
                    </>
                  )}

                  {primary.task === 'classification' && primary.confusionMatrix && (
                    <>
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        Holdout Confusion Matrix
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Actual classes (rows) vs. predicted classes (columns) on test split.
                      </p>
                      <div className="mt-6">
                        <table className="w-full border-collapse text-center text-xs">
                          <thead>
                            <tr className="text-slate-500">
                              <th className="p-2 text-left font-medium">Actual \ Predicted</th>
                              {primary.confusionMatrix.labels.map((lbl) => (
                                <th key={lbl} className="p-2 font-medium text-slate-700">
                                  {lbl}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="font-mono tabular-nums">
                            {primary.confusionMatrix.matrix.map((row, rIdx) => (
                              <tr key={rIdx}>
                                <td className="p-2 text-left font-sans font-medium text-slate-700">
                                  {primary.confusionMatrix!.labels[rIdx]}
                                </td>
                                {row.map((cell, cIdx) => {
                                  const isCorrect = rIdx === cIdx;
                                  return (
                                    <td key={cIdx} className="p-1.5">
                                      <div
                                        className={`rounded-md py-5 text-base font-semibold ${
                                          isCorrect
                                            ? 'bg-blue-50 text-[#1D4ED8]'
                                            : 'bg-slate-100 text-slate-700'
                                        }`}
                                      >
                                        {cell}
                                      </div>
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}

                  {primary.task === 'clustering' && primary.clusters && (
                    <>
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        Cluster Projection ({primary.clusters.xFeature} vs. {primary.clusters.yFeature})
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {primary.clusters.sizes.map((s) => `C${s.cluster}: ${s.pct}%`).join(' · ')}
                      </p>
                      <div className="mt-4 h-64 w-full">
                        <ResponsiveContainer width="100%" height="100%">
                          <ScatterChart margin={{ top: 10, right: 16, left: 4, bottom: 20 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                            <XAxis
                              type="number"
                              dataKey="x"
                              name={primary.clusters.xFeature}
                              tick={{ fontSize: 10, fill: '#64748B' }}
                            />
                            <YAxis
                              type="number"
                              dataKey="y"
                              name={primary.clusters.yFeature}
                              tick={{ fontSize: 10, fill: '#64748B' }}
                            />
                            <ZAxis range={[36, 36]} />
                            <Tooltip contentStyle={{ fontSize: '12px', borderRadius: '8px' }} />
                            <Scatter data={primary.clusters.points} name="Clusters">
                              {primary.clusters.points.map((pt, idx) => (
                                <Cell
                                  key={idx}
                                  fill={CLUSTER_COLORS[(pt.cluster - 1) % CLUSTER_COLORS.length]}
                                  fillOpacity={0.78}
                                />
                              ))}
                            </Scatter>
                          </ScatterChart>
                        </ResponsiveContainer>
                      </div>
                    </>
                  )}
                </div>

                {/* Feature Importance Explainability */}
                <div className="rounded-lg border border-slate-200 bg-white p-5">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Feature Importance (Explainability)
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Relative contribution (%) of each input variable to model predictions.
                  </p>
                  <div className="mt-4 h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={primary.featureImportance}
                        layout="vertical"
                        margin={{ top: 6, right: 24, left: 16, bottom: 6 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                        <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 10, fill: '#64748B' }} />
                        <YAxis
                          type="category"
                          dataKey="feature"
                          width={110}
                          tick={{ fontSize: 11, fill: '#334155' }}
                        />
                        <Tooltip
                          formatter={(val: unknown) => [`${val}%`, 'Relative Weight']}
                          contentStyle={{ fontSize: '12px', borderRadius: '8px' }}
                        />
                        <Bar dataKey="importance" fill="#0F172A" radius={[0, 3, 3, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Cluster Centroids Table if K-Means */}
              {primary.task === 'clustering' && primary.clusters && (
                <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                  <div className="border-b border-slate-200 px-5 py-3">
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      Cluster Centroids (Original Units)
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          {Object.keys(primary.clusters.centroids[0] ?? {}).map((k) => (
                            <th
                              key={k}
                              className={`px-4 py-2 font-medium ${k === 'Cluster' ? 'text-left' : 'text-right'}`}
                            >
                              {k}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                        {primary.clusters.centroids.map((row, i) => (
                          <tr key={i} className="h-9">
                            {Object.entries(row).map(([k, v]) => (
                              <td
                                key={k}
                                className={`px-4 py-2 ${
                                  k === 'Cluster'
                                    ? 'font-sans font-medium text-slate-900 text-left'
                                    : 'text-right text-slate-700'
                                }`}
                              >
                                {typeof v === 'number' ? v.toLocaleString() : v}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Interactive What-If Live Predictor */}
              <div className="rounded-lg border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-900">
                      Interactive What-If Predictor
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Adjust feature inputs to score a new scenario in real time using the trained {primary.algorithmLabel}.
                    </p>
                  </div>
                  {livePred && (
                    <div className="text-right">
                      <p className="text-[11px] font-medium text-slate-500">
                        {primary.target ? `Predicted ${primary.target}` : 'Assigned Segment'}
                      </p>
                      <p className="font-mono text-xl font-semibold text-[#1D4ED8] tabular-nums">
                        {livePred.label}
                      </p>
                      <p className="text-[11px] text-slate-500">{livePred.detail}</p>
                    </div>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {primary.modelArtifact.features.map((feat) => (
                    <div key={feat}>
                      <label className="block truncate text-[11px] font-medium text-slate-600">
                        {feat}
                      </label>
                      <input
                        type="number"
                        step="any"
                        value={whatIfInputs[feat] ?? 0}
                        onChange={(e) =>
                          setWhatIfInputs((prev) => ({
                            ...prev,
                            [feat]: Number(e.target.value),
                          }))
                        }
                        className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 tabular-nums focus:border-[#1D4ED8] focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function formatMetricLabel(key: string): string {
  const map: Record<string, string> = {
    r2: 'R² Score',
    adjustedR2: 'Adjusted R²',
    rmse: 'RMSE',
    mae: 'MAE',
    accuracy: 'Accuracy',
    precision: 'Precision',
    recall: 'Recall',
    f1Score: 'F1 Score',
    clusters: 'Clusters (k)',
    silhouetteScore: 'Silhouette Score',
    inertia: 'Inertia (WCSS)',
  };
  return map[key] ?? key;
}

function formatMetricValue(key: string, val: number): string {
  if (['accuracy', 'precision', 'recall', 'f1Score'].includes(key)) {
    return `${val.toFixed(1)}%`;
  }
  return val.toLocaleString(undefined, { maximumFractionDigits: 3 });
}
