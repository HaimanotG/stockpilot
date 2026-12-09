import { PrismaService } from '../prisma/prisma.service';

/** Human-readable, date-scoped PO numbers (PO-20260331-001). */
export async function nextPoNumber(prisma: PrismaService, today: string): Promise<string> {
  const prefix = `PO-${today.replace(/-/g, '')}`;
  const count = await prisma.purchaseOrder.count({ where: { poNumber: { startsWith: prefix } } });
  return `${prefix}-${String(count + 1).padStart(3, '0')}`;
}
