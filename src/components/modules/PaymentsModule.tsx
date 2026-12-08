import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, CreditCard, FileText, Upload } from 'lucide-react';
import { apiFetch, readFileAsDataUrl } from '../../lib/api.ts';
import { formatETB, isAdminRole } from '../../shared/rules.ts';
import type { ExpenseRequestRecord, PaymentRecord, UserRecord } from '../../shared/types.ts';
import { EmptyState, KpiCard, LoadingSkeleton, Modal, StatusTag, statusToTone } from '../ui/Primitives.tsx';

interface ExceptionReport {
  missingReceipts: PaymentRecord[];
  amountDiscrepancies: PaymentRecord[];
  duplicateReferences: PaymentRecord[];
  awaitingPayment: Array<Record<string, unknown>>;
  awaitingVerification: PaymentRecord[];
}

export function PaymentsModule({
  currentUser,
  mode,
  refreshSignal,
}: {
  currentUser: UserRecord;
  mode: 'processing' | 'verification';
  refreshSignal: number;
}) {
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [awaitingExpenses, setAwaitingExpenses] = useState<ExpenseRequestRecord[]>([]);
  const [exceptions, setExceptions] = useState<ExceptionReport | null>(null);
  const [tab, setTab] = useState<'queue' | 'history' | 'exceptions'>(
    mode === 'processing' ? 'queue' : 'exceptions'
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Record Payment Modal (Receptionist / Admin)
  const [payTarget, setPayTarget] = useState<ExpenseRequestRecord | null>(null);
  const [actualAmountPaid, setActualAmountPaid] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState('Bank Transfer (CBE)');
  const [paymentReference, setPaymentReference] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [receiptFile, setReceiptFile] = useState<{
    fileName: string;
    fileType: string;
    dataUrl: string;
  } | null>(null);

  // Verify Flagged Payment Modal (Admin)
  const [verifyTarget, setVerifyTarget] = useState<PaymentRecord | null>(null);
  const [verifyNotes, setVerifyNotes] = useState('');

  const isAdmin = isAdminRole(currentUser.role);

  async function loadData() {
    setLoading(true);
    try {
      const [payRes, expRes] = await Promise.all([
        apiFetch<{ payments: PaymentRecord[]; exceptionReport: ExceptionReport }>('/api/payments'),
        apiFetch<{ expenses: ExpenseRequestRecord[] }>('/api/expenses'),
      ]);
      setPayments(payRes.payments);
      setExceptions(payRes.exceptionReport);
      setAwaitingExpenses(expRes.expenses.filter((e) => e.status === 'awaiting_payment'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load payment records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, [refreshSignal]);

  async function handleReceiptSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = await readFileAsDataUrl(file);
      setReceiptFile(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read receipt file.');
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/expenses/${payTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          actualAmountPaid: Number(actualAmountPaid),
          paymentDate,
          paymentMethod,
          paymentReference,
          receiptFileName: receiptFile?.fileName ?? null,
          receiptDataUrl: receiptFile?.dataUrl ?? null,
          notes: payNotes,
        }),
      });
      setPayTarget(null);
      setReceiptFile(null);
      setPaymentReference('');
      setPayNotes('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record payment.');
    }
  }

  async function handleVerifyDecision(decision: 'verify' | 'keep_flagged') {
    if (!verifyTarget) return;
    setError(null);
    try {
      await apiFetch(`/api/payments/${verifyTarget.id}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, verificationNotes: verifyNotes }),
      });
      setVerifyTarget(null);
      setVerifyNotes('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update verification.');
    }
  }

  if (loading && payments.length === 0 && awaitingExpenses.length === 0) {
    return <LoadingSkeleton rows={5} />;
  }

  return (
    <div className="space-y-5">
      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg text-xs">
          {error}
        </div>
      )}

      {/* Exception KPI Summary */}
      {exceptions && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Awaiting Payment"
            value={awaitingExpenses.length}
            subtext="Authorized instructions queued"
            accent={awaitingExpenses.length > 0 ? 'amber' : 'neutral'}
            onClick={() => setTab('queue')}
          />
          <KpiCard
            label="Awaiting Verification"
            value={exceptions.awaitingVerification.length}
            subtext="Flagged transactions needing review"
            accent={exceptions.awaitingVerification.length > 0 ? 'rose' : 'neutral'}
            onClick={() => setTab('exceptions')}
          />
          <KpiCard
            label="Missing Receipts"
            value={exceptions.missingReceipts.length}
            subtext="Payments recorded without evidence"
            accent={exceptions.missingReceipts.length > 0 ? 'rose' : 'neutral'}
            onClick={() => setTab('exceptions')}
          />
          <KpiCard
            label="Amount / Reference Alerts"
            value={exceptions.amountDiscrepancies.length + exceptions.duplicateReferences.length}
            subtext="Discrepancies or duplicate refs"
            accent={
              exceptions.amountDiscrepancies.length + exceptions.duplicateReferences.length > 0
                ? 'rose'
                : 'neutral'
            }
            onClick={() => setTab('exceptions')}
          />
        </div>
      )}

      {/* Tab Switcher */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setTab('queue')}
          className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            tab === 'queue' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Payment Instructions Queue ({awaitingExpenses.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('exceptions')}
          className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            tab === 'exceptions' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Verification & Exception Report ({exceptions?.awaitingVerification.length ?? 0})
        </button>
        <button
          type="button"
          onClick={() => setTab('history')}
          className={`px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            tab === 'history' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          All Payment History ({payments.length})
        </button>
      </div>

      {/* QUEUE: Authorized Expenses Awaiting Disbursement */}
      {tab === 'queue' && (
        <>
          {awaitingExpenses.length === 0 ? (
            <EmptyState
              title="No authorized expenses awaiting payment"
              description="Only expenses explicitly authorized by the Principal or Tech Advisor appear here for disbursement."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                      <th className="py-3 px-4">Authorized Expense</th>
                      <th className="py-3 px-4">Requester</th>
                      <th className="py-3 px-4">Authorized By</th>
                      <th className="py-3 px-4 text-right">Authorized Amount</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {awaitingExpenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900">{exp.description}</div>
                          <div className="text-xs text-slate-500">
                            {exp.category} · <span className="font-mono">{exp.id}</span>
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700">{exp.requesterName}</td>
                        <td className="py-3.5 px-4 text-xs text-slate-600">
                          {exp.approvedByName || 'Administrator'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-emerald-900 whitespace-nowrap">
                          {formatETB(exp.approvedAmount ?? exp.requestedAmount)}
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setPayTarget(exp);
                              setActualAmountPaid(String(exp.approvedAmount ?? exp.requestedAmount));
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>Record Payment</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* EXCEPTIONS REPORT */}
      {tab === 'exceptions' && exceptions && (
        <div className="space-y-4">
          {exceptions.awaitingVerification.length === 0 ? (
            <EmptyState
              title="No flagged payment exceptions"
              description="All recorded payments currently match their authorized amounts, include valid receipts, and have unique transaction references."
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2 text-rose-800 bg-rose-50/50">
                <AlertTriangle className="w-4 h-4" />
                <span className="text-xs font-semibold">
                  Flagged Payments Requiring Administrator Verification
                </span>
              </div>
              <div className="divide-y divide-slate-100">
                {exceptions.awaitingVerification.map((p) => (
                  <div
                    key={p.id}
                    className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {p.expenseDescription}
                        </span>
                        {p.discrepancyFlags.map((flag) => (
                          <StatusTag key={flag} label={flag.replace(/_/g, ' ')} tone="red" />
                        ))}
                      </div>
                      <div className="text-xs text-slate-600 font-mono tabular-nums">
                        Authorized: {formatETB(p.authorizedAmount)} · Paid:{' '}
                        {formatETB(p.actualAmountPaid)} · Ref: {p.paymentReference || 'None'}
                      </div>
                      <div className="text-xs text-slate-500">
                        Paid by {p.paidByName} on {p.paymentDate} via {p.paymentMethod}
                        {p.notes ? ` · "${p.notes}"` : ''}
                      </div>
                      {p.verificationNotes && (
                        <div className="text-xs text-amber-800">
                          Admin Note: {p.verificationNotes}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {p.receiptDataUrl && (
                        <a
                          href={p.receiptDataUrl}
                          download={p.receiptFileName || 'receipt'}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Receipt</span>
                        </a>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => {
                            setVerifyTarget(p);
                            setVerifyNotes('');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Review & Verify</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* PAYMENT HISTORY */}
      {tab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">Expense & Payee</th>
                  <th className="py-3 px-4">Method & Reference</th>
                  <th className="py-3 px-4 text-right">Authorized</th>
                  <th className="py-3 px-4 text-right">Actual Paid</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-4">Receipt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {payments.map((p) => {
                  const { label, tone } = statusToTone(p.verificationStatus);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{p.expenseDescription}</div>
                        <div className="text-xs text-slate-500">
                          Requester: {p.requesterName} · Paid by {p.paidByName} on {p.paymentDate}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        <div className="font-medium text-slate-800">{p.paymentMethod}</div>
                        <div className="font-mono text-slate-500">
                          {p.paymentReference || 'No reference'}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {formatETB(p.authorizedAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatETB(p.actualAmountPaid)}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusTag label={label} tone={tone} />
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        {p.receiptDataUrl ? (
                          <a
                            href={p.receiptDataUrl}
                            download={p.receiptFileName || 'receipt'}
                            className="inline-flex items-center gap-1 text-emerald-800 hover:underline"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>{p.receiptFileName || 'Download'}</span>
                          </a>
                        ) : (
                          <span className="text-rose-700 font-medium">Missing receipt</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      <Modal
        open={Boolean(payTarget)}
        title={`Record Payment · ${payTarget?.id ?? ''}`}
        subtitle={`Authorized amount: ${formatETB(payTarget?.approvedAmount ?? payTarget?.requestedAmount)}. Discrepancies or missing receipts are flagged automatically.`}
        onClose={() => setPayTarget(null)}
      >
        <form onSubmit={handleRecordPayment} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pay-amt" className="block text-xs font-medium text-slate-700 mb-1">
                Actual Amount Paid (ETB)
              </label>
              <input
                id="pay-amt"
                type="number"
                step="0.01"
                min="1"
                required
                value={actualAmountPaid}
                onChange={(e) => setActualAmountPaid(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label htmlFor="pay-date" className="block text-xs font-medium text-slate-700 mb-1">
                Payment Date
              </label>
              <input
                id="pay-date"
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="pay-method" className="block text-xs font-medium text-slate-700 mb-1">
                Payment Method
              </label>
              <select
                id="pay-method"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="Bank Transfer (CBE)">Bank Transfer (CBE)</option>
                <option value="Telebirr Corporate">Telebirr Corporate</option>
                <option value="Company Cheque">Company Cheque</option>
                <option value="Petty Cash">Petty Cash</option>
              </select>
            </div>
            <div>
              <label htmlFor="pay-ref" className="block text-xs font-medium text-slate-700 mb-1">
                Transaction Reference
              </label>
              <input
                id="pay-ref"
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                placeholder="e.g., CBE-TXN-2026-99104"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Payment Receipt / Transfer Voucher (Recommended)
            </label>
            <label className="flex items-center gap-2 px-3 py-2.5 border border-dashed border-slate-300 rounded-lg text-xs text-slate-600 hover:border-emerald-500 cursor-pointer">
              <Upload className="w-4 h-4 text-emerald-800" />
              <span>
                {receiptFile
                  ? receiptFile.fileName
                  : 'Upload receipt image or PDF (leave empty to flag for verification)'}
              </span>
              <input
                type="file"
                accept="image/*,.pdf,.txt"
                onChange={handleReceiptSelect}
                className="hidden"
              />
            </label>
          </div>

          <div>
            <label htmlFor="pay-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Payment Notes
            </label>
            <textarea
              id="pay-notes"
              rows={2}
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              placeholder="Explain any variance or pending vendor receipt..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPayTarget(null)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Confirm Payment Record
            </button>
          </div>
        </form>
      </Modal>

      {/* Verify Flagged Payment Modal */}
      <Modal
        open={Boolean(verifyTarget)}
        title={`Verify Flagged Payment · ${verifyTarget?.id ?? ''}`}
        subtitle={`Flags: ${verifyTarget?.discrepancyFlags.join(', ') ?? ''}`}
        onClose={() => setVerifyTarget(null)}
      >
        <div className="space-y-4">
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
            <div className="font-semibold text-slate-900">{verifyTarget?.expenseDescription}</div>
            <div className="font-mono tabular-nums">
              Authorized: {formatETB(verifyTarget?.authorizedAmount)} · Actual Paid:{' '}
              {formatETB(verifyTarget?.actualAmountPaid)}
            </div>
          </div>
          <div>
            <label htmlFor="ver-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Verification / Audit Note
            </label>
            <textarea
              id="ver-notes"
              rows={3}
              value={verifyNotes}
              onChange={(e) => setVerifyNotes(e.target.value)}
              placeholder="Document reconciliation rationale or request missing receipt..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => handleVerifyDecision('keep_flagged')}
              className="px-4 py-2 text-sm font-medium text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-lg"
            >
              Request Evidence
            </button>
            <button
              type="button"
              onClick={() => handleVerifyDecision('verify')}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg"
            >
              Approve & Mark Verified
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
