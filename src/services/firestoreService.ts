import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  ColumnType,
  DataRow,
  DatasetSummary,
  GeneratedReport,
  ReproducibilityStep,
} from '../types/analytics';

const CHUNK_SIZE = 200;
const MAX_STORED_ROWS = 10000;

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function sanitizeRowForFirestore(row: DataRow, columns: Array<{ name: string; type: ColumnType }>): DataRow {
  const clean: DataRow = {};
  for (const col of columns.slice(0, 100)) {
    const raw = row[col.name];
    if (raw === undefined || raw === null || (typeof raw === 'number' && !Number.isFinite(raw))) {
      clean[col.name] = null;
    } else if (typeof raw === 'string') {
      clean[col.name] = raw.slice(0, 500);
    } else if (typeof raw === 'number' || typeof raw === 'boolean') {
      clean[col.name] = raw;
    } else {
      clean[col.name] = String(raw).slice(0, 500);
    }
  }
  return clean;
}

export async function listUserDatasets(uid: string): Promise<DatasetSummary[]> {
  const path = `users/${uid}/datasets`;
  try {
    const q = query(
      collection(db, 'users', uid, 'datasets'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name ?? 'Untitled Dataset'),
          description: String(data.description ?? ''),
          sourceFile: String(data.sourceFile ?? ''),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
          rowCount: Number(data.rowCount ?? 0),
          columnCount: Number(data.columnCount ?? 0),
          qualityScore: Number(data.qualityScore ?? 100),
          isSample: false,
          reproducibilityCount: 0,
        };
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveNewDatasetToFirestore(
  uid: string,
  params: {
    name: string;
    sourceFile: string;
    columns: Array<{ name: string; type: ColumnType }>;
    rows: DataRow[];
    qualityScore: number;
  }
): Promise<{
  summary: DatasetSummary;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  step: ReproducibilityStep;
}> {
  const datasetId = makeId('ds');
  const safeColumns = params.columns.slice(0, 100).map((c) => ({
    name: String(c.name).slice(0, 120),
    type: c.type,
  }));
  const trimmedRows = params.rows
    .slice(0, MAX_STORED_ROWS)
    .map((r) => sanitizeRowForFirestore(r, safeColumns));

  const chunks: DataRow[][] = [];
  for (let i = 0; i < trimmedRows.length; i += CHUNK_SIZE) {
    chunks.push(trimmedRows.slice(i, i + CHUNK_SIZE));
  }

  const safeName = params.name.trim().slice(0, 120) || 'Uploaded Dataset';
  const safeSource = params.sourceFile.trim().slice(0, 180) || 'dataset.csv';
  const safeDesc = `Uploaded from ${safeSource} (${trimmedRows.length.toLocaleString()} rows × ${safeColumns.length} columns).`.slice(
    0,
    500
  );
  const clampedQuality = Math.min(100, Math.max(0, Number(params.qualityScore) || 0));

  const dsPath = `users/${uid}/datasets/${datasetId}`;
  const stepId = makeId('step');
  const stepSummary = `Imported ${trimmedRows.length.toLocaleString()} rows across ${safeColumns.length} columns from ${safeSource}.`.slice(
    0,
    500
  );

  try {
    // Commit parent dataset + initial chunks + upload audit step atomically
    const firstBatchChunks = chunks.slice(0, 150);
    const batch = writeBatch(db);

    const dsRef = doc(db, 'users', uid, 'datasets', datasetId);
    batch.set(dsRef, {
      ownerId: uid,
      name: safeName,
      description: safeDesc,
      sourceFile: safeSource,
      columns: safeColumns,
      rowCount: trimmedRows.length,
      columnCount: safeColumns.length,
      chunkCount: chunks.length,
      qualityScore: clampedQuality,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const stepRef = doc(db, 'users', uid, 'datasets', datasetId, 'steps', stepId);
    batch.set(stepRef, {
      ownerId: uid,
      datasetId,
      category: 'upload',
      action: 'Uploaded dataset file',
      resultSummary: stepSummary,
      createdAt: serverTimestamp(),
    });

    const chunkPrefix = `c_${Date.now()}`;
    firstBatchChunks.forEach((chunkRows, idx) => {
      const chunkRef = doc(db, 'users', uid, 'datasets', datasetId, 'chunks', `${chunkPrefix}_${idx}`);
      batch.set(chunkRef, {
        ownerId: uid,
        datasetId,
        chunkIndex: idx,
        rows: chunkRows,
        createdAt: serverTimestamp(),
      });
    });

    await batch.commit();

    // Commit any remaining chunks if dataset had > 30,000? (kept safe for > 150 chunks)
    for (let offset = 150; offset < chunks.length; offset += 150) {
      const extraBatch = writeBatch(db);
      chunks.slice(offset, offset + 150).forEach((chunkRows, j) => {
        const idx = offset + j;
        const chunkRef = doc(db, 'users', uid, 'datasets', datasetId, 'chunks', `${chunkPrefix}_${idx}`);
        extraBatch.set(chunkRef, {
          ownerId: uid,
          datasetId,
          chunkIndex: idx,
          rows: chunkRows,
          createdAt: serverTimestamp(),
        });
      });
      await extraBatch.commit();
    }

    const nowIso = new Date().toISOString();
    return {
      summary: {
        id: datasetId,
        name: safeName,
        description: safeDesc,
        sourceFile: safeSource,
        createdAt: nowIso,
        updatedAt: nowIso,
        rowCount: trimmedRows.length,
        columnCount: safeColumns.length,
        qualityScore: clampedQuality,
        isSample: false,
        reproducibilityCount: 1,
      },
      columns: safeColumns,
      rows: trimmedRows,
      step: {
        id: stepId,
        timestamp: nowIso,
        category: 'upload',
        action: 'Uploaded dataset file',
        parameters: { sourceFile: safeSource },
        resultSummary: stepSummary,
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, dsPath);
  }
}

export async function loadFullDatasetFromFirestore(
  uid: string,
  datasetId: string
): Promise<{
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  reproducibilityLog: ReproducibilityStep[];
  latestReport: GeneratedReport | null;
}> {
  const dsPath = `users/${uid}/datasets/${datasetId}`;
  try {
    const dsList = await getDocs(
      query(collection(db, 'users', uid, 'datasets'), where('ownerId', '==', uid), limit(50))
    );
    const dsDoc = dsList.docs.find((d) => d.id === datasetId);
    if (!dsDoc) throw new Error('Dataset not found in workspace.');
    const dsData = dsDoc.data();
    const columns = (Array.isArray(dsData.columns) ? dsData.columns : []) as Array<{
      name: string;
      type: ColumnType;
    }>;

    const [chunksSnap, stepsSnap, reportsSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'users', uid, 'datasets', datasetId, 'chunks'),
          where('ownerId', '==', uid),
          limit(250)
        )
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'datasets', datasetId, 'steps'),
          where('ownerId', '==', uid),
          limit(50)
        )
      ),
      getDocs(
        query(
          collection(db, 'users', uid, 'datasets', datasetId, 'reports'),
          where('ownerId', '==', uid),
          limit(25)
        )
      ),
    ]);

    const sortedChunks = chunksSnap.docs
      .map((d) => d.data())
      .sort((a, b) => Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0));

    const rows: DataRow[] = [];
    for (const ch of sortedChunks) {
      if (Array.isArray(ch.rows)) {
        rows.push(...(ch.rows as DataRow[]));
      }
    }

    const reproducibilityLog: ReproducibilityStep[] = stepsSnap.docs
      .map((d) => {
        const s = d.data();
        return {
          id: d.id,
          timestamp: toIsoString(s.createdAt),
          category: (s.category ?? 'upload') as ReproducibilityStep['category'],
          action: String(s.action ?? ''),
          parameters: {},
          resultSummary: String(s.resultSummary ?? ''),
        };
      })
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    let latestReport: GeneratedReport | null = null;
    if (reportsSnap.docs.length > 0) {
      const sortedReports = [...reportsSnap.docs].sort(
        (a, b) =>
          new Date(toIsoString(b.data().createdAt)).getTime() -
          new Date(toIsoString(a.data().createdAt)).getTime()
      );
      const rDoc = sortedReports[0];
      const r = rDoc.data();
      latestReport = {
        id: rDoc.id,
        datasetId,
        datasetName: String(dsData.name ?? ''),
        generatedAt: toIsoString(r.createdAt),
        title: String(r.title ?? ''),
        executiveSummary: String(r.executiveSummary ?? ''),
        dataQualityAssessment: String(r.dataQualityAssessment ?? ''),
        keyFindings: Array.isArray(r.keyFindings) ? r.keyFindings : [],
        statisticalObservations: Array.isArray(r.statisticalObservations) ? r.statisticalObservations : [],
        strategicRecommendations: Array.isArray(r.strategicRecommendations) ? r.strategicRecommendations : [],
      };
    }

    return { columns, rows, reproducibilityLog, latestReport };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, dsPath);
  }
}

