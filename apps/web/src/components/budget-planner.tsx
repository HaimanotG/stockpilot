'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { money, num } from '@/lib/format';
import { Card, SectionLabel } from './ui';
import { Icon } from './icons';

interface BudgetPlan {
  budget: number;
  capitalRequired: number;
  withinBudget: boolean;
  totalCost: number;
  funded: { count: number; units: number; value: number; critical: number };
  unfunded: { count: number; criticalCount: number };
  unfundedCritical: Array<{
    sku: string;
    name: string;
    daysOfCover: number;
    cheapestOptionQty: number;
    cheapestOptionCost: number;
  }>;
}

/**
 * Cash-crunch what-if on the dashboard (SRS §10.5, AC-5). Shows what a budget
 * funds, what it leaves unfunded, and the cheapest option for each unfunded
 * critical SKU. One action turns the scenario into draft orders.
 */
export function BudgetPlanner({ capitalRequired }: { capitalRequired: number }) {
  const router = useRouter();
  const suggested = Math.max(1000, Math.round((capitalRequired * 0.4) / 1000) * 1000);
  const [budget, setBudget] = useState(suggested);
  const [plan, setPlan] = useState<BudgetPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      apiClient
        .get<BudgetPlan>(`/analysis/budget?budget=${budget}`)
        .then((result) => {
          if (!cancelled) {
            setPlan(result);
            setError(null);
          }
        })
        .catch((caught) => {
          if (!cancelled) setError(caught instanceof ApiError ? caught.message : 'Simulation failed.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [budget]);

  async function draft() {
    setDrafting(true);
    setError(null);
    try {
      const run = await apiClient.post<{ id: string }>('/agent/analyze', { budget });
      router.push(`/agent/runs/${run.id}`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Drafting failed.');
      setDrafting(false);
    }
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-5 py-4">
        <div>
          <SectionLabel>Cash-crunch what-if</SectionLabel>
          <div className="mt-1 text-sm font-medium text-paper">What fits in this week&apos;s cash?</div>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-muted">
          Budget
          <span className="flex items-center gap-1 rounded-lg border border-line bg-white/[0.02] px-2 py-1">
            <span className="text-faint">$</span>
            <input
              type="number"
              min={0}
              step={1000}
              value={budget}
              onChange={(event) => setBudget(Math.max(0, Number(event.target.value) || 0))}
              className="num w-24 bg-transparent text-right text-xs text-paper outline-none"
            />
          </span>
        </label>
      </div>

      <div className="grid grid-cols-3 gap-px bg-line-soft">
        <Stat label="Funded lines" value={plan ? num(plan.funded.count) : '—'} hint={plan ? `${num(plan.funded.critical)} critical` : ''} />
        <Stat label="Order value" value={plan ? money(plan.funded.value, true) : '—'} hint={plan?.withinBudget ? 'within budget' : 'over budget'} tone={plan?.withinBudget ? 'text-ok' : 'text-critical'} />
        <Stat label="Unfunded critical" value={plan ? num(plan.unfunded.criticalCount) : '—'} hint={plan ? `${num(plan.unfunded.count)} lines total` : ''} tone={plan && plan.unfunded.criticalCount > 0 ? 'text-high' : undefined} />
      </div>

      <div className="px-5 py-4">
        {loading && !plan ? (
          <div className="text-[11px] text-faint">Simulating…</div>
        ) : plan && plan.unfundedCritical.length > 0 ? (
          <>
            <div className="label mb-2">Cheapest option for each unfunded critical SKU</div>
            <div className="space-y-1.5">
              {plan.unfundedCritical.slice(0, 5).map((item) => (
                <div key={item.sku} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="min-w-0 truncate text-paper">
                    <span className="font-mono text-[10px] text-muted">{item.sku}</span> {item.name}
                  </span>
                  <span className="num shrink-0 text-high">
                    {item.cheapestOptionQty} u · {money(item.cheapestOptionCost)}
                  </span>
                </div>
              ))}
            </div>
            {plan.unfundedCritical.length > 5 && (
              <div className="mt-1.5 text-[10px] text-faint">
                + {num(plan.unfundedCritical.length - 5)} more critical lines unfunded
              </div>
            )}
          </>
        ) : (
          <div className="text-[11px] text-ok">
            Every critical SKU is funded at this budget.
          </div>
        )}

        {error && <div className="mt-2 text-[10px] text-critical">{error}</div>}

        <div className="mt-4 flex items-center justify-between gap-3 border-t border-line-soft pt-3">
          <span className="text-[10px] leading-relaxed text-faint">
            Capital required at full plan: {money(plan?.capitalRequired ?? capitalRequired, true)}
          </span>
          <button
            onClick={() => void draft()}
            className="btn btn-primary h-8 text-[11px]"
            disabled={drafting || loading || !plan || plan.funded.count === 0}
          >
            <Icon name="orders" className="h-3.5 w-3.5" />
            {drafting ? 'Drafting…' : 'Draft within budget'}
          </button>
        </div>
      </div>
    </Card>
  );
}

function Stat({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
}) {
  return (
    <div className="bg-panel px-4 py-3">
      <div className="label">{label}</div>
      <div className={`num mt-1 text-lg font-medium tracking-[-0.02em] ${tone ?? 'text-paper'}`}>{value}</div>
      {hint && <div className="mt-0.5 text-[10px] text-faint">{hint}</div>}
    </div>
  );
}
