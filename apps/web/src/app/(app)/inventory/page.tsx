import Link from 'next/link';
import { Suspense } from 'react';
import { apiGet } from '@/lib/api-server';
import { dateShort, money, num, pct, riskTone } from '@/lib/format';
import type { InventoryResponse } from '@/lib/types';
import { AbcBadge, Card, CoverMeter, RiskBadge, SectionLabel } from '@/components/ui';
import { Icon } from '@/components/icons';
import { InventoryFilters } from './inventory-filters';

export const dynamic = 'force-dynamic';

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') query.set(key, value);
  }
  if (!query.has('pageSize')) query.set('pageSize', '25');

  const data = await apiGet<InventoryResponse>(`/inventory?${query.toString()}`);
  const page = data.page;
  const totalPages = Math.max(1, Math.ceil(data.total / data.pageSize));

  function pageHref(target: number) {
    const next = new URLSearchParams(query.toString());
    next.set('page', String(target));
    return `/inventory?${next.toString()}`;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Catalogue</SectionLabel>
          <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">
            Every SKU, scored for urgency
          </h2>
          <p className="mt-1 text-xs text-muted">
            Reorder points use lead time, safety stock and a {data.summary.skuCount}-SKU portfolio view.
          </p>
        </div>
        <div className="flex items-center gap-4 text-right">
          <div>
            <div className="label">Capital required</div>
            <div className="num mt-1 text-sm text-signal">{money(data.summary.capitalRequired, true)}</div>
          </div>
          <div>
            <div className="label">Critical</div>
            <div className="num mt-1 text-sm text-critical">{data.summary.criticalCount}</div>
          </div>
          <div>
            <div className="label">At risk</div>
            <div className="num mt-1 text-sm text-high">{data.summary.atRiskCount}</div>
          </div>
        </div>
      </div>

      <Suspense fallback={<div className="h-12 rounded-lg border border-line-soft" />}>
        <InventoryFilters categories={data.categories} total={data.total} />
      </Suspense>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left">
            <thead>
              <tr className="border-b border-line-soft">
                <th className="label px-5 py-3 font-normal">Product</th>
                <th className="label px-3 py-3 font-normal">Risk</th>
                <th className="label px-3 py-3 font-normal text-right">On hand</th>
                <th className="label px-3 py-3 font-normal text-right">On order</th>
                <th className="label px-3 py-3 font-normal text-right">Sells / day</th>
                <th className="label px-3 py-3 font-normal">Cover vs lead time</th>
                <th className="label px-3 py-3 font-normal text-right">Trend</th>
                <th className="label px-3 py-3 font-normal text-right">Reorder</th>
                <th className="label px-5 py-3 font-normal text-right">Stockout</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {data.items.map((item) => (
                <tr key={item.productId} className="row-hover group">
                  <td className="px-5 py-3">
                    <Link href={`/inventory/${item.productId}`} className="flex items-center gap-2.5">
                      <AbcBadge value={item.abcClass} />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-paper group-hover:text-signal">
                          {item.name}
                        </div>
                        <div className="font-mono text-[10px] text-faint">
                          {item.sku} · {item.category} · {item.supplierName}
                        </div>
                      </div>
                    </Link>
                  </td>
                  <td className="px-3 py-3">
                    <RiskBadge risk={item.risk} />
                  </td>
                  <td className="num px-3 py-3 text-right text-[12px] text-paper">
                    {num(item.currentStock)}
                    <span className="ml-1 text-[10px] text-faint">{item.unit}</span>
                  </td>
                  <td className="num px-3 py-3 text-right text-[12px] text-muted">{num(item.onOrder)}</td>
                  <td className="num px-3 py-3 text-right text-[12px] text-paper">{item.velocity.toFixed(1)}</td>
                  <td className="px-3 py-3">
                    <CoverMeter days={item.daysOfCover} leadTime={item.leadTimeDays} width={84} />
                  </td>
                  <td className="px-3 py-3 text-right">
                    <span className={`num text-[12px] ${item.trendPct >= 0 ? 'text-signal' : 'text-high'}`}>
                      {pct(item.trendPct)}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-right">
                    <div className={`num text-[12px] ${item.suggestedQty > 0 ? 'text-paper' : 'text-faint'}`}>
                      {item.suggestedQty > 0 ? num(item.suggestedQty) : '—'}
                    </div>
                    {item.suggestedQty > 0 && (
                      <div className="text-[10px] text-faint">{money(item.orderValue, true)}</div>
                    )}
                  </td>
                  <td className="num px-5 py-3 text-right text-[12px] text-muted">
                    {item.projectedStockoutDate ? dateShort(item.projectedStockoutDate) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {data.items.length === 0 && (
          <div className="px-6 py-16 text-center">
            <div className="text-sm text-paper">No SKUs match those filters.</div>
            <Link href="/inventory" className="mt-2 inline-block text-xs text-signal hover:underline">
              Clear filters
            </Link>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-5 py-3">
          <span className="text-[11px] text-faint">
            Page {page} of {totalPages} · {data.total.toLocaleString('en-US')} SKUs
          </span>
          <div className="flex items-center gap-1">
            <Link
              href={pageHref(Math.max(1, page - 1))}
              className={`btn btn-ghost h-8 px-2.5 text-xs ${page <= 1 ? 'pointer-events-none opacity-40' : ''}`}
              aria-disabled={page <= 1}
            >
              <Icon name="chevronRight" className="h-3.5 w-3.5 rotate-180" />
              Prev
            </Link>
            {Array.from({ length: Math.min(5, totalPages) }, (_, index) => {
              const start = Math.max(1, Math.min(page - 2, totalPages - 4));
              const target = start + index;
              if (target > totalPages) return null;
              return (
                <Link
                  key={target}
                  href={pageHref(target)}
                  className={`num flex h-8 w-8 items-center justify-center rounded-md text-xs ${
                    target === page ? 'bg-signal text-ink' : 'text-muted hover:bg-white/[0.04] hover:text-paper'
                  }`}
                >
                  {target}
                </Link>
              );
            })}
            <Link
              href={pageHref(Math.min(totalPages, page + 1))}
              className={`btn btn-ghost h-8 px-2.5 text-xs ${page >= totalPages ? 'pointer-events-none opacity-40' : ''}`}
              aria-disabled={page >= totalPages}
            >
              Next
              <Icon name="chevronRight" className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </Card>

      <div className="flex flex-wrap gap-x-6 gap-y-1 px-1 text-[10px] text-faint">
        <span className={`inline-flex items-center gap-1.5 ${riskTone('CRITICAL').text}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" /> critical = cover below supplier lead time
        </span>
        <span className={`inline-flex items-center gap-1.5 ${riskTone('HIGH').text}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" /> high = lead time + 3 days
        </span>
        <span className={`inline-flex items-center gap-1.5 ${riskTone('MEDIUM').text}`}>
          <span className="h-1.5 w-1.5 rounded-full bg-current" /> medium = lead time + 7 days
        </span>
      </div>
    </div>
  );
}
