import type {
  MatchException,
  MatchInput,
  MatchLineResult,
  MatchResult,
  MatchTolerance,
} from './types';
import { round2, round4 } from './helpers';

/**
 * Three-way match (SRS FR-38).
 *
 * Compares the PO lines, the received lines and the invoice lines, raising a
 * typed exception wherever they disagree: SHORT/OVER on quantity, WRONG_ITEM
 * when a line is not on the PO, PRICE_VARIANCE outside the unit-price
 * tolerance, MISSING_LINE when an ordered line never arrives on the invoice,
 * TOTAL_MISMATCH when the invoice total does not equal its lines, and
 * DUPLICATE_INVOICE when the number has been seen before.
 *
 * Defaults: exact quantity and 0.5% on unit price, both configurable.
 */

const DEFAULT_TOLERANCE: Required<MatchTolerance> = {
  quantityTolerance: 0,
  priceTolerancePct: 0.5,
};

export function threeWayMatch(input: MatchInput): MatchResult {
  const tolerance = { ...DEFAULT_TOLERANCE, ...(input.tolerance ?? {}) };
  const exceptions: MatchException[] = [];

  const po = new Map(input.poLines.map((line) => [line.sku, line]));
  const receipt = new Map(input.receiptLines.map((line) => [line.sku, line]));
  const invoice = new Map(input.invoiceLines.map((line) => [line.sku, line]));

  const skus = [...new Set([...po.keys(), ...receipt.keys(), ...invoice.keys()])].sort();

  for (const sku of skus) {
    const poLine = po.get(sku);
    const receiptLine = receipt.get(sku);
    const invoiceLine = invoice.get(sku);

    if (!poLine) {
      exceptions.push({
        type: 'WRONG_ITEM',
        sku,
        evidence: `${sku} appears on the receipt or invoice but not on the purchase order`,
      });
      continue;
    }

    const receivedQty = receiptLine?.quantity ?? 0;
    const invoicedQty = invoiceLine?.quantity ?? 0;

    compareQuantity(exceptions, 'receipt', sku, poLine.quantity, receivedQty, tolerance.quantityTolerance);
    if (invoiceLine) {
      compareQuantity(exceptions, 'invoice', sku, receivedQty, invoicedQty, tolerance.quantityTolerance);
    } else {
      exceptions.push({
        type: 'MISSING_LINE',
        sku,
        expected: poLine.quantity,
        actual: 0,
        evidence: `${sku} is on the purchase order but has no invoice line`,
      });
    }

    if (invoiceLine) {
      const allowed = poLine.unitPrice * (1 + tolerance.priceTolerancePct / 100);
      if (invoiceLine.unitPrice > allowed + 1e-9) {
        exceptions.push({
          type: 'PRICE_VARIANCE',
          sku,
          expected: round4(poLine.unitPrice),
          actual: round4(invoiceLine.unitPrice),
          evidence: `invoice price ${round4(invoiceLine.unitPrice)} is more than ${tolerance.priceTolerancePct}% above the PO price ${round4(poLine.unitPrice)}`,
        });
      }
    }
  }

  const expectedTotal = round2(
    input.invoiceLines.reduce((total, line) => total + line.quantity * line.unitPrice, 0),
  );
  if (input.invoiceTotal !== undefined && Math.abs(input.invoiceTotal - expectedTotal) > 0.01) {
    exceptions.push({
      type: 'TOTAL_MISMATCH',
      expected: expectedTotal,
      actual: round2(input.invoiceTotal),
      evidence: `invoice total ${round2(input.invoiceTotal)} does not equal the sum of its lines ${expectedTotal}`,
    });
  }

  if (input.invoiceNumber && input.seenInvoiceNumbers?.includes(input.invoiceNumber)) {
    exceptions.push({
      type: 'DUPLICATE_INVOICE',
      evidence: `invoice ${input.invoiceNumber} has already been processed`,
    });
  }

  const flagged = new Set(exceptions.map((exception) => exception.sku).filter(Boolean) as string[]);
  const lines: MatchLineResult[] = skus
    .filter((sku) => po.has(sku))
    .map((sku) => ({
      sku,
      poQty: po.get(sku)!.quantity,
      receivedQty: receipt.get(sku)?.quantity ?? 0,
      invoicedQty: invoice.get(sku)?.quantity ?? 0,
      poPrice: round4(po.get(sku)!.unitPrice),
      invoicePrice: round4(invoice.get(sku)?.unitPrice ?? 0),
      status: flagged.has(sku) ? 'EXCEPTION' : 'MATCHED',
    }));

  return {
    ok: exceptions.length === 0,
    lines,
    exceptions,
    invoiceTotal: round2(input.invoiceTotal ?? expectedTotal),
    expectedTotal,
  };
}

function compareQuantity(
  exceptions: MatchException[],
  source: 'receipt' | 'invoice',
  sku: string,
  expected: number,
  actual: number,
  tolerance: number,
): void {
  const difference = actual - expected;
  if (Math.abs(difference) <= tolerance + 1e-9) return;
  if (actual < expected) {
    exceptions.push({
      type: 'SHORT',
      sku,
      expected: round4(expected),
      actual: round4(actual),
      evidence: `${source} is ${round4(-difference)} units short of the ${expected} expected for ${sku}`,
    });
  } else {
    exceptions.push({
      type: 'OVER',
      sku,
      expected: round4(expected),
      actual: round4(actual),
      evidence: `${source} has ${round4(difference)} more units than the ${expected} expected for ${sku}`,
    });
  }
}
