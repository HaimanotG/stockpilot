import Link from 'next/link';
import { apiGet } from '@/lib/api-server';
import { dateTime, money, num, pct, riskTone, statusLabel, timeShort } from '@/lib/format';
import type { DashboardData } from '@/lib/types';
import { AreaChart, RiskSplit } from '@/components/charts';
import { AbcBadge, Card, CoverMeter, RiskBadge, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';
import { RunAgentButton } from '@/components/run-agent-button';
import { RoiCard } from '@/components/roi-card';
import { BudgetPlanner } from '@/components/budget-planner';

export const dynamic = 'force-dynamic';

const LEVEL_TONE: Record<string, string> = {
  success: 'text-ok',
  info: 'text-info',
  warn: 'text-high',
  error: 'text-critical',
};

export default async function DashboardPage() {
  const data = await apiGet<DashboardData>('/dashboard');
  const { summary, risk, trend, fastMovers, categories, activity, purchaseOrders, lastRun } = data;

  const headline =
    summary.criticalCount > 0
      ? `${summary.criticalCount} SKUs will run dry before a new order can land.`
      : summary.atRiskCount > 0
        ? `${summary.atRiskCount} SKUs need watching before the next delivery.`
        : 'Every SKU is above its reorder point.';

  const trendRevenue = trend.reduce((total, point) => total + point.revenue, 0);
  const last7 = trend.slice(-7).reduce((total, point) => total + point.units, 0);
  const prev7 = trend.slice(-14, -7).reduce((total, point) => total + point.units, 0);
  const weekDelta = prev7 > 0 ? (last7 - prev7) / prev7 : 0;

  return (
    <div className="space-y-5">
      {/* Signal banner */}
      <div className="grid gap-4 xl:grid-cols-[2.1fr_1fr]">
        <Card className="relative min-w-0 overflow-hidden p-6 sm:p-9">
          <div
            className="pointer-events-none absolute -right-24 -top-28 h-72 w-72 rounded-full opacity-40 blur-3xl"
            style={{ background: 'radial-gradient(circle, rgba(216,255,79,0.18), transparent 65%)' }}
          />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <div className="mb-4 flex items-center gap-2">
                <span className="agent-dot h-1.5 w-1.5 rounded-full bg-signal text-signal" />
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-signal">
                  Agent brief · {data.today}
                </span>
              </div>
              <h2 className="line-clamp-2 min-h-[2.16em] text-[34px] leading-[1.08] font-medium tracking-[-0.03em] text-paper sm:text-[42px]">
                {headline}
              </h2>
              <p className="mt-4 line-clamp-2 min-h-[3.25em] max-w-xl text-[14px] leading-relaxed text-muted">
                {lastRun?.summary ??
                  `Inventory covers ${summary.coverageDays.toFixed(0)} days of demand. ${money(
                    summary.capitalRequired,
                  )} of replenishment is ready to review.`}
              </p>
            </div>
            <RunAgentButton />
          </div>

          <div className="relative mt-8 border-t border-line-soft pt-6">
            <div className="mb-3 flex items-center justify-between">
              <SectionLabel>Risk distribution</SectionLabel>
              <span className="num text-[11px] text-muted">{summary.skuCount} SKUs</span>
            </div>
            <RiskSplit
              critical={summary.criticalCount}
              high={summary.highCount}
              medium={summary.mediumCount}
              low={summary.lowCount}
            />
          </div>
        </Card>

        <Card className="flex min-w-0 flex-col self-start overflow-hidden p-5">
          <div className="flex shrink-0 items-center justify-between">
            <SectionLabel>Agent status</SectionLabel>
            <span className="inline-flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-ok">
              <span className="h-1.5 w-1.5 rounded-full bg-ok" /> active
            </span>
          </div>

          <div className="mt-5 min-w-0 space-y-4">
            <div className="flex h-5 min-w-0 items-center justify-between gap-3">
              <span className="truncate text-xs text-muted">Next scheduled sweep</span>
              <span className="num shrink-0 whitespace-nowrap text-xs text-paper">07:00 daily</span>
            </div>
            <div className="flex h-5 min-w-0 items-center justify-between gap-3">
              <span className="truncate text-xs text-muted">Last run</span>
              <span className="num shrink-0 whitespace-nowrap text-xs text-paper">
                {lastRun ? timeShort(lastRun.startedAt) : '—'}
              </span>
            </div>
            <div className="flex h-5 min-w-0 items-center justify-between gap-3">
              <span className="truncate text-xs text-muted">Pending approvals</span>
              <Link
                href="/approvals"
                className="num shrink-0 whitespace-nowrap text-xs text-signal hover:underline"
              >
                {data.approvals.pending} to review
              </Link>
            </div>
            <div className="flex h-5 min-w-0 items-center justify-between gap-3">
              <span className="truncate text-xs text-muted">Open purchase orders</span>
              <Link
                href="/purchase-orders?open=true"
                className="num shrink-0 whitespace-nowrap text-xs text-paper hover:underline"
              >
                {purchaseOrders.open} · {money(purchaseOrders.openValue, true)}
              </Link>
            </div>
            <div className="flex h-5 min-w-0 items-center justify-between gap-3">
              <span
                className={`inline-flex items-center gap-1.5 text-xs ${
                  purchaseOrders.delayed > 0 ? 'text-high' : 'text-muted'
                }`}
              >
                <Icon name="truck" className="h-3.5 w-3.5" /> Late deliveries
              </span>
              <span
                className={`num shrink-0 whitespace-nowrap text-xs ${
                  purchaseOrders.delayed > 0 ? 'text-high' : 'text-paper'
                }`}
              >
                {purchaseOrders.delayed}
              </span>
            </div>
          </div>

          <div className="mt-5 min-w-0 border-t border-line-soft pt-4">
            {lastRun ? (
              <Link
                href={`/agent/runs/${lastRun.id}`}
                className="group flex h-5 w-full min-w-0 items-center justify-between gap-3 text-xs text-muted transition-colors hover:text-paper"
              >
                <span className="min-w-0 flex-1 truncate">
                  <span className="text-faint">Last: </span>
                  {lastRun.headline ?? statusLabel(lastRun.type)}
                </span>
                <Icon name="arrowUpRight" className="h-3.5 w-3.5 shrink-0 text-faint group-hover:text-signal" />
              </Link>
            ) : (
              <span className="flex h-5 items-center text-xs text-faint">No agent runs yet.</span>
            )}
          </div>
        </Card>
      </div>

      {/* Stat strip */}
      <Card className="grid grid-cols-2 divide-line-soft sm:grid-cols-4 sm:divide-x">
        <div className="border-b border-line-soft p-5 sm:border-b-0">
          <SectionLabel>Inventory value</SectionLabel>
          <div className="num mt-2 text-[26px] font-medium tracking-[-0.03em] text-paper">
            {money(summary.inventoryValue, true)}
          </div>
          <div className="mt-1 text-[11px] text-muted">{num(summary.skuCount)} active SKUs</div>
        </div>
        <div className="border-b border-line-soft p-5 sm:border-b-0">
          <SectionLabel>Coverage</SectionLabel>
          <div className="num mt-2 text-[26px] font-medium tracking-[-0.03em] text-paper">
            {summary.coverageDays.toFixed(0)}
            <span className="ml-1 text-sm text-muted">days</span>
          </div>
          <div className="mt-1 text-[11px] text-muted">
            {weekDelta >= 0 ? 'Demand up ' : 'Demand down '}
            <span className={weekDelta >= 0 ? 'text-signal' : 'text-high'}>{pct(Math.abs(weekDelta))}</span> wk/wk
          </div>
        </div>
        <div className="border-b border-line-soft p-5 sm:border-b-0">
          <SectionLabel>Replenishment ready</SectionLabel>
          <div className="num mt-2 text-[26px] font-medium tracking-[-0.03em] text-signal">
            {money(summary.capitalRequired, true)}
          </div>
          <div className="mt-1 text-[11px] text-muted">{num(summary.unitsToOrder)} units across suppliers</div>
        </div>
        <div className="p-5">
          <SectionLabel>Revenue at risk</SectionLabel>
          <div className="num mt-2 text-[26px] font-medium tracking-[-0.03em] text-paper">
            {money(summary.projectedRevenueAtRisk, true)}
          </div>
          <div className="mt-1 text-[11px] text-muted">
            {summary.stockoutNow} out of stock · {summary.atRiskCount} at risk
          </div>
        </div>
      </Card>

      <RoiCard roi={data.roi} />

      <BudgetPlanner capitalRequired={summary.capitalRequired} />

      {/* Trend + categories */}
      <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
        <Card className="p-5 sm:p-6">
          <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
            <div>
              <SectionLabel>Demand · trailing 30 days</SectionLabel>
              <div className="mt-2 flex items-baseline gap-3">
                <span className="num text-2xl font-medium tracking-[-0.03em] text-paper">
                  {money(trendRevenue, true)}
                </span>
                <span className="text-[11px] text-muted">revenue · {num(last7)} units this week</span>
              </div>
            </div>
            <div className="flex items-center gap-4 text-[10px] text-faint">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-4 rounded-full bg-signal" /> units
              </span>
            </div>
          </div>
          <AreaChart
            data={trend.map((point) => ({ date: point.date, value: point.units }))}
            id="dashboard-demand"
            height={230}
            valueFormat={(value) => `${num(value)} u`}
          />
        </Card>

        <Card className="flex flex-col p-5 sm:p-6">
          <div className="flex items-center justify-between">
            <SectionLabel>Category concentration</SectionLabel>
            <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">by value</span>
          </div>
          <div className="mt-5 flex-1 space-y-3.5">
            {categories.slice(0, 6).map((category) => {
              const max = Math.max(...categories.map((c) => c.inventoryValue), 1);
              return (
                <div key={category.category}>
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="text-paper">{category.category}</span>
                    <span className="num text-muted">
                      {money(category.inventoryValue, true)}
                      {category.atRisk > 0 && (
                        <span className="ml-2 text-high">{category.atRisk} risk</span>
                      )}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.04]">
                    <div
                      className="h-full rounded-full bg-signal/70"
                      style={{ width: `${(category.inventoryValue / max) * 100}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <Link
            href="/inventory"
            className="mt-5 flex items-center justify-between border-t border-line-soft pt-4 text-xs text-muted transition-colors hover:text-paper"
          >
            Open the catalogue <Icon name="arrowRight" className="h-3.5 w-3.5" />
          </Link>
        </Card>
      </div>

      {/* Critical queue + activity */}
      <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
            <div>
              <SectionLabel>Needs attention</SectionLabel>
              <div className="mt-1 text-sm font-medium text-paper">Highest urgency first</div>
            </div>
            <Link href="/inventory?risk=CRITICAL,HIGH" className="text-xs text-muted transition-colors hover:text-paper">
              View all
            </Link>
          </div>
          <div className="divide-y divide-line-soft">
            {risk.map((item) => (
              <Link
                key={item.productId}
                href={`/inventory/${item.productId}`}
                className="row-hover flex items-center gap-4 px-5 py-3.5"
              >
                <div className="w-16 shrink-0">
                  <RiskBadge risk={item.risk} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-medium text-paper">{item.name}</span>
                    <AbcBadge value={item.abcClass} />
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-faint">
                    <span>{item.sku}</span>
                    <span>·</span>
                    <span>{item.supplierName}</span>
                  </div>
                </div>
                <div className="hidden w-28 shrink-0 sm:block">
                  <CoverMeter days={item.daysOfCover} leadTime={item.leadTimeDays} width={64} />
                </div>
                <div className="w-20 shrink-0 text-right">
                  <div className="num text-[13px] text-paper">{num(item.suggestedQty)}</div>
                  <div className="text-[10px] text-faint">to order</div>
                </div>
                <div className="hidden w-16 shrink-0 text-right md:block">
                  <div className={`num text-[13px] ${riskTone(item.risk).text}`}>{money(item.orderValue, true)}</div>
                  <div className="text-[10px] text-faint">value</div>
                </div>
              </Link>
            ))}
            {risk.length === 0 && (
              <div className="px-5 py-10 text-center text-xs text-muted">Nothing at risk. The shelves are healthy.</div>
            )}
          </div>
        </Card>

        <Card className="flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
            <div>
              <SectionLabel>Agent activity</SectionLabel>
              <div className="mt-1 text-sm font-medium text-paper">What it did, and when</div>
            </div>
            <Link href="/agent" className="text-xs text-muted transition-colors hover:text-paper">
              Console
            </Link>
          </div>
          <ol className="flex-1 divide-y divide-line-soft">
            {activity.slice(0, 6).map((event) => (
              <li key={event.id} className="px-5 py-3">
                <div className="flex items-center gap-2">
                  <span className={`h-1.5 w-1.5 rounded-full ${LEVEL_TONE[event.level] ?? 'bg-faint'} bg-current`} />
                  <span className="flex-1 truncate text-[12px] text-paper">{event.title}</span>
                  <span className="num text-[10px] text-faint">{timeShort(event.createdAt)}</span>
                </div>
                {event.detail && (
                  <p className="mt-1 line-clamp-2 pl-3.5 text-[11px] leading-relaxed text-muted">{event.detail}</p>
                )}
              </li>
            ))}
            {activity.length === 0 && (
              <li className="px-5 py-10 text-center text-xs text-muted">The agent has not run yet.</li>
            )}
          </ol>
          <div className="border-t border-line-soft p-4">
            <RunAgentButton mode="followups" label="Chase late suppliers" variant="ghost" className="w-full [&>button]:w-full" />
          </div>
        </Card>
      </div>

      {/* Fast movers */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft px-5 py-4">
          <div>
            <SectionLabel>Fast movers</SectionLabel>
            <div className="mt-1 text-sm font-medium text-paper">Top revenue drivers, last 7 days</div>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
            {summary.fastMoverCount} A-class SKUs
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-left">
            <thead>
              <tr className="border-b border-line-soft">
                {['Product', 'Class', 'Sold 7d', 'Revenue 7d', 'Trend', 'Cover', 'Risk'].map((head) => (
                  <th key={head} className="label px-5 py-2.5 font-normal first:pl-5 last:pr-5 last:text-right">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {fastMovers.map((item) => (
                <tr key={item.productId} className="row-hover">
                  <td className="px-5 py-3">
                    <Link href={`/inventory/${item.productId}`} className="group block">
                      <div className="text-[13px] font-medium text-paper group-hover:text-signal">{item.name}</div>
                      <div className="font-mono text-[10px] text-faint">
                        {item.sku} · {item.category}
                      </div>
                    </Link>
                  </td>
                  <td className="px-5 py-3">
                    <AbcBadge value={item.abcClass} />
                  </td>
                  <td className="num px-5 py-3 text-[13px] text-paper">{num(item.units7)}</td>
                  <td className="num px-5 py-3 text-[13px] text-paper">{money(item.revenue7, true)}</td>
                  <td className="px-5 py-3">
                    <span className={`num text-[12px] ${item.trendPct >= 0 ? 'text-signal' : 'text-high'}`}>
                      {pct(item.trendPct)}
                    </span>
                  </td>
                  <td className="px-5 py-3">
                    <CoverMeter days={item.daysOfCover} leadTime={item.leadTimeDays} width={56} />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <RiskBadge risk={item.risk} showDot={false} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[10px] text-faint">
        <span>
          Snapshot generated {dateTime(data.generatedAt)} · policy: safety {data.policy.safetyStockDays}d · review{' '}
          {data.policy.reviewPeriodDays}d · horizon {data.policy.riskHorizonDays}d
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Icon name="shield" className="h-3 w-3" /> numbers computed deterministically, never by the model
        </span>
      </div>
    </div>
  );
}
