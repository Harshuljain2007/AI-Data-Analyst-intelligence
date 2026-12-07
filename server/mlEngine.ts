import type {
  ColumnType,
  DataRow,
  FeatureImportanceItem,
  MLAlgorithm,
  MLTrainRequest,
  MLTrainResponse,
  ModelEvaluationResult,
} from '../src/types/analytics.ts';

function round(n: number, digits = 4): number {
  if (!Number.isFinite(n)) return 0;
  const f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

// Deterministic pseudo-random shuffle so splits are reproducible
function seededShuffle<T>(arr: T[], seed = 42): T[] {
  const out = [...arr];
  let s = seed;
  for (let i = out.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) % 4294967296;
    const j = Math.abs(s) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function standardizeMatrix(X: number[][]): {
  scaled: number[][];
  means: number[];
  stds: number[];
} {
  const n = X.length;
  const d = X[0].length;
  const means = new Array(d).fill(0);
  const stds = new Array(d).fill(1);

  for (let j = 0; j < d; j++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += X[i][j];
    means[j] = sum / n;

    let sq = 0;
    for (let i = 0; i < n; i++) sq += (X[i][j] - means[j]) ** 2;
    const sd = Math.sqrt(sq / Math.max(1, n));
    stds[j] = sd > 1e-8 ? sd : 1;
  }

  const scaled = X.map((row) => row.map((v, j) => (v - means[j]) / stds[j]));
  return { scaled, means, stds };
}

function applyStandardization(X: number[][], means: number[], stds: number[]): number[][] {
  return X.map((row) => row.map((v, j) => (v - means[j]) / stds[j]));
}

// Solve linear system A * w = b via Gaussian elimination with partial pivoting
function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = A.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let col = 0; col < n; col++) {
    let maxRow = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[maxRow][col])) maxRow = row;
    }
    [M[col], M[maxRow]] = [M[maxRow], M[col]];

    const pivot = M[col][col];
    if (Math.abs(pivot) < 1e-10) continue;

    for (let j = col; j <= n; j++) M[col][j] /= pivot;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j <= n; j++) M[row][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

function fitLinearRegression(
  XTrain: number[][],
  yTrain: number[],
  XTest: number[][],
  yTest: number[],
  features: string[],
  target: string,
  means: number[],
  stds: number[]
): ModelEvaluationResult {
  const n = XTrain.length;
  const d = features.length;
  // Augment with bias term 1 at index 0: w = [bias, w1, ..., wd]
  const p = d + 1;
  const XtX: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const Xty: number[] = new Array(p).fill(0);

  for (let i = 0; i < n; i++) {
    const row = [1, ...XTrain[i]];
    for (let j = 0; j < p; j++) {
      Xty[j] += row[j] * yTrain[i];
      for (let k = j; k < p; k++) {
        XtX[j][k] += row[j] * row[k];
      }
    }
  }
  for (let j = 0; j < p; j++) {
    for (let k = 0; k < j; k++) XtX[j][k] = XtX[k][j];
    // Mild L2 ridge penalty on non-bias terms for numerical stability
    if (j > 0) XtX[j][j] += 1e-3;
  }

  const params = solveLinearSystem(XtX, Xty);
  const bias = params[0];
  const weights = params.slice(1);

  const predict = (x: number[]) => bias + x.reduce((acc, v, idx) => acc + v * weights[idx], 0);
  const testPreds = XTest.map(predict);

  const meanY = yTest.reduce((a, b) => a + b, 0) / Math.max(1, yTest.length);
  let ssRes = 0;
  let ssTot = 0;
  let absErr = 0;
  for (let i = 0; i < yTest.length; i++) {
    const err = yTest[i] - testPreds[i];
    ssRes += err * err;
    ssTot += (yTest[i] - meanY) ** 2;
    absErr += Math.abs(err);
  }
  const mse = ssRes / Math.max(1, yTest.length);
  const rmse = Math.sqrt(mse);
  const mae = absErr / Math.max(1, yTest.length);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  const adjR2 =
    yTest.length > d + 1 ? 1 - ((1 - r2) * (yTest.length - 1)) / (yTest.length - d - 1) : r2;

  const absSum = weights.reduce((a, w) => a + Math.abs(w), 0) || 1;
  const featureImportance: FeatureImportanceItem[] = features
    .map((f, idx) => ({
      feature: f,
      importance: round((Math.abs(weights[idx]) / absSum) * 100, 1),
      coefficient: round(weights[idx], 4),
    }))
    .sort((a, b) => b.importance - a.importance);

  const predictions = yTest.slice(0, 120).map((actual, i) => ({
    index: i + 1,
    actual: round(actual, 2),
    predicted: round(testPreds[i], 2),
    residual: round(actual - testPreds[i], 2),
  }));

  const topFeat = featureImportance[0];

  return {
    algorithm: 'linear_regression',
    algorithmLabel: 'Linear Regression (Ridge OLS)',
    task: 'regression',
    trainSamples: XTrain.length,
    testSamples: XTest.length,
    features,
    target,
    metrics: {
      r2: round(r2, 4),
      adjustedR2: round(adjR2, 4),
      rmse: round(rmse, 3),
      mae: round(mae, 3),
    },
    featureImportance,
    predictions,
    modelArtifact: {
      task: 'regression',
      algorithm: 'linear_regression',
      features,
      featureMeans: means,
      featureStds: stds,
      weights,
      bias,
    },
    summaryExplanation: `Explains ${round(Math.max(0, r2) * 100, 1)}% of variance in ${target} on held-out test records (RMSE = ${round(rmse, 2)}). Strongest predictor: ${topFeat?.feature ?? 'N/A'} (${topFeat?.importance ?? 0}% relative weight).`,
  };
}

// ============================================================================
// CART Decision Tree (Regression & Binary Classification)
// ============================================================================
interface TreeNode {
  leaf: boolean;
  value: number; // mean for regression, prob(class 1) for classification
  featureIdx?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
}

function buildCartTree(
  X: number[][],
  y: number[],
  depth: number,
  maxDepth: number,
  isClassification: boolean,
  importances: number[]
): TreeNode {
  const n = y.length;
  const mean = y.reduce((a, b) => a + b, 0) / Math.max(1, n);

  if (depth >= maxDepth || n < 8) {
    return { leaf: true, value: mean };
  }

  const impurity = (vals: number[]): number => {
    if (!vals.length) return 0;
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    if (isClassification) {
      return 2 * m * (1 - m); // Gini impurity for binary 0/1
    }
    return vals.reduce((acc, v) => acc + (v - m) ** 2, 0) / vals.length; // Variance
  };

  const parentImpurity = impurity(y);
  if (parentImpurity < 1e-7) return { leaf: true, value: mean };

  const d = X[0].length;
  let bestGain = 0;
  let bestFeature = -1;
  let bestThreshold = 0;
  let bestLeftIdx: number[] = [];
  let bestRightIdx: number[] = [];

  for (let f = 0; f < d; f++) {
    const colVals = X.map((r) => r[f]).sort((a, b) => a - b);
    // Test up to 12 quantile candidate thresholds per feature
    const candidates = new Set<number>();
    for (let q = 1; q <= 12; q++) {
      const pos = Math.floor((q / 13) * (colVals.length - 1));
      candidates.add(colVals[pos]);
    }
    for (const thresh of candidates) {
      const lIdx: number[] = [];
      const rIdx: number[] = [];
      const lY: number[] = [];
      const rY: number[] = [];
      for (let i = 0; i < n; i++) {
        if (X[i][f] <= thresh) {
          lIdx.push(i);
          lY.push(y[i]);
        } else {
          rIdx.push(i);
          rY.push(y[i]);
        }
      }
      if (lY.length < 4 || rY.length < 4) continue;
      const weightedImpurity = (lY.length / n) * impurity(lY) + (rY.length / n) * impurity(rY);
      const gain = parentImpurity - weightedImpurity;
      if (gain > bestGain) {
        bestGain = gain;
        bestFeature = f;
        bestThreshold = thresh;
        bestLeftIdx = lIdx;
        bestRightIdx = rIdx;
      }
    }
  }

  if (bestFeature === -1 || bestGain <= 1e-6) {
    return { leaf: true, value: mean };
  }

  importances[bestFeature] += bestGain * n;

  return {
    leaf: false,
    value: mean,
    featureIdx: bestFeature,
    threshold: bestThreshold,
    left: buildCartTree(
      bestLeftIdx.map((i) => X[i]),
      bestLeftIdx.map((i) => y[i]),
      depth + 1,
      maxDepth,
      isClassification,
      importances
    ),
    right: buildCartTree(
      bestRightIdx.map((i) => X[i]),
      bestRightIdx.map((i) => y[i]),
      depth + 1,
      maxDepth,
      isClassification,
      importances
    ),
  };
}

export function predictTreeNode(node: TreeNode, x: number[]): number {
  let curr: TreeNode = node;
  while (!curr.leaf && curr.featureIdx !== undefined && curr.threshold !== undefined) {
    curr = x[curr.featureIdx] <= curr.threshold ? (curr.left ?? curr) : (curr.right ?? curr);
    if (curr.leaf) break;
  }
  return curr.value;
}

function fitDecisionTreeRegressor(
  XTrain: number[][],
  yTrain: number[],
  XTest: number[][],
  yTest: number[],
  features: string[],
  target: string,
  maxDepth: number,
  means: number[],
  stds: number[]
): ModelEvaluationResult {
  const rawImp = new Array(features.length).fill(0);
  const tree = buildCartTree(XTrain, yTrain, 0, maxDepth, false, rawImp);
  const testPreds = XTest.map((x) => predictTreeNode(tree, x));

  const meanY = yTest.reduce((a, b) => a + b, 0) / Math.max(1, yTest.length);
  let ssRes = 0;
  let ssTot = 0;
  let absErr = 0;
  for (let i = 0; i < yTest.length; i++) {
    const err = yTest[i] - testPreds[i];
    ssRes += err * err;
    ssTot += (yTest[i] - meanY) ** 2;
    absErr += Math.abs(err);
  }
  const rmse = Math.sqrt(ssRes / Math.max(1, yTest.length));
  const mae = absErr / Math.max(1, yTest.length);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;

  const impSum = rawImp.reduce((a, b) => a + b, 0) || 1;
  const featureImportance: FeatureImportanceItem[] = features
    .map((f, idx) => ({
      feature: f,
      importance: round((rawImp[idx] / impSum) * 100, 1),
    }))
    .sort((a, b) => b.importance - a.importance);

  const predictions = yTest.slice(0, 120).map((actual, i) => ({
    index: i + 1,
    actual: round(actual, 2),
    predicted: round(testPreds[i], 2),
    residual: round(actual - testPreds[i], 2),
  }));

  return {
    algorithm: 'decision_tree_regressor',
    algorithmLabel: `Decision Tree Regressor (depth ${maxDepth})`,
    task: 'regression',
    trainSamples: XTrain.length,
    testSamples: XTest.length,
    features,
    target,
    metrics: {
      r2: round(r2, 4),
      rmse: round(rmse, 3),
      mae: round(mae, 3),
    },
    featureImportance,
    predictions,
    modelArtifact: {
      task: 'regression',
      algorithm: 'decision_tree_regressor',
      features,
      featureMeans: means,
      featureStds: stds,
      treeJson: tree,
    },
    summaryExplanation: `Non-linear CART tree achieved R² = ${round(r2, 3)} and RMSE = ${round(rmse, 2)} on held-out records. Dominant split driver: ${featureImportance[0]?.feature ?? 'N/A'} (${featureImportance[0]?.importance ?? 0}%).`,
  };
}

function fitLogisticRegression(
  XTrain: number[][],
  yTrain: number[],
  XTest: number[][],
  yTest: number[],
  features: string[],
  target: string,
  positiveLabel: string,
  negativeLabel: string,
  means: number[],
  stds: number[]
): ModelEvaluationResult {
  const n = XTrain.length;
  const d = features.length;
  const weights = new Array(d).fill(0);
  let bias = 0;

  const lr = 0.25;
  const reg = 0.01;
  const epochs = 350;

  const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

  for (let ep = 0; ep < epochs; ep++) {
    const gradW = new Array(d).fill(0);
    let gradB = 0;
    for (let i = 0; i < n; i++) {
      const z = bias + XTrain[i].reduce((acc, v, j) => acc + v * weights[j], 0);
      const err = sigmoid(z) - yTrain[i];
      gradB += err;
      for (let j = 0; j < d; j++) gradW[j] += err * XTrain[i][j];
    }
    bias -= (lr * gradB) / n;
    for (let j = 0; j < d; j++) {
      weights[j] -= lr * (gradW[j] / n + reg * weights[j]);
    }
  }

  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < XTest.length; i++) {
    const prob = sigmoid(bias + XTest[i].reduce((acc, v, j) => acc + v * weights[j], 0));
    const pred = prob >= 0.5 ? 1 : 0;
    const actual = yTest[i];
    if (pred === 1 && actual === 1) tp++;
    else if (pred === 0 && actual === 0) tn++;
    else if (pred === 1 && actual === 0) fp++;
    else fn++;
  }

  const total = Math.max(1, tp + tn + fp + fn);
  const accuracy = (tp + tn) / total;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const absSum = weights.reduce((a, w) => a + Math.abs(w), 0) || 1;
  const featureImportance: FeatureImportanceItem[] = features
    .map((f, idx) => ({
      feature: f,
      importance: round((Math.abs(weights[idx]) / absSum) * 100, 1),
      coefficient: round(weights[idx], 4),
    }))
    .sort((a, b) => b.importance - a.importance);

  return {
    algorithm: 'logistic_regression',
    algorithmLabel: 'Logistic Regression (L2)',
    task: 'classification',
    trainSamples: XTrain.length,
    testSamples: XTest.length,
    features,
    target,
    metrics: {
      accuracy: round(accuracy * 100, 2),
      precision: round(precision * 100, 2),
      recall: round(recall * 100, 2),
      f1Score: round(f1 * 100, 2),
    },
    featureImportance,
    confusionMatrix: {
      labels: [negativeLabel, positiveLabel],
      matrix: [
        [tn, fp],
        [fn, tp],
      ],
    },
    modelArtifact: {
      task: 'classification',
      algorithm: 'logistic_regression',
      features,
      featureMeans: means,
      featureStds: stds,
      weights,
      bias,
      positiveLabel,
      negativeLabel,
    },
    summaryExplanation: `Classified "${positiveLabel}" vs. "${negativeLabel}" in ${target} with ${round(accuracy * 100, 1)}% accuracy and ${round(f1 * 100, 1)}% F1 score. Primary signal: ${featureImportance[0]?.feature ?? 'N/A'}.`,
  };
}

