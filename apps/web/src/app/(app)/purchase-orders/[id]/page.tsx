import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet } from '@/lib/api-server';
import { dateLong, dateShort, dateTime, money, num } from '@/lib/format';
import type { PurchaseOrderDetail } from '@/lib/types';
import { Card, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';
import { PurchaseOrderActions } from './po-actions';

export const dynamic = 'force-dynamic';

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const order = await apiGet<PurchaseOrderDetail>(`/purchase-orders/${id}`).catch(() => notFound());

  const timeline = [
    { label: 'Created', at: order.createdAt, done: true },
    { label: 'Approved', at: order.approvedAt, done: Boolean(order.approvedAt) },
    { label: 'Sent to supplier', at: order.sentAt, done: Boolean(order.sentAt) },
    { label: 'Received', at: order.receivedAt, done: Boolean(order.receivedAt) },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/purchase-orders" className="rounded-md border border-line-soft p-1.5 text-muted hover:text-paper">
            <Icon name="chevronRight" className="h-3.5 w-3.5 rotate-180" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-mono text-lg font-medium tracking-[-0.02em] text-paper">{order.poNumber}</h2>
              <StatusBadge status={order.status} />
            </div>
            <div className="mt-0.5 text-[11px] text-muted">
              {order.supplier.name} · expected {dateLong(order.expectedDelivery)} · {order.lines.length} lines
            </div>
          </div>
        </div>
        <PurchaseOrderActions id={order.id} status={order.status} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.7fr_1fr]">
        <div className="space-y-4">
          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
              <SectionLabel>Order lines</SectionLabel>
              <span className="num text-xs text-paper">{money(order.totalValue)}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left">
                <thead>
                  <tr className="border-b border-line-soft">
                    <th className="label px-5 py-2.5 font-normal">SKU</th>
                    <th className="label px-3 py-2.5 font-normal">Product</th>
                    <th className="label px-3 py-2.5 font-normal text-right">Qty</th>
                    <th className="label px-3 py-2.5 font-normal text-right">Unit cost</th>
                    <th className="label px-5 py-2.5 font-normal text-right">Line total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {order.lines.map((line) => (
                    <tr key={line.id} className="row-hover">
                      <td className="px-5 py-3 font-mono text-[11px] text-muted">{line.sku}</td>
                      <td className="px-3 py-3">
                        <Link href={`/inventory/${line.product.id}`} className="text-[12px] text-paper hover:text-signal">
                          {line.name}
                        </Link>
                      </td>
                      <td className="num px-3 py-3 text-right text-[12px] text-paper">
                        {num(line.quantity)} <span className="text-[10px] text-faint">{line.product.unit}</span>
                      </td>
                      <td className="num px-3 py-3 text-right text-[12px] text-muted">{money(line.unitCost)}</td>
                      <td className="num px-5 py-3 text-right text-[12px] text-paper">{money(line.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t border-line-soft">
                    <td colSpan={4} className="px-5 py-3 text-right text-[11px] text-muted">
                      Total order value
                    </td>
                    <td className="num px-5 py-3 text-right text-[13px] font-medium text-signal">{money(order.totalValue)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>

          {order.emails.length > 0 && (
            <Card className="overflow-hidden">
              <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
                <SectionLabel>Supplier email</SectionLabel>
                <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                  {order.emails[0].provider} · {order.emails[0].status.toLowerCase()}
                </span>
              </div>
              {order.emails.map((email) => (
                <div key={email.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
                    <span className="text-paper">{email.subject}</span>
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-faint">
                    to {email.toEmail} {email.sentAt ? `· sent ${dateTime(email.sentAt)}` : ''}
                    {email.error ? ` · ${email.error}` : ''}
                  </div>
                  <pre className="mt-3 whitespace-pre-wrap rounded-lg border border-line-soft bg-ink/60 p-3 font-sans text-[11px] leading-relaxed text-muted">
                    {email.body}
                  </pre>
                </div>
              ))}
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <SectionLabel>Timeline</SectionLabel>
            <ol className="mt-4 space-y-3">
              {timeline.map((step, index) => (
                <li key={step.label} className="flex items-start gap-3">
                  <div className="flex flex-col items-center">
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full border text-[9px] ${
                        step.done ? 'border-signal/40 bg-signal/15 text-signal' : 'border-line bg-white/[0.02] text-faint'
                      }`}
                    >
                      {step.done ? <Icon name="check" className="h-3 w-3" /> : index + 1}
                    </span>
                    {index < timeline.length - 1 && <span className="mt-1 h-6 w-px bg-line" />}
                  </div>
                  <div className="pb-1">
                    <div className={`text-[12px] ${step.done ? 'text-paper' : 'text-muted'}`}>{step.label}</div>
                    <div className="num text-[10px] text-faint">{step.at ? dateTime(step.at) : 'pending'}</div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          <Card className="p-5">
            <SectionLabel>Supplier</SectionLabel>
            <div className="mt-2 text-sm font-medium text-paper">{order.supplier.name}</div>
            <div className="mt-0.5 font-mono text-[11px] text-faint">{order.supplier.email}</div>
            <div className="mt-4 space-y-2">
              <KV label="Lead time" value={`${order.supplier.leadTimeDays} days`} />
              <KV label="Reliability" value={`${Math.round(order.supplier.reliabilityScore * 100)}%`} />
              <KV label="Min order" value={money(order.supplier.minOrderValue)} />
              <KV label="Phone" value={order.supplier.phone ?? '—'} />
            </div>
          </Card>

          {order.followUps.length > 0 && (
            <Card className="p-5">
              <SectionLabel>Delivery follow-ups</SectionLabel>
              <div className="mt-3 space-y-2.5">
                {order.followUps.map((followUp) => (
                  <div key={followUp.id} className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Icon name="calendar" className="h-3.5 w-3.5 text-signal" />
                      <span className="num text-[11px] text-paper">{dateShort(followUp.scheduledFor)}</span>
                    </div>
                    <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                      {followUp.status.toLowerCase()}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-5">
            <SectionLabel>Provenance</SectionLabel>
            <div className="mt-3 space-y-2">
              <KV label="Created" value={dateShort(order.createdAt)} />
              {order.approval && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-muted">Approval</span>
                  <Link href={`/approvals/${order.approval.id}`} className="text-[11px] text-signal hover:underline">
                    {order.approval.status.toLowerCase()} · view
                  </Link>
                </div>
              )}
              {order.agentRun && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[11px] text-muted">Agent run</span>
                  <Link href={`/agent/runs/${order.agentRun.id}`} className="text-[11px] text-signal hover:underline">
                    {order.agentRun.type.toLowerCase().replace('_', ' ')}
                  </Link>
                </div>
              )}
              {order.notes && <p className="pt-1 text-[11px] leading-relaxed text-muted">{order.notes}</p>}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

function KV({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[11px] text-muted">{label}</span>
      <span className="num text-[11px] text-paper">{value}</span>
    </div>
  );
}
