import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet } from '@/lib/api-server';
import { dateTime, duration, money, num, statusLabel, timeShort } from '@/lib/format';
import type { AgentRunDetail } from '@/lib/types';
import { Card, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';
import { LiveTrace } from '@/components/live-trace';
import { Markdown } from '@/components/markdown';

export const dynamic = 'force-dynamic';

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const run = await apiGet<AgentRunDetail>(`/agent/runs/${id}`).catch(() => notFound());
  const stats = (run.stats ?? {}) as Record<string, number | string | undefined>;

  const statCards = [
    { key: 'skuCount', label: 'SKUs analysed', format: (v: number) => num(v) },
    { key: 'critical', label: 'Critical', format: (v: number) => num(v), tone: 'text-critical' },
    { key: 'high', label: 'High', format: (v: number) => num(v), tone: 'text-high' },
    { key: 'plans', label: 'Supplier orders', format: (v: number) => num(v) },
    { key: 'units', label: 'Units drafted', format: (v: number) => num(v) },
    { key: 'capitalRequired', label: 'Capital required', format: (v: number) => money(v, true), tone: 'text-signal' },
  ].filter((stat) => typeof stats[stat.key] === 'number');

  return (
    <div className="space-y-4">
      <Link href="/agent" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-paper">
        <Icon name="chevronRight" className="h-3.5 w-3.5 rotate-180" /> Back to the console
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-signal">
              {statusLabel(run.type)} · {run.trigger.toLowerCase()}
            </span>
            <StatusBadge status={run.status} />
            <span className="num text-[10px] text-faint">
              {dateTime(run.startedAt)} · {duration(run.startedAt, run.finishedAt)}
            </span>
          </div>
          <h2 className="mt-2 text-[26px] leading-tight font-medium tracking-[-0.03em] text-paper">
            {run.headline ?? 'Agent run'}
          </h2>
          {run.summary && <p className="mt-2 text-[13px] leading-relaxed text-muted">{run.summary}</p>}
        </div>
        {run.approvals.some((approval) => approval.status === 'PENDING') && (
          <Link href={`/approvals/${run.approvals.find((approval) => approval.status === 'PENDING')!.id}`} className="btn btn-primary h-9 text-xs">
            <Icon name="shield" className="h-3.5 w-3.5" />
            Review approval
          </Link>
        )}
      </div>

      {statCards.length > 0 && (
        <Card className="grid grid-cols-2 gap-px overflow-hidden bg-line-soft sm:grid-cols-3 lg:grid-cols-6">
          {statCards.map((stat) => (
            <div key={stat.key} className="bg-panel px-4 py-3.5">
              <div className="label">{stat.label}</div>
              <div className={`num mt-1.5 text-lg font-medium tracking-[-0.02em] ${stat.tone ?? 'text-paper'}`}>
                {stat.format(stats[stat.key] as number)}
              </div>
            </div>
          ))}
        </Card>
      )}

      <div className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
            <div>
              <SectionLabel>Execution trace</SectionLabel>
              <div className="mt-1 text-sm font-medium text-paper">{run.events.length} events</div>
            </div>
            <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">seq · phase · outcome</span>
          </div>
          <LiveTrace runId={run.id} status={run.status} initialEvents={run.events} />
        </Card>

        <div className="space-y-4">
          {run.report && (
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
                <SectionLabel>Generated briefing</SectionLabel>
                <Link href="/reports" className="text-[11px] text-signal hover:underline">
                  All reports
                </Link>
              </div>
              <div className="max-h-[520px] overflow-y-auto px-5 py-4">
                <div className="mb-2 text-[13px] font-medium text-paper">{run.report.title}</div>
                <Markdown content={run.report.markdown} />
              </div>
            </Card>
          )}

          {run.purchaseOrders.length > 0 && (
            <Card className="overflow-hidden">
              <div className="border-b border-line-soft px-5 py-4">
                <SectionLabel>Purchase orders</SectionLabel>
              </div>
              <div className="divide-y divide-line-soft">
                {run.purchaseOrders.map((po) => (
                  <Link key={po.id} href={`/purchase-orders/${po.id}`} className="row-hover flex items-center gap-3 px-5 py-2.5">
                    <span className="font-mono text-[11px] text-paper">{po.poNumber}</span>
                    <span className="flex-1 truncate text-[10px] text-faint">{po.supplier.name}</span>
                    <span className="num text-[11px] text-muted">{money(po.totalValue, true)}</span>
                    <StatusBadge status={po.status} />
                  </Link>
                ))}
              </div>
            </Card>
          )}

          {run.approvals.length > 0 && (
            <Card className="overflow-hidden">
              <div className="border-b border-line-soft px-5 py-4">
                <SectionLabel>Approvals</SectionLabel>
              </div>
              <div className="divide-y divide-line-soft">
                {run.approvals.map((approval) => (
                  <Link key={approval.id} href={`/approvals/${approval.id}`} className="row-hover block px-5 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[11px] text-paper">{approval.title}</span>
                      <StatusBadge status={approval.status} />
                    </div>
                    <div className="mt-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                      {approval.type.toLowerCase().replace('_', ' ')} · {timeShort(approval.createdAt)}
                    </div>
                  </Link>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>

      {run.error && (
        <Card className="border-critical/25 bg-critical/[0.04] p-4">
          <div className="flex items-center gap-2 text-xs font-medium text-critical">
            <Icon name="alert" className="h-4 w-4" /> Run error
          </div>
          <pre className="mt-2 whitespace-pre-wrap text-[11px] text-critical/80">{run.error}</pre>
        </Card>
      )}
    </div>
  );
}
