import React, { useEffect, useState } from 'react';
import { Database, Download, HardDrive, PlugZap, Save, ServerCog, ShieldCheck } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../../lib/api.ts';
import { ROLE_LABELS, isAdminRole } from '../../shared/rules.ts';
import type { NavModuleId, UserRecord } from '../../shared/types.ts';
import { KpiCard, LoadingSkeleton, StatusTag } from '../ui/Primitives.tsx';

export function TechAdminModule({
  currentUser,
  view,
  cloudSyncSlot,
}: {
  currentUser: UserRecord;
  view: Extract<NavModuleId, 'system_admin' | 'database_admin' | 'integrations' | 'backups'>;
  cloudSyncSlot?: React.ReactNode;
}) {
  const [dbStats, setDbStats] = useState<{
    tableCounts: Array<{ table: string; count: number }>;
    fileSizeBytes: number;
    integrity: string;
    journalMode: string;
    onlineUsers: number;
  } | null>(null);
  const [selectedTable, setSelectedTable] = useState('users');
  const [tableRows, setTableRows] = useState<Array<Record<string, unknown>>>([]);
  const [integrations, setIntegrations] = useState<
    Array<{ id: string; name: string; status: string; details: string }>
  >([]);
  const [backups, setBackups] = useState<
    Array<{
      id: string;
      backupName: string;
      recordCounts: Record<string, number>;
      createdByName: string;
      createdAt: string;
    }>
  >([]);
  const [allUsers, setAllUsers] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadView() {
    setLoading(true);
    setError(null);
    try {
      if (view === 'system_admin' || view === 'database_admin') {
        const stats = await apiFetch<typeof dbStats>('/api/admin/database-stats');
        setDbStats(stats);
      }
      if (view === 'system_admin') {
        const uRes = await apiFetch<{ users: UserRecord[] }>('/api/users?includeHidden=1');
        setAllUsers(uRes.users);
      }
      if (view === 'database_admin') {
        const preview = await apiFetch<{ rows: Array<Record<string, unknown>> }>(
          `/api/admin/table-preview/${selectedTable}`
        );
        setTableRows(preview.rows);
      }
      if (view === 'integrations') {
        const res = await apiFetch<{ integrations: typeof integrations }>('/api/admin/integrations');
        setIntegrations(res.integrations);
      }
      if (view === 'backups') {
        const res = await apiFetch<{ backups: typeof backups }>('/api/admin/backups');
        setBackups(res.backups);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load administration view.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadView();
  }, [view, selectedTable]);

  async function handleCreateBackup() {
    try {
      await apiFetch('/api/admin/backups', { method: 'POST', body: JSON.stringify({}) });
      await loadView();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup creation failed.');
    }
  }

  async function handleDownloadBackup(id: string, name: string) {
    try {
      await downloadAuthenticatedFile(`/api/admin/backups/${id}/download`, `${name}.json`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup download failed.');
    }
  }

  if (loading && !dbStats && integrations.length === 0 && backups.length === 0) {
    return <LoadingSkeleton rows={5} />;
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      {view === 'system_admin' && dbStats && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Database Integrity"
              value={String(dbStats.integrity).toUpperCase()}
              subtext={`Journal mode: ${dbStats.journalMode}`}
              accent="emerald"
            />
            <KpiCard
              label="Storage Footprint"
              value={`${(dbStats.fileSizeBytes / 1024).toFixed(1)} KB`}
              subtext="SQLite persistent volume"
            />
            <KpiCard
              label="Active WebSocket Sessions"
              value={dbStats.onlineUsers}
              subtext="Connected real-time users"
              accent="emerald"
            />
            <KpiCard
              label="Total Provisioned Accounts"
              value={allUsers.length}
              subtext="Includes hidden Super Admin"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center gap-2 text-slate-900 mb-4">
              <ServerCog className="w-4 h-4 text-emerald-800" />
              <h3 className="text-sm font-semibold">
                Complete Account & Privilege Registry (Including Hidden Accounts)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <th className="py-2.5 px-3">Account</th>
                    <th className="py-2.5 px-3">Role</th>
                    <th className="py-2.5 px-3">Directory Visibility</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {allUsers.map((u) => (
                    <tr key={u.id}>
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{u.fullName}</div>
                        <div className="text-slate-500">
                          <span className="font-mono text-slate-600">{u.username}</span> · {u.email}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-medium">{ROLE_LABELS[u.role]}</td>
                      <td className="py-2.5 px-3">
                        {u.isHiddenFromDirectory ? (
                          <StatusTag label="Hidden from Directory" tone="blue" />
                        ) : (
                          <span className="text-slate-600">Visible in Directory</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusTag
                          label={u.isActive ? 'Active' : 'Inactive'}
                          tone={u.isActive ? 'green' : 'red'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {view === 'database_admin' && dbStats && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-800" />
                <h3 className="text-sm font-semibold text-slate-900">
                  SQLite Schema & Table Row Counts
                </h3>
              </div>
              <span className="text-xs font-mono text-slate-500">
                Integrity: {dbStats.integrity} · WAL: {dbStats.journalMode}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {dbStats.tableCounts.map((t) => (
                <div key={t.table} className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <div className="text-[11px] font-mono text-slate-500 truncate">{t.table}</div>
                  <div className="mt-1 text-lg font-mono font-semibold text-slate-900 tabular-nums">
                    {t.count}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Secure Read-Only Table Inspector (Credentials Redacted)
              </h3>
              <select
                aria-label="Select database table"
                value={selectedTable}
                onChange={(e) => setSelectedTable(e.target.value)}
                className="px-3 py-1.5 text-xs font-mono border border-slate-200 rounded-lg bg-white"
              >
                {[
                  'users',
                  'leave_requests',
                  'expense_requests',
                  'payment_records',
                  'summons',
                  'meeting_requests',
                  'technical_maintenance_records',
                  'audit_logs',
                  'system_config',
                ].map((tbl) => (
                  <option key={tbl} value={tbl}>
                    {tbl}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto max-h-96 border border-slate-200 rounded-lg">
              <pre className="p-4 text-[11px] font-mono text-slate-700 whitespace-pre-wrap">
                {JSON.stringify(tableRows, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}

      {view === 'integrations' && (
        <div className="space-y-5">
          {cloudSyncSlot}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <PlugZap className="w-4 h-4 text-emerald-800" />
              <h3 className="text-sm font-semibold text-slate-900">
                Platform Integrations & Runtime Services
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {integrations.map((item) => (
                <div key={item.id} className="p-4 border border-slate-200 rounded-xl space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{item.name}</span>
                    <StatusTag
                      label={item.status}
                      tone={item.status === 'Active' || item.status === 'Configured' ? 'green' : 'blue'}
                    />
                  </div>
                  <p className="text-xs text-slate-600">{item.details}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {view === 'backups' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Database Snapshot & Backup Management
              </h2>
              <p className="text-xs text-slate-500">
                Create and download verified JSON snapshots of organizational records
              </p>
            </div>
            <button
              type="button"
              onClick={handleCreateBackup}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
            >
              <HardDrive className="w-4 h-4" />
              <span>Create Snapshot Backup</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-3 px-4">Snapshot Name</th>
                  <th className="py-3 px-4">Created By</th>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Record Summary</th>
                  <th className="py-3 px-4 text-right">Download</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No snapshot backups created yet.
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.id}>
                      <td className="py-3 px-4 font-mono font-medium text-slate-900">
                        {b.backupName}
                      </td>
                      <td className="py-3 px-4 text-slate-700">{b.createdByName}</td>
                      <td className="py-3 px-4 font-mono text-slate-500">
                        {new Date(b.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600">
                        Users: {b.recordCounts.users ?? 0} · Expenses:{' '}
                        {b.recordCounts.expense_requests ?? 0} · Audit:{' '}
                        {b.recordCounts.audit_logs ?? 0}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDownloadBackup(b.id, b.backupName)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 font-medium text-emerald-900 border border-emerald-200 rounded-lg hover:bg-emerald-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>JSON</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function SettingsProfileModule({
  currentUser,
  mode,
  onUserUpdated,
  cloudSyncSlot,
}: {
  currentUser: UserRecord;
  mode: 'settings' | 'profile';
  onUserUpdated: (user: UserRecord) => void;
  cloudSyncSlot?: React.ReactNode;
}) {
  const [fullName, setFullName] = useState(currentUser.fullName);
  const [phone, setPhone] = useState(currentUser.phone);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [orgConfig, setOrgConfig] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = isAdminRole(currentUser.role);

  useEffect(() => {
    apiFetch<{ config: Record<string, string> }>('/api/settings')
      .then((res) => setOrgConfig(res.config))
      .catch(() => {});
  }, []);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{ user: UserRecord }>(`/api/users/${currentUser.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ fullName, phone }),
      });
      onUserUpdated(res.user);
      setStatusMsg('Profile details saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update profile.');
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setStatusMsg('Your password has been updated securely.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change password.');
    }
  }

  async function handleSaveOrgSettings(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify(orgConfig),
      });
      setStatusMsg('Organizational settings updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save organizational settings.');
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      {statusMsg && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg text-xs font-medium">
          {statusMsg}
        </div>
      )}
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      {cloudSyncSlot}

      {/* Profile Section */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <h3 className="text-sm font-semibold text-slate-900">Account Profile</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="prof-name" className="block text-xs font-medium text-slate-700 mb-1">
              Full Name
            </label>
            <input
              id="prof-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="prof-phone" className="block text-xs font-medium text-slate-700 mb-1">
              Phone Number
            </label>
            <input
              id="prof-phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Username & Email</label>
            <input
              readOnly
              value={`${currentUser.username} · ${currentUser.email}`}
              className="w-full px-3 py-2 text-sm bg-slate-100 border border-slate-200 rounded-lg text-slate-600"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Role & Department
            </label>
            <input
              readOnly
              value={`${ROLE_LABELS[currentUser.role]} · ${currentUser.department}`}
              className="w-full px-3 py-2 text-sm bg-slate-100 border border-slate-200 rounded-lg text-slate-600"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Profile</span>
          </button>
        </div>
      </form>

      {/* Password Reset Section */}
      <form
        onSubmit={handleChangePassword}
        className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-800" />
          <h3 className="text-sm font-semibold text-slate-900">Change / Reset Password</h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="pw-curr" className="block text-xs font-medium text-slate-700 mb-1">
              Current Password
            </label>
            <input
              id="pw-curr"
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="pw-new" className="block text-xs font-medium text-slate-700 mb-1">
              New Password (min 8 characters)
            </label>
            <input
              id="pw-new"
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
          >
            Update Password
          </button>
        </div>
      </form>

      {/* Organizational Configuration (Principal & Tech Advisor) */}
      {mode === 'settings' && isAdmin && (
        <form
          onSubmit={handleSaveOrgSettings}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900">
            Organizational Governance & Communication Settings
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="cfg-firm" className="block text-xs font-medium text-slate-700 mb-1">
                Firm Name
              </label>
              <input
                id="cfg-firm"
                value={orgConfig.firm_name || ''}
                onChange={(e) => setOrgConfig({ ...orgConfig, firm_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="cfg-fy" className="block text-xs font-medium text-slate-700 mb-1">
                Active Fiscal Year
              </label>
              <input
                id="cfg-fy"
                value={orgConfig.fiscal_year || '2026'}
                onChange={(e) => setOrgConfig({ ...orgConfig, fiscal_year: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={orgConfig.employee_to_employee_messaging !== 'false'}
              onChange={(e) =>
                setOrgConfig({
                  ...orgConfig,
                  employee_to_employee_messaging: e.target.checked ? 'true' : 'false',
                })
              }
            />
            <span>Allow Employee ↔ Employee direct messaging</span>
          </label>

          {currentUser.role === 'tech_advisor' && (
            <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={orgConfig.maintenance_mode === 'true'}
                onChange={(e) =>
                  setOrgConfig({
                    ...orgConfig,
                    maintenance_mode: e.target.checked ? 'true' : 'false',
                  })
                }
              />
              <span>Enable System Maintenance Mode (restricts non-admin logins)</span>
            </label>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Save Organizational Settings
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
