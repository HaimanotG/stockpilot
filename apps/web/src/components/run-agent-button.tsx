'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import { cn } from '@/components/ui';

type Mode = 'analysis' | 'followups';

export function RunAgentButton({
  mode = 'analysis',
  label,
  className,
  variant = 'primary',
}: {
  mode?: Mode;
  label?: string;
  className?: string;
  variant?: 'primary' | 'ghost';
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setPending(true);
    setError(null);
    try {
      const endpoint = mode === 'analysis' ? '/agent/analyze' : '/agent/follow-ups';
      const result = await apiClient.post<{ id: string }>(endpoint);
      router.push(`/agent/runs/${result.id}`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Agent run failed.');
      setPending(false);
    }
  }

  return (
    <div className={cn('inline-flex flex-col items-end gap-1', className)}>
      <button
        onClick={() => void run()}
        className={cn('btn', variant === 'primary' ? 'btn-primary' : 'btn-ghost')}
        disabled={pending}
      >
        {pending ? (
          <>
            <span
              className="h-3.5 w-3.5 animate-spin rounded-full border-2"
              style={{ borderColor: 'currentColor', borderTopColor: 'transparent', opacity: 0.8 }}
            />
            {mode === 'analysis' ? 'Analysing…' : 'Drafting…'}
          </>
        ) : (
          <>
            <Icon name={mode === 'analysis' ? 'play' : 'send'} className="h-3.5 w-3.5" />
            {label ?? (mode === 'analysis' ? 'Run analysis now' : 'Draft follow-ups')}
          </>
        )}
      </button>
      {error && <span className="text-[10px] text-critical">{error}</span>}
    </div>
  );
}
