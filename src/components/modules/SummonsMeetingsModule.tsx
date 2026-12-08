import React, { useEffect, useState } from 'react';
import { BellRing, CalendarClock, Plus } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { ROLE_LABELS, isAdminRole } from '../../shared/rules.ts';
import type {
  MeetingRequestRecord,
  SummonsRecord,
  SummonsResponseType,
  UserRecord,
} from '../../shared/types.ts';
import { EmptyState, LoadingSkeleton, Modal, StatusTag, statusToTone } from '../ui/Primitives.tsx';

export function SummonsModule({
  currentUser,
  refreshSignal,
}: {
  currentUser: UserRecord;
  refreshSignal: number;
}) {
  const [summons, setSummons] = useState<SummonsRecord[]>([]);
  const [staff, setStaff] = useState<UserRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [deadlineAt, setDeadlineAt] = useState('');
  const [error, setError] = useState<string | null>(null);

  const isAdmin = isAdminRole(currentUser.role);

  async function loadSummons() {
    setLoading(true);
    try {
      const res = await apiFetch<{ summons: SummonsRecord[] }>('/api/summons');
      setSummons(res.summons);
      if (isAdmin) {
        const uRes = await apiFetch<{ users: UserRecord[] }>('/api/users');
        setStaff(uRes.users.filter((u) => u.isActive && u.id !== currentUser.id));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load summons.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSummons();
  }, [refreshSignal]);

  function toggleRecipient(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleIssueSummons(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/summons', {
        method: 'POST',
        body: JSON.stringify({
          recipientIds: selectedIds,
          reason,
          message,
          deadlineAt: deadlineAt || null,
        }),
      });
      setCreateOpen(false);
      setSelectedIds([]);
      setReason('');
      setMessage('');
      setDeadlineAt('');
      await loadSummons();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send summons.');
    }
  }

  async function handleRespond(summonsId: string, responseType: SummonsResponseType) {
    setError(null);
    try {
      await apiFetch(`/api/summons/${summonsId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ responseType }),
      });
      await loadSummons();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to respond to summons.');
    }
  }

  if (loading && summons.length === 0) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Executive Summons & Attendance</h2>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? 'Summon individual employees, the receptionist, or multiple staff simultaneously'
              : 'Respond promptly with Accept, Request 10 Minutes, or Request 15 Minutes'}
          </p>
        </div>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
          >
            <BellRing className="w-4 h-4" />
            <span>Issue Summons</span>
          </button>
        )}
      </div>

      {summons.length === 0 ? (
        <EmptyState
          title="No summons records"
          description="Executive summons and attendance responses appear here with timestamps."
          actionLabel={isAdmin ? 'Issue Summons' : undefined}
          onAction={isAdmin ? () => setCreateOpen(true) : undefined}
        />
      ) : (
        <div className="space-y-3">
          {summons.map((s) => {
            const { label, tone } = statusToTone(s.status);
            const canRespond = s.status === 'pending' && s.recipientId === currentUser.id;
            return (
              <div
                key={s.id}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">{s.reason}</span>
                    <StatusTag label={label} tone={tone} />
                  </div>
                  <p className="text-sm text-slate-700">{s.message}</p>
                  <div className="text-xs text-slate-500">
                    From <span className="font-medium text-slate-700">{s.issuedByName}</span> →{' '}
                    <span className="font-medium text-slate-700">{s.recipientName}</span> (
                    {ROLE_LABELS[s.recipientRole]}) · Issued{' '}
                    <span className="font-mono">{new Date(s.createdAt).toLocaleString()}</span>
                    {s.deadlineAt && (
                      <>
                        {' '}
                        · Deadline <span className="font-mono">{s.deadlineAt}</span>
                      </>
                    )}
                  </div>
                  {s.response && (
                    <div className="text-xs text-emerald-800 font-medium">
                      Responded at{' '}
                      <span className="font-mono">
                        {new Date(s.response.respondedAt).toLocaleString()}
                      </span>
                    </div>
                  )}
                </div>

                {canRespond && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRespond(s.id, 'accepted')}
                      className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
                    >
                      Accept
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespond(s.id, 'request_10_min')}
                      className="px-3.5 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
                    >
                      Request 10 Minutes
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRespond(s.id, 'request_15_min')}
                      className="px-3.5 py-2 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
                    >
                      Request 15 Minutes
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <Modal
        open={createOpen}
        title="Issue Executive Summons"
        subtitle="Select one or more recipients to notify immediately"
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleIssueSummons} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Recipients ({selectedIds.length} selected)
            </label>
            <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
              {staff.map((u) => (
                <label
                  key={u.id}
                  className="flex items-center gap-3 px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(u.id)}
                    onChange={() => toggleRecipient(u.id)}
                    className="rounded text-emerald-900 focus:ring-emerald-700"
                  />
                  <span className="font-medium text-slate-900">{u.fullName}</span>
                  <span className="text-slate-500">
                    {ROLE_LABELS[u.role]} · {u.department}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="sum-reason" className="block text-xs font-medium text-slate-700 mb-1">
              Summons Reason
            </label>
            <input
              id="sum-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Statutory Audit Partner Review"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label htmlFor="sum-msg" className="block text-xs font-medium text-slate-700 mb-1">
              Message / Instructions
            </label>
            <textarea
              id="sum-msg"
              required
              rows={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Specify documents or office location..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label htmlFor="sum-dl" className="block text-xs font-medium text-slate-700 mb-1">
              Response Deadline (Optional)
            </label>
            <input
              id="sum-dl"
              type="text"
              value={deadlineAt}
              onChange={(e) => setDeadlineAt(e.target.value)}
              placeholder="e.g., Today 2:30 PM"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedIds.length === 0}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 disabled:opacity-50 rounded-lg"
            >
              Send Summons
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function MeetingsModule({
  currentUser,
  refreshSignal,
}: {
  currentUser: UserRecord;
  refreshSignal: number;
}) {
  const [meetings, setMeetings] = useState<MeetingRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');
  const [requestedDate, setRequestedDate] = useState(new Date().toISOString().slice(0, 10));
  const [decisionTarget, setDecisionTarget] = useState<MeetingRequestRecord | null>(null);
  const [decisionNotes, setDecisionNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const isAdmin = isAdminRole(currentUser.role);

  async function loadMeetings() {
    setLoading(true);
    try {
      const res = await apiFetch<{ meetings: MeetingRequestRecord[] }>('/api/meetings');
      setMeetings(res.meetings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load meeting requests.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadMeetings();
  }, [refreshSignal]);

  async function handleCreateMeeting(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/meetings', {
        method: 'POST',
        body: JSON.stringify({ reason, explanation, requestedDate }),
      });
      setCreateOpen(false);
      setReason('');
      setExplanation('');
      await loadMeetings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit meeting request.');
    }
  }

  async function handleDecision(decision: 'accepted' | 'rejected' | 'clarification_requested') {
    if (!decisionTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/meetings/${decisionTarget.id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, decisionNotes }),
      });
      setDecisionTarget(null);
      setDecisionNotes('');
      await loadMeetings();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update meeting request.');
    }
  }

  if (loading && meetings.length === 0) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Principal Meeting Requests</h2>
          <p className="text-xs text-slate-500">
            Request executive consultation time with the Principal and track responses
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Request Meeting</span>
        </button>
      </div>

      {meetings.length === 0 ? (
        <EmptyState
          title="No meeting requests yet"
          description="Submit a meeting request to consult with the Principal."
          actionLabel="Request Meeting"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Requester</th>
                  <th className="py-3 px-4">Topic & Explanation</th>
                  <th className="py-3 px-4">Requested Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Principal Decision</th>
                  {isAdmin && <th className="py-3 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {meetings.map((m) => {
                  const { label, tone } = statusToTone(m.status);
                  return (
                    <tr key={m.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{m.requesterName}</div>
                        <div className="text-xs text-slate-500">{ROLE_LABELS[m.requesterRole]}</div>
                      </td>
                      <td className="py-3.5 px-4 max-w-sm">
                        <div className="font-medium text-slate-900">{m.reason}</div>
                        {m.explanation && (
                          <div className="text-xs text-slate-500 mt-0.5">{m.explanation}</div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                        {m.requestedDate}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusTag label={label} tone={tone} />
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {m.decidedByName ? (
                          <div>
                            <div>By {m.decidedByName}</div>
                            {m.decisionNotes && (
                              <div className="text-slate-500 mt-0.5">{m.decisionNotes}</div>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Pending Principal</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setDecisionTarget(m);
                              setDecisionNotes(m.decisionNotes || '');
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-emerald-900 border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 rounded-lg"
                          >
                            <CalendarClock className="w-3.5 h-3.5" />
                            <span>Respond</span>
                          </button>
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

      <Modal
        open={createOpen}
        title="Request Meeting with Principal"
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleCreateMeeting} className="space-y-4">
          <div>
            <label htmlFor="mtg-reason" className="block text-xs font-medium text-slate-700 mb-1">
              Meeting Subject / Reason
            </label>
            <input
              id="mtg-reason"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g., Audit Engagement Scope Clarification"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="mtg-date" className="block text-xs font-medium text-slate-700 mb-1">
              Preferred Date
            </label>
            <input
              id="mtg-date"
              type="date"
              required
              value={requestedDate}
              onChange={(e) => setRequestedDate(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label htmlFor="mtg-exp" className="block text-xs font-medium text-slate-700 mb-1">
              Additional Explanation
            </label>
            <textarea
              id="mtg-exp"
              rows={3}
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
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
              Send Request
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(decisionTarget)}
        title={`Respond to Meeting · ${decisionTarget?.requesterName ?? ''}`}
        subtitle={decisionTarget?.reason}
        onClose={() => setDecisionTarget(null)}
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="mtg-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Decision Notes / Proposed Time
            </label>
            <textarea
              id="mtg-notes"
              rows={3}
              value={decisionNotes}
              onChange={(e) => setDecisionNotes(e.target.value)}
              placeholder="Confirm meeting time or ask for clarification..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => handleDecision('rejected')}
              className="px-3.5 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={() => handleDecision('clarification_requested')}
              className="px-3.5 py-2 text-xs font-medium text-sky-800 bg-sky-50 border border-sky-200 rounded-lg"
            >
              Request Clarification
            </button>
            <button
              type="button"
              onClick={() => handleDecision('accepted')}
              className="px-3.5 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Accept Meeting
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
