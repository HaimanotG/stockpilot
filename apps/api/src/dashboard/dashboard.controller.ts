import { Controller, Get, Header } from '@nestjs/common';
import { DashboardService } from './dashboard.service';

@Controller('dashboard')
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get()
  get() {
    return this.dashboard.getDashboard();
  }

  /** Backtest + assumptions as CSV (SRS §10.9, FR-47). */
  @Get('roi.csv')
  @Header('content-type', 'text/csv; charset=utf-8')
  @Header('content-disposition', 'attachment; filename="stockpilot-roi.csv"')
  async roiCsv(): Promise<string> {
    const { roi } = await this.dashboard.getDashboard();
    const rows: Array<[string, string, string]> = [
      ['metric', 'engine', 'baseline'],
      ['fill_rate', roi.engine.fillRate.toFixed(4), roi.baseline.fillRate.toFixed(4)],
      ['units_sold', String(roi.engine.unitsSold), String(roi.baseline.unitsSold)],
      ['units_demanded', String(roi.demandUnits), String(roi.demandUnits)],
      ['stockout_days', String(roi.engine.stockoutDays), String(roi.baseline.stockoutDays)],
      ['average_inventory_value', String(roi.engine.inventoryValue), String(roi.baseline.inventoryValue)],
      ['orders', String(roi.engine.orders), ''],
      ['capital_freed', String(roi.capitalFreed), ''],
      ['revenue_protected', String(roi.revenueProtected), ''],
      ['a_class_fill_rate', roi.aClass.fillRate.toFixed(4), ''],
    ];
    const targetRows = roi.targets.map(
      (target) =>
        [`target:${target.key}`, `${target.actual} (target ${target.target})`, String(target.met)] as [
          string,
          string,
          string,
        ],
    );
    const assumptionRows = roi.assumptions.map(
      (assumption) => [`assumption:${assumption.label}`, assumption.value, ''] as [string, string, string],
    );

    return [...rows, ...targetRows, ...assumptionRows]
      .map((row) => row.map(csvCell).join(','))
      .join('\n');
  }
}

function csvCell(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}
