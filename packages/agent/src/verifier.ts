import type { VerificationResult } from './types';
import { checkGrounding } from './grounding';

/**
 * The verifier (SRS FR-19).
 *
 * It runs after the planner produces final text and before anything is shown.
 * The loop is responsible for the "regenerate once" policy; this module only
 * answers one question: is every claim in this text traceable to a tool result?
 */
export function verifyText(text: string, toolResults: unknown[]): VerificationResult {
  return checkGrounding(text, toolResults);
}

/** Text used when regeneration still fails; it makes no factual claims. */
export function templateFallback(reason: string): string {
  return `I could not produce a fully grounded answer this run (${reason}). The drafts and exceptions from the completed steps are still available for review. No new numbers were generated.`;
}
