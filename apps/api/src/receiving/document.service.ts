import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { round2 } from '@stockpilot/core';
import { z } from 'zod';
import { appConfig } from '../config/app-config';
import { JSON_MAX_OUTPUT_TOKENS, thinkingConfig } from '../ai/gemini-config';
import { parseOrThrow } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { ReceivingService } from './receiving.service';

const extractSchema = z.object({
  kind: z.enum(['PHOTO', 'PDF', 'TEXT']).optional(),
  scenario: z.enum(['clean', 'price', 'unknown', 'total', 'duplicate']).optional(),
  imageBase64: z.string().max(8_000_000).optional(),
  mimeType: z.string().max(80).optional(),
  fileName: z.string().max(160).optional(),
});

const applySchema = z.object({
  lines: z
    .array(
      z.object({
        sku: z.string().min(1),
        quantity: z.number().min(0),
        unitPrice: z.number().min(0).optional(),
      }),
    )
    .optional(),
  invoiceNumber: z.string().max(80).optional(),
  total: z.number().min(0).optional(),
});

interface ExtractedLine {
  rawSku: string;
  description: string;
  quantity: number;
  unitPrice: number;
  confidence: number;
  resolvedSku: string | null;
}

interface Extraction {
  documentNumber: string;
  documentDate: string;
  supplierName: string;
  total: number;
  confidence: number;
  lines: ExtractedLine[];
  fields: Record<string, number>;
}

interface VisionResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
}

/**
 * Delivery-note extraction in front of the three-way match (SRS FR-37).
 *
 * A real document is extracted by Gemini vision when a key and an image are
 * present. Without either, the simulator composes a document from the purchase
 * order — the same lines the supplier would print — and can introduce one
 * deliberate defect so the exceptions queue has evidence to show.
 *
 * Extraction only produces candidate values. Nothing reaches stock until
 * `apply` feeds the resolved lines through `ReceivingService`, which runs the
 * unchanged three-way match.
 */
@Injectable()
export class DocumentService {
  private readonly logger = new Logger(DocumentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly receiving: ReceivingService,
  ) {}

  async list(orderId: string) {
    const rows = await this.prisma.receivingDocument.findMany({
      where: { purchaseOrderId: orderId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map((row) => this.serialize(row));
  }

  async extract(orderId: string, body: unknown) {
    const input = parseOrThrow(extractSchema, body ?? {}, 'document');
    const order = await this.openOrder(orderId);
    const scenario = input.scenario ?? 'clean';

    const seenInvoice =
      scenario === 'duplicate'
        ? (
            await this.prisma.purchaseOrder.findFirst({
              where: { invoiceNumber: { not: null } },
              orderBy: { receivedAt: 'desc' },
              select: { invoiceNumber: true },
            })
          )?.invoiceNumber ?? null
        : null;

    const extraction =
      input.imageBase64 && appConfig.gemini.apiKey
        ? await this.visionExtract(order, input.imageBase64, input.mimeType ?? 'image/jpeg').catch(
            (error) => {
              this.logger.warn(`Vision extraction failed, using the template: ${(error as Error).message}`);
              return this.templateExtract(order, scenario, seenInvoice);
            },
          )
        : this.templateExtract(order, scenario, seenInvoice);

    const resolved = this.resolveLines(order, extraction.lines);
    const created = await this.prisma.receivingDocument.create({
      data: {
        purchaseOrderId: order.id,
        poNumber: order.poNumber,
        kind: input.kind ?? 'PHOTO',
        fileName:
          input.fileName ??
          `${order.poNumber.toLowerCase()}-${input.kind === 'PDF' ? 'invoice.pdf' : 'delivery-note.jpg'}`,
        source: input.imageBase64 && appConfig.gemini.apiKey ? 'GEMINI' : 'TEMPLATE',
        documentNumber: extraction.documentNumber,
        documentDate: extraction.documentDate,
        supplierName: extraction.supplierName,
        total: round2(extraction.total),
        confidence: extraction.confidence,
        fields: extraction.fields as object,
        lines: resolved as unknown as object,
      },
    });

    return this.serialize(created);
  }

  async apply(documentId: string, body: unknown) {
    const input = parseOrThrow(applySchema, body ?? {}, 'document apply');
    const document = await this.prisma.receivingDocument.findUnique({ where: { id: documentId } });
    if (!document) throw new NotFoundException('Document not found');
    if (document.status !== 'EXTRACTED') {
      throw new BadRequestException(`Document is already ${document.status.toLowerCase()}`);
    }

    const order = await this.openOrder(document.purchaseOrderId);
    const extracted = (document.lines ?? []) as unknown as ExtractedLine[];

    const lines =
      input.lines ??
      extracted
        .filter((line): line is ExtractedLine & { resolvedSku: string } => Boolean(line.resolvedSku))
        .map((line) => ({
          sku: line.resolvedSku,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
        }));

    const unresolved = extracted.filter((line) => !line.resolvedSku);
    if (unresolved.length > 0 && !input.lines) {
      throw new BadRequestException(
        `Confirm the SKU for ${unresolved.map((line) => line.rawSku).join(', ')} before applying this document.`,
      );
    }
    if (lines.length === 0) {
      throw new BadRequestException('The document has no lines to apply');
    }

    const invoiceNumber = input.invoiceNumber?.trim() || document.documentNumber || undefined;
    const invoiceLines = lines.map((line) => ({
      sku: line.sku,
      quantity: line.quantity,
      unitPrice: line.unitPrice ?? 0,
    }));
    const total =
      input.total ??
      (invoiceLines.some((line) => line.unitPrice > 0)
        ? round2(invoiceLines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0))
        : document.total ?? undefined);

    const result = await this.receiving.apply(order.id, {
      lines: lines.map((line) => ({ sku: line.sku, quantity: line.quantity })),
      invoice: { number: invoiceNumber, total, lines: invoiceLines },
    });

    const updated = await this.prisma.receivingDocument.update({
      where: { id: document.id },
      data: {
        status: result.matched ? 'MATCHED' : 'EXCEPTION',
        processedAt: new Date(),
        applyResult: result as unknown as object,
      },
    });

    return { document: this.serialize(updated), result };
  }

  // -------------------------------------------------------------------------

  private async openOrder(id: string) {
    const order = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: { supplier: true, lines: { orderBy: { sku: 'asc' } } },
    });
    if (!order) throw new NotFoundException('Purchase order not found');
    return order;
  }

