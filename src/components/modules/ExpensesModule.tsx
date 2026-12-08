import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Plus, Search, Upload } from 'lucide-react';
import { apiFetch, readFileAsDataUrl } from '../../lib/api.ts';
import { formatETB, isAdminRole } from '../../shared/rules.ts';
import type { ExpenseRequestRecord, UserRecord } from '../../shared/types.ts';
import { EmptyState, LoadingSkeleton, Modal, StatusTag, statusToTone } from '../ui/Primitives.tsx';

const EXPENSE_CATEGORIES = [
  'Field Travel & Per Diem',
  'Audit Reference & Compliance',
  'Office & Stationery',
  'Audit Software & Tools',
  'Client Engagement Expense',
  'Staff & Hospitality',
  'Utilities & Facility',
];

export function ExpensesModule({
  currentUser,
  refreshSignal,
}: {
  currentUser: UserRecord;
  refreshSignal: number;
}) {
  const [expenses, setExpenses] = useState<ExpenseRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);

  // Submit Form
  const [createOpen, setCreateOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState(EXPENSE_CATEGORIES[0]);
  const [requestedAmount, setRequestedAmount] = useState('');
  const [submissionDate, setSubmissionDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [attachment, setAttachment] = useState<{
    fileName: string;
    fileType: string;
    dataUrl: string;
  } | null>(null);

  // Authorization Modal
  const [authTarget, setAuthTarget] = useState<ExpenseRequestRecord | null>(null);
  const [approvedAmount, setApprovedAmount] = useState('');
  const [rejectionReason, setRejectionReason] = useState('');

  const isAdmin = isAdminRole(currentUser.role);

  async function loadExpenses() {
    setLoading(true);
    try {
      const res = await apiFetch<{ expenses: ExpenseRequestRecord[] }>('/api/expenses');
      setExpenses(res.expenses);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load expenses.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadExpenses();
  }, [refreshSignal]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = await readFileAsDataUrl(file);
      setAttachment(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to attach file.');
    }
  }

  async function handleSubmitExpense(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          description,
          category,
          requestedAmount: Number(requestedAmount),
          submissionDate,
          notes,
          attachmentName: attachment?.fileName,
          attachmentType: attachment?.fileType,
          attachmentDataUrl: attachment?.dataUrl,
        }),
      });
      setCreateOpen(false);
      setDescription('');
      setRequestedAmount('');
      setNotes('');
      setAttachment(null);
      await loadExpenses();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit expense.');
    }
  }

  async function handleAuthorize(decision: 'approve' | 'reject') {
    if (!authTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/expenses/${authTarget.id}/authorize`, {
        method: 'PATCH',
        body: JSON.stringify({
          decision,
          approvedAmount: decision === 'approve' ? Number(approvedAmount) : undefined,
          rejectionReason: decision === 'reject' ? rejectionReason : undefined,
        }),
      });
      setAuthTarget(null);
      setRejectionReason('');
      await loadExpenses();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authorization failed.');
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return expenses.filter((exp) => {
      if (statusFilter !== 'all' && exp.status !== statusFilter) return false;
      if (!q) return true;
      return (
        exp.description.toLowerCase().includes(q) ||
        exp.requesterName.toLowerCase().includes(q) ||
        exp.category.toLowerCase().includes(q) ||
        exp.id.toLowerCase().includes(q)
      );
    });
  }, [expenses, search, statusFilter]);

  if (loading && expenses.length === 0) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search expense, requester, or category..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
            />
          </div>

          <select
            aria-label="Filter expenses by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium border border-slate-200 rounded-lg bg-white text-slate-700"
          >
            <option value="all">All Statuses</option>
            <option value="pending_approval">Pending Approval</option>
            <option value="awaiting_payment">Awaiting Payment</option>
            <option value="paid">Paid</option>
            <option value="payment_verification_required">Verification Required</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Submit Expense (ETB)</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No expense records found"
          description="Expenses submitted in Ethiopian Birr appear here with full authorization and payment tracking."
          actionLabel="Submit Expense"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Expense & Requester</th>
                  <th className="py-3 px-4">Category & Date</th>
                  <th className="py-3 px-4 text-right">Requested (ETB)</th>
                  <th className="py-3 px-4 text-right">Authorized (ETB)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Payment / Evidence</th>
                  {isAdmin && <th className="py-3 px-4 text-right">Authorization</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((exp) => {
                  const { label, tone } = statusToTone(exp.status);
                  return (
                    <tr key={exp.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="font-semibold text-slate-900">{exp.description}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {exp.requesterName} · <span className="font-mono">{exp.id}</span>
                        </div>
                        {exp.notes && (
                          <div className="text-xs text-slate-500 mt-0.5 line-clamp-2">{exp.notes}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        <div className="font-medium text-slate-800">{exp.category}</div>
                        <div className="font-mono tabular-nums mt-0.5">{exp.submissionDate}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                        {formatETB(exp.requestedAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-emerald-900 whitespace-nowrap">
                        {exp.approvedAmount !== null ? formatETB(exp.approvedAmount) : '—'}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusTag label={label} tone={tone} />
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {exp.payment ? (
                          <div>
                            <div className="font-mono tabular-nums text-slate-900">
                              Paid {formatETB(exp.payment.actualAmountPaid)}
                            </div>
                            <div className="text-slate-500">
                              {exp.payment.paymentMethod} · {exp.payment.paymentReference || 'No ref'}
                            </div>
                          </div>
                        ) : exp.attachments.length > 0 ? (
                          <a
                            href={exp.attachments[0].fileDataUrl}
                            download={exp.attachments[0].fileName}
                            className="inline-flex items-center gap-1 text-emerald-800 hover:underline"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>{exp.attachments[0].fileName}</span>
                          </a>
                        ) : exp.rejectionReason ? (
                          <span className="text-rose-700">{exp.rejectionReason}</span>
                        ) : (
                          <span className="text-slate-400">No payment yet</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="py-3.5 px-4 text-right">
                          {exp.status === 'pending_approval' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAuthTarget(exp);
                                setApprovedAmount(String(exp.requestedAmount));
                                setRejectionReason('');
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                            >
                              Authorize
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">
                              {exp.approvedByName ? `By ${exp.approvedByName}` : 'Processed'}
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Submit Expense Modal */}
      <Modal
        open={createOpen}
        title="Submit Expense Authorization Request"
        subtitle="All amounts are recorded in Ethiopian Birr (ETB). Approved requests route to Treasury for separate payment."
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleSubmitExpense} className="space-y-4">
          <div>
            <label htmlFor="exp-desc" className="block text-xs font-medium text-slate-700 mb-1">
              Expense Description
            </label>
            <input
              id="exp-desc"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g., Client Field Audit Transport & Accommodation"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="exp-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Expense Category
              </label>
              <select
                id="exp-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="exp-amt" className="block text-xs font-medium text-slate-700 mb-1">
                Requested Amount (ETB)
              </label>
              <input
                id="exp-amt"
                type="number"
                min="1"
                step="0.01"
                required
                value={requestedAmount}
                onChange={(e) => setRequestedAmount(e.target.value)}
                placeholder="e.g., 5000"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div>
            <label htmlFor="exp-date" className="block text-xs font-medium text-slate-700 mb-1">
              Submission Date
            </label>
            <input
              id="exp-date"
              type="date"
              required
              value={submissionDate}
              onChange={(e) => setSubmissionDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label htmlFor="exp-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Additional Explanation
            </label>
            <textarea
              id="exp-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Explain engagement context or vendor quotation..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Supporting Proforma / Receipt (Optional, max 2MB)
            </label>
            <label className="flex items-center gap-2 px-3 py-2.5 border border-dashed border-slate-300 rounded-lg text-xs text-slate-600 hover:border-emerald-500 cursor-pointer">
              <Upload className="w-4 h-4 text-emerald-800" />
              <span>{attachment ? attachment.fileName : 'Upload supporting document (PNG, JPG, PDF)'}</span>
              <input
                type="file"
                accept="image/*,.pdf,.txt"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Submit for Authorization
            </button>
          </div>
        </form>
      </Modal>

      {/* Authorize / Reject Modal */}
      <Modal
        open={Boolean(authTarget)}
        title={`Authorize Expense · ${authTarget?.id ?? ''}`}
        subtitle="Approving sets status to Awaiting Payment and notifies the Receptionist. It does not mark the expense as paid."
        onClose={() => setAuthTarget(null)}
      >
        <div className="space-y-4">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
            <div className="font-semibold text-slate-900">{authTarget?.description}</div>
            <div className="text-slate-600">
              Requester: {authTarget?.requesterName} · Requested:{' '}
              <span className="font-mono font-semibold">
                {formatETB(authTarget?.requestedAmount)}
              </span>
            </div>
          </div>

          <div>
            <label htmlFor="auth-amt" className="block text-xs font-medium text-slate-700 mb-1">
              Authorized Amount (ETB)
            </label>
            <input
              id="auth-amt"
              type="number"
              min="1"
              step="0.01"
              value={approvedAmount}
              onChange={(e) => setApprovedAmount(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>

          <div>
            <label htmlFor="rej-reason" className="block text-xs font-medium text-slate-700 mb-1">
              Rejection Reason (required only if rejecting)
            </label>
            <textarea
              id="rej-reason"
              rows={2}
              value={rejectionReason}
              onChange={(e) => setRejectionReason(e.target.value)}
              placeholder="Provide explanation if declining..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => handleAuthorize('reject')}
              className="px-4 py-2 text-sm font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg"
            >
              Reject Expense
            </button>
            <button
              type="button"
              onClick={() => handleAuthorize('approve')}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Approve & Issue Payment Instruction
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
