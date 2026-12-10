'use client';

import { useState } from 'react';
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

interface Simulation {
  message: { from: string; subject: string; body: string; poNumber: string | null };
  classification: {
    intent: string;
    confidence: number;
    fields: { date?: string; prices?: number[]; quantities?: number[]; substituteItem?: string };
    suspicious: boolean;
    rationale: string;
  };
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
  };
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
  const [simulation, setSimulation] = useState<Simulation | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function simulate(next: Persona) {
    setPersona(next);
    setPending(true);
    setError(null);
    try {
      const result = await apiClient.post<Simulation>('/agent/inbox/simulate', { persona: next });
      setSimulation(result);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The simulator could not classify the reply.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="label">Supplier reply simulator</div>
            <p className="mt-1 text-[11px] text-muted">
              Pick a persona. The classifier reads the reply, then the engine states the action and
              whether it needs approval. Nothing is written.
            </p>
          </div>
          <span className="rounded-full border border-line-soft bg-white/[0.02] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
            simulation only
          </span>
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

      {error && (
        <div className="rounded-lg border border-critical/20 bg-critical/[0.05] px-4 py-2.5 text-[11px] text-critical">
          {error}
        </div>
      )}

      {pending && !simulation && (
        <div className="text-[11px] text-signal">Reading the reply and running the policy…</div>
      )}

      {simulation && (
        <div className="grid gap-4 xl:grid-cols-3">
          <div className="card overflow-hidden">
            <div className="border-b border-line-soft px-4 py-3">
              <div className="label">Inbound message</div>
              <div className="mt-1 text-[12px] font-medium text-paper">{simulation.message.subject}</div>
              <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                from {simulation.message.from} · {simulation.message.poNumber ?? 'no PO'}
              </div>
            </div>
            <p className="px-4 py-4 text-[12px] leading-relaxed text-muted">{simulation.message.body}</p>
          </div>

          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
              <div>
                <div className="label">Classification</div>
                <div className="mt-1 text-[12px] font-medium text-paper">{simulation.classification.intent}</div>
              </div>
              <span
                className={cn(
                  'rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em]',
                  simulation.classification.suspicious
                    ? 'border-critical/30 bg-critical/[0.06] text-critical'
                    : simulation.classification.confidence >= 0.7
                      ? 'border-ok/20 bg-ok/[0.06] text-ok'
                      : 'border-high/20 bg-high/[0.06] text-high',
                )}
              >
                {simulation.classification.suspicious ? 'suspicious' : `${(simulation.classification.confidence * 100).toFixed(0)}% confident`}
              </span>
            </div>
            <div className="space-y-3 px-4 py-4">
              <Bar value={simulation.classification.confidence} suspicious={simulation.classification.suspicious} />
              <p className="text-[11px] leading-relaxed text-muted">{simulation.classification.rationale}</p>
              <div className="space-y-1.5">
                {simulation.classification.fields.date && (
                  <Field label="Date" value={simulation.classification.fields.date} />
                )}
                {simulation.classification.fields.quantities && (
                  <Field label="Quantities" value={simulation.classification.fields.quantities.join(', ')} />
                )}
                {simulation.classification.fields.prices && (
                  <Field label="Prices" value={simulation.classification.fields.prices.join(', ')} />
                )}
                {simulation.classification.fields.substituteItem && (
                  <Field label="Substitute" value={simulation.classification.fields.substituteItem} />
                )}
              </div>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
              <div>
                <div className="label">Agent decision</div>
                <div className="mt-1 text-[12px] font-medium text-paper">{simulation.decision.kind}</div>
              </div>
              <span
                className={cn(
                  'rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em]',
                  simulation.decision.requiresApproval
                    ? 'border-high/20 bg-high/[0.06] text-high'
                    : 'border-ok/20 bg-ok/[0.06] text-ok',
                )}
              >
                {simulation.decision.requiresApproval ? 'needs approval' : 'auto-applies'}
              </span>
            </div>
            <div className="space-y-3 px-4 py-4">
              <p className="text-[11px] leading-relaxed text-muted">{simulation.decision.summary}</p>
              <div className="space-y-1.5">
                {simulation.decision.effects.map((effect) => (
                  <Field key={effect.label} label={effect.label} value={effect.value} />
                ))}
              </div>
              {simulation.decision.impact && (
                <div className="grid grid-cols-2 gap-2 border-t border-line-soft pt-3">
                  <Impact label="Critical lines" value={String(simulation.decision.impact.criticalLines)} />
                  <Impact label="Shortfall units" value={String(simulation.decision.impact.shortfallUnits)} />
                  <Impact label="Backup" value={simulation.decision.impact.backupSupplier ?? 'none'} />
                  <Impact label="Above tolerance" value={String(simulation.decision.impact.toleranceExceeded)} />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="card p-5">
        <div className="label">How this maps to the SRS</div>
        <ul className="mt-3 space-y-2">
          {[
            'FR-33 — match the message to a PO by number and process it once.',
            'FR-34 — one structured classification with intent, fields and confidence.',
            'FR-35 — internal updates apply with undo; outbound replies need approval; below 0.70 is an exception.',
            'FR-42 — the policy decides whether the action can auto-apply or must wait.',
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
  );
}

function Bar({ value, suspicious }: { value: number; suspicious: boolean }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-white/[0.05]">
      <div
        className={cn('h-full rounded-full', suspicious ? 'bg-critical' : value >= 0.7 ? 'bg-ok' : 'bg-high')}
        style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }}
      />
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

function Impact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="label text-[8px]">{label}</div>
      <div className="num mt-0.5 text-[11px] text-paper">{value}</div>
    </div>
  );
}
