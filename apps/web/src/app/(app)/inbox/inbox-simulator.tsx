'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import { cn } from '@/components/ui';

type Persona =
  | 'CONFIRMATION'
  | 'PARTIAL'
  | 'DELAY'
  | 'PRICE_CHANGE'
  | 'OUT_OF_STOCK'
  | 'SUBSTITUTE'
  | 'QUESTION'
  | 'INJECTION';

interface MessageRow {
  id: string;
  poNumber: string | null;
  fromEmail: string;
  subject: string;
  body: string;
  intent: string;
  confidence: number;
  suspicious: boolean;
  status: string;
  receivedAt: string;
  fields: { date?: string; prices?: number[]; quantities?: number[]; substituteItem?: string } | null;
  decision: {
    kind: string;
    summary: string;
    requiresApproval: boolean;
    autoApplies: boolean;
    effects: Array<{ label: string; value: string }>;
    impact?: {
      criticalLines: number;
      shortfallUnits: number;
      backupSupplier: string | null;
      toleranceExceeded: boolean;
    };
  } | null;
  appliedChange: { expectedDeliveryBefore?: string | null; expectedDeliveryAfter?: string } | null;
}

const PERSONAS: Array<{ id: Persona; label: string; hint: string }> = [
  { id: 'CONFIRMATION', label: 'Confirmation', hint: 'ship date' },
  { id: 'PARTIAL', label: 'Partial', hint: 'shortfall + reroute' },
  { id: 'DELAY', label: 'Delay', hint: 'ETA + impact' },
  { id: 'PRICE_CHANGE', label: 'Price change', hint: 'tolerance check' },
  { id: 'OUT_OF_STOCK', label: 'Out of stock', hint: 'reroute' },
  { id: 'SUBSTITUTE', label: 'Substitute', hint: 'owner exception' },
  { id: 'QUESTION', label: 'Question', hint: 'draft reply' },
  { id: 'INJECTION', label: 'Injection', hint: 'flag, no action' },
];