function fitDecisionTreeClassifier(
  XTrain: number[][],
  yTrain: number[],
  XTest: number[][],
  yTest: number[],
  features: string[],
  target: string,
  positiveLabel: string,
  negativeLabel: string,
  maxDepth: number,
  means: number[],
  stds: number[]
): ModelEvaluationResult {
  const rawImp = new Array(features.length).fill(0);
  const tree = buildCartTree(XTrain, yTrain, 0, maxDepth, true, rawImp);

  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < XTest.length; i++) {
    const prob = predictTreeNode(tree, XTest[i]);
    const pred = prob >= 0.5 ? 1 : 0;
    const actual = yTest[i];
    if (pred === 1 && actual === 1) tp++;
    else if (pred === 0 && actual === 0) tn++;
    else if (pred === 1 && actual === 0) fp++;
    else fn++;
  }

  const total = Math.max(1, tp + tn + fp + fn);
  const accuracy = (tp + tn) / total;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 0;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  const impSum = rawImp.reduce((a, b) => a + b, 0) || 1;
  const featureImportance: FeatureImportanceItem[] = features
    .map((f, idx) => ({
      feature: f,
      importance: round((rawImp[idx] / impSum) * 100, 1),
    }))
    .sort((a, b) => b.importance - a.importance);

  return {
    algorithm: 'decision_tree_classifier',
    algorithmLabel: `Decision Tree Classifier (depth ${maxDepth})`,
    task: 'classification',
    trainSamples: XTrain.length,
    testSamples: XTest.length,
    features,
    target,
    metrics: {
      accuracy: round(accuracy * 100, 2),
      precision: round(precision * 100, 2),
      recall: round(recall * 100, 2),
      f1Score: round(f1 * 100, 2),
    },
    featureImportance,
    confusionMatrix: {
      labels: [negativeLabel, positiveLabel],
      matrix: [
        [tn, fp],
        [fn, tp],
      ],
    },
    modelArtifact: {
      task: 'classification',
      algorithm: 'decision_tree_classifier',
      features,
      featureMeans: means,
      featureStds: stds,
      positiveLabel,
      negativeLabel,
      treeJson: tree,
    },
    summaryExplanation: `CART classifier achieved ${round(accuracy * 100, 1)}% accuracy and ${round(f1 * 100, 1)}% F1 score on test records. Top split feature: ${featureImportance[0]?.feature ?? 'N/A'}.`,
  };
}

