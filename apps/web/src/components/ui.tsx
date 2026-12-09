import type { ReactNode } from 'react';
import type { Risk } from '@/lib/types';
import { RISK_LABEL, riskTone, statusLabel, statusTone } from '@/lib/format';
import { Icon, type IconName } from './icons';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function Card({
  children,
  className,
  hover = false,
}: {
  children: ReactNode;
  className?: string;
  hover?: boolean;
}) {
  return <div className={cn('card', hover && 'card-hover', className)}>{children}</div>;
}

export function SectionLabel({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('label', className)}>{children}</div>;
}

export function RiskBadge({ risk, showDot = true }: { risk: Risk; showDot?: boolean }) {
  const tone = riskTone(risk);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em]',
        tone.text,
        tone.bg,
        tone.border,
      )}
    >
      {showDot && <span className={cn('h-1.5 w-1.5 rounded-full', tone.dot)} />}
      {RISK_LABEL[risk]}
    </span>
  );
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const tone = statusTone(status);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.08em]',
        tone.text,
        tone.bg,
        tone.border,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', tone.text.replace('text-', 'bg-'))} />
      {statusLabel(status)}
    </span>
  );
}

export function AbcBadge({ value }: { value: 'A' | 'B' | 'C' }) {
  const tone =
    value === 'A'
      ? 'border-signal/30 bg-signal/10 text-signal'
      : value === 'B'
        ? 'border-info/25 bg-info/10 text-info'
        : 'border-line bg-white/[0.02] text-muted';
  return (
    <span className={cn('inline-flex h-5 w-5 items-center justify-center rounded border font-mono text-[10px]', tone)}>
      {value}
    </span>
  );
}

export function Stat({
  label,
  value,
  sub,
  tone = 'default',
  icon,
  className,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'default' | 'critical' | 'signal' | 'ok';
  icon?: IconName;
  className?: string;
}) {
  const valueTone =
    tone === 'critical' ? 'text-critical' : tone === 'signal' ? 'text-signal' : tone === 'ok' ? 'text-ok' : 'text-paper';
  return (
    <div className={cn('flex flex-col justify-between gap-4 p-5', className)}>
      <div className="flex items-center justify-between">
        <span className="label">{label}</span>
        {icon && <Icon name={icon} className="h-3.5 w-3.5 text-faint" />}
      </div>
      <div>
        <div className={cn('num text-[26px] leading-none font-medium tracking-[-0.03em]', valueTone)}>{value}</div>
        {sub && <div className="mt-2 text-xs text-muted">{sub}</div>}
      </div>
    </div>
  );
}

export function CoverMeter({
  days,
  leadTime,
  width = 72,
}: {
  days: number;
  leadTime: number;
  width?: number;
}) {
  const cap = Math.max(leadTime + 14, 21);
  const bounded = Math.max(0, Math.min(days, cap));
  const tone =
    days <= leadTime ? 'bg-critical' : days <= leadTime + 3 ? 'bg-high' : days <= leadTime + 7 ? 'bg-medium' : 'bg-ok';
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-1.5 overflow-hidden rounded-full bg-white/[0.06]" style={{ width }}>
        <div className={cn('h-full rounded-full', tone)} style={{ width: `${(bounded / cap) * 100}%` }} />
        <span
          className="absolute top-0 h-full w-px bg-white/35"
          style={{ left: `${(Math.min(leadTime, cap) / cap) * 100}%` }}
        />
      </div>
      <span className="num text-xs text-muted">{days >= 999 ? '∞' : `${days.toFixed(1)}d`}</span>
    </div>
  );
}

export function EmptyState({
  icon = 'box',
  title,
  body,
  action,
}: {
  icon?: IconName;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white/[0.02] text-muted">
        <Icon name={icon} className="h-4 w-4" />
      </div>
      <div className="text-sm font-medium text-paper">{title}</div>
      {body && <p className="max-w-sm text-xs leading-relaxed text-muted">{body}</p>}
      {action}
    </div>
  );
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('hairline', className)} />;
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 py-2">
      <span className="text-xs text-muted">{label}</span>
      <span className="num text-xs text-paper">{children}</span>
    </div>
  );
}
