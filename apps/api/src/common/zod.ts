import { BadRequestException } from '@nestjs/common';
import type { ZodType } from 'zod';

/**
 * Validates untrusted input (HTTP bodies, LLM output) with zod and turns
 * failures into a 400 with field-level detail.
 */
export function parseOrThrow<T>(schema: ZodType<T>, data: unknown, label = 'payload'): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new BadRequestException({
      message: `Invalid ${label}`,
      issues: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}