function fitKMeans(
  rawX: number[][],
  features: string[],
  kInput: number
): ModelEvaluationResult {
  const k = Math.min(Math.max(kInput, 2), Math.min(8, Math.floor(rawX.length / 3)));
  const { scaled, means, stds } = standardizeMatrix(rawX);
  const n = scaled.length;
  const d = features.length;

  const distSq = (a: number[], b: number[]) => {
    let s = 0;
    for (let j = 0; j < a.length; j++) s += (a[j] - b[j]) ** 2;
    return s;
  };

  // Deterministic K-Means++ initialization
  const centroids: number[][] = [[...scaled[0]]];
  while (centroids.length < k) {
    let bestIdx = 0;
    let bestDist = -1;
    for (let i = 0; i < n; i++) {
      let minD = Infinity;
      for (const c of centroids) {
        const d2 = distSq(scaled[i], c);
        if (d2 < minD) minD = d2;
      }
      if (minD > bestDist) {
        bestDist = minD;
        bestIdx = i;
      }
    }
    centroids.push([...scaled[bestIdx]]);
  }

  let assignments = new Array(n).fill(0);
  for (let iter = 0; iter < 40; iter++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      let bestC = 0;
      let bestD = Infinity;
      for (let c = 0; c < k; c++) {
        const d2 = distSq(scaled[i], centroids[c]);
        if (d2 < bestD) {
          bestD = d2;
          bestC = c;
        }
      }
      if (assignments[i] !== bestC) {
        assignments[i] = bestC;
        changed = true;
      }
    }

    const sums = Array.from({ length: k }, () => new Array(d).fill(0));
    const counts = new Array(k).fill(0);
    for (let i = 0; i < n; i++) {
      const c = assignments[i];
      counts[c]++;
      for (let j = 0; j < d; j++) sums[c][j] += scaled[i][j];
    }
    for (let c = 0; c < k; c++) {
      if (counts[c] > 0) {
        for (let j = 0; j < d; j++) centroids[c][j] = sums[c][j] / counts[c];
      }
    }
    if (!changed) break;
  }

  // Compute inertia & silhouette approximation (sample up to 250 points for speed)
  let inertia = 0;
  for (let i = 0; i < n; i++) {
    inertia += distSq(scaled[i], centroids[assignments[i]]);
  }

  const sampleIndices = Array.from({ length: n }, (_, i) => i).filter((_, idx) => idx % Math.max(1, Math.floor(n / 200)) === 0);
  let silSum = 0;
  for (const i of sampleIndices) {
    const ci = assignments[i];
    let aSum = 0;
    let aCount = 0;
    const bSums = new Array(k).fill(0);
    const bCounts = new Array(k).fill(0);
    for (const j of sampleIndices) {
      if (i === j) continue;
      const dist = Math.sqrt(distSq(scaled[i], scaled[j]));
      const cj = assignments[j];
      if (cj === ci) {
        aSum += dist;
        aCount++;
      } else {
        bSums[cj] += dist;
        bCounts[cj]++;
      }
    }
    const aVal = aCount > 0 ? aSum / aCount : 0;
    let bVal = Infinity;
    for (let c = 0; c < k; c++) {
      if (c !== ci && bCounts[c] > 0) {
        bVal = Math.min(bVal, bSums[c] / bCounts[c]);
      }
    }
    if (bVal < Infinity && Math.max(aVal, bVal) > 0) {
      silSum += (bVal - aVal) / Math.max(aVal, bVal);
    }
  }
  const silhouetteScore = sampleIndices.length > 0 ? silSum / sampleIndices.length : 0;

  // Unscale centroids back to original feature units for human readability
  const centroidsReadable = centroids.map((c, cIdx) => {
    const obj: Record<string, number | string> = { Cluster: `Cluster ${cIdx + 1}` };
    for (let j = 0; j < d; j++) {
      obj[features[j]] = round(c[j] * stds[j] + means[j], 2);
    }
    return obj;
  });

  // Feature separation variance across centroids = relative clustering importance
  const sepScores = features.map((_, j) => {
    const vals = centroids.map((c) => c[j]);
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    return vals.reduce((acc, v) => acc + (v - m) ** 2, 0);
  });
  const sepSum = sepScores.reduce((a, b) => a + b, 0) || 1;
  const featureImportance: FeatureImportanceItem[] = features
    .map((f, idx) => ({
      feature: f,
      importance: round((sepScores[idx] / sepSum) * 100, 1),
    }))
    .sort((a, b) => b.importance - a.importance);

  const sizes = Array.from({ length: k }, (_, c) => {
    const count = assignments.filter((a) => a === c).length;
    return { cluster: c + 1, count, pct: round((count / n) * 100, 1) };
  });

  const xIdx = 0;
  const yIdx = Math.min(1, d - 1);
  const stride = Math.max(1, Math.floor(n / 350));
  const points: Array<{ x: number; y: number; cluster: number }> = [];
  for (let i = 0; i < n; i += stride) {
    points.push({
      x: round(rawX[i][xIdx], 2),
      y: round(rawX[i][yIdx], 2),
      cluster: assignments[i] + 1,
    });
  }

  return {
    algorithm: 'kmeans',
    algorithmLabel: `K-Means++ Clustering (k = ${k})`,
    task: 'clustering',
    trainSamples: n,
    testSamples: 0,
    features,
    metrics: {
      clusters: k,
      silhouetteScore: round(silhouetteScore, 3),
      inertia: round(inertia, 2),
    },
    featureImportance,
    clusters: {
      k,
      xFeature: features[xIdx],
      yFeature: features[yIdx],
      centroids: centroidsReadable,
      points,
      sizes,
    },
    modelArtifact: {
      task: 'clustering',
      algorithm: 'kmeans',
      features,
      featureMeans: means,
      featureStds: stds,
      centroidsRaw: centroids,
    },
    summaryExplanation: `Partitioned ${n} records into ${k} clusters with a silhouette score of ${round(silhouetteScore, 3)}. Primary separating feature: ${featureImportance[0]?.feature ?? 'N/A'}.`,
  };
}

