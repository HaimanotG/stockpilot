'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';

const EXAMPLES = [
  'Handle all inventory shortages.',
  'Which SKUs will stock out before the weekend?',
  'Chase late suppliers.',
  'Reorder the 5 most urgent SKUs.',
  'Do we have enough cover for the frozen category?',
];

export function CommandComposer() {
  const router = useRouter();
  const [text, setText] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [interpretation, setInterpretation] = useState<{ text: string; runId: string } | null>(null);

  async function submit() {
    if (text.trim().length < 3) return;
    setPending(true);
    setError(null);
    setInterpretation(null);
    try {
      const response = await apiClient.post<{
        intent: { interpretation: string };
        run: { id: string };
      }>('/agent/commands', { text });
      setInterpretation({ text: response.intent.interpretation, runId: response.run.id });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The agent could not be reached.');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-line-soft px-4 py-3">
        <div className="flex items-center gap-2">
          <Icon name="command" className="h-3.5 w-3.5 text-signal" />
          <span className="label">Natural-language command</span>
        </div>
        <span className="font-mono text-[9px] uppercase tracking-[0.12em] text-faint">Gemini interprets · engine executes</span>
      </div>

      <div className="p-4">
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              void submit();
            }
          }}
          rows={3}
          placeholder="Tell the agent what you need. It will decide which pipeline to run."
          className="w-full resize-none bg-transparent text-[14px] leading-relaxed text-paper outline-none placeholder:text-faint"
        />

        <div className="mt-3 flex flex-wrap gap-1.5">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              onClick={() => setText(example)}
              className="rounded-full border border-line-soft bg-white/[0.02] px-2.5 py-1 text-[10px] text-muted transition-colors hover:border-line hover:text-paper"
            >
              {example}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="border-t border-critical/20 bg-critical/[0.05] px-4 py-2.5 text-[11px] text-critical">{error}</div>
      )}

      {interpretation && (
        <div className="border-t border-line-soft bg-signal/[0.02] px-4 py-3">
          <div className="label mb-1 text-signal/80">Agent interpretation</div>
          <p className="text-[12px] text-paper">{interpretation.text}</p>
          <button
            onClick={() => router.push(`/agent/runs/${interpretation.runId}`)}
            className="btn btn-primary mt-2.5 h-8 text-xs"
          >
            Open run <Icon name="arrowRight" className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-line-soft px-4 py-2.5">
        <span className="text-[10px] text-faint">Enter to run · Shift+Enter for a new line</span>
        <button onClick={() => void submit()} className="btn btn-primary h-8 text-xs" disabled={pending || text.trim().length < 3}>
          {pending ? (
            <>
              <span
                className="h-3 w-3 animate-spin rounded-full border-2"
                style={{ borderColor: 'currentColor', borderTopColor: 'transparent', opacity: 0.8 }}
              />
              Thinking…
            </>
          ) : (
            <>
              Ask agent <Icon name="send" className="h-3.5 w-3.5" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}
