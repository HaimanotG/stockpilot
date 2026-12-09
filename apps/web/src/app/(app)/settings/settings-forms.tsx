'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';

export function PolicyForm({
  policy,
}: {
  policy: { safetyStockDays: number; reviewPeriodDays: number; riskHorizonDays: number };
}) {
  const router = useRouter();
  const [values, setValues] = useState(policy);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty =
    values.safetyStockDays !== policy.safetyStockDays ||
    values.reviewPeriodDays !== policy.reviewPeriodDays ||
    values.riskHorizonDays !== policy.riskHorizonDays;

  async function save() {
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      await apiClient.put('/settings/policy', values);
      setSaved(true);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save policy.');
    } finally {
      setPending(false);
    }
  }

  const fields: Array<{ key: keyof typeof values; label: string; hint: string; min: number; max: number }> = [
    { key: 'safetyStockDays', label: 'Safety stock', hint: 'Buffer days held against demand noise', min: 0, max: 60 },
    { key: 'reviewPeriodDays', label: 'Review period', hint: 'How often replenishment is re-planned', min: 1, max: 90 },
    { key: 'riskHorizonDays', label: 'Risk horizon', hint: 'Window used to project stockouts', min: 1, max: 90 },
  ];

  return (
    <div>
      <div className="space-y-4">
        {fields.map((field) => (
          <div key={field.key}>
            <div className="flex items-center justify-between">
              <span className="text-[12px] text-paper">{field.label}</span>
              <span className="num text-[11px] text-signal">{values[field.key]} days</span>
            </div>
            <input
              type="range"
              min={field.min}
              max={field.max}
              value={values[field.key]}
              onChange={(event) => setValues((current) => ({ ...current, [field.key]: Number(event.target.value) }))}
              className="mt-2 w-full accent-[#D8FF4F]"
            />
            <div className="mt-1 text-[10px] text-faint">{field.hint}</div>
          </div>
        ))}
      </div>

      {error && <div className="mt-3 text-[11px] text-critical">{error}</div>}

      <div className="mt-4 flex items-center justify-between border-t border-line-soft pt-3">
        <span className="text-[10px] text-faint">
          {saved ? 'Saved · next analysis uses this policy' : dirty ? 'Unsaved changes' : 'Matches the active policy'}
        </span>
        <button onClick={() => void save()} className="btn btn-primary h-8 text-xs" disabled={pending || !dirty}>
          {pending ? 'Saving…' : 'Save policy'}
        </button>
      </div>
    </div>
  );
}

export function IntegrationActions({ provider }: { provider: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setPending(true);
    setMessage(null);
    setError(null);
    try {
      if (provider === 'GOOGLE_SHEETS') {
        const result = await apiClient.post<{ imported?: number; message?: string }>('/integrations/sheets/sync');
        setMessage(result.message ?? `Synced ${result.imported ?? 0} rows.`);
        router.refresh();
      } else if (provider === 'GMAIL') {
        const result = await apiClient.post<{ messageId: string; provider: string }>('/integrations/test-email', {
          to: 'owner@northwindmart.com',
        });
        setMessage(`Test email sent via ${result.provider} (${result.messageId}).`);
      } else if (provider === 'GEMINI') {
        setMessage('Gemini is configured via GEMINI_API_KEY. Template fallback is used when absent.');
      } else {
        const result = await apiClient.get<{ url: string }>('/integrations/google/auth-url');
        setMessage(result.url ? 'OAuth URL generated — open it in a browser to connect Google.' : 'No OAuth client configured.');
        if (result.url) window.open(result.url, '_blank', 'noopener');
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Action failed.');
    } finally {
      setPending(false);
    }
  }

  const labels: Record<string, string> = {
    GOOGLE_SHEETS: 'Sync now',
    GMAIL: 'Send test email',
    GOOGLE_CALENDAR: 'Connect Google',
    GEMINI: 'Check status',
  };

  return (
    <div className="text-right">
      <button onClick={() => void run()} className="btn btn-ghost h-8 text-xs" disabled={pending}>
        {pending ? 'Working…' : labels[provider] ?? 'Test'}
        {!pending && <Icon name="arrowUpRight" className="h-3 w-3" />}
      </button>
      {message && <div className="mt-1 max-w-[220px] text-[10px] leading-relaxed text-ok">{message}</div>}
      {error && <div className="mt-1 max-w-[220px] text-[10px] leading-relaxed text-critical">{error}</div>}
    </div>
  );
}
