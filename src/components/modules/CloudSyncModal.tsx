import React, { useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Cloud,
  CloudOff,
  Copy,
  LogOut,
  RefreshCw,
  X,
} from 'lucide-react';
import { DEFAULT_FIRM_WORKSPACE_ID, sanitizeId } from '../../lib/cloudSync.ts';

export interface CloudSyncPanelProps {
  firebaseAuthReady: boolean;
  cloudUser: FirebaseUser | null;
  workspaceId: string;
  autoSyncEnabled: boolean;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastSyncSummary: string | null;
  cloudError: string | null;
  onSignInGoogle: () => Promise<void>;
  onSignOutGoogle: () => Promise<void>;
  onChangeWorkspaceId: (nextId: string) => void;
  onToggleAutoSync: (enabled: boolean) => void;
  onPushNow: () => Promise<void>;
  onPullNow: () => Promise<void>;
}

function formatReadableError(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed && parsed.error) {
      return `Cloud ${parsed.operationType || 'sync'} error (${parsed.path || 'workspace'}): ${parsed.error}`;
    }
  } catch {
    // Plain text message
  }
  return raw;
}

export function CloudSyncPanel({
  firebaseAuthReady,
  cloudUser,
  workspaceId,
  autoSyncEnabled,
  isSyncing,
  lastSyncedAt,
  lastSyncSummary,
  cloudError,
  onSignInGoogle,
  onSignOutGoogle,
  onChangeWorkspaceId,
  onToggleAutoSync,
  onPushNow,
  onPullNow,
}: CloudSyncPanelProps) {
  const [wsInput, setWsInput] = useState(workspaceId || DEFAULT_FIRM_WORKSPACE_ID);
  const [copied, setCopied] = useState(false);

  const readableError = formatReadableError(cloudError);

  function handleCopyWorkspace() {
    const clean = sanitizeId(wsInput || workspaceId || DEFAULT_FIRM_WORKSPACE_ID, 'ws');
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(clean);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function handleApplyWorkspace(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = sanitizeId(wsInput, 'ws');
    setWsInput(cleaned);
    onChangeWorkspaceId(cleaned);
  }

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={`p-2.5 rounded-lg ${
              cloudUser ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {cloudUser ? <Cloud className="w-5 h-5" /> : <CloudOff className="w-5 h-5" />}
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Firebase Cloud Database & Cross-Device Sync
            </h3>
            <p className="mt-0.5 text-xs text-slate-600">
              {cloudUser
                ? `Connected as ${cloudUser.email || cloudUser.displayName || 'Google Account'}`
                : 'Sign in with Google to sync records across desktops, laptops, and mobile devices.'}
            </p>
          </div>
        </div>

        {cloudUser ? (
          <button
            type="button"
            onClick={() => void onSignOutGoogle()}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Disconnect Google</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void onSignInGoogle()}
            disabled={!firebaseAuthReady || isSyncing}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
          >
            <Cloud className="w-4 h-4" />
            <span>Connect Google Cloud Sync</span>
          </button>
        )}
      </div>

      {readableError && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {readableError}
        </div>
      )}

      {cloudUser && (
        <div className="space-y-4 pt-2 border-t border-slate-100">
          <form onSubmit={handleApplyWorkspace} className="space-y-2">
            <label
              htmlFor="cloud-workspace-id"
              className="block text-xs font-medium text-slate-700"
            >
              Shared Firm Workspace ID (enter the same ID on secondary devices to link data)
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                id="cloud-workspace-id"
                value={wsInput}
                onChange={(e) => setWsInput(e.target.value)}
                placeholder={DEFAULT_FIRM_WORKSPACE_ID}
                className="flex-1 min-w-[200px] px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={handleCopyWorkspace}
                aria-label="Copy workspace ID"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy ID'}</span>
              </button>
              <button
                type="submit"
                disabled={isSyncing}
                className="px-3.5 py-2 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-50"
              >
                Apply Workspace
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSyncEnabled}
                onChange={(e) => onToggleAutoSync(e.target.checked)}
              />
              <span>Automatic real-time cross-device sync</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void onPullNow()}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" />
                <span>Pull Cloud to Device</span>
              </button>
              <button
                type="button"
                onClick={() => void onPushNow()}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg disabled:opacity-50"
              >
                {isSyncing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowUpFromLine className="w-3.5 h-3.5" />
                )}
                <span>{isSyncing ? 'Syncing...' : 'Sync Device to Cloud'}</span>
              </button>
            </div>
          </div>

          {(lastSyncedAt || lastSyncSummary) && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>{lastSyncSummary || 'Cloud workspace synchronized.'}</span>
              {lastSyncedAt && (
                <span className="font-mono text-[11px] text-slate-500">
                  {new Date(lastSyncedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function CloudSyncModal({
  open,
  onClose,
  ...panelProps
}: CloudSyncPanelProps & {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50"
      role="dialog"
      aria-modal="true"
      aria-label="Cloud Database and Cross-Device Sync"
    >
      <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Cloud Database Sync</h2>
            <p className="text-xs text-slate-500">
              Tibebe Mengistu Authorized Auditors · Multi-device Cloud Firestore
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close cloud sync dialog"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 sm:p-6 bg-slate-50">
          <CloudSyncPanel {...panelProps} />
        </div>
      </div>
    </div>
  );
}
