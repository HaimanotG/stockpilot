'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import { money } from '@/lib/format';
import type { ApprovalDetail, ExecutionReceipt } from '@/lib/types';

export function DecisionPanel({ approval }: { approval: ApprovalDetail }) {
  const router = useRouter();
  const [pending, setPending] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [receipts, setReceipts] = useState<ExecutionReceipt[] | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');

  const isFollowUp = approval.type === 'SUPPLIER_FOLLOWUP';
  const total = approval.purchaseOrders.reduce((sum, po) => sum + po.totalValue, 0);
  const units = approval.purchaseOrders.reduce(
    (sum, po) => sum + po.lines.reduce((lineSum, line) => lineSum + line.quantity, 0),
    0,
  );

  async function approve() {
    setPending('approve');
    setError(null);
    try {
      const response = await apiClient.post<{ approval: ApprovalDetail; receipts: ExecutionReceipt[] }>(
        `/approvals/${approval.id}/approve`,
      );
      setReceipts(response.receipts);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Approval failed.');
    } finally {
      setPending(null);
    }
  }

  async function reject() {
    setPending('reject');
    setError(null);
    try {
      await apiClient.post(`/approvals/${approval.id}/reject`, { note: note.trim() || undefined });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Rejection failed.');
      setPending(null);
    }
  }

  const decided = approval.status !== 'PENDING';
  const failed = receipts?.filter((receipt) => receipt.emailStatus === 'FAILED') ?? [];

  return (
    <div className="sticky top-[84px] space-y-3">
      <div className="card overflow-hidden">
        <div className="border-b border-line-soft px-5 py-4">
          <div className="flex items-center justify-between">
            <span className="label">Decision</span>
            <span
              className={`font-mono text-[10px] uppercase tracking-[0.12em] ${
                decided ? 'text-muted' : 'text-signal'
              }`}
            >
              {decided ? approval.status.toLowerCase() : 'awaiting you'}
            </span>
          </div>
          <div className="mt-3 flex items-end justify-between">
            <div>
              <div className="text-[10px] text-faint">{isFollowUp ? 'Follow-up emails' : 'Total order value'}</div>
              <div className="num text-2xl font-medium tracking-[-0.03em] text-paper">
                {isFollowUp ? approval.emails.length : money(total)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-faint">{isFollowUp ? 'Late orders' : 'Units'}</div>
              <div className="num text-sm text-paper">
                {isFollowUp ? approval.purchaseOrders.length : units.toLocaleString('en-US')}
              </div>
            </div>
          </div>
        </div>

        {!decided && (
          <div className="p-4">
            {receipts ? (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-ok">
                  <Icon name="check" className="h-4 w-4" /> Approved and executed
                </div>
                <ul className="space-y-1.5">
                  {receipts.map((receipt) => (
                    <li key={receipt.poNumber} className="rounded-lg border border-line-soft bg-white/[0.015] px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-mono text-[10px] text-paper">{receipt.poNumber}</span>
                        <span
                          className={`font-mono text-[9px] uppercase tracking-[0.08em] ${
                            receipt.emailStatus === 'FAILED' ? 'text-critical' : 'text-ok'
                          }`}
                        >
                          {receipt.emailStatus.toLowerCase()}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between text-[9px] text-faint">
                        <span>order {receipt.orderStatus.toLowerCase()}</span>
                        {receipt.followUpDate && <span>follow-up {receipt.followUpDate}</span>}
                      </div>
                      {receipt.error && <div className="mt-1 text-[9px] text-critical">{receipt.error}</div>}
                    </li>
                  ))}
                </ul>
                <Link href="/purchase-orders" className="btn btn-ghost mt-1 h-8 w-full text-xs">
                  View purchase orders
                </Link>
              </div>
            ) : rejecting ? (
              <div className="space-y-2.5">
                <label className="block">
                  <span className="label mb-1.5 block">Reason (optional)</span>
                  <textarea
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    rows={3}
                    placeholder="e.g. Wait for next week's promo forecast."
                    className="input h-auto resize-none py-2"
                  />
                </label>
                <div className="flex gap-2">
                  <button onClick={() => void reject()} className="btn btn-danger flex-1 h-9 text-xs" disabled={pending !== null}>
                    {pending === 'reject' ? 'Rejecting…' : 'Confirm rejection'}
                  </button>
                  <button onClick={() => setRejecting(false)} className="btn btn-ghost h-9 text-xs" disabled={pending !== null}>
                    Back
                  </button>
                </div>
                <p className="text-[10px] leading-relaxed text-faint">
                  Rejecting cancels the drafts. Nothing is emailed and no calendar events are created.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <button onClick={() => void approve()} className="btn btn-primary w-full" disabled={pending !== null}>
                  {pending === 'approve' ? (
                    <>
                      <span
                        className="h-3.5 w-3.5 animate-spin rounded-full border-2"
                        style={{ borderColor: 'currentColor', borderTopColor: 'transparent', opacity: 0.8 }}
                      />
                      Sending and scheduling…
                    </>
                  ) : (
                    <>
                      <Icon name="check" className="h-4 w-4" />
                      {isFollowUp
                        ? `Approve & send ${approval.emails.length} emails`
                        : `Approve & send ${approval.purchaseOrders.length} orders`}
                    </>
                  )}
                </button>
                <button onClick={() => setRejecting(true)} className="btn btn-ghost w-full h-9 text-xs" disabled={pending !== null}>
                  Reject this batch
                </button>
              </div>
            )}

            {error && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-critical/25 bg-critical/[0.06] px-2.5 py-2 text-[11px] text-critical">
                <Icon name="alert" className="mt-px h-3.5 w-3.5 shrink-0" />
                {error}
              </div>
            )}
            {failed.length > 0 && (
              <p className="mt-2 text-[10px] text-high">
                {failed.length} email{failed.length === 1 ? '' : 's'} failed — orders remain approved and can be resent.
              </p>
            )}
          </div>
        )}

        {decided && (
          <div className="space-y-2 p-4">
            <div className="flex items-center gap-2 text-xs text-paper">
              <Icon name="shield" className="h-4 w-4 text-muted" />
              {approval.status === 'APPROVED'
                ? 'Approved'
                : approval.status === 'SUPERSEDED'
                  ? 'Superseded'
                  : 'Rejected'}{' '}
              by {approval.decidedBy ?? 'owner'}
            </div>
            {approval.decisionNote && (
              <p className="rounded-lg border border-line-soft bg-white/[0.015] p-2.5 text-[11px] leading-relaxed text-muted">
                “{approval.decisionNote}”
              </p>
            )}
            <Link href="/purchase-orders" className="btn btn-ghost h-8 w-full text-xs">
              Review purchase orders
            </Link>
          </div>
        )}
      </div>

      <div className="card p-4">
        <div className="label mb-2">What happens on approve</div>
        <ol className="space-y-2">
          {(isFollowUp
            ? [
                'Gmail sends each chase email (demo outbox without credentials).',
                'The supplier email is marked SENT with its message id.',
                'A second follow-up is booked in Calendar for 48 hours later.',
                'The run closes as COMPLETED with an audit trail.',
              ]
            : [
                'Purchase orders move DRAFT → APPROVED → SENT.',
                'Gmail sends each supplier email (demo outbox without credentials).',
                'Units are added to on-order so they are not re-ordered.',
                'A delivery check is booked in Calendar for expected + 1 day.',
              ]
          ).map((step, index) => (
            <li key={step} className="flex gap-2 text-[10px] leading-relaxed text-muted">
              <span className="num text-faint">{index + 1}.</span>
              {step}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
