import React from 'react';
import { AlertCircle, BarChart3, BrainCircuit, Database, FileText, Lock } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function LoginScreen() {
  const { signInWithGoogle, signingIn, authError } = useAuth();

  return (
    <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
      <header className="flex h-14 items-center justify-between border-b border-slate-200 bg-white px-6 lg:px-10">
        <span className="font-display text-base font-bold tracking-tight text-slate-900">
          Meridian
        </span>
        <span className="text-xs text-slate-500">Intelligent Data Analysis Platform</span>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 items-center px-6 py-12 lg:px-10">
        <div className="grid w-full grid-cols-1 items-stretch gap-10 lg:grid-cols-12">
          {/* Left Value Overview */}
          <div className="flex flex-col justify-center lg:col-span-7">
            <p className="text-xs font-medium text-[#1D4ED8]">Private Analytics Workspace</p>
            <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl text-balance">
              Upload your spreadsheets and analyze them with deterministic precision
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-600">
              Sign in with Google to access your private, normalized cloud workspace. Every uploaded CSV or Excel dataset, statistical profile, reproducibility log, and executive report stays strictly scoped to your account.
            </p>

            <div className="mt-8 grid grid-cols-1 gap-4 border-t border-slate-200 pt-6 sm:grid-cols-2">
              <div className="flex items-start gap-3">
                <Database className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <div>
                  <p className="text-xs font-semibold text-slate-900">Clean Cloud Storage</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Starts completely empty—only your uploaded files and cleaning transforms.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <BarChart3 className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <div>
                  <p className="text-xs font-semibold text-slate-900">Automated EDA & Charts</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Descriptive stats, correlations, IQR anomalies, and exportable visualizations.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <BrainCircuit className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <div>
                  <p className="text-xs font-semibold text-slate-900">AI Chat & Machine Learning</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Gemini queries backed by validated functions plus regression, classification, and clustering.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <div>
                  <p className="text-xs font-semibold text-slate-900">PDF & Excel Deliverables</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Generate executive summaries and export formatted reports in one click.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Sign-In Panel */}
          <div className="flex flex-col justify-center lg:col-span-5">
            <div className="rounded-xl border border-slate-200 bg-white p-8">
              <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                <Lock className="h-3.5 w-3.5 text-slate-400" />
                <span>Account Authentication</span>
              </div>
              <h2 className="mt-2 font-display text-xl font-semibold text-slate-900">
                Sign in to Meridian
              </h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Authenticate with your Google account to create or resume your private data analysis workspace.
              </p>

              {authError && (
                <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={signInWithGoogle}
                disabled={signingIn}
                className="mt-6 flex w-full items-center justify-center gap-3 rounded-lg bg-[#0F172A] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 5.04c1.64 0 3.12.56 4.28 1.66l3.2-3.2C17.52 1.64 14.96.64 12 .64 7.36.64 3.36 3.3 1.44 7.16l3.76 2.92C6.1 7.2 8.8 5.04 12 5.04z"
                  />
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.44c-.28 1.5-1.12 2.77-2.4 3.62l3.7 2.87c2.16-2 3.75-4.94 3.75-8.7z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.2 14.62a7.16 7.16 0 0 1 0-4.54L1.44 7.16a11.35 11.35 0 0 0 0 10.38l3.76-2.92z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23.36c3.24 0 5.96-1.07 7.95-2.91l-3.7-2.87c-1.07.72-2.44 1.14-4.25 1.14-3.2 0-5.9-2.16-6.8-5.04l-3.76 2.92C3.36 20.7 7.36 23.36 12 23.36z"
                  />
                </svg>
                <span>{signingIn ? 'Signing in...' : 'Continue with Google'}</span>
              </button>

              <p className="mt-5 border-t border-slate-100 pt-4 text-[11px] leading-relaxed text-slate-500">
                Your datasets and analysis outputs are isolated per user ID and verified on every database and API request.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