export function InboxSimulator() {
  const [persona, setPersona] = useState<Persona>('PARTIAL');
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [email, setEmail] = useState({ from: '', subject: '', body: '' });
  const [ingesting, setIngesting] = useState(false);
  const [polling, setPolling] = useState(false);

  const refresh = useCallback(async () => {
    const rows = await apiClient.get<MessageRow[]>('/agent/inbox?status=ALL').catch(() => []);
    setMessages(rows);
    setSelected((current) => current ?? rows[0]?.id ?? null);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function simulate(next: Persona) {
    setPersona(next);
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      await apiClient.post('/agent/inbox/simulate', { persona: next });
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The simulator could not generate a reply.');
    } finally {
      setPending(false);
    }
  }

  async function pollGmail() {
    setPolling(true);
    setError(null);
    setNotice(null);
    try {
      const result = await apiClient.post<{
        mode: string;
        scanned: number;
        ingested: number;
        duplicates: number;
        message: string;
      }>('/agent/inbox/poll', {});
      setNotice(result.message);
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The mailbox could not be read.');
    } finally {
      setPolling(false);
    }
  }

  function loadSample() {
    const poNumber = messages.find((message) => message.poNumber)?.poNumber ?? 'PO-20261126-001';
    setEmail({
      from: 'orders@supplier.example',
      subject: `Re: ${poNumber}`,
      body: `Hello, thank you for the order. Unfortunately the shipment is delayed and the new delivery date is 2026-12-20. Apologies for the inconvenience.`,
    });
  }

  async function ingestEmail() {
    if (email.from.trim().length < 3 || email.subject.trim().length === 0 || email.body.trim().length === 0) {
      setError('From, subject and body are required.');
      return;
    }
    setIngesting(true);
    setError(null);
    setNotice(null);
    try {
      const row = await apiClient.post<MessageRow & { duplicate: boolean }>('/agent/inbox/ingest', {
        from: email.from,
        subject: email.subject,
        body: email.body,
        messageId: `demo-${Date.now()}`,
      });
      setNotice(
        row.duplicate
          ? 'This provider message was already ingested.'
          : `Ingested and classified as ${row.intent} (${(row.confidence * 100).toFixed(0)}%).`,
      );
      setSelected(row.id);
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The email could not be ingested.');
    } finally {
      setIngesting(false);
    }
  }

  async function act(id: string, action: 'apply' | 'dismiss') {
    setPending(true);
    setError(null);
    setNotice(null);
    try {
      const body = action === 'dismiss' ? { note: 'Not relevant to an open order.' } : undefined;
      const result = await apiClient.post<{ status?: string; applied?: boolean; approvalId?: string }>(
        `/agent/inbox/${id}/${action}`,
        body,
      );
      setNotice(
        result.approvalId
          ? `Queued for approval (${result.approvalId.slice(0, 8)}…).`
          : result.applied
            ? 'Applied. The expected date changed and the update is on the record.'
            : `Message is now ${result.status?.toLowerCase() ?? 'handled'}.`,
      );
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The action failed.');
    } finally {
      setPending(false);
    }
  }

  const current = messages.find((message) => message.id === selected) ?? null;

  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="label">Simulate an inbound reply</div>
            <p className="mt-1 text-[11px] text-muted">
              The reply is classified and persisted. It changes nothing until you apply a safe internal
              update or queue it for approval.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => void pollGmail()}
              disabled={polling}
              className="btn h-7 text-[10px]"
              title="Read unread supplier mail from the connected Gmail mailbox"
            >
              {polling ? 'Checking…' : 'Check Gmail now'}
            </button>
            <span className="rounded-full border border-line-soft bg-white/[0.02] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
              {messages.length} persisted
            </span>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {PERSONAS.map((option) => (
            <button
              key={option.id}
              onClick={() => void simulate(option.id)}
              disabled={pending}
              className={cn(
                'rounded-lg border px-3 py-1.5 text-left text-[11px] transition-colors disabled:opacity-50',
                persona === option.id
                  ? 'border-signal/40 bg-signal/[0.08] text-paper'
                  : 'border-line-soft bg-white/[0.015] text-muted hover:border-line hover:text-paper',
              )}
            >
              <span className="block font-medium">{option.label}</span>
              <span className="block font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                {option.hint}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="label">Or ingest a real email</div>
            <p className="mt-1 text-[11px] text-muted">
              This is the payload a Gmail push posts to{' '}
              <span className="font-mono text-paper">/api/agent/inbox/ingest</span>. It runs the same
              classifier and stores the message; nothing is applied.
            </p>
          </div>
          <button onClick={loadSample} className="btn h-7 text-[10px]">
            Load a sample
          </button>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <input
            value={email.from}
            onChange={(event) => setEmail((current) => ({ ...current, from: event.target.value }))}
            placeholder="from · orders@supplier.example"
            className="rounded-lg border border-line-soft bg-white/[0.02] px-2.5 py-1.5 font-mono text-[11px] text-paper outline-none focus:border-signal/40"
          />
          <input
            value={email.subject}
            onChange={(event) => setEmail((current) => ({ ...current, subject: event.target.value }))}
            placeholder="subject · Re: PO-…"
            className="rounded-lg border border-line-soft bg-white/[0.02] px-2.5 py-1.5 font-mono text-[11px] text-paper outline-none focus:border-signal/40"
          />
        </div>
        <textarea
          value={email.body}
          onChange={(event) => setEmail((current) => ({ ...current, body: event.target.value }))}
          placeholder="Paste the supplier's reply body…"
          rows={3}
          className="mt-2 w-full resize-y rounded-lg border border-line-soft bg-white/[0.02] px-2.5 py-1.5 text-[11px] leading-relaxed text-paper outline-none focus:border-signal/40"
        />
        <div className="mt-2 flex justify-end">
          <button
            onClick={() => void ingestEmail()}
            disabled={ingesting}
            className="btn btn-primary h-7 text-[10px]"
          >
            {ingesting ? 'Ingesting…' : 'Ingest email'}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-critical/20 bg-critical/[0.05] px-4 py-2.5 text-[11px] text-critical">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-ok/20 bg-ok/[0.05] px-4 py-2.5 text-[11px] text-ok">
          {notice}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[340px_1fr]">
        <div className="card overflow-hidden">
          <div className="border-b border-line-soft px-4 py-3">
            <div className="label">Inbound queue</div>
            <div className="mt-1 text-sm font-medium text-paper">Newest first</div>
          </div>
          <div className="max-h-[520px] overflow-y-auto">
            {messages.length === 0 && (
              <div className="px-4 py-8 text-[11px] text-muted">
                No messages yet. Simulate one above.
              </div>
            )}
            {messages.map((message) => (
              <button
                key={message.id}
                onClick={() => setSelected(message.id)}
                className={cn(
                  'flex w-full items-start gap-2 border-b border-line-soft px-4 py-3 text-left transition-colors last:border-0',
                  selected === message.id ? 'bg-signal/[0.06]' : 'hover:bg-white/[0.02]',
                )}
              >
                <span
                  className={cn(
                    'mt-1 h-1.5 w-1.5 shrink-0 rounded-full',
                    message.suspicious
                      ? 'bg-critical'
                      : message.status === 'APPLIED'
                        ? 'bg-ok'
                        : message.status === 'QUEUED'
                          ? 'bg-high'
                          : message.status === 'EXCEPTION'
                            ? 'bg-high'
                            : 'bg-signal',
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                      {message.intent}
                    </span>
                    <span className="font-mono text-[9px] text-faint">{message.status}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-paper">{message.subject}</div>
                  <div className="truncate text-[10px] text-faint">
                    {message.poNumber ?? 'no PO'} · {(message.confidence * 100).toFixed(0)}%
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {current ? (
          <div className="space-y-4">
            <div className="card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
                <div>
                  <div className="label">{current.poNumber ?? 'Supplier message'}</div>
                  <div className="mt-1 text-[12px] font-medium text-paper">{current.subject}</div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                    from {current.fromEmail}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => void act(current.id, 'dismiss')}
                    disabled={pending || ['APPLIED', 'QUEUED', 'DISMISSED'].includes(current.status)}
                    className="btn h-8 text-[11px]"
                  >
                    Dismiss
                  </button>
                  <button
                    onClick={() => void act(current.id, 'apply')}
                    disabled={pending || ['APPLIED', 'QUEUED', 'DISMISSED'].includes(current.status)}
                    className="btn btn-primary h-8 text-[11px]"
                  >
                    {current.decision?.autoApplies ? 'Apply update' : 'Queue for approval'}
                  </button>
                </div>
              </div>
              <p className="px-4 py-4 text-[12px] leading-relaxed text-muted">{current.body}</p>
              {current.appliedChange?.expectedDeliveryAfter && (
                <div className="border-t border-line-soft px-4 py-2.5 font-mono text-[10px] uppercase tracking-[0.08em] text-ok">
                  expected date {current.appliedChange.expectedDeliveryBefore ?? '—'} →{' '}
                  {current.appliedChange.expectedDeliveryAfter}
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="card p-4">
                <div className="flex items-center justify-between">
                  <div className="label">Classification</div>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em]',
                      current.suspicious
                        ? 'border-critical/30 bg-critical/[0.06] text-critical'
                        : current.confidence >= 0.7
                          ? 'border-ok/20 bg-ok/[0.06] text-ok'
                          : 'border-high/20 bg-high/[0.06] text-high',
                    )}
                  >
                    {current.suspicious ? 'suspicious' : `${(current.confidence * 100).toFixed(0)}%`}
                  </span>
                </div>
                <div className="mt-2 space-y-1.5">
                  {current.fields?.date && <Field label="Date" value={current.fields.date} />}
                  {current.fields?.quantities && (
                    <Field label="Quantities" value={current.fields.quantities.join(', ')} />
                  )}
                  {current.fields?.prices && (
                    <Field label="Prices" value={current.fields.prices.join(', ')} />
                  )}
                  {current.fields?.substituteItem && (
                    <Field label="Substitute" value={current.fields.substituteItem} />
                  )}
                  {!current.fields?.date &&
                    !current.fields?.quantities &&
                    !current.fields?.prices &&
                    !current.fields?.substituteItem && (
                      <p className="text-[11px] text-muted">No fields extracted.</p>
                    )}
                </div>
              </div>

              <div className="card p-4">
                <div className="flex items-center justify-between">
                  <div className="label">Decision</div>
                  <span
                    className={cn(
                      'rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em]',
                      current.decision?.requiresApproval
                        ? 'border-high/20 bg-high/[0.06] text-high'
                        : 'border-ok/20 bg-ok/[0.06] text-ok',
                    )}
                  >
                    {current.decision?.requiresApproval ? 'needs approval' : 'auto-applies'}
                  </span>
                </div>
                <div className="mt-2 text-[12px] font-medium text-paper">{current.decision?.kind}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  {current.decision?.summary}
                </p>
                <div className="mt-2 space-y-1.5">
                  {current.decision?.effects.map((effect) => (
                    <Field key={effect.label} label={effect.label} value={effect.value} />
                  ))}
                </div>
              </div>
            </div>

            <div className="card p-5">
              <div className="label">How this maps to the SRS</div>
              <ul className="mt-3 space-y-2">
                {[
                  'FR-29–FR-33 — a message is matched to its PO by number and processed once.',
                  'FR-34 — one structured classification with intent, fields and confidence.',
                  'FR-35 — internal ETA updates apply with an undo record; outbound replies need approval; below 0.70 is an exception.',
                  'AC-10/AC-11 — low-confidence and injected replies change nothing.',
                ].map((rule) => (
                  <li key={rule} className="flex gap-2 text-[11px] leading-relaxed text-muted">
                    <Icon name="check" className="mt-0.5 h-3 w-3 shrink-0 text-signal" />
                    {rule}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <div className="card flex min-h-[320px] flex-col items-center justify-center px-6 text-center">
            <Icon name="mail" className="h-6 w-6 text-faint" />
            <div className="mt-2 text-sm font-medium text-paper">No message selected</div>
            <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-muted">
              Simulate a supplier reply to classify it, persist it and decide what the agent may do.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-3 text-[10px]">
      <span className="text-faint">{label}</span>
      <span className="num text-right text-paper">{value}</span>
    </div>
  );
}
