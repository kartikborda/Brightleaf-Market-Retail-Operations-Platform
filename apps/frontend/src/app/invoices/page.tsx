'use client';

import { useEffect, useState } from 'react';
import { apiFetch, formatUsd } from '@/lib/api';

interface InvoiceLineRow {
  id: number;
  lineNo: number;
  extractedItemCode: string | null;
  extractedDescription: string;
  caseQuantity: string;
  unitsPerCase: number;
  caseCost: string;
  lineTotal: string;
  unitCost: string;
  matchedItemCode: string | null;
  matchedVariant: string | null;
  matchConfidence: string | null;
  matchStatus: string;
  sellingPrice: string | null;
  marginPercent: string | null;
}

interface InvoiceRow {
  id: number;
  supplierName: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  fees: string;
  discounts: string;
  invoiceTotal: string;
  status: string;
  originalFilename: string;
  lines: InvoiceLineRow[];
}

export default function InvoicesPage() {
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [selected, setSelected] = useState<InvoiceRow | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [targetMargin, setTargetMargin] = useState('35');

  async function loadInvoices() {
    try {
      const list = await apiFetch<InvoiceRow[]>('/invoices');
      setInvoices(list);
      if (list.length > 0 && !selected) setSelected(list[0]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  useEffect(() => {
    loadInvoices();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ invoice: InvoiceRow }>('/invoices/upload', {
        method: 'POST',
        body: fd,
      });
      setSelected(res.invoice);
      setMsg(`Extracted ${res.invoice.originalFilename} — review fields below before approving.`);
      await loadInvoices();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  function updateLineField(lineId: number, field: keyof InvoiceLineRow, value: string | number) {
    if (!selected) return;
    setSelected({
      ...selected,
      lines: selected.lines.map((l) => (l.id === lineId ? { ...l, [field]: value } : l)),
    });
  }

  async function handleSaveReview(approve: boolean) {
    if (!selected) return;
    setError(null);
    setMsg(null);
    try {
      const updated = await apiFetch<InvoiceRow>(`/invoices/${selected.id}/review`, {
        method: 'PUT',
        body: JSON.stringify({
          supplierName: selected.supplierName ?? '',
          invoiceNumber: selected.invoiceNumber ?? '',
          invoiceDate: selected.invoiceDate ? selected.invoiceDate.slice(0, 10) : '2026-10-01',
          fees: selected.fees,
          discounts: selected.discounts,
          invoiceTotal: selected.invoiceTotal,
          approve,
          lines: selected.lines.map((l) => ({
            id: l.id,
            extractedDescription: l.extractedDescription,
            caseQuantity: String(l.caseQuantity),
            unitsPerCase: Number(l.unitsPerCase),
            caseCost: String(l.caseCost),
            lineTotal: String(l.lineTotal),
            matchedItemCode: l.matchedItemCode,
            matchedVariant: l.matchedVariant ?? '000',
          })),
        }),
      });
      setSelected(updated);
      setMsg(approve ? 'Invoice approved and saved as purchase.' : 'Draft review saved.');
      loadInvoices();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleSuggestAndSend(line: InvoiceLineRow) {
    if (!line.matchedItemCode) return;
    try {
      const { suggestedPrice } = await apiFetch<{ suggestedPrice: string }>(
        '/invoices/suggest-price',
        {
          method: 'POST',
          body: JSON.stringify({
            unitCost: line.unitCost,
            targetMarginPercent: targetMargin,
          }),
        }
      );
      if (
        !window.confirm(
          `Send price change to BL01 for ${line.matchedItemCode}:${line.matchedVariant ?? '000'} to $${suggestedPrice} (for ${targetMargin}% margin)?`
        )
      ) {
        return;
      }
      await apiFetch('/price-changes/send', {
        method: 'POST',
        body: JSON.stringify({
          storeId: 'BL01',
          items: [
            {
              action: 'update',
              itemCode: line.matchedItemCode,
              variant: line.matchedVariant ?? '000',
              newPrice: suggestedPrice,
            },
          ],
        }),
      });
      setMsg(`Price change ($${suggestedPrice}) sent to Hub inbox via Module 4.`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Supplier Invoice Capture (Module 5A)</h1>
          <p className="text-sm text-slate-500">
            Upload PDF/JPG invoices, review AI extraction, match catalog items, and check margins
          </p>
        </div>
        <label className="bg-emerald-600 text-white px-4 py-2 rounded-md text-sm font-medium cursor-pointer hover:bg-emerald-700">
          {uploading ? 'Extracting...' : 'Upload Invoice (PDF/JPG)'}
          <input
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            disabled={uploading}
            onChange={handleUpload}
            className="hidden"
          />
        </label>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded text-sm">
          {error}
        </div>
      )}
      {msg && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 p-3 rounded text-sm">
          {msg}
        </div>
      )}

      {invoices.length > 0 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {invoices.map((inv) => (
            <button
              key={inv.id}
              onClick={() => setSelected(inv)}
              className={`px-3 py-1.5 rounded border text-xs whitespace-nowrap ${
                selected?.id === inv.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300'
              }`}
            >
              {inv.supplierName ?? inv.originalFilename} ({inv.status})
            </button>
          ))}
        </div>
      )}

      {!selected ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
          No invoices uploaded yet. Upload a PDF or JPG from data_package/invoices/ to begin.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
            <div>
              <label className="text-xs text-slate-500">Supplier</label>
              <input
                value={selected.supplierName ?? ''}
                onChange={(e) => setSelected({ ...selected, supplierName: e.target.value })}
                className="w-full border rounded px-2.5 py-1.5 mt-0.5"
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Invoice #</label>
              <input
                value={selected.invoiceNumber ?? ''}
                onChange={(e) => setSelected({ ...selected, invoiceNumber: e.target.value })}
                className="w-full border rounded px-2.5 py-1.5 mt-0.5"
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Invoice Total</label>
              <input
                value={selected.invoiceTotal}
                onChange={(e) => setSelected({ ...selected, invoiceTotal: e.target.value })}
                className="w-full border rounded px-2.5 py-1.5 mt-0.5 font-mono"
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Target Margin %</label>
              <input
                type="number"
                value={targetMargin}
                onChange={(e) => setTargetMargin(e.target.value)}
                className="w-full border rounded px-2.5 py-1.5 mt-0.5 font-mono"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b bg-slate-50 text-left text-slate-600">
                  <th className="p-2">Description</th>
                  <th className="p-2">Cases</th>
                  <th className="p-2">Units/Cs</th>
                  <th className="p-2">Case Cost</th>
                  <th className="p-2">Line Total</th>
                  <th className="p-2">Unit Cost</th>
                  <th className="p-2">Matched ItemCode</th>
                  <th className="p-2">Status / Conf</th>
                  <th className="p-2 text-right">Margin</th>
                  <th className="p-2 text-right">Price Action</th>
                </tr>
              </thead>
              <tbody>
                {selected.lines.map((l) => (
                  <tr key={l.id} className="border-b">
                    <td className="p-2">
                      <input
                        value={l.extractedDescription}
                        onChange={(e) =>
                          updateLineField(l.id, 'extractedDescription', e.target.value)
                        }
                        className="border rounded px-1.5 py-1 w-40"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        value={l.caseQuantity}
                        onChange={(e) => updateLineField(l.id, 'caseQuantity', e.target.value)}
                        className="border rounded px-1.5 py-1 w-14 font-mono"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        type="number"
                        value={l.unitsPerCase}
                        onChange={(e) =>
                          updateLineField(l.id, 'unitsPerCase', Number(e.target.value))
                        }
                        className="border rounded px-1.5 py-1 w-14 font-mono"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        value={l.caseCost}
                        onChange={(e) => updateLineField(l.id, 'caseCost', e.target.value)}
                        className="border rounded px-1.5 py-1 w-16 font-mono"
                      />
                    </td>
                    <td className="p-2">
                      <input
                        value={l.lineTotal}
                        onChange={(e) => updateLineField(l.id, 'lineTotal', e.target.value)}
                        className="border rounded px-1.5 py-1 w-16 font-mono"
                      />
                    </td>
                    <td className="p-2 font-mono">${Number(l.unitCost).toFixed(2)}</td>
                    <td className="p-2">
                      <input
                        value={l.matchedItemCode ?? ''}
                        onChange={(e) => updateLineField(l.id, 'matchedItemCode', e.target.value)}
                        placeholder="New item"
                        className="border rounded px-1.5 py-1 w-28 font-mono"
                      />
                    </td>
                    <td className="p-2">
                      {l.matchStatus}
                      {l.matchConfidence ? ` (${(Number(l.matchConfidence) * 100).toFixed(0)}%)` : ''}
                    </td>
                    <td className="p-2 text-right font-mono">
                      {l.marginPercent !== null ? `${l.marginPercent}%` : '—'}
                      {l.sellingPrice && (
                        <span className="block text-[10px] text-slate-400">
                          at {formatUsd(l.sellingPrice)}
                        </span>
                      )}
                    </td>
                    <td className="p-2 text-right">
                      {l.matchedItemCode && (
                        <button
                          onClick={() => handleSuggestAndSend(l)}
                          className="text-emerald-700 hover:underline whitespace-nowrap"
                        >
                          Suggest & Send
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2">
            <button
              onClick={() => handleSaveReview(false)}
              className="px-4 py-1.5 border rounded text-sm"
            >
              Save Draft
            </button>
            <button
              onClick={() => handleSaveReview(true)}
              className="px-4 py-1.5 bg-emerald-600 text-white rounded text-sm font-medium hover:bg-emerald-700"
            >
              Approve Purchase
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
