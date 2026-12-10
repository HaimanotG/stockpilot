import Link from 'next/link';
import { apiGet } from '@/lib/api-server';
import { money, num } from '@/lib/format';
import type { SupplierRow } from '@/lib/types';
import { Card, SectionLabel } from '@/components/ui';
import { Icon } from '@/components/icons';
import { BulkSupplierEmails, SupplierEmailEditor } from './supplier-email';

export const dynamic = 'force-dynamic';

export default async function SuppliersPage() {
  const suppliers = await apiGet<SupplierRow[]>('/suppliers');
  const totalOpen = suppliers.reduce((sum, supplier) => sum + supplier.openValue, 0);
  const avgLead = suppliers.reduce((sum, supplier) => sum + supplier.leadTimeDays, 0) / Math.max(1, suppliers.length);
  const avgReliability =
    suppliers.reduce((sum, supplier) => sum + supplier.reliabilityScore, 0) / Math.max(1, suppliers.length);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Network</SectionLabel>
          <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">Supplier base</h2>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            Lead times drive every reorder point. Reliability shapes how much safety stock the engine holds.
          </p>
        </div>
        <div className="flex flex-col items-end gap-3">
          <div className="flex items-center gap-5 text-right">
            <div>
              <div className="label">Suppliers</div>
              <div className="num mt-1 text-sm text-paper">{suppliers.length}</div>
            </div>
            <div>
              <div className="label">Avg lead time</div>
              <div className="num mt-1 text-sm text-paper">{avgLead.toFixed(1)}d</div>
            </div>
            <div>
              <div className="label">Open value</div>
              <div className="num mt-1 text-sm text-signal">{money(totalOpen, true)}</div>
            </div>
            <div>
              <div className="label">Reliability</div>
              <div className="num mt-1 text-sm text-ok">{Math.round(avgReliability * 100)}%</div>
            </div>
          </div>
          <BulkSupplierEmails />
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {suppliers.map((supplier) => {
          const reliability = Math.round(supplier.reliabilityScore * 100);
          const tone = reliability >= 95 ? 'bg-ok' : reliability >= 91 ? 'bg-signal' : reliability >= 88 ? 'bg-medium' : 'bg-high';
          return (
            <Card key={supplier.id} hover className="p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">{supplier.code}</span>
                    {supplier.openOrders > 0 && (
                      <span className="rounded-full border border-signal/25 bg-signal/[0.08] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-signal">
                        {supplier.openOrders} open
                      </span>
                    )}
                  </div>
                  <h3 className="mt-1 truncate text-[15px] font-medium text-paper">{supplier.name}</h3>
                  <SupplierEmailEditor supplierId={supplier.id} email={supplier.email} />
                </div>
                <Link
                  href={`/purchase-orders?supplierId=${supplier.id}`}
                  className="rounded-md border border-line-soft p-1.5 text-muted transition-colors hover:border-line hover:text-paper"
                  aria-label={`Orders for ${supplier.name}`}
                >
                  <Icon name="orders" className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="mt-4 grid grid-cols-4 gap-2">
                <Stat label="SKUs" value={num(supplier.skuCount)} />
                <Stat label="Lead time" value={`${supplier.leadTimeDays}d`} />
                <Stat label="Min order" value={money(supplier.minOrderValue, true)} />
                <Stat label="Stock value" value={money(supplier.inventoryValue, true)} />
              </div>

              <div className="mt-4">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[10px] text-faint">Reliability</span>
                  <span className="num text-[10px] text-paper">{reliability}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
                  <div className={`h-full rounded-full ${tone}`} style={{ width: `${reliability}%` }} />
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2 text-[11px] text-muted">
          <Icon name="shield" className="h-3.5 w-3.5 text-signal" />
          Reliability and lead time feed the reorder point directly — no model guesswork.
        </div>
        <Link href="/purchase-orders" className="text-[11px] text-signal hover:underline">
          Review open orders
        </Link>
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="num mt-0.5 text-[12px] text-paper">{value}</div>
    </div>
  );
}
