import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  CalendarPlus,
  CreditCard,
  FileBarChart,
  MessageSquarePlus,
  Receipt,
  ShieldAlert,
  UserPlus,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatETB, isAdminRole } from '../../shared/rules.ts';
import type {
  NavModuleId,
  SummonsRecord,
  SummonsResponseType,
  UserRecord,
} from '../../shared/types.ts';
import {
  FinancialComparisonChart,
  HorizontalCategoryBars,
  KpiCard,
  LoadingSkeleton,
} from '../ui/Primitives.tsx';

interface OverviewResponse {
  stats: {
    totalEmployees: number;
    activeEmployees: number;
    pendingLeaves: number;
    approvedLeaves: number;
    pendingExpenses: number;
    awaitingPaymentCount: number;
    awaitingPaymentTotalEtb: number;
    completedPaymentsCount: number;
    completedPaymentsTotalEtb: number;
    flaggedPaymentsCount: number;
    unreadMessages: number;
    pendingMeetings: number;
    activeSummons: number;
    maintenanceTotalEtb: number;
  };
  activityFeed: Array<{
    id: string;
    user_name: string;
    user_role: string;
    action: string;
    module: string;
    affected_record: string;
    created_at: string;
  }>;
  charts: {
    financialSeries: Array<{ month: string; requested: number; authorized: number; paid: number }>;
    leaveByStatus: Array<{ status: string; count: number }>;
    expenseByCategory: Array<{ category: string; count: number; total: number }>;
  };
}

