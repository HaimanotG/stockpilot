import Link from 'next/link';
import { apiGet } from '@/lib/api-server';
import { dateTime, duration, num, statusLabel, timeShort } from '@/lib/format';
import type { AgentRunSummary, AgentStatus } from '@/lib/types';
import { Card, SectionLabel, StatusBadge } from '@/components/ui';
import { Icon } from '@/components/icons';
import { RunAgentButton } from '@/components/run-agent-button';
import { CommandComposer } from './command-composer';

export const dynamic = 'force-dynamic';

const PHASES = ['Ingest', 'Analyse', 'Recommend', 'Draft', 'Approve', 'Execute', 'Report'];

export default async function AgentPage() {
  const [status, runs] = await Promise.all([
    apiGet<AgentStatus>('/agent/status'),
    apiGet<{ items: AgentRunSummary[]; total: number }>('/agent/runs?pageSize=12'),
  ]);

  const modes = status.integrations;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <SectionLabel>Autonomy</SectionLabel>
          <h2 className="mt-1 text-lg font-medium tracking-[-0.02em] text-paper">The agent, on the record</h2>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            Every run is logged event by event. With a Gemini key the model chooses the tools; the
            deterministic engine computes every number, then the run pauses for approval.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RunAgentButton mode="followups" label="Chase late suppliers" variant="ghost" />
          <RunAgentButton mode="analysis" label="Run analysis" />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <SectionLabel>Reasoning</SectionLabel>
            <Icon name="brain" className="h-3.5 w-3.5 text-signal" />
          </div>
          <div className="mt-2 text-sm font-medium text-paper">
            {status.ai.mode === 'gemini' ? 'Gemini live' : 'Template narration'}
          </div>
          <div className="mt-1 font-mono text-[10px] text-faint">
            {status.ai.mode === 'gemini' ? status.ai.model ?? 'gemini-2.0-flash' : 'no API key · deterministic fallbacks'}
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <SectionLabel>Scheduler</SectionLabel>
            <Icon name="clock" className="h-3.5 w-3.5 text-signal" />
          </div>
          <div className="mt-2 text-sm font-medium text-paper">
            {status.scheduler.enabled ? 'Proactive' : 'Paused'}
          </div>
          <div className="mt-1 font-mono text-[10px] text-faint">
            {status.scheduler.cron} · {status.scheduler.timezone}
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <SectionLabel>Approvals</SectionLabel>
            <Icon name="shield" className="h-3.5 w-3.5 text-signal" />
          </div>
          <div className="mt-2 text-sm font-medium text-paper">{status.pendingApprovals} pending</div>
          <div className="mt-1 font-mono text-[10px] text-faint">nothing sends without a human</div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <SectionLabel>Open orders</SectionLabel>
            <Icon name="truck" className="h-3.5 w-3.5 text-signal" />
          </div>
          <div className="mt-2 text-sm font-medium text-paper">{status.openPurchaseOrders} in flight</div>
          <div className="mt-1 font-mono text-[10px] text-faint">{num(status.skuCount)} SKUs monitored</div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <div className="space-y-4">
          <CommandComposer />

          <Card className="overflow-hidden">
            <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
              <div>
                <SectionLabel>Run history</SectionLabel>
                <div className="mt-1 text-sm font-medium text-paper">{runs.total} recorded runs</div>
              </div>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">newest first</span>
            </div>
            <div className="divide-y divide-line-soft">
              {runs.items.map((run) => (
                <Link key={run.id} href={`/agent/runs/${run.id}`} className="row-hover group flex items-center gap-3 px-5 py-3.5">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      run.status === 'COMPLETED'
                        ? 'bg-ok'
                        : run.status === 'WAITING_APPROVAL'
                          ? 'bg-signal'
                          : run.status === 'FAILED'
                            ? 'bg-critical'
                            : 'bg-info'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-faint">
                        {statusLabel(run.type)}
                      </span>
                      <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                        · {run.trigger.toLowerCase()}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-paper group-hover:text-signal">
                      {run.headline ?? run.summary ?? 'No summary'}
                    </div>
                  </div>
                  <div className="hidden text-right sm:block">
                    <div className="num text-[10px] text-muted">{timeShort(run.startedAt)}</div>
                    <div className="num text-[9px] text-faint">{duration(run.startedAt, run.finishedAt)}</div>
                  </div>
                  <StatusBadge status={run.status} />
                  <Icon name="chevronRight" className="h-3.5 w-3.5 shrink-0 text-faint group-hover:text-paper" />
                </Link>
              ))}
              {runs.items.length === 0 && (
                <div className="px-5 py-10 text-center text-xs text-muted">No runs yet. Ask the agent something.</div>
              )}
            </div>
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-5">
            <SectionLabel>Pipeline</SectionLabel>
            <ol className="mt-4 space-y-0">
              {PHASES.map((phase, index) => (
                <li key={phase} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <span className="num flex h-5 w-5 items-center justify-center rounded-full border border-line bg-white/[0.02] text-[9px] text-muted">
                      {index + 1}
                    </span>
                    {index < PHASES.length - 1 && <span className="my-1 h-5 w-px bg-line" />}
                  </div>
                  <div className="pb-2">
                    <div className="text-[12px] text-paper">{phase}</div>
                    <div className="text-[10px] text-faint">{PHASE_NOTES[phase]}</div>
                  </div>
                </li>
              ))}
            </ol>
          </Card>

          <Card className="p-5">
            <SectionLabel>Connected systems</SectionLabel>
            <div className="mt-3 space-y-2">
              {[
                { label: 'Google Sheets', value: modes.sheets, icon: 'sheet' as const },
                { label: 'Gmail', value: modes.gmail, icon: 'mail' as const },
                { label: 'Google Calendar', value: modes.calendar, icon: 'calendar' as const },
                { label: 'Gemini', value: modes.gemini, icon: 'brain' as const },
              ].map((integration) => (
                <div key={integration.label} className="flex items-center gap-2.5 rounded-lg border border-line-soft bg-white/[0.015] px-3 py-2">
                  <Icon name={integration.icon} className="h-3.5 w-3.5 text-faint" />
                  <span className="flex-1 text-[11px] text-paper">{integration.label}</span>
                  <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-ok">{integration.value}</span>
                </div>
              ))}
            </div>
            <Link href="/settings" className="mt-3 inline-flex items-center gap-1.5 text-[11px] text-signal hover:underline">
              Manage integrations <Icon name="arrowUpRight" className="h-3 w-3" />
            </Link>
          </Card>

          <Card className="p-5">
            <SectionLabel>Guardrails</SectionLabel>
            <ul className="mt-3 space-y-2">
              {[
                'The model never computes stock, velocity or quantities.',
                'Purchase orders start as DRAFT and require approval.',
                'Approval claims are atomic — no duplicate sends.',
                'Template fallbacks keep the agent useful without an API key.',
              ].map((rule) => (
                <li key={rule} className="flex gap-2 text-[11px] leading-relaxed text-muted">
                  <Icon name="check" className="mt-0.5 h-3 w-3 shrink-0 text-signal" />
                  {rule}
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      <p className="px-1 text-[10px] text-faint">
        Last run {status.lastRun ? `${dateTime(status.lastRun.startedAt)} · ${status.lastRun.status.toLowerCase()}` : 'never'} ·
        scheduler endpoint {status.scheduler.endpoint}
      </p>
    </div>
  );
}

const PHASE_NOTES: Record<string, string> = {
  Ingest: 'pull sales + stock from the spreadsheet mirror',
  Analyse: 'forecast, ABC, cover and reorder point per SKU',
  Recommend: 'quantities, supplier grouping, MOQ rounding',
  Draft: 'purchase orders and supplier emails',
  Approve: 'pause for a human decision',
  Execute: 'send email, update stock, book follow-up',
  Report: 'daily briefing written from the facts',
};