export async function replaceDatasetRowsInFirestore(
  uid: string,
  datasetId: string,
  columns: Array<{ name: string; type: ColumnType }>,
  newRows: DataRow[],
  qualityScore: number,
  actionLabel: string,
  resultSummary: string
): Promise<ReproducibilityStep> {
  const path = `users/${uid}/datasets/${datasetId}`;
  const trimmedRows = newRows.slice(0, MAX_STORED_ROWS).map((r) => sanitizeRowForFirestore(r, columns));
  const chunks: DataRow[][] = [];
  for (let i = 0; i < trimmedRows.length; i += CHUNK_SIZE) {
    chunks.push(trimmedRows.slice(i, i + CHUNK_SIZE));
  }

  const stepId = makeId('step');
  const safeAction = actionLabel.slice(0, 160);
  const safeSummary = resultSummary.slice(0, 500);

  try {
    // 1. Delete existing chunks
    const oldChunks = await getDocs(
      query(
        collection(db, 'users', uid, 'datasets', datasetId, 'chunks'),
        where('ownerId', '==', uid),
        limit(250)
      )
    );
    if (oldChunks.docs.length > 0) {
      const delBatch = writeBatch(db);
      oldChunks.docs.forEach((d) => delBatch.delete(d.ref));
      await delBatch.commit();
    }

    // 2. Write new versioned chunks + update parent metadata + append step
    const chunkPrefix = `c_${Date.now()}`;
    const writeB = writeBatch(db);
    writeB.update(doc(db, 'users', uid, 'datasets', datasetId), {
      rowCount: trimmedRows.length,
      chunkCount: chunks.length,
      qualityScore: Math.min(100, Math.max(0, Number(qualityScore) || 0)),
      updatedAt: serverTimestamp(),
    });

    writeB.set(doc(db, 'users', uid, 'datasets', datasetId, 'steps', stepId), {
      ownerId: uid,
      datasetId,
      category: 'cleaning',
      action: safeAction,
      resultSummary: safeSummary,
      createdAt: serverTimestamp(),
    });

    chunks.slice(0, 150).forEach((chunkRows, idx) => {
      writeB.set(doc(db, 'users', uid, 'datasets', datasetId, 'chunks', `${chunkPrefix}_${idx}`), {
        ownerId: uid,
        datasetId,
        chunkIndex: idx,
        rows: chunkRows,
        createdAt: serverTimestamp(),
      });
    });

    await writeB.commit();

    return {
      id: stepId,
      timestamp: new Date().toISOString(),
      category: 'cleaning',
      action: safeAction,
      parameters: {},
      resultSummary: safeSummary,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function appendReproducibilityStep(
  uid: string,
  datasetId: string,
  step: {
    category: ReproducibilityStep['category'];
    action: string;
    resultSummary: string;
  }
): Promise<ReproducibilityStep> {
  const stepId = makeId('step');
  const path = `users/${uid}/datasets/${datasetId}/steps/${stepId}`;
  const safeAction = step.action.trim().slice(0, 160) || 'Analysis step';
  const safeSummary = step.resultSummary.trim().slice(0, 500);

  try {
    await setDoc(doc(db, 'users', uid, 'datasets', datasetId, 'steps', stepId), {
      ownerId: uid,
      datasetId,
      category: step.category,
      action: safeAction,
      resultSummary: safeSummary,
      createdAt: serverTimestamp(),
    });
    return {
      id: stepId,
      timestamp: new Date().toISOString(),
      category: step.category,
      action: safeAction,
      parameters: {},
      resultSummary: safeSummary,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveReportToFirestore(
  uid: string,
  datasetId: string,
  report: GeneratedReport
): Promise<GeneratedReport> {
  const reportId = makeId('rpt');
  const path = `users/${uid}/datasets/${datasetId}/reports/${reportId}`;

  const payload = {
    ownerId: uid,
    datasetId,
    title: report.title.slice(0, 200) || 'Analytical Report',
    executiveSummary: report.executiveSummary.slice(0, 3000) || 'Summary generated.',
    dataQualityAssessment: report.dataQualityAssessment.slice(0, 2000),
    keyFindings: report.keyFindings.slice(0, 15).map((f) => ({
      heading: String(f.heading ?? '').slice(0, 200),
      detail: String(f.detail ?? '').slice(0, 500),
      metric: String(f.metric ?? '').slice(0, 120),
    })),
    statisticalObservations: report.statisticalObservations
      .slice(0, 20)
      .map((s) => String(s).slice(0, 400)),
    strategicRecommendations: report.strategicRecommendations.slice(0, 15).map((r) => ({
      action: String(r.action ?? '').slice(0, 240),
      rationale: String(r.rationale ?? '').slice(0, 500),
      priority: r.priority,
    })),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'datasets', datasetId, 'reports', reportId), payload);
    return {
      ...report,
      id: reportId,
      generatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteUserDataset(uid: string, datasetId: string): Promise<void> {
  const path = `users/${uid}/datasets/${datasetId}`;
  try {
    const subcollections = ['chunks', 'steps', 'reports'] as const;
    for (const sub of subcollections) {
      const snap = await getDocs(
        query(
          collection(db, 'users', uid, 'datasets', datasetId, sub),
          where('ownerId', '==', uid),
          limit(250)
        )
      );
      if (snap.docs.length > 0) {
        const batch = writeBatch(db);
        snap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }
    const delParent = writeBatch(db);
    delParent.delete(doc(db, 'users', uid, 'datasets', datasetId));
    await delParent.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function clearAllUserDatasets(uid: string): Promise<void> {
  const datasets = await listUserDatasets(uid);
  for (const ds of datasets) {
    await deleteUserDataset(uid, ds.id);
  }
}
