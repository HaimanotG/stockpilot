import { z } from 'zod';
import type { ToolClass, ToolDefinition, ToolManifest } from './types';

/**
 * The tool registry (SRS FR-16).
 *
 * Every tool declares its class (R / D / X), a Zod schema for its arguments and
 * one for its result, and a handler. The planner only ever sees the manifest;
 * the loop is what validates and executes. Unknown tools and class X tools are
 * never dispatched from here by themselves — the loop and the policy decide.
 */
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition<unknown, unknown>>();

  register<Args, Result>(tool: ToolDefinition<Args, Result>): this {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool ${tool.name} is already registered`);
    }
    this.tools.set(tool.name, tool as unknown as ToolDefinition<unknown, unknown>);
    return this;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): ToolDefinition<unknown, unknown> | undefined {
    return this.tools.get(name);
  }

  list(): ToolDefinition<unknown, unknown>[] {
    return [...this.tools.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** JSON-schema view for the planner, without handlers. */
  manifest(): ToolManifest[] {
    return this.list().map((tool) => ({
      name: tool.name,
      description: tool.description,
      class: tool.class,
      parameters: toJsonSchema(tool.args),
    }));
  }

  size(): number {
    return this.tools.size;
  }
}

export type Validation<Value> =
  | { ok: true; value: Value }
  | { ok: false; error: string; issues: string[] };

export function validateArgs(
  tool: ToolDefinition<unknown, unknown>,
  raw: unknown,
): Validation<unknown> {
  const parsed = tool.args.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    error: `Invalid arguments for ${tool.name}`,
    issues: issuesOf(parsed.error),
  };
}

export function validateResult(
  tool: ToolDefinition<unknown, unknown>,
  raw: unknown,
): Validation<unknown> {
  const parsed = tool.result.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  return {
    ok: false,
    error: `Invalid result from ${tool.name}`,
    issues: issuesOf(parsed.error),
  };
}

/** Stable hash of a result, used as the AgentEvent result fingerprint. */
export function resultHash(result: unknown): string {
  // FNV-1a over canonical JSON: dependency-free and stable across processes.
  const text = canonicalJson(result);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) out[key] = sortKeys(record[key]);
    return out;
  }
  return value;
}

function issuesOf(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    return `${path}${issue.message}`;
  });
}

function toJsonSchema(schema: z.ZodType): unknown {
  try {
    return z.toJSONSchema(schema, { io: 'input' });
  } catch {
    // A schema with transforms or refinements cannot always be expressed as
    // JSON schema; the planner still gets a usable object hint.
    return { type: 'object' };
  }
}

export type { ToolClass };
