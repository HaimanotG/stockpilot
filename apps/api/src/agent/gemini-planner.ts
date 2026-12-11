import { Logger } from '@nestjs/common';
import type {
  AgentStep,
  Planner,
  PlannerDecision,
  PlannerRequest,
  ToolManifest,
} from '@stockpilot/agent';
import { appConfig } from '../config/app-config';
import { thinkingConfig } from '../ai/gemini-config';

/**
 * Gemini function-calling planner (SRS FR-17, FR-21).
 *
 * The runtime already owns validation, budgets, policy and grounding. This class
 * only decides what to do next: it exposes the same tool manifest the
 * deterministic planners see as Gemini function declarations and turns a
 * `functionCall` back into a `PlannerDecision`.
 *
 * It is deliberately best-effort. Any transport, schema or parse failure hands
 * the rest of the run to the deterministic planner so the demo never stalls and
 * the numbers never change.
 */

export type GeminiPlannerMode = 'analysis' | 'copilot';

export interface GeminiPlannerOptions {
  mode: GeminiPlannerMode;
  fallback: Planner;
  /** Tools that must run before a final answer in analysis mode. */
  requiredTools?: string[];
}

interface GeminiPart {
  text?: string;
  functionCall?: { name?: string; args?: Record<string, unknown> };
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  usageMetadata?: { totalTokenCount?: number };
  error?: { message?: string };
}

const logger = new Logger('GeminiPlanner');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const ANALYSIS_SYSTEM = [
  'You are the planning half of StockPilot, an inventory and procurement agent.',
  'You cannot compute business numbers. Every quantity, price, date, SKU and identifier must come from a tool result.',
  'Choose one tool per turn, observe the result, then decide the next step.',
  'For a daily replenishment review you must call get_portfolio_summary, draft_purchase_orders, get_open_orders and find_anomalies before writing a final answer.',
  'If the goal states a cash budget, pass it to draft_purchase_orders as budget.',
  'send_email, create_calendar_event, send_telegram and confirm_receipt are approval-gated and are not available to you.',
  'When the required tools have run, write a short 2-4 sentence brief using only values present in the tool results. Say explicitly that the drafted orders wait for owner approval.',
].join(' ');

const COPILOT_SYSTEM = [
  "You are StockPilot's read-only decision copilot. The owner asks a question in free text.",
  'Call the smallest set of read tools that can answer it. You may call several tools over several turns.',
  'Never invent or compute a number: quote only values present in tool results.',
  'Draft and external tools are not available in this run.',
  'When you have enough evidence, answer in 1-4 sentences. If a required detail (supplier, days, budget or SKU) is missing, ask one short clarifying question instead of guessing.',
].join(' ');

export class GeminiPlanner implements Planner {
  private fallbackActive = false;

  constructor(private readonly options: GeminiPlannerOptions) {}

  /** What the trace should report: Gemini only while it is actually driving. */
  get engine(): 'gemini' | 'deterministic' {
    return this.fallbackActive ? 'deterministic' : 'gemini';
  }

  async next(request: PlannerRequest): Promise<PlannerDecision> {
    if (this.fallbackActive || !appConfig.gemini.apiKey) {
      return this.options.fallback.next(request);
    }

    try {
      return await this.askGemini(request);
    } catch (error) {
      this.fallbackActive = true;
      logger.warn(
        `Gemini planner handed the run to the deterministic planner: ${messageOf(error)}`,
      );
      return this.options.fallback.next(request);
    }
  }

