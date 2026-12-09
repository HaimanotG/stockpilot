'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';

export function PurchaseOrderActions({ id, status }: { id: string; status: string }) {
  const router = useRouter();
  const [pending, setPending] = useState<'receive' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const canReceive = ['SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'APPROVED'].includes(status);
  const canCancel = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT'].includes(status);

  async function act(action: 'receive' | 'cancel') {
    setPending(action);
    setError(null);
    try {
      await apiClient.post(`/purchase-orders/${id}/${action}`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Action failed.');
    } finally {
      setPending(null);
    }
  }

  if (!canReceive && !canCancel) {
    return <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-faint">no actions available</span>;
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-2">
        {canCancel && (
          <button onClick={() => void act('cancel')} className="btn btn-danger h-9 text-xs" disabled={pending !== null}>
            {pending === 'cancel' ? 'Cancelling…' : 'Cancel order'}
          </button>
        )}
        {canReceive && (
          <button onClick={() => void act('receive')} className="btn btn-primary h-9 text-xs" disabled={pending !== null}>
            <Icon name="check" className="h-3.5 w-3.5" />
            {pending === 'receive' ? 'Receiving…' : 'Receive stock'}
          </button>
        )}
      </div>
      {error && <span className="text-[10px] text-critical">{error}</span>}
    </div>
  );
}
