import React, { useRef, useState } from 'react';
import { FileSpreadsheet, Upload, X, AlertCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { parseUploadedSpreadsheet } from '../services/api';
import { saveNewDatasetToFirestore } from '../services/firestoreService';
import type {
  ColumnType,
  DataRow,
  DatasetProfile,
  DatasetSummary,
  ReproducibilityStep,
} from '../types/analytics';

export interface UploadedDatasetPayload {
  summary: DatasetSummary;
  columns: Array<{ name: string; type: ColumnType }>;
  rows: DataRow[];
  profile: DatasetProfile;
  step: ReproducibilityStep;
}

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (payload: UploadedDatasetPayload) => void;
}

export function UploadModal({ open, onClose, onUploaded }: UploadModalProps) {
  const { user } = useAuth();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [customName, setCustomName] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleFilePick = (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.csv') && !lower.endsWith('.tsv') && !lower.endsWith('.xlsx')) {
      setError('Please select a .csv, .tsv, or .xlsx file.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('File exceeds the 15 MB upload limit.');
      return;
    }
    setError(null);
    setSelectedFile(file);
    if (!customName) {
      setCustomName(file.name.replace(/\.(csv|tsv|xlsx)$/i, '').replace(/[_-]+/g, ' '));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !user) return;
    setUploading(true);
    setError(null);
    try {
      const parsed = await parseUploadedSpreadsheet(selectedFile, customName);
      const saved = await saveNewDatasetToFirestore(user.uid, {
        name: parsed.name,
        sourceFile: parsed.sourceFile,
        columns: parsed.columns,
        rows: parsed.rows,
        qualityScore: parsed.profile.quality.overallScore,
      });
      setSelectedFile(null);
      setCustomName('');
      onUploaded({
        summary: saved.summary,
        columns: saved.columns,
        rows: saved.rows,
        profile: { ...parsed.profile, datasetId: saved.summary.id },
        step: saved.step,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload dataset.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="upload-modal-title" className="font-display text-base font-semibold text-slate-900">
              Upload Dataset
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              CSV, TSV, or Excel (.xlsx) up to 15 MB · Up to 10,000 rows stored privately in your workspace
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close upload dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              handleFilePick(e.dataTransfer.files?.[0]);
            }}
            onClick={() => inputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-6 py-9 text-center transition-colors ${
              isDragging
                ? 'border-[#1D4ED8] bg-blue-50/50'
                : selectedFile
                  ? 'border-slate-300 bg-slate-50/70'
                  : 'border-slate-300 bg-slate-50/40 hover:border-slate-400 hover:bg-slate-50'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.tsv,.xlsx"
              className="hidden"
              onChange={(e) => handleFilePick(e.target.files?.[0])}
            />
            {selectedFile ? (
              <>
                <FileSpreadsheet className="h-8 w-8 text-[#1D4ED8]" />
                <p className="mt-3 text-sm font-medium text-slate-900">{selectedFile.name}</p>
                <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                  {(selectedFile.size / 1024).toFixed(1)} KB · Click to choose another file
                </p>
              </>
            ) : (
              <>
                <Upload className="h-7 w-7 text-slate-400" />
                <p className="mt-3 text-sm font-medium text-slate-800">
                  Drop a CSV or Excel file here, or click to browse
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Columns, numeric types, missing values, and duplicates are detected automatically.
                </p>
              </>
            )}
          </div>

          <div>
            <label htmlFor="dataset-name-input" className="block text-xs font-medium text-slate-700">
              Dataset Name
            </label>
            <input
              id="dataset-name-input"
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="e.g., Q4 Regional Sales Ledger"
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!selectedFile || uploading}
              className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {uploading ? 'Parsing & Profiling...' : 'Import Dataset'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
