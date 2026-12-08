import React, { useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { apiFetch, downloadAuthenticatedFile } from '../../lib/api.ts';
import { formatETB } from '../../shared/rules.ts';
import type { AuditLogRecord, UserRecord } from '../../shared/types.ts';
import { HorizontalCategoryBars, KpiCard, LoadingSkeleton, StatusTag, statusToTone } from '../ui/Primitives.tsx';

export function ReportsModule() {
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [report, setReport] = useState<{
    employeeActivity: Array<{
      id: string;
      full_name: string;
      role: string;
      department: string;
      leave_count: number;
      expense_count: number;
      summons_count: number;
      messages_sent: number;
    }>;
    expenseSummary: Array<{
      status: string;
      count: number;
      requested_total: number;
      approved_total: number;
    }>;
    categoryBreakdown: Array<{ category: string; count: number; total: number }>;
    paymentMetrics: Array<{
      verification_status: string;
      count: number;
      authorized_total: number;
      paid_total: number;
    }>;
    maintenanceSummary: Array<{
      category: string;
      count: number;
      estimated_total: number;
      actual_total: number;
    }>;
    communicationStats: {
      totalConversations: number;
      totalMessages: number;
      totalAuditEvents: number;
    };
  } | null>(null);

  async function loadReports() {
    setLoading(true);
    try {
      const qs = startDate && endDate ? `?startDate=${startDate}&endDate=${endDate}` : '';
      const res = await apiFetch<typeof report>(`/api/reports/analytics${qs}`);
      setReport(res);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadReports();
  }, [startDate, endDate]);

  function exportSummaryCsv() {
    if (!report) return;
    const rows = [
      ['Staff Member', 'Role', 'Department', 'Leaves', 'Expenses', 'Summons', 'Messages Sent'].join(','),
      ...report.employeeActivity.map((e) =>
        [
          `"${e.full_name}"`,
          e.role,
          `"${e.department}"`,
          e.leave_count,
          e.expense_count,
          e.summons_count,
          e.messages_sent,
        ].join(',')
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'imc_organizational_report.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  if (loading && !report) return <LoadingSkeleton rows={5} />;
  if (!report) return null;

  const totalPaidEtb = report.paymentMetrics.reduce((acc, m) => acc + (m.paid_total || 0), 0);
  const totalMaintenanceEtb = report.maintenanceSummary.reduce(
    (acc, m) => acc + (m.actual_total || 0),
    0
  );

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <label htmlFor="rep-start" className="block text-[11px] font-medium text-slate-500">
              From Date
            </label>
            <input
              id="rep-start"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="rep-end" className="block text-[11px] font-medium text-slate-500">
              To Date
            </label>
            <input
              id="rep-end"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg"
            />
          </div>
          {(startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setStartDate('');
                setEndDate('');
              }}
              className="mt-4 text-xs font-medium text-emerald-800 hover:underline"
            >
              Clear Filter
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={exportSummaryCsv}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Export Report CSV</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Total Disbursed Payments"
          value={formatETB(totalPaidEtb)}
          subtext="Settled across verified & flagged vouchers"
          accent="emerald"
        />
        <KpiCard
          label="Technical Maintenance Total"
          value={formatETB(totalMaintenanceEtb)}
          subtext="Hardware, parts & software services"
        />
        <KpiCard
          label="Internal Messages"
          value={report.communicationStats.totalMessages}
          subtext={`${report.communicationStats.totalConversations} active threads`}
        />
        <KpiCard
          label="Recorded Audit Events"
          value={report.communicationStats.totalAuditEvents}
          subtext="Immutable accountability ledger"
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            Expense Breakdown by Category (ETB)
          </h3>
          <HorizontalCategoryBars
            items={report.categoryBreakdown.map((c) => ({
              label: `${c.category} (${c.count})`,
              value: c.total,
              formatted: formatETB(c.total),
            }))}
          />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-slate-900 mb-4">
            Expense Pipeline Summary (ETB)
          </h3>
          <div className="space-y-3">
            {report.expenseSummary.map((es) => {
              const { label, tone } = statusToTone(es.status);
              return (
                <div
                  key={es.status}
                  className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                >
                  <div className="flex items-center gap-2">
                    <StatusTag label={label} tone={tone} />
                    <span className="font-mono text-slate-600">{es.count} requests</span>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatETB(es.requested_total)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">Employee Activity Report</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Employee</th>
                <th className="py-2.5 px-4">Practice</th>
                <th className="py-2.5 px-4 text-right">Leaves</th>
                <th className="py-2.5 px-4 text-right">Expenses</th>
                <th className="py-2.5 px-4 text-right">Summons</th>
                <th className="py-2.5 px-4 text-right">Messages Sent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {report.employeeActivity.map((e) => (
                <tr key={e.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-medium text-slate-900">{e.full_name}</td>
                  <td className="py-3 px-4 text-slate-600">{e.department}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{e.leave_count}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{e.expense_count}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{e.summons_count}</td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">{e.messages_sent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function AuditTrailModule({
  currentUser,
  personalOnly = false,
}: {
  currentUser: UserRecord;
  personalOnly?: boolean;
}) {
  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [moduleFilter, setModuleFilter] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function loadLogs() {
    setLoading(true);
    try {
      if (personalOnly) {
        const res = await apiFetch<{ logs: AuditLogRecord[] }>('/api/my-activity');
        setLogs(res.logs);
      } else {
        const params = new URLSearchParams();
        if (search) params.set('search', search);
        if (roleFilter) params.set('role', roleFilter);
        if (moduleFilter) params.set('module', moduleFilter);
        const res = await apiFetch<{ logs: AuditLogRecord[] }>(
          `/api/audit-logs?${params.toString()}`
        );
        setLogs(res.logs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load audit records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLogs();
  }, [personalOnly, search, roleFilter, moduleFilter, currentUser.id]);

  async function handleExportCsv() {
    try {
      await downloadAuthenticatedFile('/api/audit-logs/export', 'imc_audit_trail.csv');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  }

  if (loading && logs.length === 0) return <LoadingSkeleton rows={6} />;

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      {!personalOnly && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 flex-1">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user, action, or record ID..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
            </div>

            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="">All Roles</option>
              <option value="principal">Principal</option>
              <option value="tech_advisor">Tech Advisor</option>
              <option value="receptionist">Receptionist</option>
              <option value="employee">Employee</option>
            </select>

            <select
              aria-label="Filter by module"
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
            >
              <option value="">All Modules</option>
              <option value="authentication">Authentication</option>
              <option value="employees">Employees</option>
              <option value="leave_management">Leave Management</option>
              <option value="expense_management">Expense Management</option>
              <option value="payment_verification">Payment Verification</option>
              <option value="summons">Summons</option>
              <option value="meeting_requests">Meeting Requests</option>
              <option value="technical_maintenance">Tech Maintenance</option>
              <option value="settings">Settings</option>
              <option value="backups">Backups</option>
            </select>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Audit CSV</span>
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between text-xs text-slate-500">
          <span>
            {personalOnly
              ? 'Your chronological operational activity log'
              : 'Tamper-resistant append-only audit trail (database updates & deletions blocked)'}
          </span>
          <span className="font-mono">{logs.length} records</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Actor & Role</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Module · Record</th>
                <th className="py-2.5 px-4">Changes / Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {logs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/70 align-top">
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {new Date(log.createdAt).toLocaleString()}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">{log.userName}</div>
                    <div className="text-slate-500">{log.userRole}</div>
                  </td>
                  <td className="py-3 px-4 font-mono text-emerald-900 font-medium">{log.action}</td>
                  <td className="py-3 px-4 text-slate-600">
                    <div>{log.module.replace(/_/g, ' ')}</div>
                    <div className="font-mono text-slate-400">{log.affectedRecord}</div>
                  </td>
                  <td className="py-3 px-4 font-mono text-[11px] text-slate-600 max-w-md break-words">
                    {log.previousValue && (
                      <div className="text-slate-400">Prev: {JSON.stringify(log.previousValue)}</div>
                    )}
                    {log.newValue && <div>New: {JSON.stringify(log.newValue)}</div>}
                    {log.metadata && !log.newValue && <div>{JSON.stringify(log.metadata)}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
