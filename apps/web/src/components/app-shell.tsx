'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Icon, Logo, type IconName } from '@/components/icons';
import { cn } from '@/components/ui';
import type { AgentRunSummary, SessionUser } from '@/lib/types';
import { apiClient, ApiError } from '@/lib/api';

const NAV: Array<{ href: string; label: string; icon: IconName; hint?: string }> = [
  { href: '/dashboard', label: 'Overview', icon: 'overview' },
  { href: '/inventory', label: 'Inventory', icon: 'inventory' },
  { href: '/purchase-orders', label: 'Purchase orders', icon: 'orders' },
  { href: '/approvals', label: 'Approvals', icon: 'approvals' },
  { href: '/receiving', label: 'Receiving', icon: 'orders' },
  { href: '/policy', label: 'Autonomy', icon: 'shield' },
  { href: '/telegram', label: 'Telegram', icon: 'send' },
  { href: '/copilot', label: 'Copilot', icon: 'sparkle' },
  { href: '/inbox', label: 'Inbox', icon: 'mail' },
  { href: '/agent', label: 'Agent console', icon: 'agent' },
  { href: '/suppliers', label: 'Suppliers', icon: 'truck' },
  { href: '/reports', label: 'Reports', icon: 'reports' },
  { href: '/settings', label: 'Settings', icon: 'settings' },
];

const PAGE_META: Record<string, { eyebrow: string; title: string }> = {
  '/dashboard': { eyebrow: 'Northwind Mart', title: 'Operations overview' },
  '/inventory': { eyebrow: 'Catalogue', title: 'Inventory' },
  '/purchase-orders': { eyebrow: 'Procurement', title: 'Purchase orders' },
  '/approvals': { eyebrow: 'Human in the loop', title: 'Approvals' },
  '/receiving': { eyebrow: 'Goods in', title: 'Receiving' },
  '/policy': { eyebrow: 'Autonomy', title: 'Policy center' },
  '/telegram': { eyebrow: 'Channel', title: 'Telegram' },
  '/copilot': { eyebrow: 'Decision support', title: 'Copilot' },
  '/inbox': { eyebrow: 'Inbound triage', title: 'Supplier inbox' },
  '/agent': { eyebrow: 'Autonomy', title: 'Agent console' },
  '/suppliers': { eyebrow: 'Network', title: 'Suppliers' },
  '/reports': { eyebrow: 'Briefings', title: 'Reports' },
  '/settings': { eyebrow: 'Configuration', title: 'Settings' },
};

function metaFor(pathname: string) {
  const key = Object.keys(PAGE_META)
    .filter((path) => pathname === path || pathname.startsWith(`${path}/`))
    .sort((a, b) => b.length - a.length)[0];
  return key ? PAGE_META[key] : { eyebrow: 'StockPilot', title: 'Console' };
}

