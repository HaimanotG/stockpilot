'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import { TelegramText } from '@/components/telegram-text';
import { cn } from '@/components/ui';

interface ThreadMessage {
  id: string;
  direction: 'IN' | 'OUT';
  chatId: string;
  text: string;
  kind: string;
  createdAt: string;
}

interface Status {
  configured: boolean;
  tokenSet: boolean;
  mode: 'real' | 'demo';
  chatId: string;
  chatSource: 'console' | 'env' | 'demo';
  pendingApprovals: number;
  messages: { inbound: number; outbound: number };
  polling: {
    enabled: boolean;
    active: boolean;
    state: 'off' | 'polling' | 'webhook' | 'error';
    lastError?: string;
    lastUpdateAt?: string;
  };
  thread: ThreadMessage[];
}

interface ChatOption {
  id: string;
  label: string;
  type: string;
  source: 'selected' | 'history' | 'updates';
  messages: number;
  current: boolean;
}

interface ChatsResponse {
  current: string;
  source: 'console' | 'env' | 'demo';
  webhook: string | null;
  warnings: string[];
  items: ChatOption[];
}

interface PendingApproval {
  id: string;
  title: string;
}

export function TelegramConsole({ supplierName }: { supplierName: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const [chats, setChats] = useState<ChatsResponse | null>(null);
  const [chatDraft, setChatDraft] = useState('');
  const [text, setText] = useState('/status');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const lastMessageId = status?.thread[status.thread.length - 1]?.id;

  const refresh = useCallback(async () => {
    const [next, approvals] = await Promise.all([
      apiClient.get<Status>('/telegram/status').catch(() => null),
      apiClient
        .get<{ items: PendingApproval[] }>('/approvals?status=PENDING')
        .catch(() => ({ items: [] })),
    ]);
    if (next) setStatus(next);
    setPending(approvals.items.slice(0, 3));
  }, []);

  const loadChats = useCallback(async () => {
    const next = await apiClient.get<ChatsResponse>('/telegram/chats').catch(() => null);
    if (!next) return;
    setChats(next);
    setChatDraft((current) =>
      current && next.items.some((item) => item.id === current) ? current : next.current,
    );
  }, []);

  useEffect(() => {
    void refresh();
    void loadChats();
  }, [refresh, loadChats]);

  // Keep the newest message in view inside the thread pane, not by scrolling
  // the whole page.
  useEffect(() => {
    const node = threadRef.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
  }, [lastMessageId]);

  async function call(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      await apiClient.post(path, body);
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The Telegram action failed.');
    } finally {
      setBusy(false);
    }
  }

  async function sendCommand(command: string) {
    setBusy(true);
    setError(null);
    try {
      await apiClient.post('/telegram/inbound', { text: command });
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The command failed.');
    } finally {
      setBusy(false);
    }
  }

  async function saveChat() {
    setBusy(true);
    setError(null);
    try {
      await apiClient.put('/telegram/chat', { chatId: chatDraft });
      await refresh();
      await loadChats();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The chat could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function resetChat() {
    setBusy(true);
    setError(null);
    try {
      await apiClient.delete('/telegram/chat');
      await refresh();
      await loadChats();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The chat could not be reset.');
    } finally {
      setBusy(false);
    }
  }

  const latest = pending[0];

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[1fr_340px]">
      <div className="card flex h-[calc(100vh-14rem)] min-h-[480px] flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-line-soft px-5 py-4">
          <div>
            <div className="label">Telegram thread</div>
            <div className="mt-1 text-sm font-medium text-paper">
              {status?.configured
                ? 'Live bot'
                : status?.tokenSet
                  ? 'Bot token set — pick a chat'
                  : 'Demo bot — messages are recorded'}
            </div>
          </div>
          <span
            className={cn(
              'rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em]',
              status?.configured
                ? 'border-ok/20 bg-ok/[0.06] text-ok'
                : 'border-high/20 bg-high/[0.06] text-high',
            )}
          >
            {status?.mode ?? 'demo'}
          </span>
        </div>

        <div
          ref={threadRef}
          className="flex-1 space-y-3 overflow-y-auto overscroll-contain bg-[radial-gradient(circle_at_top,rgba(56,189,248,0.05),transparent_60%)] px-5 py-5"
        >
          {(status?.thread.length ?? 0) === 0 && (
            <div className="rounded-xl border border-line-soft bg-white/[0.015] px-4 py-4 text-[11px] text-muted">
              Send the daily brief or run a command. Every message the bot would send is stored here.
            </div>
          )}
          {status?.thread.map((message) => (
            <div
              key={message.id}
              className={cn('flex', message.direction === 'IN' ? 'justify-end' : 'justify-start')}
            >
              <div
                className={cn(
                  'max-w-[82%] whitespace-pre-wrap rounded-2xl border px-3.5 py-2.5 text-[11px] leading-relaxed',
                  message.direction === 'IN'
                    ? 'rounded-br-sm border-signal/20 bg-signal/[0.07] text-paper'
                    : 'rounded-bl-sm border-line-soft bg-panel text-muted',
                )}
              >
                <div className="mb-1 font-mono text-[8px] uppercase tracking-[0.1em] text-faint">
                  {message.direction === 'IN' ? 'owner' : 'bot'} · {message.kind.toLowerCase().replace('_', ' ')}
                </div>
                {message.direction === 'OUT' ? (
                  <TelegramText text={message.text} />
                ) : (
                  message.text
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="border-t border-line-soft px-4 py-3">
          <div className="flex items-center gap-2">
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void sendCommand(text);
                }
              }}
              placeholder="Ask “why is SKU-102 critical?” or /status, /approve <id>"
              className="min-w-0 flex-1 bg-transparent font-mono text-[12px] text-paper outline-none placeholder:text-faint"
            />
            <button
              onClick={() => void sendCommand(text)}
              disabled={busy || text.trim().length === 0}
              className="btn btn-primary h-8 text-[11px]"
            >
              Send <Icon name="send" className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      <div className="space-y-4">
        {error && (
          <div className="rounded-lg border border-critical/20 bg-critical/[0.05] px-4 py-2.5 text-[11px] text-critical">
            {error}
          </div>
        )}

        <div className="card p-4">
          <div className="label">Send</div>
          <div className="mt-3 space-y-2">
            <button onClick={() => void call('/telegram/brief')} disabled={busy} className="btn w-full justify-start text-[11px]">
              <Icon name="sparkle" className="h-3 w-3 text-signal" /> Daily brief
            </button>
            <button
              onClick={() =>
                void call('/telegram/alert', { supplierName, days: 7 })
              }
              disabled={busy}
              className="btn w-full justify-start text-[11px]"
            >
              <Icon name="alert" className="h-3 w-3 text-high" /> Delay alert · {supplierName}
            </button>
            <button onClick={() => void call('/telegram/photo')} disabled={busy} className="btn w-full justify-start text-[11px]">
              <Icon name="receipt" className="h-3 w-3 text-signal" /> Photograph a delivery note
            </button>
          </div>
        </div>

        <div className="card p-4">
          <div className="flex items-center justify-between">
            <div className="label">Pending approval</div>
            <span className="num text-[11px] text-paper">{status?.pendingApprovals ?? 0}</span>
          </div>
          {latest ? (
            <div className="mt-3 space-y-2">
              <div className="rounded-lg border border-line-soft bg-white/[0.015] px-3 py-2">
                <div className="text-[11px] text-paper">{latest.title}</div>
                <div className="mt-0.5 font-mono text-[9px] text-faint">{latest.id}</div>
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => void sendCommand(`/approve ${latest.id}`)}
                  disabled={busy}
                  className="btn btn-primary h-7 flex-1 text-[10px]"
                >
                  Approve
                </button>
                <button
                  onClick={() => void sendCommand(`/reject ${latest.id} not now`)}
                  disabled={busy}
                  className="btn h-7 flex-1 text-[10px]"
                >
                  Reject
                </button>
              </div>
              <p className="text-[10px] leading-relaxed text-faint">
                The approval is claimed atomically, so a tap here and a click in the console cannot
                both send.
              </p>
            </div>
          ) : (
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              No approval is pending. Run an analysis, then approve it here.
            </p>
          )}
        </div>

        <div className="card p-4">
          <div className="flex items-center justify-between">
            <div className="label">Config</div>
            <button
              onClick={() => void loadChats()}
              className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.08em] text-faint transition-colors hover:text-muted"
            >
              <Icon name="refresh" className="h-2.5 w-2.5" /> rescan
            </button>
          </div>

          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[10px] text-faint">Delivery chat</span>
              <span className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                {status?.chatSource ?? 'demo'}
              </span>
            </div>
            <select
              value={chatDraft}
              onChange={(event) => setChatDraft(event.target.value)}
              className="input w-full text-[11px]"
            >
              {(chats?.items.length ?? 0) === 0 && (
                <option value={status?.chatId ?? 'demo-owner'}>{status?.chatId ?? 'demo-owner'}</option>
              )}
              {chats?.items.map((chat) => (
                <option key={chat.id} value={chat.id}>
                  {chat.label === chat.id ? chat.id : `${chat.label} · ${chat.id}`}
                  {chat.type !== 'unknown' ? ` · ${chat.type}` : ''}
                  {chat.messages > 0 ? ` · ${chat.messages} msg` : ''}
                </option>
              ))}
            </select>
            <div className="mt-2 flex gap-1.5">
              <button
                onClick={() => void saveChat()}
                disabled={busy || !chatDraft || chatDraft === status?.chatId}
                className="btn btn-primary h-7 flex-1 text-[10px]"
              >
                Use this chat
              </button>
              <button
                onClick={() => void resetChat()}
                disabled={busy || status?.chatSource !== 'console'}
                className="btn h-7 text-[10px]"
              >
                Reset
              </button>
            </div>
          </div>

          <div className="mt-3 space-y-1.5 border-t border-line-soft pt-3 text-[10px]">
            <Row label="Bot token" value={status?.tokenSet ? 'set' : 'not set'} />
            <Row label="Chat" value={status?.chatId ?? 'demo-owner'} />
            <Row label="Updates" value={updatesLabel(status?.polling.state)} />
            <Row label="Inbound" value={String(status?.messages.inbound ?? 0)} />
            <Row label="Outbound" value={String(status?.messages.outbound ?? 0)} />
          </div>

          {chats?.warnings.map((warning) => (
            <p key={warning} className="mt-2 text-[10px] leading-relaxed text-high">
              {warning}
            </p>
          ))}
          <p className="mt-3 text-[10px] leading-relaxed text-faint">
            Message the bot once, then press rescan and pick that chat. Only this chat may run
            {' '}<span className="font-mono">/approve</span>; other chats are recorded but ignored.
            {' '}`TELEGRAM_CHAT_ID` stays the fallback, and Reset returns to it.
          </p>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-faint">{label}</span>
      <span className="font-mono text-paper">{value}</span>
    </div>
  );
}

function updatesLabel(state?: 'off' | 'polling' | 'webhook' | 'error'): string {
  if (state === 'polling') return 'long-poll';
  if (state === 'webhook') return 'webhook';
  if (state === 'error') return 'retrying';
  return 'off';
}
