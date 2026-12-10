'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import { cn } from '@/components/ui';

interface LadderStep {
  value: number;
  label: string;
  description: string;
  active: boolean;
}

interface EvaluatedOrder {
  id: string;
  poNumber: string;
  status: string;
  supplierName: string;
  allowListed: boolean;
  reliability: number;
  deliveries: number;
  totalValue: number;
  emailCount: number;
  holdUntil: string | null;
  wouldAllow: boolean;
  requiresApproval: boolean;
  reasons: string[];
}

interface Overview {
  level: number;
  label: string;
  limits: {
    perOrderCap: number;
    dailyCap: number;
    minReliability: number;
    minDeliveries: number;
    holdMinutes: number;
    priceTolerancePct: number;
  };
  hardBlocks: string[];
  pendingApprovals: number;
  evaluated: EvaluatedOrder[];
  ladder: LadderStep[];
  dailySpend: number;
}

const LIMIT_FIELDS: Array<{ key: keyof Overview['limits']; label: string; step?: string }> = [
  { key: 'perOrderCap', label: 'Per-order cap' },
  { key: 'dailyCap', label: 'Daily cap' },
  { key: 'minReliability', label: 'Min reliability', step: '0.01' },
  { key: 'minDeliveries', label: 'Min deliveries' },
  { key: 'holdMinutes', label: 'Hold (minutes)' },
  { key: 'priceTolerancePct', label: 'Price tolerance %', step: '0.1' },
];

