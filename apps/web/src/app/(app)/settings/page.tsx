import Link from 'next/link';
import { apiGet } from '@/lib/api-server';
import { dateTime } from '@/lib/format';
import type { AgentStatus, IntegrationsResponse, IntegrationStatus, SessionUser } from '@/lib/types';
import { Card, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon, type IconName } from '@/components/icons';
import { IntegrationActions, PolicyForm } from './settings-forms';

export const dynamic = 'force-dynamic';

const PROVIDER_ICON: Record<string, IconName> = {
  GOOGLE_SHEETS: 'sheet',
  GMAIL: 'mail',
  GOOGLE_CALENDAR: 'calendar',
  GEMINI: 'brain',
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ google?: string }>;
}) {
  const [{ google }, integrations, status, policy, { user }] = await Promise.all([
    searchParams,
    apiGet<IntegrationsResponse>('/integrations'),
    apiGet<AgentStatus>('/agent/status'),
    apiGet<{ policy: { safetyStockDays: number; reviewPeriodDays: number; riskHorizonDays: number } }>(
      '/settings/policy',
    ),
    apiGet<{ user: SessionUser }>('/auth/me'),
  ]);

  return (
    <div className="space-y-4">
      <div>
        <SectionLabel>Configuration</SectionLabel>
        <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">How the agent is wired</h2>
        <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">
          StockPilot runs real Google APIs when credentials are present and falls back to a deterministic
          demo mode otherwise. The engine is identical in both modes.
        </p>
      </div>

      {google === 'connected' && (
        <div className="rounded-lg border border-ok/30 bg-ok/[0.06] px-4 py-3 text-[11px] leading-relaxed text-ok">
          Google account connected. Sheets, Gmail and Calendar now use the live APIs.
        </div>
      )}
      {google === 'error' && (
        <div className="rounded-lg border border-critical/30 bg-critical/[0.06] px-4 py-3 text-[11px] leading-relaxed text-critical">
          Google sign-in did not complete. Re-run Connect Google and approve all requested scopes.
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card className="h-fit overflow-hidden">
          <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
            <div>
              <SectionLabel>Integrations</SectionLabel>
              <div className="mt-1 text-sm font-medium text-paper">Third-party connections</div>
            </div>
            <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">2 required APIs + Gemini</span>
          </div>
          <div className="divide-y divide-line-soft">
            {integrations.integrations.map((integration: IntegrationStatus) => (
              <div key={integration.provider} className="flex flex-wrap items-start gap-x-4 gap-y-3 px-5 py-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-white/[0.02] text-signal">
                  <Icon name={PROVIDER_ICON[integration.provider] ?? 'external'} className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-medium text-paper">{integration.label}</span>
                    <StatusBadge status={integration.status} />
                  </div>
                  <p className="mt-1 max-w-md text-[11px] leading-relaxed text-muted">{integration.detail}</p>
                  <IntegrationMeta integration={integration} />
                </div>
                <IntegrationActions integration={integration} userEmail={user.email} />
              </div>
            ))}
          </div>
          <div className="border-t border-line-soft bg-white/[0.012] px-5 py-3 text-[10px] leading-relaxed text-faint">
            Demo mode is intentional: the Postgres seed acts as a spreadsheet mirror, emails land in a local
            outbox, and calendar reminders are stored as rows. Set GOOGLE_MODE=real plus OAuth credentials to
            switch without code changes.
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex items-center justify-between">
              <SectionLabel>Inventory policy</SectionLabel>
              <Icon name="settings" className="h-3.5 w-3.5 text-faint" />
            </div>
            <p className="mt-1 mb-4 text-[11px] leading-relaxed text-muted">
              These constants feed the reorder point and target stock formulas. Changing them re-plans the
              catalogue on the next analysis.
            </p>
            <PolicyForm policy={policy.policy} />
          </Card>

          <Card className="p-5">
            <div className="flex items-center justify-between">
              <SectionLabel>Proactive schedule</SectionLabel>
              <Icon name="clock" className="h-3.5 w-3.5 text-faint" />
            </div>
            <div className="mt-3 space-y-2.5">
              <Row label="Status" value={status.scheduler.enabled ? 'Enabled' : 'Paused'} />
              <Row label="Daily analysis" value={status.scheduler.cron} mono />
              <Row label="Follow-up sweep" value="0 9 * * *" mono />
              <Row label="Timezone" value={status.scheduler.timezone} />
            </div>
            <div className="mt-3 rounded-lg border border-line-soft bg-ink/50 p-2.5">
              <div className="label mb-1">Cloud Scheduler target</div>
              <code className="break-all font-mono text-[10px] text-muted">
                POST {status.scheduler.endpoint}
              </code>
              <div className="mt-1 text-[9px] text-faint">header: x-scheduler-token</div>
            </div>
          </Card>
        </div>
      </div>

      <Card className="p-5">
        <SectionLabel>Reasoning engine</SectionLabel>
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <div>
            <div className="text-[12px] font-medium text-paper">Gemini</div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Interprets commands, explains risk, prioritises, and writes supplier emails and briefings.
            </p>
          </div>
          <div>
            <div className="text-[12px] font-medium text-paper">Deterministic core</div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Forecasts, ABC classes, cover days, reorder points, quantities, MOQ rounding and stockout dates.
            </p>
          </div>
          <div>
            <div className="text-[12px] font-medium text-paper">Approval gate</div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Nothing is emailed or scheduled until a human approves the drafted batch.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line-soft pt-3 text-[10px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <Icon name="brain" className="h-3 w-3" /> {status.ai.mode === 'gemini' ? status.ai.model : 'template fallback'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Icon name="shield" className="h-3 w-3" /> {status.pendingApprovals} pending approvals
          </span>
          <Link href="/agent" className="ml-auto text-signal hover:underline">
            Open agent console
          </Link>
        </div>
      </Card>
    </div>
  );
}

function IntegrationMeta({ integration }: { integration: IntegrationStatus }) {
  const items: Array<{ key: string; value: string; stamp?: boolean }> = [];
  if (integration.accountEmail) items.push({ key: 'account', value: integration.accountEmail });
  if (integration.lastSyncAt) {
    items.push({ key: 'import', value: `import ${dateTime(integration.lastSyncAt)}`, stamp: true });
  }
  if (integration.lastExportAt) {
    items.push({ key: 'export', value: `export ${dateTime(integration.lastExportAt)}`, stamp: true });
  }

  if (items.length === 0) return null;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[9px] text-faint">
      {items.map((item, index) => (
        <span key={item.key} className="flex items-center gap-x-2.5">
          {index > 0 && <span className="h-2.5 w-px bg-line" aria-hidden="true" />}
          <span className={item.stamp ? 'uppercase tracking-[0.08em]' : undefined}>{item.value}</span>
        </span>
      ))}
    </div>
  );
}

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[11px] text-muted">{label}</span>
      <span className={`text-[11px] text-paper ${mono ? 'font-mono' : 'num'}`}>{value}</span>
    </div>
  );
}
