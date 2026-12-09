import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet } from '@/lib/api-server';
import { dateShort, dateTime, money, num } from '@/lib/format';
import type { ApprovalDetail } from '@/lib/types';
import { Card, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';
import { DecisionPanel } from './decision-panel';

export const dynamic = 'force-dynamic';

export default async function ApprovalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const approval = await apiGet<ApprovalDetail>(`/approvals/${id}`).catch(() => notFound());

  const total = approval.purchaseOrders.reduce((sum, po) => sum + po.totalValue, 0);
  const isFollowUp = approval.type === 'SUPPLIER_FOLLOWUP';

  return (
    <div className="space-y-4">
      <Link href="/approvals" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-paper">
        <Icon name="chevronRight" className="h-3.5 w-3.5 rotate-180" /> Back to approvals
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-signal">
              {isFollowUp ? 'Supplier follow-up batch' : 'Replenishment batch'}
            </span>
            <StatusBadge status={approval.status} />
            <span className="font-mono text-[10px] text-faint">{dateTime(approval.createdAt)}</span>
          </div>
          <h2 className="mt-2 text-[26px] leading-tight font-medium tracking-[-0.03em] text-paper">{approval.title}</h2>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">{approval.summary}</p>
        </div>
        {approval.run && (
          <Link
            href={`/agent/runs/${approval.run.id}`}
            className="btn btn-ghost h-9 text-xs"
          >
            <Icon name="agent" className="h-3.5 w-3.5 text-signal" />
            Open the agent run
          </Link>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
        <div className="space-y-4">
          {approval.rationale && (
            <Card className="border-signal/15 bg-signal/[0.02] p-5">
              <div className="flex items-center gap-2">
                <Icon name="sparkle" className="h-3.5 w-3.5 text-signal" />
                <SectionLabel className="text-signal/80">Why the agent drafted this</SectionLabel>
              </div>
              <p className="mt-2.5 text-[13px] leading-relaxed text-paper/90">{approval.rationale}</p>
              <p className="mt-2 text-[10px] text-faint">
                Written by Gemini from the engine&apos;s computed facts. Every quantity and price below comes from the
                deterministic engine.
              </p>
            </Card>
          )}

          {isFollowUp ? (
            <Card className="overflow-hidden">
              <div className="border-b border-line-soft px-5 py-4">
                <SectionLabel>Follow-up emails</SectionLabel>
                <p className="mt-1 text-[11px] text-muted">
                  Approving sends these chases and schedules a second follow-up in 48 hours.
                </p>
              </div>
              <div className="divide-y divide-line-soft">
                {approval.emails.map((email) => (
                  <details key={email.id} className="group px-5 py-3.5" open>
                    <summary className="flex cursor-pointer list-none items-center gap-2">
                      <Icon name="mail" className="h-3.5 w-3.5 text-faint" />
                      <span className="flex-1 truncate text-[12px] text-paper">{email.subject}</span>
                      <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                        {email.status.toLowerCase()}
                      </span>
                      <Icon name="chevronDown" className="h-3.5 w-3.5 text-faint transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="mt-2 font-mono text-[10px] text-faint">to {email.toEmail}</div>
                    <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-line-soft bg-ink/60 p-3 font-sans text-[11px] leading-relaxed text-muted">
                      {email.body}
                    </pre>
                  </details>
                ))}
              </div>
            </Card>
          ) : (
            <>
              <div className="space-y-3">
                {approval.purchaseOrders.map((po) => (
                  <Card key={po.id} className="overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-5 py-3.5">
                      <div className="flex items-center gap-2">
                        <Icon name="orders" className="h-3.5 w-3.5 text-faint" />
                        <span className="font-mono text-[12px] text-paper">{po.poNumber}</span>
                        <StatusBadge status={po.status} />
                      </div>
                      <div className="flex items-center gap-4 text-[11px] text-muted">
                        <span>{po.supplier.name}</span>
                        <span className="num text-paper">{money(po.totalValue)}</span>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-px bg-line-soft sm:grid-cols-4">
                      <Mini label="Lines" value={String(po.lines.length)} />
                      <Mini label="Units" value={num(po.lines.reduce((sum, line) => sum + line.quantity, 0))} />
                      <Mini label="Expected" value={dateShort(po.expectedDelivery)} />
                      <Mini
                        label="Supplier lead"
                        value={`${po.supplier.leadTimeDays}d`}
                        className="hidden sm:block"
                      />
                    </div>
                    <details className="group border-t border-line-soft">
                      <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-2.5 text-[11px] text-muted hover:text-paper">
                        <span>View {po.lines.length} line items</span>
                        <Icon name="chevronDown" className="h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                      </summary>
                      <table className="w-full text-left">
                        <tbody className="divide-y divide-line-soft">
                          {po.lines.map((line) => (
                            <tr key={line.id}>
                              <td className="px-5 py-2 font-mono text-[10px] text-faint">{line.sku}</td>
                              <td className="py-2 text-[11px] text-paper">{line.name}</td>
                              <td className="num py-2 text-right text-[11px] text-paper">{num(line.quantity)}</td>
                              <td className="num py-2 pr-5 text-right text-[11px] text-muted">{money(line.lineTotal)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  </Card>
                ))}
              </div>

              <Card className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
                  <SectionLabel>Supplier emails ({approval.emails.length})</SectionLabel>
                  <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">drafted, held</span>
                </div>
                <div className="divide-y divide-line-soft">
                  {approval.emails.map((email) => (
                    <details key={email.id} className="group px-5 py-3.5">
                      <summary className="flex cursor-pointer list-none items-center gap-2">
                        <Icon name="mail" className="h-3.5 w-3.5 text-faint" />
                        <span className="flex-1 truncate text-[12px] text-paper">{email.subject}</span>
                        <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                          {email.purchaseOrder?.poNumber ?? email.toEmail}
                        </span>
                        <Icon name="chevronDown" className="h-3.5 w-3.5 text-faint transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="mt-2 font-mono text-[10px] text-faint">to {email.toEmail}</div>
                      <pre className="mt-2 whitespace-pre-wrap rounded-lg border border-line-soft bg-ink/60 p-3 font-sans text-[11px] leading-relaxed text-muted">
                        {email.body}
                      </pre>
                    </details>
                  ))}
                </div>
              </Card>
            </>
          )}

          {approval.run && (
            <Card className="p-5">
              <SectionLabel>Agent context</SectionLabel>
              <p className="mt-2 text-[13px] leading-relaxed text-paper/90">{approval.run.headline}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-muted">{approval.run.summary}</p>
              <div className="mt-3 flex items-center gap-4 text-[10px] text-faint">
                <span className="num">{approval.run.type.toLowerCase().replace('_', ' ')}</span>
                <span className="num">started {dateTime(approval.run.startedAt)}</span>
                <span className="num">{approval.run.status.toLowerCase().replace('_', ' ')}</span>
              </div>
            </Card>
          )}
        </div>

        <DecisionPanel approval={approval} />
      </div>

      {!isFollowUp && (
        <div className="px-1 text-[10px] text-faint">
          Batch total {money(total)} across {approval.purchaseOrders.length} suppliers · {approval.emails.length} emails
          drafted · approving is reversible only by cancelling individual purchase orders.
        </div>
      )}
    </div>
  );
}

function Mini({ label, value, className = '' }: { label: string; value: string; className?: string }) {
  return (
    <div className={`bg-panel px-4 py-2.5 ${className}`}>
      <div className="label">{label}</div>
      <div className="num mt-0.5 text-[12px] text-paper">{value}</div>
    </div>
  );
}
