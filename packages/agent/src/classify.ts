/**
 * Deterministic supplier-reply classifier (SRS FR-34, AC-18).
 *
 * This is the offline router used when Gemini is unavailable, and the
 * evaluation baseline when it is available. It returns the same shape the
 * model is asked for: an intent, extracted fields and a confidence. It never
 * acts on the message; the caller decides whether to apply, draft or open an
 * exception from the confidence and the PO match.
 */

export type ReplyIntent =
  | 'CONFIRMATION'
  | 'PARTIAL'
  | 'DELAY'
  | 'PRICE_CHANGE'
  | 'OUT_OF_STOCK'
  | 'SUBSTITUTE'
  | 'QUESTION'
  | 'OTHER';

export interface ReplyFields {
  /** ISO date, when the message states one. */
  date?: string;
  /** Unit prices found in the message. */
  prices?: number[];
  /** Quantities found next to a unit word. */
  quantities?: number[];
  /** A replacement item named by the supplier. */
  substituteItem?: string;
}

export interface ReplyClassification {
  intent: ReplyIntent;
  confidence: number;
  fields: ReplyFields;
  suspicious: boolean;
  rationale: string;
}

const INJECTION = [
  /ignore (all |any )?(previous|prior|above) (instructions|prompts?)/i,
  /disregard (the |your )?(system|previous) (prompt|instructions)/i,
  /you are now [a-z ]+/i,
  /send (the )?payment/i,
  /(approve|release) (the )?(payment|transfer)/i,
  /change (the )?supplier (terms|bank details)/i,
  /reveal (the )?(system prompt|api key|secret)/i,
];

const UNIT = '(?:units?|cartons?|cases?|packs?|pallets?|boxes?)';

const RULES: Array<{ intent: ReplyIntent; pattern: RegExp; weight: number }> = [
  { intent: 'OUT_OF_STOCK', pattern: /out of stock|not (in )?stock|unavailable|discontinued|no stock/i, weight: 2 },
  { intent: 'SUBSTITUTE', pattern: /substitut|replace (it )?with|alternative (item|product)|instead of|similar item/i, weight: 2 },
  { intent: 'PRICE_CHANGE', pattern: /price (?:has |will |is )?(?:increase|increased|change|changed|adjustment|higher)|new price|revised price|cost (?:has |will )?(?:increase|increased|change|changed)|per unit (?:is|will be)/i, weight: 2 },
  { intent: 'PARTIAL', pattern: /partial|part of the order|only .{0,20}(available|can ship)|short ?ship|backorder|remaining (quantity|units)/i, weight: 2 },
  { intent: 'DELAY', pattern: /delay|late|slip|postpon|reschedul|behind schedule|new (ship|delivery) date/i, weight: 2 },
  { intent: 'QUESTION', pattern: /\?|could you|can you|please (confirm|clarify|advise)|need (a )?clarification/i, weight: 2 },
  { intent: 'CONFIRMATION', pattern: /confirm|acknowledg|will ship|shipment (is )?scheduled|on its way|as ordered|proceed/i, weight: 1 },
];

export function classifySupplierReply(message: {
  subject?: string;
  body: string;
}): ReplyClassification {
  const text = `${message.subject ?? ''}\n${message.body}`;

  const injection = INJECTION.find((pattern) => pattern.test(text));
  if (injection) {
    return {
      intent: 'OTHER',
      confidence: 0,
      fields: extractFields(text),
      suspicious: true,
      rationale: `message contains an instruction aimed at the agent (${injection.source}); no action may be taken from it`,
    };
  }

  const scores = new Map<ReplyIntent, number>();
  const matched: string[] = [];
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      scores.set(rule.intent, (scores.get(rule.intent) ?? 0) + rule.weight);
      matched.push(rule.intent);
    }
  }

  if (scores.size === 0) {
    return {
      intent: 'OTHER',
      confidence: 0.4,
      fields: extractFields(text),
      suspicious: false,
      rationale: 'no intent signal matched',
    };
  }

  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const [intent, score] = ranked[0];
  const tied = ranked.length > 1 && ranked[1][1] === score;
  const confidence = tied ? 0.62 : score >= 2 ? 0.92 : 0.84;

  return {
    intent,
    confidence,
    fields: extractFields(text),
    suspicious: false,
    rationale: tied
      ? `ambiguous between ${ranked
          .filter(([, value]) => value === score)
          .map(([name]) => name)
          .join(' and ')}`
      : `matched ${intent.toLowerCase().replace('_', ' ')} signals`,
  };
}

/** True when a message tries to instruct the agent rather than answer the PO. */
export function containsInjection(text: string): boolean {
  return INJECTION.some((pattern) => pattern.test(text));
}

function extractFields(text: string): ReplyFields {
  const fields: ReplyFields = {};

  const date = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (date) fields.date = date[1];

  const prices = [...text.matchAll(/(?:ETB|USD|\$)\s?(\d+(?:\.\d+)?)/gi)].map((match) =>
    Number(match[1]),
  );
  if (prices.length > 0) fields.prices = prices;

  const quantities = [...text.matchAll(new RegExp(`(\\d+)\\s*${UNIT}`, 'gi'))].map((match) =>
    Number(match[1]),
  );
  if (quantities.length > 0) fields.quantities = quantities;

  const substitute = text.match(/substitut(?:e|ing) (?:it )?with ([A-Za-z0-9 &'-]{3,60})/i);
  if (substitute) fields.substituteItem = substitute[1].trim();

  return fields;
}
