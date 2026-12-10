'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import type { IntegrationStatus } from '@/lib/types';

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

export function IntegrationActions({
  integration,
  userEmail,
}: {
  integration: IntegrationStatus;
  userEmail: string;
}) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testTo, setTestTo] = useState(userEmail);
  const provider = integration.provider;
  const connected = integration.status === 'CONNECTED';
  const isGoogle = ['GOOGLE_SHEETS', 'GMAIL', 'GOOGLE_CALENDAR'].includes(provider);

  async function connect() {
    setPending('connect');
    setMessage(null);
    setError(null);
    try {
      const result = await apiClient.get<{ url: string }>('/integrations/google/auth-url');
      if (!result.url) {
        setError('No OAuth client configured.');
        return;
      }
      // Full-page navigation: Google owns the consent screen and redirects back
      // to /api/integrations/google/callback.
      window.location.href = result.url;
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not start Google sign-in.');
      setPending(null);
    }
  }

  async function syncSheets() {
    setPending('sync');
    setMessage(null);
    setError(null);
    try {
      const result = await apiClient.post<{ imported?: number; message?: string }>('/integrations/sheets/sync');
      setMessage(result.message ?? `Synced ${result.imported ?? 0} rows.`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Sync failed.');
    } finally {
      setPending(null);
    }
  }

  async function sendTestEmail() {
    const to = testTo.trim();
    if (!to) {
      setError('Enter a recipient email first.');
      return;
    }
    setPending('test');
    setMessage(null);
    setError(null);
    try {
      const result = await apiClient.post<{ messageId: string; provider: string }>('/integrations/test-email', {
        to,
      });
      setMessage(`Test email sent to ${to} via ${result.provider} (${result.messageId}).`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not send the test email.');
    } finally {
      setPending(null);
    }
  }

  async function checkGemini() {
    setPending('gemini');
    setMessage('Gemini is configured via GEMINI_API_KEY. Template fallback is used when absent.');
    setPending(null);
  }

  const buttons: Array<{ key: string; label: string; run: () => Promise<void> }> = [];
  if (isGoogle) {
    buttons.push({ key: 'connect', label: connected ? 'Reconnect' : 'Connect Google', run: connect });
  }
  if (provider === 'GOOGLE_SHEETS' && connected) {
    buttons.push({ key: 'sync', label: 'Sync now', run: syncSheets });
  }
  if (provider === 'GMAIL' && connected) {
    buttons.push({ key: 'test', label: 'Send test email', run: sendTestEmail });
  }
  if (provider === 'GEMINI') {
    buttons.push({ key: 'gemini', label: 'Check status', run: checkGemini });
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      {provider === 'GMAIL' && connected && (
        <input
          type="email"
          value={testTo}
          onChange={(event) => setTestTo(event.target.value)}
          className="input h-7 w-[220px] text-[11px]"
          placeholder="you@gmail.com"
          aria-label="Test email recipient"
        />
      )}
      <div className="flex flex-wrap justify-end gap-1.5">
        {buttons.map((button) => (
          <button
            key={button.key}
            onClick={() => void button.run()}
            className="btn btn-ghost h-8 text-xs"
            disabled={pending !== null}
          >
            {pending === button.key ? 'Working…' : button.label}
            {pending !== button.key && <Icon name="arrowUpRight" className="h-3 w-3" />}
          </button>
        ))}
      </div>
      {message && <div className="mt-1 max-w-[220px] text-[10px] leading-relaxed text-ok">{message}</div>}
      {error && <div className="mt-1 max-w-[220px] text-[10px] leading-relaxed text-critical">{error}</div>}
    </div>
  );
}
