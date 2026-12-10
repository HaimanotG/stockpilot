'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';

/** Inline email editor for a single supplier card. */
export function SupplierEmailEditor({ supplierId, email }: { supplierId: string; email: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(email);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const next = value.trim();
    if (!next || next === email) {
      setEditing(false);
      return;
    }
    setPending(true);
    setError(null);
    try {
      await apiClient.patch(`/suppliers/${supplierId}`, { email: next });
      setEditing(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save the email.');
    } finally {
      setPending(false);
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setValue(email);
          setEditing(true);
        }}
        className="mt-0.5 flex max-w-full items-center gap-1.5 truncate font-mono text-[10px] text-faint transition-colors hover:text-paper"
        title="Edit supplier email"
      >
        <span className="truncate">{email}</span>
        <Icon name="settings" className="h-2.5 w-2.5 shrink-0" />
      </button>
    );
  }

  return (
    <div className="mt-1">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="flex items-center gap-1.5"
      >
        <input
          autoFocus
          type="email"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="input h-7 min-w-0 flex-1 text-[11px]"
          placeholder="orders@example.com"
        />
        <button type="submit" className="btn btn-primary h-7 px-2 text-[10px]" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="btn btn-ghost h-7 px-2 text-[10px]"
          disabled={pending}
        >
          Cancel
        </button>
      </form>
      {error && <div className="mt-1 text-[10px] text-critical">{error}</div>}
    </div>
  );
}

/**
 * Testing helper: rewrite every supplier email in one call, so approvals can
 * deliver to a single inbox you control.
 */
export function BulkSupplierEmails() {
  const router = useRouter();
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function apply() {
    const email = value.trim();
    if (!email) return;
    setPending(true);
    setMessage(null);
    setError(null);
    try {
      const result = await apiClient.patch<{ updated: number; email: string }>('/suppliers/emails', { email });
      setMessage(`Updated ${result.updated} suppliers to ${result.email}.`);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not update supplier emails.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="w-full max-w-sm">
      <div className="label mb-1">Set every supplier email</div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void apply();
        }}
        className="flex items-center gap-1.5"
      >
        <input
          type="email"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          className="input h-8 min-w-0 flex-1 text-[11px]"
          placeholder="you+suppliers@gmail.com"
        />
        <button type="submit" className="btn btn-ghost h-8 px-2 text-[10px]" disabled={pending || !value.trim()}>
          {pending ? 'Applying…' : 'Apply to all'}
        </button>
      </form>
      {message && <div className="mt-1 text-[10px] text-ok">{message}</div>}
      {error && <div className="mt-1 text-[10px] text-critical">{error}</div>}
    </div>
  );
}
