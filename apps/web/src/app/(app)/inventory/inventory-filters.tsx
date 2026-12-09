'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Icon } from '@/components/icons';
import { cn } from '@/components/ui';

const RISKS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;

const SORTS = [
  { value: 'urgency', label: 'Urgency' },
  { value: 'daysOfCover', label: 'Days of cover' },
  { value: 'orderValue', label: 'Order value' },
  { value: 'velocity', label: 'Velocity' },
  { value: 'value', label: 'Stock value' },
  { value: 'name', label: 'Name' },
];

export function InventoryFilters({
  categories,
  total,
}: {
  categories: string[];
  total: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pending, startTransition] = useTransition();

  const [query, setQuery] = useState(searchParams.get('q') ?? '');
  const activeRisks = (searchParams.get('risk') ?? '').split(',').filter(Boolean);
  const category = searchParams.get('category') ?? '';
  const sort = searchParams.get('sort') ?? 'urgency';
  const actionable = searchParams.get('actionable') === 'true';

  const update = useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      const params = new URLSearchParams(searchParams.toString());
      mutate(params);
      params.delete('page');
      startTransition(() => {
        router.push(`${pathname}?${params.toString()}`);
      });
    },
    [pathname, router, searchParams],
  );

  useEffect(() => {
    setQuery(searchParams.get('q') ?? '');
  }, [searchParams]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if ((searchParams.get('q') ?? '') === query) return;
      update((params) => {
        if (query.trim()) params.set('q', query.trim());
        else params.delete('q');
      });
    }, 280);
    return () => window.clearTimeout(timer);
  }, [query, searchParams, update]);

  function toggleRisk(risk: string) {
    update((params) => {
      const set = new Set(activeRisks);
      if (set.has(risk)) set.delete(risk);
      else set.add(risk);
      if (set.size > 0) params.set('risk', [...set].join(','));
      else params.delete('risk');
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search SKU, product or category…"
            className="input pl-9"
          />
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-line-soft bg-white/[0.015] p-1">
          {RISKS.map((risk) => {
            const active = activeRisks.includes(risk);
            return (
              <button
                key={risk}
                onClick={() => toggleRisk(risk)}
                className={cn(
                  'rounded-md px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors',
                  active ? 'bg-white/[0.07] text-paper' : 'text-faint hover:text-muted',
                )}
              >
                {risk.toLowerCase()}
              </button>
            );
          })}
        </div>

        <select
          value={category}
          onChange={(event) =>
            update((params) => {
              if (event.target.value) params.set('category', event.target.value);
              else params.delete('category');
            })
          }
          className="input w-auto min-w-[150px] pr-8"
        >
          <option value="">All categories</option>
          {categories.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>

        <select
          value={sort}
          onChange={(event) =>
            update((params) => {
              params.set('sort', event.target.value);
            })
          }
          className="input w-auto min-w-[140px] pr-8"
        >
          {SORTS.map((option) => (
            <option key={option.value} value={option.value}>
              Sort: {option.label}
            </option>
          ))}
        </select>

        <button
          onClick={() =>
            update((params) => {
              if (actionable) params.delete('actionable');
              else params.set('actionable', 'true');
            })
          }
          className={cn(
            'btn h-[38px] border text-xs',
            actionable
              ? 'border-signal/40 bg-signal/10 text-signal'
              : 'border-line bg-transparent text-muted hover:text-paper',
          )}
        >
          <Icon name="filter" className="h-3.5 w-3.5" />
          Actionable only
        </button>

        {(activeRisks.length > 0 || category || query || actionable) && (
          <button
            onClick={() => startTransition(() => router.push(pathname))}
            className="btn btn-ghost h-[38px] px-2.5 text-xs"
          >
            <Icon name="close" className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] text-faint">
        <span>
          {pending ? 'Filtering…' : `${total.toLocaleString('en-US')} SKUs`}
          {activeRisks.length > 0 && ` · ${activeRisks.join(', ').toLowerCase()}`}
        </span>
        <span className="font-mono uppercase tracking-[0.1em]">click a row for the full picture</span>
      </div>
    </div>
  );
}
