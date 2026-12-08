import React, { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, Search } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { isAdminRole } from '../../shared/rules.ts';
import type { LeaveRequestRecord, UserRecord } from '../../shared/types.ts';
import { EmptyState, LoadingSkeleton, Modal, StatusTag, statusToTone } from '../ui/Primitives.tsx';

export function LeaveModule({
  currentUser,
  refreshSignal,
}: {
  currentUser: UserRecord;
  refreshSignal: number;
}) {
  const [leaves, setLeaves] = useState<LeaveRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [error, setError] = useState<string | null>(null);

  // Submit Leave Modal
  const [formOpen, setFormOpen] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [reason, setReason] = useState('');
  const [notes, setNotes] = useState('');

  // Decision Modal
  const [reviewTarget, setReviewTarget] = useState<LeaveRequestRecord | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');

  const isAdmin = isAdminRole(currentUser.role);

  async function loadLeaves() {
    setLoading(true);
    try {
      const res = await apiFetch<{ leaves: LeaveRequestRecord[] }>('/api/leaves');
      setLeaves(res.leaves);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leave requests.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLeaves();
  }, [refreshSignal]);

  async function handleSubmitLeave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/leaves', {
        method: 'POST',
        body: JSON.stringify({ startDate, returnDate, reason, notes }),
      });
      setFormOpen(false);
      setStartDate('');
      setReturnDate('');
      setReason('');
      setNotes('');
      await loadLeaves();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit leave request.');
    }
  }

  async function handleDecision(decision: 'approved' | 'rejected') {
    if (!reviewTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/leaves/${reviewTarget.id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, reviewNotes }),
      });
      setReviewTarget(null);
      setReviewNotes('');
      await loadLeaves();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record leave decision.');
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leaves.filter((l) => {
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (!q) return true;
      return (
        l.employeeName.toLowerCase().includes(q) ||
        l.reason.toLowerCase().includes(q) ||
        l.department.toLowerCase().includes(q)
      );
    });
  }, [leaves, search, statusFilter]);

  if (loading && leaves.length === 0) return <LoadingSkeleton rows={5} />;

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee or reason..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'pending', 'approved', 'rejected'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setFormOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
        >
          <CalendarPlus className="w-4 h-4" />
          <span>Request Leave</span>
        </button>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="No leave requests found"
          description="Submitted leave requests and administrative decisions will appear here."
          actionLabel="Submit Leave Request"
          onAction={() => setFormOpen(true)}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Employee</th>
                  <th className="py-3 px-4">Leave Period</th>
                  <th className="py-3 px-4">Reason & Notes</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Decision Details</th>
                  {isAdmin && <th className="py-3 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((l) => {
                  const { label, tone } = statusToTone(l.status);
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{l.employeeName}</div>
                        <div className="text-xs text-slate-500">
                          {l.department} · {l.employeeTitle}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-800 whitespace-nowrap">
                        {l.startDate} → {l.returnDate}
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="font-medium text-slate-900">{l.reason}</div>
                        {l.notes && <div className="text-xs text-slate-500 mt-0.5">{l.notes}</div>}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusTag label={label} tone={tone} />
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {l.reviewedByName ? (
                          <div>
                            <div>
                              By {l.reviewedByName} ·{' '}
                              <span className="font-mono">
                                {l.reviewedAt ? new Date(l.reviewedAt).toLocaleDateString() : ''}
                              </span>
                            </div>
                            {l.reviewNotes && (
                              <div className="text-slate-500 mt-0.5">{l.reviewNotes}</div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Awaiting review</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="py-3.5 px-4 text-right">
                          {l.status === 'pending' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewTarget(l);
                                setReviewNotes('');
                              }}
                              className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                            >
                              Review
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Closed</span>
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

      {/* Submit Leave Modal */}
      <Modal
        open={formOpen}
        title="Submit Leave Request"
        subtitle="Requests are routed immediately to the Principal for review"
        onClose={() => setFormOpen(false)}
      >
        <form onSubmit={handleSubmitLeave} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Employee Name</label>
            <input
              type="text"
              readOnly
              value={currentUser.fullName}
              className="w-full px-3 py-2 text-sm bg-slate-100 border border-slate-200 rounded-lg text-slate-700"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="lv-start" className="block text-xs font-medium text-slate-700 mb-1">
                Leave Start Date
              </label>
              <input
                id="lv-start"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label htmlFor="lv-return" className="block text-xs font-medium text-slate-700 mb-1">
                Expected Return Date
              </label>
              <input
                id="lv-return"
                type="date"
                required
                value={returnDate}
                onChange={(e) => setReturnDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label htmlFor="lv-reason" className="block text-xs font-medium text-slate-700 mb-1">
              Reason for Absence
            </label>
            <input
              id="lv-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Annual Leave, Professional Exam, Medical"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label htmlFor="lv-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Additional Notes & Handover Details
            </label>
            <textarea
              id="lv-notes"
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Specify client audit file coverage during absence..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Submit Request
            </button>
          </div>
        </form>
      </Modal>

      {/* Review Decision Modal */}
      <Modal
        open={Boolean(reviewTarget)}
        title={`Review Leave · ${reviewTarget?.employeeName ?? ''}`}
        subtitle={`${reviewTarget?.startDate ?? ''} to ${reviewTarget?.returnDate ?? ''}`}
        onClose={() => setReviewTarget(null)}
      >
        <div className="space-y-4">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
            <div className="font-semibold text-slate-900">{reviewTarget?.reason}</div>
            {reviewTarget?.notes && <div className="mt-1">{reviewTarget.notes}</div>}
          </div>
          <div>
            <label htmlFor="lv-rev-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Administrator Decision Notes
            </label>
            <textarea
              id="lv-rev-notes"
              rows={3}
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              placeholder="Optional instructions or handover confirmation..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => handleDecision('rejected')}
              className="px-4 py-2 text-sm font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={() => handleDecision('approved')}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Approve Leave
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
