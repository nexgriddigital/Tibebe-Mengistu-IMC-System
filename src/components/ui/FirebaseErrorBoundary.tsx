import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { FirestoreErrorInfo } from '../../lib/firebase.ts';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
  parsedInfo: FirestoreErrorInfo | null;
}

export class FirebaseErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, message: '', parsedInfo: null };
  }

  static getDerivedStateFromError(error: Error): State {
    let parsedInfo: FirestoreErrorInfo | null = null;
    try {
      const candidate = JSON.parse(error.message) as FirestoreErrorInfo;
      if (candidate && candidate.operationType && candidate.error) {
        parsedInfo = candidate;
      }
    } catch {
      parsedInfo = null;
    }
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
      parsedInfo,
    };
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { parsedInfo, message } = this.state;
    const isQuotaError =
      message.toLowerCase().includes('quota exceeded') ||
      parsedInfo?.error?.toLowerCase().includes('quota exceeded');

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-rose-200 rounded-xl p-6 shadow-sm space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {isQuotaError
                  ? 'Cloud Firestore Daily Quota Exceeded'
                  : parsedInfo
                    ? 'Cloud Sync Authorization or Data Error'
                    : 'Application Error'}
              </h2>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                {isQuotaError
                  ? 'Firestore daily free-tier read or write units have been reached. Quota resets at midnight Pacific time.'
                  : parsedInfo
                    ? `Cloud operation "${parsedInfo.operationType}" on "${parsedInfo.path ?? 'workspace'}" failed: ${parsedInfo.error}`
                    : message}
              </p>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '', parsedInfo: null });
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry Workspace</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
