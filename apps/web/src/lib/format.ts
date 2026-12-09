import type { Risk } from './types';

export function money(value: number, compact = false): string {
  if (!Number.isFinite(value)) return '—';
  if (compact && Math.abs(value) >= 1000) {
    return `$${new Intl.NumberFormat('en-US', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value)}`;
  }
  return `$${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(value))}`;
}

export function num(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value);
}

export function pct(value: number, digits = 0): string {
  const sign = value > 0 ? '+' : '';
  return `${sign}${(value * 100).toFixed(digits)}%`;
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso.length <= 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    timeZone: iso.length <= 10 ? 'UTC' : undefined,
  }).format(date);
}

export function dateLong(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso.length <= 10 ? `${iso}T00:00:00Z` : iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: iso.length <= 10 ? 'UTC' : undefined,
  }).format(date);
}

export function timeShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return `${dateShort(iso)}, ${timeShort(iso)}`;
}

export function duration(start: string, end: string | null): string {
  if (!end) return 'running';
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.round(ms / 60_000)}m`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export const RISK_LABEL: Record<Risk, string> = {
  CRITICAL: 'Critical',
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
};

export function riskTone(risk: Risk): { text: string; bg: string; border: string; dot: string } {
  switch (risk) {
    case 'CRITICAL':
      return {
        text: 'text-critical',
        bg: 'bg-critical/10',
        border: 'border-critical/25',
        dot: 'bg-critical',
      };
    case 'HIGH':
      return { text: 'text-high', bg: 'bg-high/10', border: 'border-high/25', dot: 'bg-high' };
    case 'MEDIUM':
      return { text: 'text-medium', bg: 'bg-medium/10', border: 'border-medium/25', dot: 'bg-medium' };
    default:
      return { text: 'text-muted', bg: 'bg-white/[0.03]', border: 'border-line', dot: 'bg-faint' };
  }
}

export function statusTone(status: string): { text: string; bg: string; border: string } {
  switch (status) {
    case 'SENT':
    case 'COMPLETED':
    case 'CONNECTED':
    case 'APPROVED':
    case 'RECEIVED':
      return { text: 'text-ok', bg: 'bg-ok/10', border: 'border-ok/25' };
    case 'WAITING_APPROVAL':
    case 'PENDING':
    case 'DRAFT':
    case 'DEMO_MODE':
      return { text: 'text-signal', bg: 'bg-signal/10', border: 'border-signal/25' };
    case 'FAILED':
    case 'REJECTED':
    case 'CANCELLED':
    case 'ERROR':
      return { text: 'text-critical', bg: 'bg-critical/10', border: 'border-critical/25' };
    case 'RUNNING':
      return { text: 'text-info', bg: 'bg-info/10', border: 'border-info/25' };
    default:
      return { text: 'text-muted', bg: 'bg-white/[0.03]', border: 'border-line' };
  }
}

export function statusLabel(status: string): string {
  return status
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function titleCase(value: string): string {
  return value.replace(/\b\w/g, (char) => char.toUpperCase());
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}
