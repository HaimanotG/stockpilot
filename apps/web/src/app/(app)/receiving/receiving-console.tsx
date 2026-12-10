'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiClient, ApiError } from '@/lib/api';
import { Icon } from '@/components/icons';
import { cn } from '@/components/ui';

interface OpenOrder {
  id: string;
  poNumber: string;
  status: string;
  supplierName: string;
  expectedDelivery: string;
  orderedUnits: number;
  remainingUnits: number;
}

interface WorkspaceLine {
  sku: string;
  name: string;
  unit: string;
  ordered: number;
  received: number;
  remaining: number;
  unitCost: number;
}

interface Workspace {
  order: {
    id: string;
    poNumber: string;
    status: string;
    supplierName: string;
    expectedDelivery: string;
    leadTimeDays: number;
  };
  lines: WorkspaceLine[];
  openExceptions: number;
}

interface MatchException {
  type: string;
  sku?: string;
  expected?: number;
  actual?: number;
  evidence: string;
}

interface MatchResult {
  ok: boolean;
  exceptions: MatchException[];
  invoiceTotal: number;
  expectedTotal: number;
  lines: Array<{
    sku: string;
    poQty: number;
    receivedQty: number;
    invoicedQty: number;
    poPrice: number;
    invoicePrice: number;
    status: 'MATCHED' | 'EXCEPTION';
  }>;
}

interface ApplyResult {
  applied: boolean;
  matched: boolean;
  match: MatchResult;
  status?: string;
  message?: string;
  exceptions?: unknown[];
}

interface QueueItem {
  id: string;
  poNumber: string;
  invoiceNumber: string | null;
  type: string;
  sku: string | null;
  expected: number | null;
  actual: number | null;
  evidence: string;
  proposedAction: string;
  status: string;
  createdAt: string;
}

interface DocumentLine {
  rawSku: string;
  description: string;
  quantity: number;
  unitPrice: number;
  confidence: number;
  resolvedSku: string | null;
}

interface DeliveryDocument {
  id: string;
  poNumber: string;
  kind: string;
  fileName: string;
  source: string;
  documentNumber: string | null;
  documentDate: string | null;
  supplierName: string | null;
  total: number | null;
  confidence: number;
  fields: Record<string, number>;
  lines: DocumentLine[];
  status: string;
  needsConfirmation: string[];
}

interface DraftLine {
  sku: string;
  name: string;
  unit: string;
  remaining: number;
  unitCost: number;
  receiptQty: string;
  invoiceQty: string;
  invoicePrice: string;
}

