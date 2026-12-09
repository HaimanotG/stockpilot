import { AppShell } from '@/components/app-shell';
import { apiGet } from '@/lib/api-server';
import type { AgentRunSummary, AgentStatus, SessionUser } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [{ user }, status] = await Promise.all([
    apiGet<{ user: SessionUser }>('/auth/me'),
    apiGet<AgentStatus>('/agent/status'),
  ]);

  const lastRun: AgentRunSummary | null = status.lastRun ?? null;

  return (
    <AppShell
      user={user}
      pendingApprovals={status.pendingApprovals}
      lastRun={lastRun}
      aiMode={status.ai.mode}
    >
      {children}
    </AppShell>
  );
}