  private async askGemini(request: PlannerRequest): Promise<PlannerDecision> {
    const counts = countTools(request.history);
    const executed = new Set(counts.keys());
    const required = this.options.mode === 'analysis' ? (this.options.requiredTools ?? []) : [];
    const unmet = required.filter((tool) => !executed.has(tool));
    const totalCalls = [...counts.values()].reduce((sum, count) => sum + count, 0);

    // A tool that already ran twice rarely returns new evidence; and once the
    // run is near the loop's 12-call ceiling it must answer before the budget
    // cuts the brief off entirely.
    // Copilot is read-only (FR-21); the daily review may read and draft but
    // never touch an external effect — class X is always the loop's decision.
    const available = request.tools
      .filter((tool) => (this.options.mode === 'copilot' ? tool.class === 'R' : tool.class !== 'X'))
      .filter((tool) => (counts.get(tool.name) ?? 0) < 2);
    const stopExploring = available.length === 0 || totalCalls >= 10;

    const declarations = available.map(toFunctionDeclaration);
    const system = this.options.mode === 'analysis' ? ANALYSIS_SYSTEM : COPILOT_SYSTEM;
    const prompt = [
      `Goal: ${request.goal}`,
      '',
      'Observations so far:',
      formatHistory(request.history),
      '',
      stopExploring
        ? 'You have enough evidence. Answer now using only values from the observations; do not request more tools.'
        : unmet.length > 0
          ? `The review is not finished. Prefer the next required tool (missing: ${unmet.join(', ')}), then the evidence you still need.`
          : 'Decide the next step. Call a tool if you need more evidence; otherwise answer with a grounded final message.',
    ].join('\n');

    const contents: GeminiContent[] = [{ role: 'user', parts: [{ text: prompt }] }];

    const first = await this.callGemini({
      system,
      contents,
      declarations,
      mode: stopExploring ? 'NONE' : 'AUTO',
    });

    if (first.call) return this.callDecision(first);
    if (first.text && unmet.length === 0) return { kind: 'final', text: first.text, tokens: first.tokens };
    if (!first.text) {
      throw new Error(`Gemini returned no function call or text (${first.finishReason ?? 'unknown'})`);
    }

    // The model tried to finish before the required reads/drafts ran. One
    // corrective turn narrows it to the next missing tool, so the brief can
    // never claim a review that did not happen.
    const nextRequired = unmet[0];
    const corrective: GeminiContent[] = [
      ...contents,
      { role: 'model', parts: [{ text: first.text }] },
      {
        role: 'user',
        parts: [{ text: `The review still needs ${nextRequired}. Call ${nextRequired} now.` }],
      },
    ];

    const forced = await this.callGemini({
      system,
      contents: corrective,
      declarations,
      mode: 'ANY',
      allowed: [nextRequired],
    }).catch(() => null);

    if (forced?.call) return this.callDecision(forced);
    if (forced?.text) return { kind: 'final', text: forced.text, tokens: forced.tokens };
    return { kind: 'final', text: first.text, tokens: first.tokens };
  }

  private callDecision(result: GeminiCallResult): PlannerDecision {
    return {
      kind: 'call',
      call: { tool: result.call!.tool, args: result.call!.args },
      reasoning: `gemini selected ${result.call!.tool}`,
      tokens: result.tokens,
    };
  }