export function PolicyConsole() {
  const [data, setData] = useState<Overview | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [limits, setLimits] = useState<Overview['limits'] | null>(null);

  const refresh = useCallback(async () => {
    const overview = await apiClient.get<Overview>('/policy').catch((caught) => {
      setError(caught instanceof ApiError ? caught.message : 'Could not load the policy center.');
      return null;
    });
    if (overview) {
      setData(overview);
      setLimits(overview.limits);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function setLevel(level: number) {
    setPending(true);
    setNotice(null);
    try {
      await apiClient.put('/policy', { level });
      setNotice(`Autonomy level set to ${level}.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not change the level.');
    } finally {
      setPending(false);
    }
  }

  async function saveLimits() {
    if (!limits) return;
    setPending(true);
    setNotice(null);
    try {
      await apiClient.put('/policy', limits);
      setNotice('Limits saved.');
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not save the limits.');
    } finally {
      setPending(false);
    }
  }

  async function command(id: string, action: 'send' | 'release' | 'cancel') {
    setPending(true);
    setNotice(null);
    setError(null);
    try {
      const result = await apiClient.post<{
        allowed?: boolean;
        reasons?: string[];
        holdUntil?: string;
        released?: boolean;
        cancelled?: boolean;
      }>(`/policy/orders/${id}/${action}`);
      if (action === 'send') {
        setNotice(
          result.allowed
            ? `Send is held until ${result.holdUntil}. Cancel it or release it now.`
            : `Policy blocked the send: ${result.reasons?.join('; ')}`,
        );
      } else if (action === 'release') {
        setNotice('Held send released.');
      } else {
        setNotice('Held send cancelled; the order is back to APPROVED.');
      }
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The policy action failed.');
    } finally {
      setPending(false);
    }
  }

  if (!data || !limits) {
    return <div className="card p-6 text-[11px] text-muted">Loading the policy center…</div>;
  }

  return (
    <div className="space-y-4">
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

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {data.ladder.map((step) => (
          <button
            key={step.value}
            onClick={() => void setLevel(step.value)}
            disabled={pending}
            className={cn(
              'rounded-xl border p-4 text-left transition-colors disabled:opacity-60',
              step.active
                ? 'border-signal/40 bg-signal/[0.07]'
                : 'border-line-soft bg-white/[0.015] hover:border-line',
            )}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                level {step.value}
              </span>
              {step.active && <span className="h-1.5 w-1.5 rounded-full bg-signal" />}
            </div>
            <div className="mt-1 text-sm font-medium text-paper">{step.label}</div>
            <p className="mt-1 text-[10px] leading-relaxed text-muted">{step.description}</p>
          </button>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
            <div>
              <div className="label">Level 3 evaluation</div>
              <div className="mt-1 text-sm font-medium text-paper">
                What a policy send would do right now
              </div>
            </div>
            <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
              spend today {data.dailySpend}
            </span>
          </div>
          <div className="max-h-[560px] overflow-y-auto">
            {data.evaluated.length === 0 && (
              <div className="px-4 py-8 text-[11px] text-muted">
                No draft or open orders. Run an analysis to create a batch.
              </div>
            )}
            {data.evaluated.map((order) => {
              const held = Boolean(order.holdUntil);
              return (
                <div key={order.id} className="border-b border-line-soft px-4 py-3 last:border-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] text-paper">{order.poNumber}</span>
                        <span className="rounded-full border border-line-soft px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.08em] text-faint">
                          {order.status}
                        </span>
                      </div>
                      <div className="text-[10px] text-faint">
                        {order.supplierName} · {order.emailCount} email
                        {order.emailCount === 1 ? '' : 's'} · {order.totalValue}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {held ? (
                        <>
                          <button
                            onClick={() => void command(order.id, 'cancel')}
                            disabled={pending}
                            className="btn h-7 text-[10px]"
                          >
                            Cancel hold
                          </button>
                          <button
                            onClick={() => void command(order.id, 'release')}
                            disabled={pending}
                            className="btn btn-primary h-7 text-[10px]"
                          >
                            Release now
                          </button>
                        </>
                      ) : (
                        <button
                          onClick={() => void command(order.id, 'send')}
                          disabled={pending || data.level < 3}
                          title={data.level < 3 ? 'Set level 3 first' : undefined}
                          className="btn btn-primary h-7 text-[10px] disabled:opacity-50"
                        >
                          Send in policy
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mt-1.5 flex items-start gap-1.5">
                    <span
                      className={cn(
                        'mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full',
                        order.wouldAllow ? 'bg-ok' : 'bg-high',
                      )}
                    />
                    <p className="text-[10px] leading-relaxed text-muted">
                      {order.wouldAllow
                        ? `Allowed by policy. Supplier is allow-listed, reliability ${order.reliability}, ${order.deliveries} deliveries.`
                        : order.reasons.join('; ')}
                    </p>
                  </div>
                  {held && (
                    <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.08em] text-signal">
                      held until {new Date(order.holdUntil!).toISOString().slice(11, 16)} UTC
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="space-y-4">
          <div className="card p-4">
            <div className="flex items-center justify-between">
              <div className="label">Policy limits</div>
              <button onClick={() => void saveLimits()} disabled={pending} className="btn h-7 text-[10px]">
                Save
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {LIMIT_FIELDS.map((field) => (
                <label key={field.key} className="flex items-center justify-between gap-3 text-[10px]">
                  <span className="text-muted">{field.label}</span>
                  <input
                    value={limits[field.key]}
                    step={field.step ?? '1'}
                    inputMode="decimal"
                    onChange={(event) =>
                      setLimits((current) =>
                        current ? { ...current, [field.key]: Number(event.target.value) } : current,
                      )
                    }
                    className="w-24 rounded border border-line-soft bg-white/[0.02] px-2 py-1 text-right font-mono text-[10px] text-paper outline-none focus:border-signal/40"
                  />
                </label>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-faint">
              A send passes only when every value is inside its limit, the supplier is allow-listed
              and the order is not already pending approval.
            </p>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between">
              <div className="label">Hard blocks</div>
              <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                all levels
              </span>
            </div>
            <ul className="mt-3 space-y-1.5">
              {data.hardBlocks.map((block) => (
                <li key={block} className="flex items-center gap-2 font-mono text-[10px] text-muted">
                  <Icon name="shield" className="h-3 w-3 text-critical" />
                  {block}
                </li>
              ))}
              <li className="flex items-center gap-2 font-mono text-[10px] text-muted">
                <Icon name="shield" className="h-3 w-3 text-critical" />
                payments · new suppliers · terms · deletes
              </li>
            </ul>
          </div>

          <div className="card p-4">
            <div className="flex items-center justify-between">
              <div className="label">Approval queue</div>
              <span className="num text-[11px] text-paper">{data.pendingApprovals}</span>
            </div>
            <p className="mt-1 text-[10px] leading-relaxed text-muted">
              Level 2 sends wait here. Level 3 skips the queue only when the policy above passes; the
              hold is the safety net.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
