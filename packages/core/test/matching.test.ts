import { describe, expect, it } from 'vitest';
import fixture from './fixtures/matching.json';
import { threeWayMatch } from '../src/matching';

describe('three-way match (FR-38)', () => {
  it('raises the planted short line and price variance', () => {
    const result = threeWayMatch(fixture.input);
    expect(result.ok).toBe(false);
    expect(result.exceptions.map((exception) => exception.type).sort()).toEqual(
      [...fixture.expected.exceptionTypes].sort(),
    );

    const short = result.exceptions.find((exception) => exception.type === 'SHORT')!;
    expect(short.sku).toBe(fixture.expected.shortSku);
    expect(short.expected).toBe(fixture.expected.shortExpected);
    expect(short.actual).toBe(fixture.expected.shortActual);

    const variance = result.exceptions.find((exception) => exception.type === 'PRICE_VARIANCE')!;
    expect(variance.sku).toBe(fixture.expected.priceVarianceSku);
    expect(variance.actual).toBe(fixture.expected.priceVarianceActual);

    expect(result.expectedTotal).toBe(fixture.expected.expectedTotal);
    expect(result.lines.find((line) => line.sku === 'PER-0001')!.status).toBe('EXCEPTION');
    expect(result.lines.find((line) => line.sku === 'PER-0002')!.status).toBe('MATCHED');
  });

  it('accepts an exact match', () => {
    const result = threeWayMatch({
      poLines: [{ sku: 'A', quantity: 10, unitPrice: 5 }],
      receiptLines: [{ sku: 'A', quantity: 10 }],
      invoiceLines: [{ sku: 'A', quantity: 10, unitPrice: 5 }],
      invoiceTotal: 50,
    });
    expect(result.ok).toBe(true);
    expect(result.exceptions).toHaveLength(0);
  });

  it('allows an over-receipt with a quantity tolerance', () => {
    const result = threeWayMatch({
      poLines: [{ sku: 'A', quantity: 10, unitPrice: 5 }],
      receiptLines: [{ sku: 'A', quantity: 11 }],
      invoiceLines: [{ sku: 'A', quantity: 11, unitPrice: 5 }],
      tolerance: { quantityTolerance: 1 },
    });
    expect(result.exceptions).toHaveLength(0);
  });

  it('raises OVER, WRONG_ITEM, MISSING_LINE, TOTAL_MISMATCH and DUPLICATE_INVOICE', () => {
    const result = threeWayMatch({
      poLines: [
        { sku: 'A', quantity: 10, unitPrice: 5 },
        { sku: 'B', quantity: 4, unitPrice: 2 },
      ],
      receiptLines: [
        { sku: 'A', quantity: 12 },
        { sku: 'C', quantity: 3 },
      ],
      invoiceLines: [
        { sku: 'A', quantity: 12, unitPrice: 5 },
        { sku: 'C', quantity: 3, unitPrice: 2 },
      ],
      invoiceNumber: 'INV-9',
      seenInvoiceNumbers: ['INV-9'],
      invoiceTotal: 999,
    });
    const types = result.exceptions.map((exception) => exception.type);
    expect(types).toContain('OVER');
    expect(types).toContain('WRONG_ITEM');
    expect(types).toContain('MISSING_LINE');
    expect(types).toContain('TOTAL_MISMATCH');
    expect(types).toContain('DUPLICATE_INVOICE');
  });
});
