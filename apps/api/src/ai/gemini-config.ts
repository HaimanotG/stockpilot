import { appConfig } from '../config/app-config';

/**
 * Thinking controls differ by model family:
 * - Gemini 3+ uses `thinkingLevel`; `LOW` is supported across the 3.x line.
 * - Gemini 2.5 uses `thinkingBudget`; 0 disables thinking.
 * - Older models do not support thinking config at all and error if it is sent.
 *
 * Thinking tokens share `maxOutputTokens` with the visible answer, so leaving a
 * high default level can truncate structured JSON output.
 */
export function thinkingConfig(model: string = appConfig.gemini.model): Record<string, unknown> {
  const major = Number(/^gemini-(\d+)/i.exec(model)?.[1] ?? 0);
  if (major >= 3) return { thinkingConfig: { thinkingLevel: 'LOW' } };
  if (model.includes('2.5')) return { thinkingConfig: { thinkingBudget: 0 } };
  return {};
}

/**
 * JSON responses carry the whole object, and thought tokens count against the
 * same cap. Schemas here allow multi-thousand-character bodies (e.g. an 8k-char
 * daily report), so the old 2400-token ceiling cut valid responses in half.
 */
export const JSON_MAX_OUTPUT_TOKENS = 8192;
