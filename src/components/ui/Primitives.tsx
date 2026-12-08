import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { formatETB } from '../../shared/rules.ts';

export type SemanticTone = 'green' | 'amber' | 'red' | 'blue' | 'neutral';

const TONE_MAP: Record<SemanticTone, string> = {
  green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  red: 'bg-rose-50 text-rose-800 border-rose-200',
  blue: 'bg-sky-50 text-sky-800 border-sky-200',
  neutral: 'bg-slate-100 text-slate-700 border-slate-200',
};

const TONE_ICON: Record<SemanticTone, React.ReactNode> = {
  green: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />,
  amber: <Clock className="w-3.5 h-3.5 shrink-0" />,
  red: <XCircle className="w-3.5 h-3.5 shrink-0" />,
  blue: <Info className="w-3.5 h-3.5 shrink-0" />,
  neutral: <AlertCircle className="w-3.5 h-3.5 shrink-0" />,
};

export function StatusTag({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: SemanticTone;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-xs font-medium rounded-md border whitespace-nowrap ${TONE_MAP[tone]}`}
    >
      {TONE_ICON[tone]}
      <span>{label}</span>
    </span>
  );
}

export function statusToTone(status: string): { label: string; tone: SemanticTone } {
  switch (status) {
    case 'approved':
    case 'paid':
    case 'verified':
    case 'accepted':
    case 'completed':
    case 'active':
      return {
        label: status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        tone: 'green',
      };
    case 'pending':
    case 'pending_approval':
    case 'awaiting_payment':
    case 'pending_review':
    case 'delayed_10m':
      return {
        label:
          status === 'delayed_10m'
            ? 'Requested +10m'
            : status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        tone: 'amber',
      };
    case 'delayed_15m':
      return { label: 'Requested +15m', tone: 'amber' };
    case 'rejected':
    case 'flagged':
    case 'payment_verification_required':
    case 'inactive':
      return {
        label:
          status === 'payment_verification_required'
            ? 'Verification Required'
            : status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        tone: 'red',
      };
    case 'clarification_requested':
      return { label: 'Clarification Requested', tone: 'blue' };
    default:
      return {
        label: status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        tone: 'neutral',
      };
  }
}

export function KpiCard({
  label,
  value,
  subtext,
  onClick,
  accent,
}: {
  label: string;
  value: string | number;
  subtext: string;
  onClick?: () => void;
  accent?: 'emerald' | 'amber' | 'rose' | 'neutral';
}) {
  const accentText =
    accent === 'emerald'
      ? 'text-emerald-800'
      : accent === 'amber'
        ? 'text-amber-700'
        : accent === 'rose'
          ? 'text-rose-700'
          : 'text-slate-900';

  const content = (
    <>
      <div className="text-xs font-medium text-slate-500 truncate">{label}</div>
      <div className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${accentText}`}>
        {value}
      </div>
      <div className="mt-1.5 text-xs text-slate-500 truncate">{subtext}</div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="w-full text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-emerald-300 hover:bg-emerald-50/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700"
      >
        {content}
      </button>
    );
  }

  return <div className="bg-white border border-slate-200 rounded-xl p-5">{content}</div>;
}

export function Avatar({
  name,
  src,
  size = 'md',
  isOnline,
}: {
  name: string;
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
  isOnline?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const sizeClass =
    size === 'sm' ? 'w-8 h-8 text-xs' : size === 'lg' ? 'w-14 h-14 text-base' : 'w-10 h-10 text-sm';

  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

  const resolvedSrc = src && src.startsWith('/src/assets/') ? `.${src}` : src;

  return (
    <div className={`relative inline-flex shrink-0 ${sizeClass}`}>
      {resolvedSrc && !imgFailed ? (
        <img
          src={resolvedSrc}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`${sizeClass} rounded-full object-cover border border-slate-200`}
        />
      ) : (
        <div
          className={`${sizeClass} rounded-full bg-emerald-900 text-emerald-50 font-semibold flex items-center justify-center border border-emerald-800`}
        >
          {initials || 'TM'}
        </div>
      )}
      {isOnline && (
        <span
          title="Online now"
          className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white"
        />
      )}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="mt-1.5 text-sm text-slate-500 max-w-md mx-auto">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 px-4 py-2 text-sm font-medium text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-10 bg-slate-100 rounded-lg" />
      ))}
    </div>
  );
}

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="modal-title"
    >
      <div
        className={`w-full ${maxWidth} bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden my-auto`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200">
          <div>
            <h2 id="modal-title" className="text-base font-semibold text-slate-900">
              {title}
            </h2>
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 max-h-[80vh] overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function FinancialComparisonChart({
  data,
}: {
  data: Array<{ month: string; requested: number; authorized: number; paid: number }>;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-sm text-slate-500">
        No monthly financial transactions recorded yet.
      </div>
    );
  }

  const maxVal = Math.max(
    1000,
    ...data.flatMap((d) => [d.requested, d.authorized, d.paid])
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 mb-4">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-slate-300" />
          Requested
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
          Authorized
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-900" />
          Paid & Settled
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3">
        <div className="flex items-end gap-4 h-48 pt-6 pb-2 px-2 border-b border-slate-200 overflow-x-auto">
          {data.map((d, idx) => {
            const hReq = Math.max(6, Math.round((d.requested / maxVal) * 140));
            const hAuth = Math.max(6, Math.round((d.authorized / maxVal) * 140));
            const hPaid = Math.max(6, Math.round((d.paid / maxVal) * 140));
            return (
              <div
                key={d.month}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseLeave={() => setHoverIdx(null)}
                className="flex-1 min-w-[76px] flex flex-col items-center gap-2 group relative"
              >
                {hoverIdx === idx && (
                  <div className="absolute -top-6 z-10 bg-slate-900 text-white text-[11px] px-2.5 py-1.5 rounded-md shadow-md whitespace-nowrap tabular-nums">
                    {d.month}: Auth {formatETB(d.authorized)} · Paid {formatETB(d.paid)}
                  </div>
                )}
                <div className="flex items-end gap-1.5 h-36">
                  <div
                    style={{ height: `${hReq}px` }}
                    className="w-4 bg-slate-300 rounded-t transition-all"
                    title={`Requested: ${formatETB(d.requested)}`}
                  />
                  <div
                    style={{ height: `${hAuth}px` }}
                    className="w-4 bg-emerald-500 rounded-t transition-all"
                    title={`Authorized: ${formatETB(d.authorized)}`}
                  />
                  <div
                    style={{ height: `${hPaid}px` }}
                    className="w-4 bg-emerald-900 rounded-t transition-all"
                    title={`Paid: ${formatETB(d.paid)}`}
                  />
                </div>
                <span className="text-xs font-mono text-slate-600 tabular-nums">{d.month}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function HorizontalCategoryBars({
  items,
}: {
  items: Array<{ label: string; value: number; formatted: string }>;
}) {
  if (!items || items.length === 0) {
    return <div className="text-sm text-slate-500 py-8 text-center">No category records available.</div>;
  }
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div className="space-y-3.5">
      {items.map((item) => {
        const pct = Math.max(4, Math.round((item.value / max) * 100));
        return (
          <div key={item.label}>
            <div className="flex items-center justify-between text-xs mb-1 gap-2">
              <span className="font-medium text-slate-700 truncate">{item.label}</span>
              <span className="font-mono text-slate-900 tabular-nums shrink-0">{item.formatted}</span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                style={{ width: `${pct}%` }}
                className="h-full bg-emerald-800 rounded-full transition-all duration-300"
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
