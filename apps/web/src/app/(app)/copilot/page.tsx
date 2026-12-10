import { apiGet } from '@/lib/api-server';
import type { DashboardData, SupplierRow } from '@/lib/types';
import { SectionLabel } from '@/components/ui';
import { CopilotChat } from './copilot-chat';

export const dynamic = 'force-dynamic';

export default async function CopilotPage() {
  const [suppliers, dashboard] = await Promise.all([
    apiGet<SupplierRow[]>('/suppliers').catch(() => []),
    apiGet<DashboardData>('/dashboard').catch(() => null),
  ]);
  const exampleSku = dashboard?.risk.find((card) => card.risk === 'CRITICAL')?.sku ?? 'FRZ-0011';

  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>Decision support</SectionLabel>
        <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">
          The copilot that shows its work
        </h2>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
          Ask a why, a delay what-if, a cash what-if or a supplier question. The copilot chooses read
          tools, the engine computes every figure, and the verifier checks each number against the
          tool results before the answer is shown.
        </p>
      </div>

      <CopilotChat
        suppliers={suppliers.map((supplier) => supplier.name)}
        exampleSku={exampleSku}
      />
    </div>
  );
}
