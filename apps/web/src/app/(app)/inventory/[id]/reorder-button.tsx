'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';

export function ReorderButton({ sku, suggestedQty }: { sku: string; suggestedQty: number }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function reorder() {
    setPending(true);
    setError(null);
    try {
      const result = await apiClient.post<{ run: { id: string } }>('/agent/commands', {
        text: `Reorder ${sku}. The engine suggests ${suggestedQty} units — draft the purchase order and supplier email for approval.`,
      });
      router.push(`/agent/runs/${result.run.id}`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not reach the agent.');
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button onClick={() => void reorder()} className="btn btn-primary" disabled={pending}>
        {pending ? (
          <>
            <span
              className="h-3.5 w-3.5 animate-spin rounded-full border-2"
              style={{ borderColor: 'currentColor', borderTopColor: 'transparent', opacity: 0.8 }}
            />
            Drafting order…
          </>
        ) : (
          <>
            <Icon name="send" className="h-3.5 w-3.5" />
            Draft replenishment
          </>
        )}
      </button>
      {error && <span className="text-[10px] text-critical">{error}</span>}
    </div>
  );
}
