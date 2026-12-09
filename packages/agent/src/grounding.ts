import type { GroundingClaim, VerificationResult } from './types';

/**
 * Numeric grounding (SRS FR-19 / §5.5).
 *
 * Every number, date, SKU, PO number and amount in generated text must already
 * exist in that run's tool results. The text is only ever allowed to *compose*
 * values the engine returned, never invent or round them.
 *
 * Normalisation is deliberately small and explicit:
 *   - thousands separators are dropped (`1,250.50` → 1250.5)
 *   - currency prefixes and suffixes are ignored (`ETB 1250.5` → 1250.5)
 *   - identifiers and dates are compared case-insensitively
 *   - a value must match to two decimals; rounded prose is a failure
 */

const DATE_PATTERN = /\b\d{4}-\d{2}-\d{2}(?:T[0-9:.]+Z?)?\b/g;
const IDENTIFIER_PATTERN = /\b[A-Za-z]{2,5}(?:-[A-Za-z0-9]{1,8})+\b/g;
const NUMBER_PATTERN = /-?\d[\d,]*(?:\.\d+)?/g;

interface Corpus {
  numbers: number[];
  dates: Set<string>;
  identifiers: Set<string>;
}

export function buildCorpus(results: unknown[]): Corpus {
  const corpus: Corpus = { numbers: [], dates: new Set(), identifiers: new Set() };
  for (const result of results) collect(result, corpus);
  return corpus;
}

export function extractClaims(text: string): GroundingClaim[] {
  const claims: GroundingClaim[] = [];
  let rest = text;

  for (const match of rest.match(DATE_PATTERN) ?? []) {
    claims.push({ kind: 'date', text: normaliseDate(match) });
  }
  rest = rest.replace(DATE_PATTERN, ' ');

  for (const match of identifierTokens(rest)) {
    claims.push({ kind: 'identifier', text: match.toUpperCase() });
  }
  rest = rest.replace(IDENTIFIER_PATTERN, ' ');

  for (const match of rest.match(NUMBER_PATTERN) ?? []) {
    const value = Number(match.replace(/,/g, ''));
    if (Number.isFinite(value)) claims.push({ kind: 'number', text: match });
  }

  return claims;
}

export function checkGrounding(text: string, results: unknown[]): VerificationResult {
  const corpus = buildCorpus(results);
  const claims = extractClaims(text);
  const ungrounded = claims.filter((claim) => !isGrounded(claim, corpus));
  return {
    ok: ungrounded.length === 0,
    checked: claims.length,
    ungrounded,
  };
}

function isGrounded(claim: GroundingClaim, corpus: Corpus): boolean {
  if (claim.kind === 'date') return corpus.dates.has(normaliseDate(claim.text));
  if (claim.kind === 'identifier') return corpus.identifiers.has(claim.text.toUpperCase());
  const value = Number(claim.text.replace(/,/g, ''));
  return corpus.numbers.some((candidate) => Math.abs(candidate - value) < 0.005);
}

function collect(value: unknown, corpus: Corpus): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) corpus.numbers.push(value);
    return;
  }
  if (typeof value === 'string') {
    collectString(value, corpus);
    return;
  }
  if (value instanceof Date) {
    corpus.dates.add(normaliseDate(value.toISOString()));
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item, corpus);
    return;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) collect(item, corpus);
  }
}

function collectString(text: string, corpus: Corpus): void {
  for (const match of text.match(DATE_PATTERN) ?? []) corpus.dates.add(normaliseDate(match));
  for (const match of identifierTokens(text)) corpus.identifiers.add(match.toUpperCase());
  const withoutIdentifiers = text.replace(IDENTIFIER_PATTERN, ' ').replace(DATE_PATTERN, ' ');
  for (const match of withoutIdentifiers.match(NUMBER_PATTERN) ?? []) {
    const value = Number(match.replace(/,/g, ''));
    if (Number.isFinite(value)) corpus.numbers.push(value);
  }
}

/**
 * Identifier-shaped tokens that contain a digit. The digit requirement keeps
 * hyphenated prose ("plan-act", "cross-sell") out of the claim set.
 */
function identifierTokens(text: string): string[] {
  return (text.match(IDENTIFIER_PATTERN) ?? []).filter((token) => /\d/.test(token));
}

function normaliseDate(value: string): string {
  return value.slice(0, 10);
}

/** Human-readable summary used in the regeneration note shown to the planner. */
export function describeUngrounded(claims: GroundingClaim[]): string {
  return claims
    .map((claim) => `${claim.kind} "${claim.text}"`)
    .join(', ');
}
