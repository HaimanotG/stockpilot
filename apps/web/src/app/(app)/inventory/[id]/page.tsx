import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet } from '@/lib/api-server';
import { dateLong, dateShort, money, num, pct, riskTone } from '@/lib/format';
import type { InventoryDetail } from '@/lib/types';
import { DemandForecastChart, ScoreRing } from '@/components/charts';
import { AbcBadge, Card, RiskBadge, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';
import { ReorderButton } from './reorder-button';

export const dynamic = 'force-dynamic';

export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await apiGet<InventoryDetail>(`/inventory/${id}`).catch(() => notFound());

  const { analysis: a, series, forecast, purchaseOrders } = data;
  const tone = riskTone(a.risk);

  return (
    <div className="space-y-4">
      <Link href="/inventory" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-paper">
        <Icon name="chevronRight" className="h-3.5 w-3.5 rotate-180" /> Back to inventory
      </Link>

      <div className="grid gap-4 xl:grid-cols-[1.7fr_1fr]">
        <Card className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <AbcBadge value={a.abcClass} />
                <RiskBadge risk={a.risk} />
                <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint">{a.category}</span>
              </div>
              <h2 className="mt-3 text-[26px] leading-tight font-medium tracking-[-0.03em] text-paper">{a.name}</h2>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-faint">
                <span>{a.sku}</span>
                <span>·</span>
                <span>{a.supplier.name}</span>
                <span>·</span>
                <span>lead time {a.leadTimeDays}d</span>
              </div>
            </div>
            <ReorderButton sku={a.sku} suggestedQty={a.suggestedQty} />
          </div>

          <div className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line-soft bg-line-soft sm:grid-cols-4">
            {[
              { label: 'On hand', value: `${num(a.currentStock)} ${a.unit}`, sub: `worth ${money(a.currentStock * a.unitCost, true)}` },
              { label: 'On order', value: `${num(a.onOrder)} ${a.unit}`, sub: 'incoming from supplier' },
              { label: 'Days of cover', value: a.daysOfCover >= 999 ? '∞' : `${a.daysOfCover.toFixed(1)}d`, sub: `vs ${a.leadTimeDays}d lead time` },
              { label: 'Sells per day', value: a.velocity.toFixed(1), sub: `${pct(a.trendPct)} week over week` },
            ].map((stat) => (
              <div key={stat.label} className="bg-panel px-4 py-3.5">
                <div className="label">{stat.label}</div>
                <div className="num mt-1.5 text-lg font-medium tracking-[-0.02em] text-paper">{stat.value}</div>
                <div className="mt-0.5 text-[10px] text-faint">{stat.sub}</div>
              </div>
            ))}
          </div>

          <div className="mt-6">
            <div className="mb-3 flex items-center justify-between">
              <SectionLabel>Demand history & 14-day forecast</SectionLabel>
              <div className="flex items-center gap-4 text-[10px] text-faint">
                <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-4 rounded-full bg-signal" /> actual</span>
                <span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-4 rounded-full bg-info/70" /> forecast</span>
              </div>
            </div>
            <DemandForecastChart history={series} forecast={forecast} height={220} />
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <SectionLabel>Urgency</SectionLabel>
              <span className={`font-mono text-[10px] uppercase tracking-[0.12em] ${tone.text}`}>
                {a.confidence} confidence
              </span>
            </div>
            <div className="mt-4 flex items-center gap-4">
              <ScoreRing value={a.urgencyScore} size={72} />
              <div className="text-xs leading-relaxed text-muted">
                <div className="text-paper">{riskLabel(a.risk)} risk</div>
                <div className="mt-1">
                  Projected stockout{' '}
                  <span className="text-paper">
                    {a.projectedStockoutDate ? dateLong(a.projectedStockoutDate) : 'not within horizon'}
                  </span>
                </div>
                <div className="mt-1">
                  Revenue at risk <span className="text-paper">{money(a.revenueAtRisk)}</span> ({pct(a.revenueShare, 1)} of sales)
                </div>
              </div>
            </div>
          </Card>

          <Card className="p-5">
            <SectionLabel>Reorder math</SectionLabel>
            <div className="mt-4 space-y-2.5">
              <Row label="Reorder point" value={`${num(a.reorderPoint)} ${a.unit}`} />
              <Row label="Target stock" value={`${num(a.targetStock)} ${a.unit}`} />
              <Row label="Stock position" value={`${num(a.stockPosition)} ${a.unit}`} />
              <div className="hairline my-2" />
              <Row
                label="Suggested order"
                value={`${num(a.suggestedQty)} ${a.unit}`}
                valueClass={a.suggestedQty > 0 ? 'text-signal' : 'text-muted'}
              />
              <Row label="Order value" value={money(a.orderValue)} />
            </div>
          </Card>

          <Card className="p-5">
            <SectionLabel>Why the engine flagged it</SectionLabel>
            <ul className="mt-3 space-y-2">
              {a.reasons.map((reason, index) => (
                <li key={index} className="flex gap-2 text-[11px] leading-relaxed text-muted">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-signal" />
                  {reason}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.7fr_1fr]">
        <Card className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
            <SectionLabel>Recent purchase orders</SectionLabel>
            <Link href="/purchase-orders" className="text-xs text-muted hover:text-paper">
              All orders
            </Link>
          </div>
          <div className="divide-y divide-line-soft">
            {purchaseOrders.map((po) => (
              <Link key={po.id} href={`/purchase-orders/${po.id}`} className="row-hover flex items-center gap-3 px-5 py-3">
                <Icon name="orders" className="h-3.5 w-3.5 text-faint" />
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[12px] text-paper">{po.poNumber}</div>
                  <div className="text-[10px] text-faint">
                    {po.supplierName} · {num(po.quantity)} {a.unit} · expected {dateShort(po.expectedDelivery)}
                  </div>
                </div>
                <span className="num text-[12px] text-muted">{money(po.totalValue, true)}</span>
                <StatusBadge status={po.status} />
              </Link>
            ))}
            {purchaseOrders.length === 0 && (
              <div className="px-5 py-8 text-center text-xs text-muted">No purchase orders reference this SKU yet.</div>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <SectionLabel>Supplier</SectionLabel>
          <div className="mt-3 text-sm font-medium text-paper">{a.supplier.name}</div>
          <div className="mt-1 font-mono text-[11px] text-faint">{a.supplier.email}</div>
          <div className="mt-4 space-y-2.5">
            <Row label="Lead time" value={`${a.supplier.leadTimeDays} days`} />
            <Row label="Reliability" value={`${Math.round(a.supplier.reliabilityScore * 100)}%`} />
            <Row label="Minimum order" value={money(a.supplier.minOrderValue)} />
            <Row label="Unit cost" value={money(a.unitCost)} />
            <Row label="Unit price" value={money(a.unitPrice)} />
            <Row label="Margin" value={pct((a.unitPrice - a.unitCost) / Math.max(a.unitPrice, 0.01), 0)} />
          </div>
          <Link
            href="/suppliers"
            className="mt-4 inline-flex items-center gap-1.5 text-xs text-signal hover:underline"
          >
            Supplier directory <Icon name="arrowUpRight" className="h-3 w-3" />
          </Link>
        </Card>
      </div>

      <p className="px-1 text-[10px] text-faint">
        Forecast method: SES with weekday seasonality over 90 days of sales · generated {dateLong(data.today)} ·
        deterministic engine v1
      </p>
    </div>
  );
}

function Row({ label, value, valueClass = 'text-paper' }: { label: string; value: string; valueClass?: string }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-[11px] text-muted">{label}</span>
      <span className={`num text-[12px] ${valueClass}`}>{value}</span>
    </div>
  );
}

function riskLabel(risk: string): string {
  return risk.charAt(0) + risk.slice(1).toLowerCase();
}