  private async callGemini(input: {
    system: string;
    contents: GeminiContent[];
    declarations: unknown[];
    mode: 'AUTO' | 'ANY' | 'NONE';
    allowed?: string[];
  }): Promise<GeminiCallResult> {
    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: input.system }] },
      contents: input.contents,
      generationConfig: {
        temperature: 0.15,
        maxOutputTokens: 2048,
        ...thinkingConfig(),
      },
    };

    if (input.declarations.length > 0) {
      body.tools = [{ functionDeclarations: input.declarations }];
      body.toolConfig = {
        functionCallingConfig: {
          mode: input.mode,
          ...(input.allowed ? { allowedFunctionNames: input.allowed } : {}),
        },
      };
    }

    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await fetch(
          `${appConfig.gemini.baseUrl}/models/${appConfig.gemini.model}:generateContent?key=${appConfig.gemini.apiKey}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(25_000),
          },
        );

        if ((response.status === 429 || response.status >= 500) && attempt === 0) {
          await sleep(1500);
          continue;
        }
        if (!response.ok) {
          const detail = await response.text();
          throw new Error(`Gemini HTTP ${response.status}: ${detail.slice(0, 300)}`);
        }

        const json = (await response.json()) as GeminiResponse;
        const finishReason = json.candidates?.[0]?.finishReason;
        if (finishReason === 'MAX_TOKENS') {
          throw new Error('Gemini planner response was truncated at maxOutputTokens');
        }
        const parts = json.candidates?.[0]?.content?.parts ?? [];
        const call = parts.find((part) => part.functionCall?.name)?.functionCall;
        const text = parts
          .map((part) => part.text ?? '')
          .join('')
          .trim();

        return {
          call: call?.name ? { tool: call.name, args: (call.args ?? {}) as Record<string, unknown> } : null,
          text,
          tokens: json.usageMetadata?.totalTokenCount,
          finishReason: json.candidates?.[0]?.finishReason,
        };
      } catch (error) {
        lastError = error as Error;
        if (attempt === 0) {
          await sleep(1000);
          continue;
        }
      }
    }

    throw lastError ?? new Error('Gemini planner failed');
  }
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

interface GeminiCallResult {
  call: { tool: string; args: Record<string, unknown> } | null;
  text: string;
  tokens?: number;
  finishReason?: string;
}

// ---------------------------------------------------------------------------
// Manifest -> Gemini function declarations
// ---------------------------------------------------------------------------

function toFunctionDeclaration(tool: ToolManifest) {
  return {
    name: tool.name,
    description: tool.description,
    parameters: sanitizeSchema(tool.parameters),
  };
}

/**
 * Gemini accepts an OpenAPI subset. Zod emits `$schema` and
 * `additionalProperties`, which the API rejects, so strip them and normalise
 * nullable unions.
 */
function sanitizeSchema(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') return { type: 'object' };
  const node = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const key of [
    'type',
    'format',
    'description',
    'enum',
    'items',
    'properties',
    'required',
    'minimum',
    'maximum',
    'minItems',
    'maxItems',
    'minLength',
    'maxLength',
    'pattern',
  ]) {
    if (node[key] === undefined) continue;
    if (key === 'items') {
      out.items = sanitizeSchema(node.items);
    } else if (key === 'properties' && node.properties && typeof node.properties === 'object') {
      const properties: Record<string, unknown> = {};
      for (const [name, schema] of Object.entries(node.properties as Record<string, unknown>)) {
        properties[name] = sanitizeSchema(schema);
      }
      out.properties = properties;
    } else {
      out[key] = node[key];
    }
  }

  if (Array.isArray(node.type) && node.type.includes('null')) {
    out.type = node.type.find((entry) => entry !== 'null') ?? 'string';
    out.nullable = true;
  }

  const union = Array.isArray(node.anyOf)
    ? node.anyOf
    : Array.isArray(node.oneOf)
      ? node.oneOf
      : null;
  if (union) {
    const nonNull = union.filter(
      (entry) => !(entry && typeof entry === 'object' && (entry as Record<string, unknown>).type === 'null'),
    );
    if (nonNull.length === 1) {
      Object.assign(out, sanitizeSchema(nonNull[0]));
      out.nullable = true;
    } else if (nonNull.length > 1) {
      out.anyOf = nonNull.map(sanitizeSchema);
    }
  }

  if (!out.type && !out.anyOf && !out.properties) out.type = 'object';
  return out;
}

// ---------------------------------------------------------------------------
// History as a compact observation log
// ---------------------------------------------------------------------------

function countTools(history: AgentStep[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const step of history) {
    if (step.phase === 'act' && step.status === 'ok' && step.tool) {
      counts.set(step.tool, (counts.get(step.tool) ?? 0) + 1);
    }
  }
  return counts;
}

function formatHistory(history: AgentStep[]): string {
  if (history.length === 0) return 'No tools called yet.';

  const lines: string[] = [];
  for (const step of history) {
    if (step.phase === 'act' && step.status === 'ok' && step.tool) {
      lines.push(
        `- ${step.tool}(${JSON.stringify(step.args ?? {})}) => ${truncate(JSON.stringify(step.result ?? null))}`,
      );
      continue;
    }
    if (step.status === 'error' || step.status === 'blocked') {
      const label = `${step.phase}${step.tool ? ` ${step.tool}` : ''}`;
      lines.push(`- ${label} ${step.status}: ${truncate(step.error ?? step.notes ?? 'no detail', 400)}`);
    }
  }
  return lines.join('\n') || 'No tools called yet.';
}

function truncate(text: string, max = 4000): string {
  return text.length <= max ? text : `${text.slice(0, max)}… (truncated)`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