export function trainMLModels(
  columns: Array<{ name: string; type: ColumnType }>,
  rows: DataRow[],
  req: MLTrainRequest
): MLTrainResponse {
  const colMap = new Map(columns.map((c) => [c.name, c.type]));
  const features = req.features.filter((f) => colMap.get(f) === 'numeric');

  if (features.length < 1) {
    throw new Error('Select at least one numeric feature column to train a model.');
  }
  if (req.task === 'clustering' && features.length < 2) {
    throw new Error('K-Means clustering requires at least two numeric feature columns.');
  }

  const testSplit = Math.min(Math.max(req.testSplit ?? 0.2, 0.1), 0.4);
  const maxDepth = Math.min(Math.max(req.maxDepth ?? 4, 2), 7);

  if (req.task === 'clustering') {
    const rawX: number[][] = [];
    for (const r of rows) {
      const vec: number[] = [];
      let ok = true;
      for (const f of features) {
        const v = r[f];
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          ok = false;
          break;
        }
        vec.push(v);
      }
      if (ok) rawX.push(vec);
    }
    if (rawX.length < 12) throw new Error('At least 12 complete numeric rows are required for clustering.');

    return {
      primary: fitKMeans(rawX, features, req.kClusters ?? 3),
      trainedAt: new Date().toISOString(),
    };
  }

  if (!req.target || !colMap.has(req.target)) {
    throw new Error('Select a valid target column for supervised training.');
  }
  if (features.includes(req.target)) {
    throw new Error('Target column cannot also be included in input features.');
  }

  if (req.task === 'regression') {
    if (colMap.get(req.target) !== 'numeric') {
      throw new Error(`Regression requires a numeric target column ("${req.target}" is ${colMap.get(req.target)}).`);
    }

    const pairs: Array<{ x: number[]; y: number }> = [];
    for (const r of rows) {
      const yVal = r[req.target];
      if (typeof yVal !== 'number' || !Number.isFinite(yVal)) continue;
      const vec: number[] = [];
      let ok = true;
      for (const f of features) {
        const v = r[f];
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          ok = false;
          break;
        }
        vec.push(v);
      }
      if (ok) pairs.push({ x: vec, y: yVal });
    }
    if (pairs.length < 20) throw new Error('At least 20 complete rows are required for regression.');

    const shuffled = seededShuffle(pairs, 42);
    const splitIdx = Math.floor(shuffled.length * (1 - testSplit));
    const trainRawX = shuffled.slice(0, splitIdx).map((p) => p.x);
    const trainY = shuffled.slice(0, splitIdx).map((p) => p.y);
    const testRawX = shuffled.slice(splitIdx).map((p) => p.x);
    const testY = shuffled.slice(splitIdx).map((p) => p.y);

    const { scaled: XTrain, means, stds } = standardizeMatrix(trainRawX);
    const XTest = applyStandardization(testRawX, means, stds);

    const primaryAlgo: MLAlgorithm =
      req.algorithm === 'decision_tree_regressor' ? 'decision_tree_regressor' : 'linear_regression';

    const primary =
      primaryAlgo === 'linear_regression'
        ? fitLinearRegression(XTrain, trainY, XTest, testY, features, req.target, means, stds)
        : fitDecisionTreeRegressor(XTrain, trainY, XTest, testY, features, req.target, maxDepth, means, stds);

    let comparison: ModelEvaluationResult | undefined;
    if (req.compareModels) {
      comparison =
        primaryAlgo === 'linear_regression'
          ? fitDecisionTreeRegressor(XTrain, trainY, XTest, testY, features, req.target, maxDepth, means, stds)
          : fitLinearRegression(XTrain, trainY, XTest, testY, features, req.target, means, stds);
    }

    return { primary, comparison, trainedAt: new Date().toISOString() };
  }

  // Binary Classification (auto-binarizes 2-class categorical/boolean, or median-splits numeric targets)
  const rawTargets = rows.map((r) => r[req.target!]).filter((v) => v !== null && v !== undefined && v !== '');
  const uniqueLabels = Array.from(new Set(rawTargets.map((v) => String(v))));
  let positiveLabel = 'Positive';
  let negativeLabel = 'Negative';
  let mapTarget: (v: unknown) => number | null;

  if (colMap.get(req.target) === 'numeric' && uniqueLabels.length > 2) {
    const nums = rawTargets.filter((v): v is number => typeof v === 'number').sort((a, b) => a - b);
    const med = nums[Math.floor(nums.length / 2)] ?? 0;
    positiveLabel = `>= ${round(med, 2)}`;
    negativeLabel = `< ${round(med, 2)}`;
    mapTarget = (v) => (typeof v === 'number' ? (v >= med ? 1 : 0) : null);
  } else if (uniqueLabels.length >= 2) {
    // Pick most common vs second most common (or 'Yes'/'True'/'1' as positive)
    const positiveCandidate = uniqueLabels.find((l) => ['yes', 'true', '1', 'churned', 'positive'].includes(l.toLowerCase()));
    positiveLabel = positiveCandidate ?? uniqueLabels[1];
    negativeLabel = uniqueLabels.find((l) => l !== positiveLabel) ?? uniqueLabels[0];
    mapTarget = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const s = String(v);
      if (s === positiveLabel) return 1;
      if (s === negativeLabel) return 0;
      return null;
    };
  } else {
    throw new Error(`Target column "${req.target}" needs at least 2 distinct values for classification.`);
  }

  const pairs: Array<{ x: number[]; y: number }> = [];
  for (const r of rows) {
    const yBin = mapTarget(r[req.target]);
    if (yBin === null) continue;
    const vec: number[] = [];
    let ok = true;
    for (const f of features) {
      const v = r[f];
      if (typeof v !== 'number' || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      vec.push(v);
    }
    if (ok) pairs.push({ x: vec, y: yBin });
  }
  if (pairs.length < 20) throw new Error('At least 20 complete rows are required for classification.');

  const shuffled = seededShuffle(pairs, 42);
  const splitIdx = Math.floor(shuffled.length * (1 - testSplit));
  const trainRawX = shuffled.slice(0, splitIdx).map((p) => p.x);
  const trainY = shuffled.slice(0, splitIdx).map((p) => p.y);
  const testRawX = shuffled.slice(splitIdx).map((p) => p.x);
  const testY = shuffled.slice(splitIdx).map((p) => p.y);

  const { scaled: XTrain, means, stds } = standardizeMatrix(trainRawX);
  const XTest = applyStandardization(testRawX, means, stds);

  const primaryAlgo: MLAlgorithm =
    req.algorithm === 'decision_tree_classifier' ? 'decision_tree_classifier' : 'logistic_regression';

  const primary =
    primaryAlgo === 'logistic_regression'
      ? fitLogisticRegression(XTrain, trainY, XTest, testY, features, req.target, positiveLabel, negativeLabel, means, stds)
      : fitDecisionTreeClassifier(XTrain, trainY, XTest, testY, features, req.target, positiveLabel, negativeLabel, maxDepth, means, stds);

  let comparison: ModelEvaluationResult | undefined;
  if (req.compareModels) {
    comparison =
      primaryAlgo === 'logistic_regression'
        ? fitDecisionTreeClassifier(XTrain, trainY, XTest, testY, features, req.target, positiveLabel, negativeLabel, maxDepth, means, stds)
        : fitLogisticRegression(XTrain, trainY, XTest, testY, features, req.target, positiveLabel, negativeLabel, means, stds);
  }

  return { primary, comparison, trainedAt: new Date().toISOString() };
}