  private templateExtract(
    order: Awaited<ReturnType<DocumentService['openOrder']>>,
    scenario: 'clean' | 'price' | 'unknown' | 'total' | 'duplicate',
    seenInvoice: string | null = null,
  ): Extraction {
    const remaining = order.lines
      .map((line) => ({
        rawSku: line.sku,
        description: line.name,
        quantity: round2(Math.max(0, line.quantity - line.receivedQuantity)),
        unitPrice: line.unitCost,
        confidence: 0.98,
        resolvedSku: line.sku,
      }))
      .filter((line) => line.quantity > 0);

    if (remaining.length === 0) throw new BadRequestException('Nothing remains to receive');

    if (scenario === 'price' && remaining[0]) {
      remaining[0].unitPrice = round2(remaining[0].unitPrice * 1.03);
      remaining[0].confidence = 0.93;
    }

    if (scenario === 'unknown' && remaining[0]) {
      remaining[0].rawSku = `UNK-${remaining[0].resolvedSku}`;
      remaining[0].confidence = 0.41;
    }

    const linesTotal = round2(remaining.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0));
    const total = scenario === 'total' ? round2(linesTotal + 25) : linesTotal;

    return {
      documentNumber:
        scenario === 'duplicate' && seenInvoice
          ? seenInvoice
          : `INV-${order.poNumber.replace('PO-', '')}`,
      documentDate: new Date().toISOString().slice(0, 10),
      supplierName: order.supplier.name,
      total,
      confidence: round2(
        Math.min(...remaining.map((line) => line.confidence), scenario === 'total' ? 0.9 : 0.98),
      ),
      fields: {
        supplierName: 0.99,
        documentNumber: 0.97,
        documentDate: 0.96,
        total: scenario === 'total' ? 0.88 : 0.97,
        lines: round2(Math.min(...remaining.map((line) => line.confidence))),
      },
      lines: remaining,
    };
  }

  private async visionExtract(
    order: Awaited<ReturnType<DocumentService['openOrder']>>,
    imageBase64: string,
    mimeType: string,
  ): Promise<Extraction> {
    const prompt = [
      'Extract this supplier invoice or delivery note as JSON.',
      'Return exactly: {"supplierName":string,"documentNumber":string,"documentDate":"YYYY-MM-DD","total":number,',
      '"lines":[{"rawSku":string,"description":string,"quantity":number,"unitPrice":number,"confidence":number}],',
      '"fields":{"supplierName":number,"documentNumber":number,"documentDate":number,"total":number,"lines":number}}.',
      'Use only what is visible. If a value is unreadable use an empty string, 0 or confidence below 0.5. No prose.',
    ].join(' ');

    const response = await fetch(
      `${appConfig.gemini.baseUrl}/models/${appConfig.gemini.model}:generateContent?key=${appConfig.gemini.apiKey}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [{ text: prompt }, { inlineData: { mimeType, data: imageBase64 } }],
            },
          ],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: JSON_MAX_OUTPUT_TOKENS,
            responseMimeType: 'application/json',
            ...thinkingConfig(),
          },
        }),
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok) throw new Error(`Gemini HTTP ${response.status}`);
    const json = (await response.json()) as VisionResponse;
    const text = (json.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    const parsed = JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '')) as {
      supplierName?: string;
      documentNumber?: string;
      documentDate?: string;
      total?: number;
      lines?: Array<{
        rawSku?: string;
        description?: string;
        quantity?: number;
        unitPrice?: number;
        confidence?: number;
      }>;
      fields?: Record<string, number>;
    };

    const lines = (parsed.lines ?? []).map((line) => ({
      rawSku: String(line.rawSku ?? '').trim(),
      description: String(line.description ?? '').trim(),
      quantity: Number(line.quantity ?? 0),
      unitPrice: Number(line.unitPrice ?? 0),
      confidence: clamp(Number(line.confidence ?? 0.5)),
      resolvedSku: null,
    }));

    return {
      documentNumber: String(parsed.documentNumber ?? ''),
      documentDate: String(parsed.documentDate ?? new Date().toISOString().slice(0, 10)),
      supplierName: String(parsed.supplierName ?? order.supplier.name),
      total: Number(parsed.total ?? lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)),
      confidence: round2(Math.min(...lines.map((line) => line.confidence), 1)),
      fields: {
        supplierName: clamp(Number(parsed.fields?.supplierName ?? 0.9)),
        documentNumber: clamp(Number(parsed.fields?.documentNumber ?? 0.9)),
        documentDate: clamp(Number(parsed.fields?.documentDate ?? 0.9)),
        total: clamp(Number(parsed.fields?.total ?? 0.9)),
        lines: clamp(Number(parsed.fields?.lines ?? 0.9)),
      },
      lines,
    };
  }

  /** A line only resolves when its SKU is on this purchase order. */
  private resolveLines(
    order: Awaited<ReturnType<DocumentService['openOrder']>>,
    lines: ExtractedLine[],
  ): ExtractedLine[] {
    const bySku = new Map(order.lines.map((line) => [line.sku.toUpperCase(), line.sku]));
    return lines.map((line) => {
      const resolved = bySku.get(line.rawSku.trim().toUpperCase()) ?? null;
      return {
        ...line,
        resolvedSku: resolved,
        confidence: resolved ? line.confidence : Math.min(line.confidence, 0.4),
      };
    });
  }

  private serialize(row: {
    id: string;
    purchaseOrderId: string;
    poNumber: string;
    kind: string;
    fileName: string;
    source: string;
    documentNumber: string | null;
    documentDate: string | null;
    supplierName: string | null;
    total: number | null;
    confidence: number;
    fields: unknown;
    lines: unknown;
    status: string;
    applyResult: unknown;
    createdAt: Date;
    processedAt: Date | null;
  }) {
    const lines = (row.lines ?? []) as ExtractedLine[];
    return {
      id: row.id,
      purchaseOrderId: row.purchaseOrderId,
      poNumber: row.poNumber,
      kind: row.kind,
      fileName: row.fileName,
      source: row.source,
      documentNumber: row.documentNumber,
      documentDate: row.documentDate,
      supplierName: row.supplierName,
      total: row.total,
      confidence: row.confidence,
      fields: row.fields ?? {},
      lines,
      status: row.status,
      applyResult: row.applyResult ?? null,
      createdAt: row.createdAt,
      processedAt: row.processedAt,
      needsConfirmation: lines.filter((line) => !line.resolvedSku).map((line) => line.rawSku),
    };
  }
}

function clamp(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return round2(Math.max(0, Math.min(1, value)));
}
