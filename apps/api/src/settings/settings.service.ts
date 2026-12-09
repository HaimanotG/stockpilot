import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { Policy } from '@stockpilot/core';
import { appConfig } from '../config/app-config';
import { parseOrThrow } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

export const POLICY_SETTING_KEY = 'inventory-policy';

export const policySchema = z.object({
  safetyStockDays: z.number().min(0).max(60),
  reviewPeriodDays: z.number().min(1).max(90),
  riskHorizonDays: z.number().min(1).max(90),
});

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  async getPolicy(): Promise<Policy> {
    const row = await this.prisma.setting.findUnique({ where: { key: POLICY_SETTING_KEY } });
    const stored = policySchema.partial().safeParse(row?.value ?? {});
    return {
      ...appConfig.policy,
      ...(stored.success ? stored.data : {}),
    };
  }

  async updatePolicy(patch: unknown): Promise<Policy> {
    const next = parseOrThrow(policySchema.partial(), patch, 'policy');
    const current = await this.getPolicy();
    const merged = { ...current, ...next };
    await this.prisma.setting.upsert({
      where: { key: POLICY_SETTING_KEY },
      create: { key: POLICY_SETTING_KEY, value: merged },
      update: { value: merged },
    });
    return merged;
  }
}
