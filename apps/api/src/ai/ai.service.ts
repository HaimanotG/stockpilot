import { Injectable, Logger } from '@nestjs/common';
import type { Policy, PortfolioSummary, ProductAnalysis, SupplierOrderPlan } from '@stockpilot/core';
import type { ZodType } from 'zod';
import { appConfig } from '../config/app-config';
import {
  commandIntentSchema,
  dailyReportSchema,
  portfolioExplanationSchema,
  productExplanationSchema,
  supplierEmailBatchSchema,
  type CommandIntent,
  type DailyReport,
  type PortfolioExplanation,
  type ProductExplanation,
  type SupplierEmailDraft,
} from './ai.schemas';
import { JSON_MAX_OUTPUT_TOKENS, thinkingConfig } from './gemini-config';
import {
  ROUTER_SYSTEM,
  PROCUREMENT_SYSTEM,
  commandPrompt,
  dailyReportPrompt,
  followUpEmailsPrompt,
  portfolioPrompt,
  productPrompt,
  supplierEmailsPrompt,
  templateCommandIntent,
  templateDailyReport,
  templateFollowUpEmail,
  templatePortfolioExplanation,
  templateProductExplanation,
  templateSupplierEmail,
} from './prompts';

export interface SupplierEmailInput {
  poNumber: string;
  supplierName: string;
  supplierEmail: string;
  contactName?: string;
  expectedDelivery: string;
  totalValue: number;
  notes?: string;
  lines: Array<{
    sku: string;
    name: string;
    quantity: number;
    unit: string;
    unitCost: number;
    lineTotal: number;
  }>;
}

export interface FollowUpEmailInput {
  poNumber: string;
  supplierName: string;
  supplierEmail: string;
  expectedDelivery: string;
  daysLate: number;
  totalValue: number;
  lines: Array<{ sku: string; name: string; quantity: number; unit: string }>;
}

export interface PortfolioAiInput {
  summary: PortfolioSummary;
  policy: Policy;
  today: string;
  company: string;
  ownerName: string;
  focus: ProductAnalysis[];
  plans: SupplierOrderPlan[];
  delayedOrders: Array<{
    poNumber: string;
    supplierName: string;
    daysLate: number;
    expectedDelivery: string;
  }>;
  fastMovers: Array<{ sku: string; name: string; units7: number; revenue7: number; trendPct: number }>;
}