export function ReceivingConsole({ orders: initialOrders }: { orders: OpenOrder[] }) {
  const [orders, setOrders] = useState(initialOrders);
  const [selected, setSelected] = useState<string | null>(initialOrders[0]?.id ?? null);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<'preview' | 'apply' | null>(null);
  const [document, setDocument] = useState<DeliveryDocument | null>(null);
  const [scenario, setScenario] = useState<'clean' | 'price' | 'unknown' | 'total' | 'duplicate'>('clean');
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [docPending, setDocPending] = useState(false);

  const refreshQueue = useCallback(async () => {
    const items = await apiClient.get<QueueItem[]>('/receiving/exceptions').catch(() => []);
    setQueue(items);
  }, []);

  const refreshOrders = useCallback(async () => {
    const items = await apiClient.get<OpenOrder[]>('/receiving/orders').catch(() => []);
    setOrders(items);
  }, []);

  const loadWorkspace = useCallback(async (id: string) => {
    setError(null);
    setResult(null);
    setDocument(null);
    setMapping({});
    const space = await apiClient.get<Workspace>(`/receiving/orders/${id}`).catch((caught) => {
      setError(caught instanceof ApiError ? caught.message : 'Could not open this order.');
      return null;
    });
    setWorkspace(space);
    if (!space) return;
    setInvoiceNumber(`${space.order.poNumber.replace('PO-', 'INV-')}`);
    setLines(
      space.lines.map((line) => ({
        sku: line.sku,
        name: line.name,
        unit: line.unit,
        remaining: line.remaining,
        unitCost: line.unitCost,
        receiptQty: String(line.remaining),
        invoiceQty: String(line.remaining),
        invoicePrice: String(line.unitCost),
      })),
    );
  }, []);

  useEffect(() => {
    void refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    if (selected) void loadWorkspace(selected);
  }, [selected, loadWorkspace]);

  function payload() {
    return {
      lines: lines.map((line) => ({ sku: line.sku, quantity: Number(line.receiptQty) || 0 })),
      invoice: {
        number: invoiceNumber.trim() || undefined,
        lines: lines.map((line) => ({
          sku: line.sku,
          quantity: Number(line.invoiceQty) || 0,
          unitPrice: Number(line.invoicePrice) || 0,
        })),
      },
    };
  }

  async function preview() {
    if (!selected) return;
    setPending('preview');
    setError(null);
    setResult(null);
    try {
      const response = await apiClient.post<{ match: MatchResult }>(
        `/receiving/orders/${selected}/preview`,
        payload(),
      );
      setResult({ applied: false, matched: response.match.ok, match: response.match });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Preview failed.');
    } finally {
      setPending(null);
    }
  }

  async function apply() {
    if (!selected) return;
    setPending('apply');
    setError(null);
    try {
      const response = await apiClient.post<ApplyResult>(
        `/receiving/orders/${selected}/apply`,
        payload(),
      );
      setResult(response);
      await Promise.all([refreshQueue(), refreshOrders()]);
      setSelected(null);
      setWorkspace(null);
      setLines([]);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Receipt failed.');
    } finally {
      setPending(null);
    }
  }

  async function extractDocument() {
    if (!selected) return;
    setDocPending(true);
    setError(null);
    try {
      const doc = await apiClient.post<DeliveryDocument>(
        `/receiving/orders/${selected}/documents`,
        { kind: 'PHOTO', scenario },
      );
      setDocument(doc);
      setMapping(
        Object.fromEntries(
          doc.lines
            .filter((line) => !line.resolvedSku)
            .map((line) => [line.rawSku, line.rawSku.replace(/^UNK-/, '')]),
        ),
      );
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Extraction failed.');
    } finally {
      setDocPending(false);
    }
  }

  async function applyDocument() {
    if (!document) return;
    setDocPending(true);
    setError(null);
    try {
      const lines = document.lines.map((line) => ({
        sku: line.resolvedSku ?? mapping[line.rawSku] ?? '',
        quantity: line.quantity,
        unitPrice: line.unitPrice,
      }));
      if (lines.some((line) => line.sku.length === 0)) {
        setError('Map every unresolved line to a SKU before applying.');
        return;
      }
      const response = await apiClient.post<{ document: DeliveryDocument; result: ApplyResult }>(
        `/receiving/documents/${document.id}/apply`,
        { lines },
      );
      setResult(response.result);
      setDocument(response.document);
      await Promise.all([refreshQueue(), refreshOrders()]);
      if (response.result.applied) {
        setSelected(null);
        setWorkspace(null);
        setLines([]);
      } else {
        setDocument(null);
      }
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The document could not be applied.');
    } finally {
      setDocPending(false);
    }
  }

  async function resolve(id: string, note: string) {
    await apiClient.post(`/receiving/exceptions/${id}/resolve`, { note }).catch(() => null);
    await refreshQueue();
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[320px_1fr]">
      <div className="space-y-4">
        <div className="card overflow-hidden">
          <div className="border-b border-line-soft px-4 py-3">
            <div className="label">Open for receiving</div>
            <div className="mt-1 text-sm font-medium text-paper">{orders.length} orders</div>
          </div>
          <div className="max-h-[340px] overflow-y-auto">
            {orders.length === 0 && (
              <div className="px-4 py-6 text-[11px] text-muted">No sent or partly received orders.</div>
            )}
            {orders.map((order) => (
              <button
                key={order.id}
                onClick={() => setSelected(order.id)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 border-b border-line-soft px-4 py-2.5 text-left transition-colors last:border-0',
                  selected === order.id ? 'bg-signal/[0.06]' : 'hover:bg-white/[0.02]',
                )}
              >
                <div>
                  <div className="font-mono text-[11px] text-paper">{order.poNumber}</div>
                  <div className="text-[10px] text-faint">{order.supplierName}</div>
                </div>
                <div className="text-right">
                  <div className="num text-[11px] text-paper">{order.remainingUnits}</div>
                  <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                    {order.status === 'PARTIALLY_RECEIVED' ? 'partial' : 'open'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>

        <div className="card p-4">
          <div className="label">Exceptions</div>
          <p className="mt-1 text-[11px] text-muted">
            {queue.length === 0
              ? 'Nothing outstanding. A clean three-way match closes the order.'
              : `${queue.length} open item(s) waiting for a note.`}
          </p>
          <div className="mt-3 space-y-2">
            {queue.map((item) => (
              <ExceptionCard key={item.id} item={item} onResolve={resolve} />
            ))}
          </div>
        </div>
      </div>

      <div className="space-y-4">
        {!workspace && !result && (
          <div className="card flex min-h-[320px] flex-col items-center justify-center px-6 text-center">
            <Icon name="orders" className="h-6 w-6 text-faint" />
            <div className="mt-2 text-sm font-medium text-paper">Pick an order to receive</div>
            <p className="mt-1 max-w-sm text-[11px] leading-relaxed text-muted">
              Enter the delivery note and invoice. The engine compares PO, receipt and invoice
              line by line before anything reaches stock.
            </p>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-critical/20 bg-critical/[0.05] px-4 py-2.5 text-[11px] text-critical">
            {error}
          </div>
        )}

        {result && (
          <div
            className={cn(
              'rounded-lg border px-4 py-3 text-[11px] leading-relaxed',
              result.matched
                ? 'border-ok/20 bg-ok/[0.05] text-ok'
                : 'border-high/20 bg-high/[0.05] text-high',
            )}
          >
            <div className="font-medium">
              {result.applied
                ? `Receipt applied · order is ${result.status}`
                : result.matched
                  ? 'Match clean — ready to receive'
                  : `${result.match.exceptions.length} exception(s) — nothing received`}
            </div>
            {result.message && <div className="mt-1 text-muted">{result.message}</div>}
            {result.match.exceptions.length > 0 && (
              <ul className="mt-2 space-y-1 text-muted">
                {result.match.exceptions.slice(0, 6).map((exception, index) => (
                  <li key={`${exception.type}-${index}`}>
                    <span className="font-mono text-high">{exception.type}</span>{' '}
                    {exception.sku ? `${exception.sku}: ` : ''}
                    {exception.evidence}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {workspace && (
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
              <div>
                <div className="label">Delivery document</div>
                <div className="mt-1 text-sm font-medium text-paper">
                  {document
                    ? `${document.fileName} · ${document.source.toLowerCase()}`
                    : 'Photograph or scan the note, then match it'}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={scenario}
                  onChange={(event) => setScenario(event.target.value as typeof scenario)}
                  className="rounded-lg border border-line-soft bg-white/[0.02] px-2 py-1.5 font-mono text-[10px] text-paper outline-none focus:border-signal/40"
                >
                  <option value="clean">Clean document</option>
                  <option value="price">Price variance</option>
                  <option value="unknown">Unknown SKU</option>
                  <option value="duplicate">Duplicate invoice</option>
                  <option value="total">Total mismatch</option>
                </select>
                <button
                  onClick={() => void extractDocument()}
                  disabled={docPending}
                  className="btn h-8 text-[11px]"
                >
                  {docPending ? 'Extracting…' : 'Extract document'}
                </button>
              </div>
            </div>
            {document && (
              <>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-line-soft bg-white/[0.01] px-4 py-2 text-[10px] text-muted">
                  <span>
                    number <span className="font-mono text-paper">{document.documentNumber || '—'}</span>
                    <Confidence value={document.fields.documentNumber} />
                  </span>
                  <span>
                    date <span className="font-mono text-paper">{document.documentDate || '—'}</span>
                  </span>
                  <span>
                    total <span className="font-mono text-paper">{document.total ?? '—'}</span>
                    <Confidence value={document.fields.total} />
                  </span>
                  <span>
                    supplier <span className="font-mono text-paper">{document.supplierName || '—'}</span>
                  </span>
                  <span className="font-mono uppercase tracking-[0.08em] text-faint">
                    {document.status}
                  </span>
                </div>
                <div className="max-h-[260px] overflow-y-auto">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="border-b border-line-soft text-left font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                        <th className="px-4 py-2 font-normal">Extracted SKU</th>
                        <th className="px-2 py-2 font-normal">Description</th>
                        <th className="px-2 py-2 text-right font-normal">Qty</th>
                        <th className="px-2 py-2 text-right font-normal">Price</th>
                        <th className="px-4 py-2 text-right font-normal">Confidence</th>
                      </tr>
                    </thead>
                    <tbody>
                      {document.lines.map((line) => (
                        <tr key={line.rawSku} className="border-b border-line-soft last:border-0">
                          <td className="px-4 py-2 font-mono text-paper">
                            {line.resolvedSku ?? line.rawSku}
                            {!line.resolvedSku && (
                              <span className="ml-1 rounded-full border border-high/30 bg-high/[0.08] px-1.5 py-0.5 font-mono text-[8px] uppercase tracking-[0.08em] text-high">
                                map
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-2 text-muted">{line.description}</td>
                          <td className="num px-2 py-2 text-right text-paper">{line.quantity}</td>
                          <td className="num px-2 py-2 text-right text-paper">{line.unitPrice}</td>
                          <td className="px-4 py-2 text-right">
                            <Confidence value={line.confidence} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {document.needsConfirmation.length > 0 && (
                  <div className="space-y-2 border-t border-high/20 bg-high/[0.04] px-4 py-3">
                    <div className="text-[10px] text-high">
                      The model could not resolve these lines. Confirm the SKU before applying (FR-37).
                    </div>
                    {document.lines
                      .filter((line) => !line.resolvedSku)
                      .map((line) => (
                        <label key={line.rawSku} className="flex items-center gap-2 text-[10px]">
                          <span className="font-mono text-muted">{line.rawSku}</span>
                          <span className="text-faint">→</span>
                          <select
                            value={mapping[line.rawSku] ?? ''}
                            onChange={(event) =>
                              setMapping((current) => ({ ...current, [line.rawSku]: event.target.value }))
                            }
                            className="rounded border border-line-soft bg-white/[0.02] px-2 py-1 font-mono text-[10px] text-paper outline-none focus:border-signal/40"
                          >
                            <option value="">Choose SKU…</option>
                            {lines.map((option) => (
                              <option key={option.sku} value={option.sku}>
                                {option.sku} · {option.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-line-soft px-4 py-2.5">
                  <span className="text-[10px] text-faint">
                    Extraction is grounded on the purchase order; nothing reaches stock until the match is clean.
                  </span>
                  <button
                    onClick={() => void applyDocument()}
                    disabled={docPending || document.status !== 'EXTRACTED'}
                    className="btn btn-primary h-7 text-[10px] disabled:opacity-50"
                  >
                    {document.status === 'EXTRACTED' ? 'Apply document' : `Document ${document.status.toLowerCase()}`}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {workspace && (
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
              <div>
                <div className="label">{workspace.order.poNumber}</div>
                <div className="mt-1 text-sm font-medium text-paper">
                  {workspace.order.supplierName}
                </div>
                <div className="font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                  {workspace.order.status} · promised lead {workspace.order.leadTimeDays}d
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  value={invoiceNumber}
                  onChange={(event) => setInvoiceNumber(event.target.value)}
                  placeholder="Invoice number"
                  className="w-40 rounded-lg border border-line-soft bg-white/[0.02] px-2.5 py-1.5 font-mono text-[11px] text-paper outline-none focus:border-signal/40"
                />
                <button onClick={() => void preview()} disabled={pending !== null} className="btn h-8 text-[11px]">
                  {pending === 'preview' ? 'Matching…' : 'Preview match'}
                </button>
                <button
                  onClick={() => void apply()}
                  disabled={pending !== null}
                  className="btn btn-primary h-8 text-[11px]"
                >
                  {pending === 'apply' ? 'Receiving…' : 'Confirm receipt'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-line-soft text-left font-mono text-[9px] uppercase tracking-[0.08em] text-faint">
                    <th className="px-4 py-2 font-normal">SKU</th>
                    <th className="px-2 py-2 text-right font-normal">Remaining</th>
                    <th className="px-2 py-2 text-right font-normal">Received</th>
                    <th className="px-2 py-2 text-right font-normal">Invoice qty</th>
                    <th className="px-2 py-2 text-right font-normal">Invoice price</th>
                    <th className="px-4 py-2 text-right font-normal">PO price</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => {
                    const match = result?.match.lines.find((row) => row.sku === line.sku);
                    return (
                      <tr key={line.sku} className="border-b border-line-soft last:border-0">
                        <td className="px-4 py-2">
                          <div className="font-mono text-paper">{line.sku}</div>
                          <div className="text-[10px] text-faint">
                            {line.name} · {line.unit}
                          </div>
                        </td>
                        <td className="num px-2 py-2 text-right text-muted">{line.remaining}</td>
                        <td className="px-2 py-2 text-right">
                          <NumberInput
                            value={line.receiptQty}
                            onChange={(value) => updateLine(index, 'receiptQty', value)}
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <NumberInput
                            value={line.invoiceQty}
                            onChange={(value) => updateLine(index, 'invoiceQty', value)}
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <NumberInput
                            value={line.invoicePrice}
                            onChange={(value) => updateLine(index, 'invoicePrice', value)}
                            step="0.01"
                          />
                        </td>
                        <td className="num px-4 py-2 text-right text-muted">
                          {line.unitCost}
                          {match?.status === 'EXCEPTION' && (
                            <span className="ml-1 text-high">·</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-line-soft px-4 py-2.5 text-[10px] text-faint">
              <span>
                Quantity tolerance is exact; unit price tolerance is 0.5% (SRS FR-38).
              </span>
              <span className="font-mono uppercase tracking-[0.08em]">
                {result ? `invoice ${result.match.invoiceTotal} vs expected ${result.match.expectedTotal}` : 'not matched yet'}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  function updateLine(index: number, key: keyof DraftLine, value: string) {
    setLines((current) =>
      current.map((line, position) => (position === index ? { ...line, [key]: value } : line)),
    );
  }
}

function ExceptionCard({ item, onResolve }: { item: QueueItem; onResolve: (id: string, note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);

  return (
    <div className="rounded-lg border border-line-soft bg-white/[0.015] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="rounded-full border border-high/20 bg-high/[0.06] px-2 py-0.5 font-mono text-[9px] uppercase tracking-[0.08em] text-high">
          {item.type}
        </span>
        <span className="font-mono text-[9px] text-faint">{item.poNumber}</span>
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-muted">{item.evidence}</p>
      <p className="mt-1 text-[10px] leading-relaxed text-faint">{item.proposedAction}</p>
      {open ? (
        <div className="mt-2 flex gap-1.5">
          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Resolution note"
            className="min-w-0 flex-1 rounded border border-line-soft bg-white/[0.02] px-2 py-1 text-[10px] text-paper outline-none focus:border-signal/40"
          />
          <button
            onClick={() => {
              if (note.trim().length < 3) return;
              void onResolve(item.id, note).then(() => setOpen(false));
            }}
            className="btn h-6 px-2 text-[10px]"
          >
            Save
          </button>
        </div>
      ) : (
        <button onClick={() => setOpen(true)} className="mt-2 text-[10px] text-signal hover:underline">
          Resolve with a note
        </button>
      )}
    </div>
  );
}

function Confidence({ value }: { value?: number }) {
  if (value === undefined) return null;
  return (
    <span
      className={cn(
        'ml-1.5 font-mono text-[9px]',
        value >= 0.9 ? 'text-ok' : value >= 0.7 ? 'text-high' : 'text-critical',
      )}
    >
      {Math.round(value * 100)}%
    </span>
  );
}

function NumberInput({
  value,
  onChange,
  step = '1',
}: {
  value: string;
  onChange: (value: string) => void;
  step?: string;
}) {
  return (
    <input
      value={value}
      step={step}
      onChange={(event) => onChange(event.target.value)}
      inputMode="decimal"
      className="w-16 rounded border border-line-soft bg-white/[0.02] px-1.5 py-1 text-right font-mono text-[10px] text-paper outline-none focus:border-signal/40"
    />
  );
}
