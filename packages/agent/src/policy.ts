import type {
  PolicyConfig,
  PolicyDecision,
  PolicyFn,
  PolicyRequest,
  ToolClass,
} from './types';

/**
 * Autonomy ladder and hard blocks (SRS §5.4).
 *
 * The model never decides what it is allowed to do. This function is pure: it
 * reads the level, the tool class and the effect facts the caller assembled,
 * and returns a decision the loop must obey.
 *
 *   level 0 observe  — reads only
 *   level 1 suggest  — reads and drafts
 *   level 2 approve  — X calls queue an approval (default)
 *   level 3 policy   — X calls may execute inside every limit below
 */

export const DEFAULT_POLICY_CONFIG: PolicyConfig = {
  perOrderCap: 5_000,
  dailyCap: 15_000,
  minReliability: 0.9,
  minDeliveries: 5,
  holdMinutes: 15,
  priceTolerancePct: 2,
};

/** Effects that are hard-blocked at every autonomy level. */
export const HARD_BLOCK_TOOLS = new Set([
  'send_payment',
  'create_supplier',
  'update_supplier_terms',
  'delete_records',
]);

/** X tools whose effect is a purchase, so the level-3 limits apply. */
export const PURCHASE_TOOLS = new Set(['send_email', 'confirm_receipt']);

export function assessPolicy(
  request: PolicyRequest,
  config: PolicyConfig = DEFAULT_POLICY_CONFIG,
): PolicyDecision {
  const deny = (reason: string, requiresApproval = false): PolicyDecision => ({
    allow: false,
    requiresApproval,
    reasons: [reason],
  });

  if (HARD_BLOCK_TOOLS.has(request.toolName)) {
    return deny(`hard block: ${request.toolName} is never available to the agent`);
  }

  const effect = request.effect;
  if (effect?.isPayment) return deny('hard block: payments are not available to the agent');
  if (effect?.isNewSupplier) return deny('hard block: new suppliers need the owner');
  if (effect?.changesTerms) return deny('hard block: changing supplier terms is not allowed');
  if (effect?.deletesData) return deny('hard block: deleting data is not allowed');

  if (effect?.language && effect.enabledLanguages && !effect.enabledLanguages.includes(effect.language)) {
    return deny(`language "${effect.language}" is not enabled for this workspace`);
  }

  const tolerance = effect?.priceTolerancePct ?? config.priceTolerancePct;
  if (
    effect?.unitPrice !== undefined &&
    effect.lastAcceptedUnitPrice !== undefined &&
    effect.lastAcceptedUnitPrice > 0 &&
    effect.unitPrice > effect.lastAcceptedUnitPrice * (1 + tolerance / 100) + 1e-9
  ) {
    return deny(
      `unit price ${effect.unitPrice} is above the ${tolerance}% tolerance of the last accepted price ${effect.lastAcceptedUnitPrice}`,
    );
  }

  if (request.toolClass === 'R') {
    return { allow: true, requiresApproval: false, reasons: [] };
  }

  if (request.toolClass === 'D') {
    if (request.level >= 1) return { allow: true, requiresApproval: false, reasons: [] };
    return deny('autonomy level 0 does not create drafts');
  }

  // X tools: approval up to level 2, policy-gated execution at level 3.
  if (request.level <= 2) {
    return deny(`external effect queued for owner approval at level ${request.level}`, true);
  }

  if (!effect) {
    return deny('no policy facts supplied, so the external effect cannot be checked', true);
  }

  if (PURCHASE_TOOLS.has(request.toolName)) {
    const reasons: string[] = [];

    if (effect.poValue === undefined) reasons.push('order value is unknown');
    else if (effect.poValue > config.perOrderCap) {
      reasons.push(`order value ${effect.poValue} exceeds the per-order cap ${config.perOrderCap}`);
    }

    if (effect.dailySpendAfter === undefined) reasons.push('daily spend is unknown');
    else if (effect.dailySpendAfter > config.dailyCap) {
      reasons.push(`daily spend ${effect.dailySpendAfter} exceeds the daily cap ${config.dailyCap}`);
    }

    if (!effect.supplier) reasons.push('supplier is unknown');
    else {
      if (!effect.supplier.allowListed) reasons.push('supplier is not on the allow-list');
      if (effect.supplier.deliveries < config.minDeliveries) {
        reasons.push(
          `supplier has ${effect.supplier.deliveries} deliveries, fewer than ${config.minDeliveries}`,
        );
      }
      if (effect.supplier.reliability < config.minReliability) {
        reasons.push(
          `supplier reliability ${effect.supplier.reliability} is below ${config.minReliability}`,
        );
      }
    }

    if (reasons.length > 0) {
      return { allow: false, requiresApproval: true, reasons };
    }
  }

  const holdUntil = new Date(
    request.now.getTime() + config.holdMinutes * 60_000,
  ).toISOString();
  return {
    allow: true,
    requiresApproval: false,
    holdUntil,
    reasons: [`within policy; owner may cancel until ${holdUntil}`],
  };
}

export function createPolicy(config: Partial<PolicyConfig> = {}): PolicyFn {
  const merged = { ...DEFAULT_POLICY_CONFIG, ...config };
  return (request) => assessPolicy(request, merged);
}

/** Level labels used by the console. */
export const AUTONOMY_LABELS: Record<number, string> = {
  0: 'Observe',
  1: 'Suggest',
  2: 'Approve',
  3: 'Policy',
};

export function toolClassLabel(toolClass: ToolClass): string {
  return toolClass === 'R' ? 'read' : toolClass === 'D' ? 'draft' : 'external';
}