export interface DailyReportInput {
  company: string;
  ownerName: string;
  today: string;
  summary: PortfolioSummary;
  focus: Array<
    Pick<
      ProductAnalysis,
      'sku' | 'name' | 'risk' | 'daysOfCover' | 'suggestedQty' | 'orderValue' | 'projectedStockoutDate'
    >
  >;
  plans: Array<{
    supplierName: string;
    poNumber: string;
    totalValue: number;
    lines: number;
    expectedDelivery: string;
  }>;
  delayedOrders: Array<{ poNumber: string; supplierName: string; daysLate: number }>;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: string }> };
    finishReason?: string;
  }>;
  error?: { message?: string };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private lastError: string | null = null;

  get mode(): 'gemini' | 'template' {
    return appConfig.gemini.apiKey ? 'gemini' : 'template';
  }

  get status() {
    return {
      mode: this.mode,
      model: this.mode === 'gemini' ? appConfig.gemini.model : null,
      lastError: this.lastError,
    };
  }

  async explainPortfolio(input: PortfolioAiInput): Promise<PortfolioExplanation> {
    return this.generate(
      PROCUREMENT_SYSTEM,
      portfolioPrompt(input),
      portfolioExplanationSchema,
      () => templatePortfolioExplanation(input),
      (value) => {
        const validSkus = new Set(input.focus.map((a) => a.sku));
        const focusOrder = value.focusOrder.filter((sku) => validSkus.has(sku));
        // Guardrail: the model may reorder the shortlist, but never add to it.
        return {
          ...value,
          focusOrder: focusOrder.length ? focusOrder : input.focus.slice(0, 8).map((a) => a.sku),
        };
      },
    );
  }

  async draftSupplierEmails(input: {
    ownerName: string;
    company: string;
    today: string;
    orders: SupplierEmailInput[];
  }): Promise<SupplierEmailDraft[]> {
    if (input.orders.length === 0) return [];

    const fallback = () =>
      input.orders.map((order) => ({
        poNumber: order.poNumber,
        ...templateSupplierEmail({
          ownerName: input.ownerName,
          company: input.company,
          poNumber: order.poNumber,
          supplierName: order.supplierName,
          contactName: order.contactName,
          expectedDelivery: order.expectedDelivery,
          totalValue: order.totalValue,
          notes: order.notes,
          lines: order.lines,
        }),
      }));

    const result = await this.generate(
      PROCUREMENT_SYSTEM,
      supplierEmailsPrompt(input),
      supplierEmailBatchSchema,
      () => ({ emails: fallback() }),
    );

    return this.reconcileEmails(input.orders, result.emails, fallback());
  }

  async draftFollowUpEmails(input: {
    ownerName: string;
    company: string;
    today: string;
    orders: FollowUpEmailInput[];
  }): Promise<SupplierEmailDraft[]> {
    if (input.orders.length === 0) return [];

    const fallback = () =>
      input.orders.map((order) => ({
        poNumber: order.poNumber,
        ...templateFollowUpEmail({
          ownerName: input.ownerName,
          company: input.company,
          poNumber: order.poNumber,
          supplierName: order.supplierName,
          expectedDelivery: order.expectedDelivery,
          daysLate: order.daysLate,
          lines: order.lines,
        }),
      }));

    const result = await this.generate(
      PROCUREMENT_SYSTEM,
      followUpEmailsPrompt(input),
      supplierEmailBatchSchema,
      () => ({ emails: fallback() }),
    );

    return this.reconcileEmails(input.orders, result.emails, fallback());
  }

  async dailyReport(input: DailyReportInput): Promise<DailyReport> {
    return this.generate(
      PROCUREMENT_SYSTEM,
      dailyReportPrompt({ ...input, aiMode: this.mode }),
      dailyReportSchema,
      () => templateDailyReport(input),
    );
  }

  async explainProduct(analysis: ProductAnalysis): Promise<ProductExplanation> {
    return this.generate(
      PROCUREMENT_SYSTEM,
      productPrompt({ today: new Date().toISOString().slice(0, 10), analysis }),
      productExplanationSchema,
      () => templateProductExplanation(analysis),
    );
  }

  async parseCommand(
    text: string,
    context: { today: string; skuHints: string[]; pendingApprovals: number; openPurchaseOrders: number },
  ): Promise<CommandIntent> {
    return this.generate(
      ROUTER_SYSTEM,
      commandPrompt({ text, ...context }),
      commandIntentSchema,
      () => templateCommandIntent(text, context.skuHints),
    );
  }

  // -------------------------------------------------------------------------
  // Gemini transport
  // -------------------------------------------------------------------------

  private async generate<T>(
    system: string,
    prompt: string,
    schema: ZodType<T>,
    fallback: () => T,
    postProcess?: (value: T) => T,
  ): Promise<T> {
    if (!appConfig.gemini.apiKey) return fallback();

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const body = {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: JSON_MAX_OUTPUT_TOKENS,
            responseMimeType: 'application/json',
            ...thinkingConfig(),
          },
        };

        const response = await fetch(
          `${appConfig.gemini.baseUrl}/models/${appConfig.gemini.model}:generateContent?key=${appConfig.gemini.apiKey}`,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(25_000),
          },
        );

        if (response.status === 429 || response.status >= 500) {
          if (attempt === 0) {
            await sleep(1800);
            continue;
          }
        }

        if (!response.ok) {
          const detail = await response.text();
          throw new Error(`Gemini HTTP ${response.status}: ${detail.slice(0, 300)}`);
        }

        const json = (await response.json()) as GeminiResponse;
        const candidate = json.candidates?.[0];
        const text = (candidate?.content?.parts ?? [])
          .map((part) => part.text ?? '')
          .join('')
          .trim();
        if (!text) throw new Error(`Empty Gemini response (${candidate?.finishReason ?? 'unknown'})`);
        if (candidate?.finishReason === 'MAX_TOKENS') {
          throw new Error(
            `Gemini stopped at maxOutputTokens=${JSON_MAX_OUTPUT_TOKENS} (${candidate.finishReason}); ` +
              'the JSON response was truncated',
          );
        }

        const parsed = JSON.parse(this.stripFences(text)) as unknown;
        const validated = schema.safeParse(parsed);
        if (!validated.success) {
          throw new Error(`Gemini JSON did not match schema: ${validated.error.issues[0]?.message ?? 'unknown'}`);
        }

        this.lastError = null;
        return postProcess ? postProcess(validated.data) : validated.data;
      } catch (error) {
        this.lastError = (error as Error).message;
        this.logger.warn(`Gemini call failed, using deterministic fallback: ${this.lastError}`);
        if (attempt === 1) break;
      }
    }

    return fallback();
  }

  private stripFences(text: string): string {
    return text
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
  }

  /** Ensures one email per order and never accepts a fabricated PO number. */
  private reconcileEmails(
    orders: Array<{ poNumber: string }>,
    generated: SupplierEmailDraft[],
    fallback: SupplierEmailDraft[],
  ): SupplierEmailDraft[] {
    const byPo = new Map(generated.map((email) => [email.poNumber, email]));
    return orders.map((order, index) => byPo.get(order.poNumber) ?? fallback[index]);
  }
}
