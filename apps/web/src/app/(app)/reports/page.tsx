import Link from 'next/link';
import { apiGet } from '@/lib/api-server';
import { dateLong, money, num, timeShort } from '@/lib/format';
import type { PortfolioSummary, ReportListItem, ReportsResponse } from '@/lib/types';
import { Card, SectionLabel } from '@/components/ui';
import { Icon } from '@/components/icons';
import { Markdown } from '@/components/markdown';

export const dynamic = 'force-dynamic';

interface ReportDetail extends ReportListItem {
  markdown: string;
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const data = await apiGet<ReportsResponse>('/reports?limit=30');
  const selectedId = typeof params.id === 'string' ? params.id : data.items[0]?.id;

  const report = selectedId
    ? await apiGet<ReportDetail>(`/reports/${selectedId}`).catch(() => null)
    : null;

  const metrics = (report?.metrics ?? null) as PortfolioSummary | null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Briefings</SectionLabel>
          <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">Daily reports</h2>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            Written after every analysis from the engine&apos;s facts, then stored so you can compare days.
          </p>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint">{data.total} reports archived</span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
        <Card className="h-fit overflow-hidden">
          <div className="border-b border-line-soft px-4 py-3">
            <SectionLabel>Archive</SectionLabel>
          </div>
          <div className="max-h-[640px] divide-y divide-line-soft overflow-y-auto">
            {data.items.map((item) => {
              const active = item.id === selectedId;
              return (
                <Link
                  key={item.id}
                  href={`/reports?id=${item.id}`}
                  className={`block px-4 py-3 transition-colors ${
                    active ? 'bg-white/[0.045]' : 'hover:bg-white/[0.02]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="num text-[11px] text-paper">{dateLong(item.date)}</span>
                    {active && <span className="h-1.5 w-1.5 rounded-full bg-signal" />}
                  </div>
                  <div className={`mt-0.5 truncate text-[11px] ${active ? 'text-paper' : 'text-muted'}`}>
                    {item.title}
                  </div>
                  <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                    {item.type.toLowerCase()} · {timeShort(item.createdAt)}
                  </div>
                </Link>
              );
            })}
            {data.items.length === 0 && (
              <div className="px-4 py-10 text-center text-xs text-muted">No reports yet.</div>
            )}
          </div>
        </Card>

        {report ? (
          <div className="space-y-4">
            <Card className="p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft pb-4">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-signal">
                    {report.type.toLowerCase()} briefing · {dateLong(report.date)}
                  </div>
                  <h3 className="mt-1.5 text-[22px] font-medium tracking-[-0.025em] text-paper">{report.title}</h3>
                </div>
                <div className="flex items-center gap-2 rounded-full border border-line-soft bg-white/[0.02] px-2.5 py-1">
                  <Icon name="reports" className="h-3 w-3 text-faint" />
                  <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-muted">
                    {report.runId ? 'agent generated' : 'seeded'}
                  </span>
                </div>
              </div>

              {metrics && (
                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <MiniStat label="Inventory value" value={money(metrics.inventoryValue, true)} />
                  <MiniStat label="Critical" value={num(metrics.criticalCount)} tone="text-critical" />
                  <MiniStat label="Capital required" value={money(metrics.capitalRequired, true)} tone="text-signal" />
                  <MiniStat label="Revenue at risk" value={money(metrics.projectedRevenueAtRisk, true)} />
                </div>
              )}

              <div className="mt-5">
                <Markdown content={report.markdown} />
              </div>
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-faint">
              <span>
                Generated {timeShort(report.createdAt)} · deterministic metrics, narrated by{' '}
                {report.runId ? 'the agent' : 'the template fallback'}
              </span>
              {report.runId && (
                <Link href={`/agent/runs/${report.runId}`} className="text-signal hover:underline">
                  Open the run that produced it
                </Link>
              )}
            </div>
          </div>
        ) : (
          <Card className="flex items-center justify-center px-6 py-20 text-sm text-muted">
            Select a report from the archive.
          </Card>
        )}
      </div>
    </div>
  );
}

function MiniStat({ label, value, tone = 'text-paper' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-lg border border-line-soft bg-white/[0.015] px-3 py-2.5">
      <div className="label">{label}</div>
      <div className={`num mt-1 text-[14px] ${tone}`}>{value}</div>
    </div>
  );
}
