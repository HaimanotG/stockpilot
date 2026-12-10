import { apiGet } from '@/lib/api-server';
import type { SupplierRow } from '@/lib/types';
import { SectionLabel } from '@/components/ui';
import { TelegramConsole } from './telegram-console';

export const dynamic = 'force-dynamic';

export default async function TelegramPage() {
  const suppliers = await apiGet<SupplierRow[]>('/suppliers').catch(() => []);

  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>Channel</SectionLabel>
        <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">
          The owner where the work happens
        </h2>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
          The daily brief, a delay alert, the approval queue and a photographed delivery note — all
          through the same bot. Approvals are claimed atomically, so a tap on the phone and a click in
          the console cannot send twice.
        </p>
      </div>
      <TelegramConsole supplierName={suppliers[0]?.name ?? 'Polar Frozen Goods'} />
    </div>
  );
}