export function OverviewDashboard({
  user,
  refreshSignal,
  onNavigate,
  onQuickAction,
}: {
  user: UserRecord;
  refreshSignal: number;
  onNavigate: (moduleId: NavModuleId) => void;
  onQuickAction: (action: string) => void;
}) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [pendingSummons, setPendingSummons] = useState<SummonsRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<OverviewResponse>('/api/dashboard/overview');
        if (!active) return;
        setData(res);
        if (!isAdminRole(user.role)) {
          const sumRes = await apiFetch<{ summons: SummonsRecord[] }>('/api/summons');
          if (active) {
            setPendingSummons(sumRes.summons.filter((s) => s.status === 'pending'));
          }
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load dashboard.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user.role, refreshSignal]);

  async function handleSummonsRespond(summonsId: string, responseType: SummonsResponseType) {
    try {
      await apiFetch(`/api/summons/${summonsId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ responseType }),
      });
      setPendingSummons((prev) => prev.filter((s) => s.id !== summonsId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to respond to summons.');
    }
  }

  if (loading && !data) {
    return <LoadingSkeleton rows={6} />;
  }

  if (error) {
    return (
      <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-5 text-sm">
        {error}
      </div>
    );
  }

  if (!data) return null;
  const { stats, activityFeed, charts } = data;
  const isAdmin = isAdminRole(user.role);

  return (
    <div className="space-y-6">
      {/* Executive Welcome & Quick Action Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-emerald-800">
            {user.role === 'tech_advisor'
              ? 'Super Administrator Command Center'
              : user.role === 'principal'
                ? 'Principal Command Center'
                : user.role === 'receptionist'
                  ? 'Treasury & Front Office Desk'
                  : 'Auditor Workspace'}
          </div>
          <h2 className="mt-1 text-xl font-semibold text-slate-900">
            Welcome back, {user.fullName}
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            {user.department} · {user.jobTitle}
          </p>
        </div>

        {/* Role-specific Quick Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin ? (
            <>
              <button
                type="button"
                onClick={() => onQuickAction('add_employee')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add Employee</span>
              </button>
              <button
                type="button"
                onClick={() => onQuickAction('add_receptionist')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Add Receptionist</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('summons')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>Summon Staff</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('communications')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>Message</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('reports_analytics')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <FileBarChart className="w-3.5 h-3.5" />
                <span>Reports</span>
              </button>
            </>
          ) : user.role === 'receptionist' ? (
            <>
              <button
                type="button"
                onClick={() => onNavigate('payment_processing')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Process Payments</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('expense_history')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Submit Expense</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('communications')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>Open Messages</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onNavigate('leave_management')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <CalendarPlus className="w-3.5 h-3.5" />
                <span>Request Leave</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('meeting_requests')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Request Meeting</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('communications')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>Messages</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Urgent Pending Summons Banner for Staff / Receptionist */}
      {!isAdmin && pendingSummons.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-amber-950">
              Active Executive Summons ({pendingSummons.length})
            </h3>
            <button
              type="button"
              onClick={() => onNavigate('summons')}
              className="text-xs font-medium text-amber-900 hover:underline"
            >
              View all summons
            </button>
          </div>
          {pendingSummons.map((s) => (
            <div
              key={s.id}
              className="bg-white border border-amber-200 rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3"
            >
              <div>
                <div className="text-xs text-slate-500">
                  From {s.issuedByName} · {new Date(s.createdAt).toLocaleString()}
                </div>
                <div className="mt-0.5 text-sm font-semibold text-slate-900">{s.reason}</div>
                <div className="mt-0.5 text-xs text-slate-600">{s.message}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSummonsRespond(s.id, 'accepted')}
                  className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => handleSummonsRespond(s.id, 'request_10_min')}
                  className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg"
                >
                  Request 10 Min
                </button>
                <button
                  type="button"
                  onClick={() => handleSummonsRespond(s.id, 'request_15_min')}
                  className="px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-100 hover:bg-amber-200 rounded-lg"
                >
                  Request 15 Min
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Live Database KPI Grid */}
      {isAdmin ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Employees & Staff"
            value={`${stats.activeEmployees} / ${stats.totalEmployees}`}
            subtext="Active vs. total directory accounts"
            accent="emerald"
            onClick={() => onNavigate('employees')}
          />
          <KpiCard
            label="Leave Requests"
            value={stats.pendingLeaves}
            subtext={`${stats.approvedLeaves} approved leave records`}
            accent={stats.pendingLeaves > 0 ? 'amber' : 'neutral'}
            onClick={() => onNavigate('leave_management')}
          />
          <KpiCard
            label="Pending Expense Authorizations"
            value={stats.pendingExpenses}
            subtext="Awaiting administrator review"
            accent={stats.pendingExpenses > 0 ? 'amber' : 'neutral'}
            onClick={() => onNavigate('expense_management')}
          />
          <KpiCard
            label="Authorized Awaiting Payment"
            value={formatETB(stats.awaitingPaymentTotalEtb)}
            subtext={`${stats.awaitingPaymentCount} instructions queued`}
            accent="emerald"
            onClick={() => onNavigate('payment_verification')}
          />
          <KpiCard
            label="Completed Payments"
            value={formatETB(stats.completedPaymentsTotalEtb)}
            subtext={`${stats.completedPaymentsCount} verified disbursements`}
            accent="emerald"
            onClick={() => onNavigate('payment_verification')}
          />
          <KpiCard
            label="Flagged Payment Exceptions"
            value={stats.flaggedPaymentsCount}
            subtext="Discrepancies or missing receipts"
            accent={stats.flaggedPaymentsCount > 0 ? 'rose' : 'neutral'}
            onClick={() => onNavigate('payment_verification')}
          />
          <KpiCard
            label="Active Summons & Meetings"
            value={`${stats.activeSummons} / ${stats.pendingMeetings}`}
            subtext="Pending summons · pending meetings"
            onClick={() => onNavigate('summons')}
          />
          <KpiCard
            label="Unread Messages"
            value={stats.unreadMessages}
            subtext={`Tech maintenance: ${formatETB(stats.maintenanceTotalEtb)}`}
            onClick={() => onNavigate('communications')}
          />
        </div>
      ) : user.role === 'receptionist' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Authorized Awaiting Payment"
            value={formatETB(stats.awaitingPaymentTotalEtb)}
            subtext={`${stats.awaitingPaymentCount} payment instructions`}
            accent="amber"
            onClick={() => onNavigate('payment_processing')}
          />
          <KpiCard
            label="Completed Payments"
            value={formatETB(stats.completedPaymentsTotalEtb)}
            subtext={`${stats.completedPaymentsCount} verified settlements`}
            accent="emerald"
            onClick={() => onNavigate('payment_processing')}
          />
          <KpiCard
            label="Flagged for Verification"
            value={stats.flaggedPaymentsCount}
            subtext="Requires receipt or reconciliation"
            accent={stats.flaggedPaymentsCount > 0 ? 'rose' : 'neutral'}
            onClick={() => onNavigate('payment_processing')}
          />
          <KpiCard
            label="Unread Messages & Summons"
            value={`${stats.unreadMessages} / ${stats.activeSummons}`}
            subtext="Active inbox · pending summons"
            onClick={() => onNavigate('communications')}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Active Summons"
            value={stats.activeSummons}
            subtext="Requires immediate response"
            accent={stats.activeSummons > 0 ? 'amber' : 'neutral'}
            onClick={() => onNavigate('summons')}
          />
          <KpiCard
            label="Unread Messages"
            value={stats.unreadMessages}
            subtext="Internal firm conversations"
            accent="emerald"
            onClick={() => onNavigate('communications')}
          />
          <KpiCard
            label="My Leave Requests"
            value={`${stats.pendingLeaves} pending`}
            subtext={`${stats.approvedLeaves} approved`}
            onClick={() => onNavigate('leave_management')}
          />
          <KpiCard
            label="My Meeting Requests"
            value={stats.pendingMeetings}
            subtext="Awaiting Principal decision"
            onClick={() => onNavigate('meeting_requests')}
          />
        </div>
      )}

      {/* Charts & Management Overview */}
      {isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-2 mb-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Expense Authorization vs. Completed Payments (ETB)
                </h3>
                <p className="text-xs text-slate-500">
                  Monthly comparison derived from live authorization and payment records
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('expense_management')}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:text-emerald-950 whitespace-nowrap"
              >
                <span>Open Ledger</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <FinancialComparisonChart data={charts.financialSeries} />
          </div>

          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900">
              Expense Allocation by Category
            </h3>
            <p className="text-xs text-slate-500 mb-5">
              Cumulative requested expenditure in Ethiopian Birr
            </p>
            <HorizontalCategoryBars
              items={charts.expenseByCategory.map((c) => ({
                label: c.category,
                value: c.total,
                formatted: formatETB(c.total),
              }))}
            />

            <div className="mt-6 pt-5 border-t border-slate-200">
              <div className="text-xs font-semibold text-slate-900 mb-3">
                Leave Request Distribution
              </div>
              <div className="grid grid-cols-3 divide-x divide-slate-200 border border-slate-200 rounded-lg bg-slate-50/50 text-center">
                {['pending', 'approved', 'rejected'].map((st) => {
                  const found = charts.leaveByStatus.find((l) => l.status === st);
                  const toneText =
                    st === 'approved'
                      ? 'text-emerald-800'
                      : st === 'pending'
                        ? 'text-amber-700'
                        : 'text-rose-700';
                  return (
                    <div key={st} className="py-3 px-2">
                      <div className="text-lg font-semibold font-mono tabular-nums text-slate-900">
                        {found?.count ?? 0}
                      </div>
                      <div className={`mt-0.5 text-xs font-medium capitalize ${toneText}`}>
                        {st}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Activity Feed */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {isAdmin ? 'Recent Organizational Activity' : 'My Recent Activity'}
            </h3>
            <p className="text-xs text-slate-500">
              Verified chronological trail of firm operations
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate(isAdmin ? 'audit_trail' : 'my_activity')}
            className="text-xs font-medium text-emerald-800 hover:underline whitespace-nowrap"
          >
            View full history
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-4">User</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Module</th>
                <th className="py-2.5 px-4">Record</th>
                <th className="py-2.5 px-4 text-right">Date & Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {activityFeed.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No activity recorded yet.
                  </td>
                </tr>
              ) : (
                activityFeed.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {item.user_name}
                      <span className="ml-1.5 text-slate-400">· {item.user_role}</span>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700">{item.action}</td>
                    <td className="py-3 px-4 text-slate-600">{item.module.replace(/_/g, ' ')}</td>
                    <td className="py-3 px-4 font-mono text-slate-500">{item.affected_record}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(item.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
