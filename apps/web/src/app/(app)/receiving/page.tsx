import { apiGet } from '@/lib/api-server';
import { SectionLabel } from '@/components/ui';
import { ReceivingConsole } from './receiving-console';

export const dynamic = 'force-dynamic';

interface OpenOrder {
  id: string;
  poNumber: string;
  status: string;
  supplierName: string;
  expectedDelivery: string;
  orderedUnits: number;
  remainingUnits: number;
}

export default async function ReceivingPage() {
  const orders = await apiGet<OpenOrder[]>('/receiving/orders').catch(() => []);

  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>Receiving</SectionLabel>
        <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">
          Three-way match before stock moves
        </h2>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
          Enter the delivery note and the invoice. The engine compares both against the remaining PO
          lines: exact quantity, 0.5% on unit price. A clean match moves stock and records the real
          lead time; a discrepancy raises a typed exception and changes nothing.
        </p>
      </div>
      <ReceivingConsole orders={orders} />
    </div>
  );
}
