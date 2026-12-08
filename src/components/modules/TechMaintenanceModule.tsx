import React, { useEffect, useState } from 'react';
import { FileText, Plus, Upload } from 'lucide-react';
import { apiFetch, readFileAsDataUrl } from '../../lib/api.ts';
import { formatETB } from '../../shared/rules.ts';
import type { MaintenanceExpenseRecord, UserRecord } from '../../shared/types.ts';
import { EmptyState, LoadingSkeleton, Modal, StatusTag, statusToTone } from '../ui/Primitives.tsx';

export function TechMaintenanceModule({
  refreshSignal,
}: {
  currentUser: UserRecord;
  refreshSignal: number;
}) {
  const [records, setRecords] = useState<MaintenanceExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [category, setCategory] = useState('Hardware Replacement');
  const [itemDescription, setItemDescription] = useState('');
  const [estimatedCost, setEstimatedCost] = useState('');
  const [actualCost, setActualCost] = useState('');
  const [receiptAvailable, setReceiptAvailable] = useState(true);
  const [noReceiptReason, setNoReceiptReason] = useState('');
  const [submissionDate, setSubmissionDate] = useState(new Date().toISOString().slice(0, 10));
  const [receiptFile, setReceiptFile] = useState<{
    fileName: string;
    fileType: string;
    dataUrl: string;
  } | null>(null);
  const [reviewTarget, setReviewTarget] = useState<MaintenanceExpenseRecord | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [reviewActual, setReviewActual] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function loadRecords() {
    setLoading(true);
    try {
      const res = await apiFetch<{ records: MaintenanceExpenseRecord[] }>('/api/maintenance');
      setRecords(res.records);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load maintenance expenses.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRecords();
  }, [refreshSignal]);

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = await readFileAsDataUrl(file);
      setReceiptFile(data);
      setReceiptAvailable(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read receipt.');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/maintenance', {
        method: 'POST',
        body: JSON.stringify({
          category,
          itemDescription,
          estimatedCost: Number(estimatedCost),
          actualCost: actualCost ? Number(actualCost) : null,
          receiptAvailable: receiptAvailable && Boolean(receiptFile),
          receiptFileName: receiptFile?.fileName ?? null,
          receiptDataUrl: receiptFile?.dataUrl ?? null,
          noReceiptReason: receiptAvailable && receiptFile ? null : noReceiptReason,
          submissionDate,
        }),
      });
      setCreateOpen(false);
      setItemDescription('');
      setEstimatedCost('');
      setActualCost('');
      setNoReceiptReason('');
      setReceiptFile(null);
      await loadRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log maintenance expense.');
    }
  }

  async function handleReview(status: 'approved' | 'rejected' | 'completed') {
    if (!reviewTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/maintenance/${reviewTarget.id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          actualCost: reviewActual ? Number(reviewActual) : null,
          reviewNotes,
        }),
      });
      setReviewTarget(null);
      await loadRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update maintenance record.');
    }
  }

  if (loading && records.length === 0) return <LoadingSkeleton rows={4} />;

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Technical & Computer Maintenance Expenditure
          </h2>
          <p className="text-xs text-slate-500">
            Hardware parts, workstation upgrades, software licenses, and service costs in ETB
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Log Technical Expense</span>
        </button>
      </div>

      {records.length === 0 ? (
        <EmptyState
          title="No technical maintenance expenses logged"
          description="Record hardware parts, maintenance services, and software costs with optional receipts or unavailable-receipt explanations."
          actionLabel="Log Technical Expense"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Item / Service</th>
                  <th className="py-3 px-4">Submitted By & Date</th>
                  <th className="py-3 px-4 text-right">Estimated (ETB)</th>
                  <th className="py-3 px-4 text-right">Actual (ETB)</th>
                  <th className="py-3 px-4">Receipt Status</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {records.map((r) => {
                  const { label, tone } = statusToTone(r.status);
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{r.itemDescription}</div>
                        <div className="text-xs text-slate-500">{r.category}</div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        <div>{r.submittedByName}</div>
                        <div className="font-mono tabular-nums">{r.submissionDate}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {formatETB(r.estimatedCost)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-emerald-900 whitespace-nowrap">
                        {r.actualCost !== null ? formatETB(r.actualCost) : '—'}
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        {r.receiptAvailable && r.receiptDataUrl ? (
                          <a
                            href={r.receiptDataUrl}
                            download={r.receiptFileName || 'receipt'}
                            className="inline-flex items-center gap-1 text-emerald-800 hover:underline"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>{r.receiptFileName || 'Receipt'}</span>
                          </a>
                        ) : (
                          <div>
                            <span className="font-medium text-amber-800">Not available</span>
                            {r.noReceiptReason && (
                              <div className="text-slate-500 mt-0.5 max-w-xs">{r.noReceiptReason}</div>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusTag label={label} tone={tone} />
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setReviewTarget(r);
                            setReviewActual(String(r.actualCost ?? r.estimatedCost));
                            setReviewNotes(r.reviewNotes || '');
                          }}
                          className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-100"
                        >
                          Manage
                        </button>
                      </td>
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
        title="Log Technical Maintenance Expense"
        subtitle="Record hardware, parts, software, or technical service expenditures in ETB"
        onClose={() => setCreateOpen(false)}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="mnt-cat" className="block text-xs font-medium text-slate-700 mb-1">
                Category
              </label>
              <select
                id="mnt-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Hardware Replacement">Hardware Replacement</option>
                <option value="Computer Part Purchase">Computer Part Purchase</option>
                <option value="Computer Maintenance">Computer Maintenance</option>
                <option value="Software & Security">Software & Security</option>
                <option value="Technical Service">Technical Service</option>
              </select>
            </div>
            <div>
              <label htmlFor="mnt-date" className="block text-xs font-medium text-slate-700 mb-1">
                Submission Date
              </label>
              <input
                id="mnt-date"
                type="date"
                required
                value={submissionDate}
                onChange={(e) => setSubmissionDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div>
            <label htmlFor="mnt-desc" className="block text-xs font-medium text-slate-700 mb-1">
              Item or Service Description
            </label>
            <input
              id="mnt-desc"
              required
              value={itemDescription}
              onChange={(e) => setItemDescription(e.target.value)}
              placeholder="e.g., 8 GB RAM DDR4 Module"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="mnt-est" className="block text-xs font-medium text-slate-700 mb-1">
                Estimated Cost (ETB)
              </label>
              <input
                id="mnt-est"
                type="number"
                required
                min="0"
                step="0.01"
                value={estimatedCost}
                onChange={(e) => setEstimatedCost(e.target.value)}
                placeholder="e.g., 10000"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label htmlFor="mnt-act" className="block text-xs font-medium text-slate-700 mb-1">
                Actual Cost (ETB, optional)
              </label>
              <input
                id="mnt-act"
                type="number"
                min="0"
                step="0.01"
                value={actualCost}
                onChange={(e) => setActualCost(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={receiptAvailable}
                onChange={(e) => setReceiptAvailable(e.target.checked)}
              />
              <span>Supporting receipt is available</span>
            </label>

            {receiptAvailable ? (
              <label className="flex items-center gap-2 px-3 py-2.5 border border-dashed border-slate-300 rounded-lg text-xs text-slate-600 cursor-pointer">
                <Upload className="w-4 h-4 text-emerald-800" />
                <span>{receiptFile ? receiptFile.fileName : 'Upload receipt image or PDF'}</span>
                <input
                  type="file"
                  accept="image/*,.pdf,.txt"
                  onChange={handleFileSelect}
                  className="hidden"
                />
              </label>
            ) : (
              <div>
                <label htmlFor="mnt-norec" className="block text-xs font-medium text-slate-700 mb-1">
                  Reason Receipt Is Unavailable
                </label>
                <input
                  id="mnt-norec"
                  required={!receiptAvailable}
                  value={noReceiptReason}
                  onChange={(e) => setNoReceiptReason(e.target.value)}
                  placeholder="e.g., Receipt unavailable from urgent local parts vendor"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            )}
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
              Save Maintenance Expense
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(reviewTarget)}
        title={`Manage Maintenance · ${reviewTarget?.itemDescription ?? ''}`}
        onClose={() => setReviewTarget(null)}
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="rev-act" className="block text-xs font-medium text-slate-700 mb-1">
              Actual Cost (ETB)
            </label>
            <input
              id="rev-act"
              type="number"
              step="0.01"
              value={reviewActual}
              onChange={(e) => setReviewActual(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
            />
          </div>
          <div>
            <label htmlFor="rev-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Review Notes
            </label>
            <textarea
              id="rev-notes"
              rows={2}
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => handleReview('rejected')}
              className="px-3 py-2 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg"
            >
              Reject
            </button>
            <button
              type="button"
              onClick={() => handleReview('approved')}
              className="px-3 py-2 text-xs font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg"
            >
              Approve
            </button>
            <button
              type="button"
              onClick={() => handleReview('completed')}
              className="px-3 py-2 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Mark Completed
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
