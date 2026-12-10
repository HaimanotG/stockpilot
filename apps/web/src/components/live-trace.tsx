'use client';

import { useEffect, useRef, useState } from 'react';
import { timeShort } from '@/lib/format';
import type { AgentEvent } from '@/lib/types';
import { Icon, type IconName } from './icons';

const LEVEL_DOT: Record<string, string> = {
  success: 'bg-ok text-ok',
  info: 'bg-info text-info',
  warn: 'bg-high text-high',
  error: 'bg-critical text-critical',
};

const PHASE_ICON: Record<string, IconName> = {
  ingest: 'sheet',
  analyse: 'inventory',
  analyze: 'inventory',
  recommend: 'sparkle',
  suppliers: 'truck',
  reason: 'brain',
  approval: 'shield',
  draft: 'orders',
  execution: 'send',
  decision: 'shield',
  report: 'reports',
  error: 'alert',
};

/**
 * Execution trace that tails a running run over SSE (SRS §5.4, AC-4).
 * The server closes the stream with a `done` event, so the browser's automatic
 * reconnect cannot turn a finished run into a polling loop.
 */
export function LiveTrace({
  runId,
  status,
  initialEvents,
}: {
  runId: string;
  status: string;
  initialEvents: AgentEvent[];
}) {
  const [events, setEvents] = useState(initialEvents);
  const [live, setLive] = useState(status === 'RUNNING');
  const seen = useRef(new Set(initialEvents.map((event) => event.id)));

  useEffect(() => {
    if (status !== 'RUNNING') {
      setLive(false);
      return;
    }

    const lastSeq = initialEvents.length > 0 ? initialEvents[initialEvents.length - 1].seq : 0;
    const source = new EventSource(`/api/backend/agent/runs/${runId}/stream?after=${lastSeq}`);
    setLive(true);

    source.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data) as AgentEvent;
        if (!event || !event.id || seen.current.has(event.id)) return;
        seen.current.add(event.id);
        setEvents((current) => [...current, event].sort((a, b) => a.seq - b.seq));
      } catch {
        // Ignore malformed frames; the next one will re-sync from the database.
      }
    };

    source.addEventListener('done', () => {
      setLive(false);
      source.close();
    });

    source.onerror = () => {
      setLive(false);
      source.close();
    };

    return () => source.close();
  }, [runId, status, initialEvents]);

  return (
    <ol className="divide-y divide-line-soft">
      {events.map((event) => {
        const icon = PHASE_ICON[event.phase.toLowerCase()] ?? 'agent';
        const dot = LEVEL_DOT[event.level] ?? 'bg-faint text-faint';
        return (
          <li key={event.id} className="flex gap-3 px-5 py-3.5">
            <div className="flex flex-col items-center">
              <span className="num flex h-6 w-6 items-center justify-center rounded-full border border-line bg-white/[0.02] text-[9px] text-faint">
                {String(event.seq).padStart(2, '0')}
              </span>
              <span className={`mt-2 h-1.5 w-1.5 rounded-full ${dot.split(' ')[0]}`} />
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <div className="flex flex-wrap items-center gap-2">
                <Icon name={icon} className="h-3.5 w-3.5 text-faint" />
                <span className="text-[12px] font-medium text-paper">{event.title}</span>
                <span className="font-mono text-[9px] uppercase tracking-[0.1em] text-faint">
                  {event.phase} · {timeShort(event.createdAt)}
                </span>
              </div>
              {event.detail && (
                <p className="mt-1 text-[11px] leading-relaxed text-muted">{event.detail}</p>
              )}
            </div>
          </li>
        );
      })}
      {live && (
        <li className="flex items-center gap-2 px-5 py-3 text-[11px] text-signal">
          <span className="agent-dot h-1.5 w-1.5 rounded-full bg-signal" />
          Streaming live…
        </li>
      )}
    </ol>
  );
}
