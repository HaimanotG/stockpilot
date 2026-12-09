import Link from 'next/link';
import { apiGet } from '@/lib/api-server';
import { dateTime, num } from '@/lib/format';
import type { ApprovalsResponse } from '@/lib/types';
import { Card, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';

export const dynamic = 'force-dynamic';

export default async function ApprovalsPage() {
  const data = await apiGet<ApprovalsResponse>('/approvals');
  const pending = data.items.filter((item) => item.status === 'PENDING');
  const decided = data.items.filter((item) => item.status !== 'PENDING');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Human in the loop</SectionLabel>
          <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">
            {pending.length > 0 ? `${pending.length} batch${pending.length === 1 ? '' : 'es'} waiting on you` : 'You are all caught up'}
          </h2>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            The agent drafts purchase orders and supplier emails, then stops. Approving sends the
            emails, marks the orders as sent, and books delivery follow-ups in the calendar.
          </p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-signal/25 bg-signal/[0.06] px-3 py-1.5">
          <Icon name="shield" className="h-3.5 w-3.5 text-signal" />
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-signal">nothing sends automatically</span>
        </div>
      </div>

      {pending.length === 0 ? (
        <Card className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-ok/25 bg-ok/[0.08] text-ok">
            <Icon name="check" className="h-5 w-5" />
          </div>
          <div className="text-sm font-medium text-paper">No approvals pending</div>
          <p className="max-w-sm text-xs leading-relaxed text-muted">
            Run the agent from the overview or console to draft the next replenishment batch.
          </p>
          <Link href="/dashboard" className="btn btn-ghost mt-2 h-8 text-xs">
            Back to overview
          </Link>
        </Card>
      ) : (
        <div className="space-y-3">
          {pending.map((approval) => (
            <Link key={approval.id} href={`/approvals/${approval.id}`} className="block">
              <Card hover className="group p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="agent-dot h-1.5 w-1.5 rounded-full bg-signal text-signal" />
                      <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-signal">
                        {approval.type === 'SUPPLIER_FOLLOWUP' ? 'Supplier follow-ups' : 'Replenishment batch'}
                      </span>
                      <span className="font-mono text-[10px] text-faint">· {dateTime(approval.createdAt)}</span>
                    </div>
                    <h3 className="mt-2 text-[17px] font-medium tracking-[-0.02em] text-paper group-hover:text-signal">
                      {approval.title}
                    </h3>
                    <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-muted">{approval.summary}</p>
                  </div>
                  <div className="flex items-center gap-6 text-right">
                    <div>
                      <div className="label">Orders</div>
                      <div className="num mt-1 text-sm text-paper">{approval.poCount}</div>
                    </div>
                    <div>
                      <div className="label">Emails</div>
                      <div className="num mt-1 text-sm text-paper">{approval.emailCount}</div>
                    </div>
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-signal/30 bg-signal/10 text-signal transition-transform group-hover:translate-x-0.5">
                      <Icon name="arrowRight" className="h-4 w-4" />
                    </div>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}

      {decided.length > 0 && (
        <Card className="overflow-hidden">
          <div className="border-b border-line-soft px-5 py-4">
            <SectionLabel>Decision log</SectionLabel>
          </div>
          <div className="divide-y divide-line-soft">
            {decided.map((approval) => (
              <Link key={approval.id} href={`/approvals/${approval.id}`} className="row-hover flex items-center gap-3 px-5 py-3">
                <StatusBadge status={approval.status} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] text-paper">{approval.title}</div>
                  <div className="font-mono text-[10px] text-faint">
                    {approval.decidedBy ? `by ${approval.decidedBy}` : '—'} · {dateTime(approval.decidedAt)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="num text-[11px] text-muted">{approval.poCount} POs</div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                    {num(approval.emailCount)} emails
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          {
            icon: 'shield' as const,
            title: 'Atomic decisions',
            body: 'The approval is claimed before execution, so a double click cannot send twice.',
          },
          {
            icon: 'mail' as const,
            title: 'Gmail + Calendar',
            body: 'Emails go through Gmail (or the demo outbox) and follow-ups become calendar events.',
          },
          {
            icon: 'box' as const,
            title: 'Stock stays honest',
            body: 'Approved units are added to on-order so the next sweep does not double-order.',
          },
        ].map((item) => (
          <Card key={item.title} className="p-4">
            <div className="flex items-center gap-2 text-[12px] font-medium text-paper">
              <Icon name={item.icon} className="h-3.5 w-3.5 text-signal" />
              {item.title}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-muted">{item.body}</p>
          </Card>
        ))}
      </div>
    </div>
  );
}