export function AppShell({
  user,
  pendingApprovals,
  lastRun,
  aiMode,
  children,
}: {
  user: SessionUser;
  pendingApprovals: number;
  lastRun: AgentRunSummary | null;
  aiMode: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const meta = metaFor(pathname);

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function logout() {
    await apiClient.post('/auth/logout').catch(() => undefined);
    router.replace('/login');
    router.refresh();
  }

  return (
    <div className="relative z-10 flex min-h-screen">
      {/* Sidebar */}
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 flex w-[236px] flex-col border-r border-line-soft bg-ink/95 backdrop-blur-xl transition-transform duration-200 lg:translate-x-0',
          mobileOpen ? 'translate-x-0' : '-translate-x-full',
        )}
      >
        <div className="flex h-16 items-center gap-2.5 border-b border-line-soft px-5">
          <Logo className="h-7 w-7" />
          <div className="leading-none">
            <div className="text-[13px] font-semibold tracking-tight text-paper">StockPilot</div>
            <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.16em] text-faint">
              {user.company}
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4">
          <div className="label px-2 pb-2">Workspace</div>
          <ul className="space-y-0.5">
            {NAV.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    className={cn(
                      'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] transition-colors',
                      active
                        ? 'bg-white/[0.055] text-paper'
                        : 'text-muted hover:bg-white/[0.025] hover:text-paper',
                    )}
                  >
                    <Icon
                      name={item.icon}
                      className={cn('h-4 w-4 shrink-0', active ? 'text-signal' : 'text-faint group-hover:text-muted')}
                    />
                    <span className="flex-1">{item.label}</span>
                    {item.href === '/approvals' && pendingApprovals > 0 && (
                      <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-signal px-1.5 font-mono text-[10px] font-semibold text-ink">
                        {pendingApprovals}
                      </span>
                    )}
                    {active && <span className="h-1 w-1 rounded-full bg-signal" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="border-t border-line-soft p-3">
          <button
            onClick={() => setPaletteOpen(true)}
            className="mb-2 flex w-full items-center gap-2 rounded-lg border border-line-soft bg-white/[0.02] px-2.5 py-2 text-left text-xs text-muted transition-colors hover:border-line hover:text-paper"
          >
            <Icon name="command" className="h-3.5 w-3.5 text-faint" />
            <span className="flex-1">Ask the agent…</span>
            <kbd className="rounded border border-line bg-ink px-1 font-mono text-[9px] text-faint">⌘K</kbd>
          </button>

          <div className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-full border border-line bg-panel2 text-[11px] font-semibold text-paper">
              {user.name
                .split(' ')
                .slice(0, 2)
                .map((part) => part[0])
                .join('')}
            </div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[12px] font-medium text-paper">{user.name}</div>
              <div className="truncate font-mono text-[9px] uppercase tracking-[0.12em] text-faint">
                {user.role.toLowerCase()} · {aiMode}
              </div>
            </div>
            <button
              onClick={logout}
              className="rounded-md p-1.5 text-faint transition-colors hover:bg-white/[0.04] hover:text-paper"
              aria-label="Sign out"
            >
              <Icon name="logout" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {mobileOpen && (
        <button
          className="fixed inset-0 z-30 bg-ink/70 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        />
      )}

      {/* Main */}
      <div className="flex min-h-screen w-full flex-col lg:pl-[236px]">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line-soft bg-ink/80 px-4 backdrop-blur-xl sm:px-6">
          <button
            className="rounded-md p-1.5 text-muted hover:bg-white/[0.04] hover:text-paper lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
          >
            <Icon name="menu" className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1">
            <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-faint">{meta.eyebrow}</div>
            <h1 className="truncate text-[15px] font-medium tracking-[-0.01em] text-paper">{meta.title}</h1>
          </div>

          <div className="hidden items-center gap-2 md:flex">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line-soft bg-white/[0.02] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-ok" />
              {aiMode === 'gemini' ? 'Gemini live' : 'Template mode'}
            </span>
            {lastRun && (
              <span className="hidden items-center gap-1.5 rounded-full border border-line-soft bg-white/[0.02] px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-muted xl:inline-flex">
                <Icon name="clock" className="h-3 w-3 text-faint" />
                Last sweep {new Date(lastRun.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
              </span>
            )}
          </div>

          <button
            onClick={() => setPaletteOpen(true)}
            className="flex items-center gap-2 rounded-lg border border-line-soft bg-white/[0.02] px-2.5 py-1.5 text-xs text-muted transition-colors hover:border-line hover:text-paper"
          >
            <Icon name="sparkle" className="h-3.5 w-3.5 text-signal" />
            <span className="hidden sm:inline">Ask agent</span>
            <kbd className="hidden rounded border border-line bg-ink px-1 font-mono text-[9px] text-faint sm:inline">⌘K</kbd>
          </button>

          <Link
            href="/approvals"
            className="relative rounded-lg border border-line-soft bg-white/[0.02] p-2 text-muted transition-colors hover:border-line hover:text-paper"
            aria-label="Pending approvals"
          >
            <Icon name="bell" className="h-4 w-4" />
            {pendingApprovals > 0 && (
              <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-signal px-1 font-mono text-[9px] font-semibold text-ink">
                {pendingApprovals}
              </span>
            )}
          </Link>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-[1320px]">{children}</div>
        </main>

        <footer className="border-t border-line-soft px-6 py-4">
          <div className="mx-auto flex max-w-[1320px] flex-wrap items-center justify-between gap-2 text-[10px] text-faint">
            <span className="font-mono uppercase tracking-[0.12em]">
              StockPilot · deterministic engine + Gemini narration
            </span>
            <span>Built for the brain3.ai full-stack assignment</span>
          </div>
        </footer>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(href) => {
          setPaletteOpen(false);
          router.push(href);
        }}
      />
    </div>
  );
}

const SUGGESTIONS = [
  'Handle all inventory shortages.',
  'Which SKUs will stock out first?',
  'Chase late suppliers.',
  'What should I reorder this week?',
];

function CommandPalette({
  open,
  onClose,
  onNavigate,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: (href: string) => void;
}) {
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ runId: string; headline: string; status: string } | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setResult(null);
    setText('');
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    if (open) window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const run = useCallback(async () => {
    if (text.trim().length < 3) return;
    setPending(true);
    setError(null);
    try {
      const response = await apiClient.post<{
        intent: { interpretation: string };
        run: { id: string; headline: string | null; status: string };
      }>('/agent/commands', { text });
      setResult({
        runId: response.run.id,
        headline: response.intent.interpretation,
        status: response.run.status,
      });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The agent could not be reached.');
    } finally {
      setPending(false);
    }
  }, [text]);

  const showEmpty = useMemo(() => text.trim().length === 0, [text]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
      <button className="absolute inset-0 bg-ink/75 backdrop-blur-sm" onClick={onClose} aria-label="Close command bar" />
      <div className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-line bg-panel shadow-[0_30px_90px_-20px_rgba(0,0,0,0.9)] animate-in">
        <div className="flex items-center gap-2 border-b border-line-soft px-4 py-3">
          <Icon name="sparkle" className="h-4 w-4 text-signal" />
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">Agent command</span>
          <span className="ml-auto font-mono text-[9px] uppercase tracking-[0.12em] text-faint">esc</span>
        </div>

        <textarea
          ref={inputRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void run();
            }
          }}
          rows={3}
          placeholder="e.g. Handle all inventory shortages."
          className="w-full resize-none bg-transparent px-4 py-3 text-[15px] leading-relaxed text-paper outline-none placeholder:text-faint"
        />

        {showEmpty && (
          <div className="flex flex-wrap gap-1.5 border-t border-line-soft px-4 py-3">
            {SUGGESTIONS.map((suggestion) => (
              <button
                key={suggestion}
                onClick={() => setText(suggestion)}
                className="rounded-full border border-line-soft bg-white/[0.02] px-2.5 py-1 text-[11px] text-muted transition-colors hover:border-line hover:text-paper"
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}

        {error && (
          <div className="border-t border-critical/20 bg-critical/[0.05] px-4 py-2.5 text-xs text-critical">{error}</div>
        )}

        {result && (
          <div className="border-t border-line-soft bg-white/[0.015] px-4 py-3">
            <div className="label mb-1">Agent interpretation</div>
            <p className="text-[13px] text-paper">{result.headline}</p>
            <button
              onClick={() => onNavigate(`/agent/runs/${result.runId}`)}
              className="btn btn-primary mt-3 h-8 text-xs"
            >
              Open the run <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-line-soft px-4 py-2.5">
          <span className="text-[10px] text-faint">
            Gemini interprets · the deterministic engine calculates. Nothing sends without approval.
          </span>
          <button onClick={() => void run()} className="btn btn-primary h-8 text-xs" disabled={pending || text.trim().length < 3}>
            {pending ? 'Thinking…' : 'Run'}
            {!pending && <Icon name="send" className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
