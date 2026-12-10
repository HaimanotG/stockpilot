import { money, num } from '@/lib/format';
import type { RoiReport } from '@/lib/types';
import { Card, SectionLabel } from './ui';
import { Icon } from './icons';

/**
 * The backtest headline (SRS §10.9, FR-47): engine against baseline over the
 * same 90 days, the four §2.2 targets, and the assumptions beside the numbers.
 */
export function RoiCard({ roi }: { roi: RoiReport }) {
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line-soft px-5 py-4">
        <div>
          <SectionLabel>Backtest · {roi.days}-day replay</SectionLabel>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="num text-2xl font-medium tracking-[-0.03em] text-signal">
              {money(roi.capitalFreed, true)}
            </span>
            <span className="text-xs text-muted">capital freed versus the 7/14-day baseline</span>
          </div>
          <div className="mt-1 text-[11px] text-muted">
            {money(roi.revenueProtected, true)} revenue protected · {num(roi.skus)} SKUs ·{' '}
            <span className={roi.meetsTargets ? 'text-ok' : 'text-high'}>
              {roi.meetsTargets ? 'all four targets met' : 'targets not all met'}
            </span>
          </div>
        </div>
        <a
          href="/api/backend/dashboard/roi.csv"
          className="btn btn-ghost h-8 text-[11px]"
          download="stockpilot-roi.csv"
        >
          <Icon name="reports" className="h-3.5 w-3.5" />
          Export CSV
        </a>
      </div>

      <div className="grid gap-px bg-line-soft sm:grid-cols-2">
        {roi.targets.map((target) => (
          <div key={target.key} className="bg-panel px-5 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted">{target.label}</span>
              <span
                className={`font-mono text-[9px] uppercase tracking-[0.1em] ${
                  target.met ? 'text-ok' : 'text-high'
                }`}
              >
                {target.met ? 'met' : 'missed'}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="num text-sm text-paper">{target.actual}</span>
              <span className="num text-[10px] text-faint">target {target.target}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 border-t border-line-soft px-5 py-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <div className="label">Engine vs baseline</div>
          <Row label="Fill rate" engine={`${(roi.engine.fillRate * 100).toFixed(1)}%`} baseline={`${(roi.baseline.fillRate * 100).toFixed(1)}%`} />
          <Row label="Stockout-days" engine={num(roi.engine.stockoutDays)} baseline={num(roi.baseline.stockoutDays)} />
          <Row label="Inventory value" engine={money(roi.engine.inventoryValue, true)} baseline={money(roi.baseline.inventoryValue, true)} />
        </div>
        <div>
          <div className="label">Assumptions</div>
          <ul className="mt-1.5 space-y-1">
            {roi.assumptions.map((assumption) => (
              <li key={assumption.label} className="text-[10px] leading-relaxed text-faint">
                <span className="text-muted">{assumption.label}:</span> {assumption.value}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}

function Row({ label, engine, baseline }: { label: string; engine: string; baseline: string }) {
  return (
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-muted">{label}</span>
      <span className="num text-paper">
        {engine} <span className="text-faint">vs {baseline}</span>
      </span>
    </div>
  );
}
