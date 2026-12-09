import { z } from 'zod';

export const portfolioExplanationSchema = z.object({
  headline: z.string().min(4).max(200),
  narrative: z.string().min(20).max(1200),
  focusOrder: z.array(z.string()).max(15),
  risks: z.array(z.string().max(300)).max(8),
  actions: z.array(z.string().max(300)).max(8),
});
export type PortfolioExplanation = z.infer<typeof portfolioExplanationSchema>;

export const supplierEmailSchema = z.object({
  poNumber: z.string().min(1),
  subject: z.string().min(4).max(180),
  body: z.string().min(20).max(4000),
});
export type SupplierEmailDraft = z.infer<typeof supplierEmailSchema>;

export const supplierEmailBatchSchema = z.object({
  emails: z.array(supplierEmailSchema).max(20),
});

export const dailyReportSchema = z.object({
  title: z.string().min(4).max(160),
  markdown: z.string().min(40).max(8000),
});
export type DailyReport = z.infer<typeof dailyReportSchema>;

export const productExplanationSchema = z.object({
  explanation: z.string().min(20).max(1200),
  actions: z.array(z.string().max(300)).max(5),
});
export type ProductExplanation = z.infer<typeof productExplanationSchema>;

export const commandIntentSchema = z.object({
  intent: z.enum(['RUN_ANALYSIS', 'FOLLOW_UP_DELAYS', 'PRODUCT_QUESTION', 'DAILY_REPORT']),
  sku: z.string().max(40).nullable().optional(),
  confidence: z.number().min(0).max(1),
  interpretation: z.string().min(3).max(300),
});
export type CommandIntent = z.infer<typeof commandIntentSchema>;
