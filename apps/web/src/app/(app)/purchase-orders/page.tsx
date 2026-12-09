import Link from 'next/link';
import { apiGet } from '@/lib/api-server';
import { dateShort, money, num } from '@/lib/format';
import type { PurchaseOrdersResponse } from '@/lib/types';
import { Card, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';

export const dynamic = 'force-dynamic';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'SENT', label: 'Sent' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'PARTIALLY_RECEIVED', label: 'Partial' },
  { value: 'RECEIVED', label: 'Received' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

export default async function PurchaseOrdersPage({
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

  const data = await apiGet<PurchaseOrdersResponse>(`/purchase-orders?${query.toString()}`);
  const activeStatus = typeof params.status === 'string' ? params.status : '';
  const openOnly = params.open === 'true';

  const openStat = data.stats
    .filter((stat) => ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED'].includes(stat.status))
    .reduce((acc, stat) => ({ count: acc.count + stat.count, value: acc.value + stat.value }), { count: 0, value: 0 });

  const delayed = data.items.filter((order) => order.isLate).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Procurement</SectionLabel>
          <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">Purchase orders</h2>
          <p className="mt-1 text-xs text-muted">
            Agent-drafted orders enter as drafts, then wait for your approval before anything is sent.
          </p>
        </div>
        <div className="flex items-center gap-5 text-right">
          <div>
            <div className="label">Open</div>
            <div className="num mt-1 text-sm text-paper">{openStat.count}</div>
          </div>
          <div>
            <div className="label">Open value</div>
            <div className="num mt-1 text-sm text-signal">{money(openStat.value, true)}</div>
          </div>
          <div>
            <div className="label">Late (page)</div>
            <div className={`num mt-1 text-sm ${delayed > 0 ? 'text-high' : 'text-muted'}`}>{delayed}</div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {FILTERS.map((filter) => {
          const active = activeStatus === filter.value && !openOnly;
          const href = filter.value ? `/purchase-orders?status=${filter.value}` : '/purchase-orders';
          return (
            <Link
              key={filter.label}
              href={href}
              className={`rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors ${
                active
                  ? 'border-signal/40 bg-signal/10 text-signal'
                  : 'border-line-soft bg-white/[0.015] text-muted hover:border-line hover:text-paper'
              }`}
            >
              {filter.label}
            </Link>
          );
        })}
        <Link
          href="/purchase-orders?open=true"
          className={`rounded-full border px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors ${
            openOnly
              ? 'border-signal/40 bg-signal/10 text-signal'
              : 'border-line-soft bg-white/[0.015] text-muted hover:border-line hover:text-paper'
          }`}
        >
          Open only
        </Link>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left">
            <thead>
              <tr className="border-b border-line-soft">
                <th className="label px-5 py-3 font-normal">PO number</th>
                <th className="label px-3 py-3 font-normal">Supplier</th>
                <th className="label px-3 py-3 font-normal">Status</th>
                <th className="label px-3 py-3 font-normal text-right">Lines</th>
                <th className="label px-3 py-3 font-normal text-right">Units</th>
                <th className="label px-3 py-3 font-normal text-right">Value</th>
                <th className="label px-3 py-3 font-normal">Expected</th>
                <th className="label px-5 py-3 font-normal text-right">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-soft">
              {data.items.map((order) => (
                <tr key={order.id} className="row-hover group">
                  <td className="px-5 py-3">
                    <Link href={`/purchase-orders/${order.id}`} className="flex items-center gap-2">
                      <Icon name="orders" className="h-3.5 w-3.5 text-faint" />
                      <span className="font-mono text-[12px] text-paper group-hover:text-signal">{order.poNumber}</span>
                    </Link>
                  </td>
                  <td className="px-3 py-3">
                    <div className="text-[12px] text-paper">{order.supplierName}</div>
                    <div className="font-mono text-[10px] text-faint">{order.supplierEmail}</div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <StatusBadge status={order.status} />
                      {order.isLate && (
                        <span className="rounded-full border border-high/30 bg-high/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-high">
                          late
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="num px-3 py-3 text-right text-[12px] text-muted">{order.lineCount}</td>
                  <td className="num px-3 py-3 text-right text-[12px] text-muted">{num(order.unitCount)}</td>
                  <td className="num px-3 py-3 text-right text-[12px] text-paper">{money(order.totalValue)}</td>
                  <td className="num px-3 py-3 text-[12px] text-muted">{dateShort(order.expectedDelivery)}</td>
                  <td className="num px-5 py-3 text-right text-[11px] text-faint">{dateShort(order.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {data.items.length === 0 && (
          <div className="px-6 py-16 text-center">
            <div className="text-sm text-paper">No purchase orders here.</div>
            <p className="mt-1 text-xs text-muted">Run the agent to draft replenishment for the SKUs at risk.</p>
            <Link href="/dashboard" className="mt-3 inline-block text-xs text-signal hover:underline">
              Go to overview
            </Link>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line-soft px-5 py-3 text-[11px] text-faint">
          <span>
            {data.total.toLocaleString('en-US')} orders · page {data.page}
          </span>
          <span className="font-mono uppercase tracking-[0.1em]">draft → approved → sent → received</span>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { icon: 'check' as const, title: 'Human approval gate', body: 'Emails only leave after you approve the batch. Rejection cancels the drafts.' },
          { icon: 'calendar' as const, title: 'Delivery follow-ups', body: 'A calendar reminder is created for each order the day after it is expected.' },
          { icon: 'mail' as const, title: 'Supplier comms', body: 'Gemini writes the email, the engine supplies every number in it.' },
        ].map((item) => (
          <Card key={item.title} className="flex items-start gap-3 p-4">
            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-white/[0.02] text-signal">
              <Icon name={item.icon} className="h-3.5 w-3.5" />
            </span>
            <div>
              <div className="text-[12px] font-medium text-paper">{item.title}</div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">{item.body}</p>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
