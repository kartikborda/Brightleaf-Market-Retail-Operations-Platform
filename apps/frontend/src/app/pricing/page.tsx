'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatUsd } from '@/lib/api';

interface PriceItem {
  id: number;
  storeId: string;
  itemCode: string;
  variant: string;
  description: string;
  departmentCode: string;
  price: string;
  taxGroup: string;
  minAge: number;
  active: boolean;
}

interface PreviewItem {
  action: 'update' | 'add' | 'deactivate';
  itemCode: string;
  variant: string;
  description: string | null;
  oldPrice: string | null;
  newPrice: string | null;
  valid: boolean;
  errors: string[];
}

interface ChangeFileRow {
  id: number;
  changeId: string;
  storeId: string;
  status: string;
  overallResult: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  items: Array<{
    id: number;
    action: string;
    itemCode: string;
    variant: string;
    description: string | null;
    oldPrice: string | null;
    newPrice: string | null;
    result: string | null;
    errorCode: string | null;
    errorMessage: string | null;
  }>;
}

export default function PricingPage() {
  const [storeId, setStoreId] = useState('BL01');
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState('');
  const [items, setItems] = useState<PriceItem[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [percentChange, setPercentChange] = useState('5');
  const [roundingRule, setRoundingRule] = useState<'END_IN_9' | 'NEAREST_CENT' | 'END_IN_5_OR_9'>('END_IN_9');
  const [preview, setPreview] = useState<PreviewItem[] | null>(null);
  const [changeFiles, setChangeFiles] = useState<ChangeFileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ storeId });
      if (search) qs.set('search', search);
      if (dept) qs.set('dept', dept);
      const [pl, chgs] = await Promise.all([
        apiFetch<PriceItem[]>(`/pricelist?${qs.toString()}`),
        apiFetch<ChangeFileRow[]>(`/price-changes?storeId=${storeId}`),
      ]);
      setItems(pl);
      setChangeFiles(chgs);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [storeId, search, dept]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function toggleKey(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleBulkPreview() {
    setError(null);
    setMsg(null);
    const keys = Array.from(selectedKeys).map((k) => {
      const [itemCode, variant] = k.split(':');
      return { itemCode, variant };
    });
    if (keys.length === 0) {
      setError('Select at least one item for bulk price change.');
      return;
    }
    try {
      const res = await apiFetch<{ items: PreviewItem[] }>('/price-changes/bulk-preview', {
        method: 'POST',
        body: JSON.stringify({ storeId, itemKeys: keys, percentChange, roundingRule }),
      });
      setPreview(res.items);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleSingleEdit(item: PriceItem) {
    const nextPrice = window.prompt(
      `New price for ${item.description} (${item.itemCode}:${item.variant}) [current $${item.price}]:`,
      item.price
    );
    if (!nextPrice) return;
    setError(null);
    try {
      const res = await apiFetch<{ items: PreviewItem[] }>('/price-changes/preview', {
        method: 'POST',
        body: JSON.stringify({
          storeId,
          items: [
            {
              action: 'update',
              itemCode: item.itemCode,
              variant: item.variant,
              newPrice: nextPrice,
            },
          ],
        }),
      });
      setPreview(res.items);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleSendPreview() {
    if (!preview) return;
    setError(null);
    setMsg(null);
    try {
      const created = await apiFetch<ChangeFileRow>('/price-changes/send', {
        method: 'POST',
        body: JSON.stringify({
          storeId,
          items: preview.map((p) => ({
            action: p.action,
            itemCode: p.itemCode,
            variant: p.variant,
            newPrice: p.newPrice ?? undefined,
          })),
        }),
      });
      setMsg(`Change file ${created.changeId} written to Hub inbox (PENDING).`);
      setPreview(null);
      setSelectedKeys(new Set());
      loadData();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleResendRejected(cf: ChangeFileRow) {
    const rejected = cf.items.filter((i) => i.result === 'REJECTED');
    if (rejected.length === 0) return;
    const correctedPrice = window.prompt(
      `Enter corrected price for ${rejected[0].itemCode}:${rejected[0].variant} (error: ${rejected[0].errorCode} ${rejected[0].errorMessage}):`,
      rejected[0].newPrice ?? '4.99'
    );
    if (!correctedPrice) return;
    try {
      const res = await apiFetch<{ items: PreviewItem[] }>('/price-changes/preview', {
        method: 'POST',
        body: JSON.stringify({
          storeId: cf.storeId,
          items: rejected.map((r) => ({
            action: r.action as 'update' | 'add' | 'deactivate',
            itemCode: r.itemCode,
            variant: r.variant || '000',
            newPrice: correctedPrice,
          })),
        }),
      });
      setPreview(res.items);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Price List & Hub Change Files</h1>
          <p className="text-sm text-slate-500">
            Manage item prices (itemCode + variant) and track atomic v2 XML change files
          </p>
        </div>
        <select
          value={storeId}
          onChange={(e) => {
            setStoreId(e.target.value);
            setSelectedKeys(new Set());
            setPreview(null);
          }}
          className="border border-slate-300 rounded-md px-3 py-1.5 text-sm bg-white"
        >
          <option value="BL01">BL01 — Riverside</option>
          <option value="BL02">BL02 — Old Town</option>
        </select>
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

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <input
          type="text"
          placeholder="Search code or description..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="border border-slate-300 rounded px-3 py-1.5 text-sm w-56"
        />
        <input
          type="text"
          placeholder="Dept (e.g. 20)"
          value={dept}
          onChange={(e) => setDept(e.target.value)}
          className="border border-slate-300 rounded px-3 py-1.5 text-sm w-32"
        />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-500">{selectedKeys.size} selected</span>
          <input
            type="number"
            value={percentChange}
            onChange={(e) => setPercentChange(e.target.value)}
            className="border border-slate-300 rounded px-2 py-1.5 text-sm w-20"
            placeholder="%"
          />
          <select
            value={roundingRule}
            onChange={(e) => setRoundingRule(e.target.value as typeof roundingRule)}
            className="border border-slate-300 rounded px-2 py-1.5 text-sm"
          >
            <option value="END_IN_9">Round to .x9</option>
            <option value="END_IN_5_OR_9">Round to .x5 / .x9</option>
            <option value="NEAREST_CENT">Nearest cent</option>
          </select>
          <button
            onClick={handleBulkPreview}
            className="bg-slate-800 text-white px-3 py-1.5 rounded text-sm hover:bg-slate-700"
          >
            Preview Bulk Change
          </button>
        </div>
      </div>

      {preview && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="font-semibold text-sm">Price Change Preview ({preview.length} item(s))</h2>
            <div className="flex gap-2">
              <button
                onClick={() => setPreview(null)}
                className="px-3 py-1 text-xs border rounded bg-white"
              >
                Cancel
              </button>
              <button
                disabled={preview.some((p) => !p.valid)}
                onClick={handleSendPreview}
                className="px-3 py-1 text-xs bg-emerald-600 text-white rounded disabled:opacity-40"
              >
                Send Change File to Hub
              </button>
            </div>
          </div>
          <table className="w-full text-xs bg-white rounded border">
            <thead>
              <tr className="border-b bg-slate-50 text-left">
                <th className="p-2">Code:Variant</th>
                <th className="p-2">Description</th>
                <th className="p-2 text-right">Old Price</th>
                <th className="p-2 text-right">New Price</th>
                <th className="p-2">Validation</th>
              </tr>
            </thead>
            <tbody>
              {preview.map((p) => (
                <tr key={`${p.itemCode}:${p.variant}`} className="border-b">
                  <td className="p-2 font-mono">
                    {p.itemCode}:{p.variant}
                  </td>
                  <td className="p-2">{p.description}</td>
                  <td className="p-2 text-right font-mono">{formatUsd(p.oldPrice)}</td>
                  <td className="p-2 text-right font-mono font-semibold">{formatUsd(p.newPrice)}</td>
                  <td className="p-2">
                    {p.valid ? (
                      <span className="text-emerald-700">Valid</span>
                    ) : (
                      <span className="text-red-700">{p.errors.join('; ')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto max-h-96 overflow-y-auto">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading price list...</div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No items found.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 border-b text-left text-slate-600">
              <tr>
                <th className="p-2.5 w-8"></th>
                <th className="p-2.5">Code : Var</th>
                <th className="p-2.5">Description</th>
                <th className="p-2.5">Dept</th>
                <th className="p-2.5">Tax</th>
                <th className="p-2.5">Min Age</th>
                <th className="p-2.5 text-right">Price</th>
                <th className="p-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => {
                const key = `${it.itemCode}:${it.variant}`;
                return (
                  <tr key={it.id} className="border-b border-slate-100">
                    <td className="p-2.5">
                      <input
                        type="checkbox"
                        checked={selectedKeys.has(key)}
                        onChange={() => toggleKey(key)}
                      />
                    </td>
                    <td className="p-2.5 font-mono text-xs">
                      {it.itemCode}:{it.variant}
                    </td>
                    <td className="p-2.5">{it.description}</td>
                    <td className="p-2.5 font-mono text-xs">{it.departmentCode}</td>
                    <td className="p-2.5 font-mono text-xs">{it.taxGroup}</td>
                    <td className="p-2.5 text-xs">{it.minAge > 0 ? `${it.minAge}+` : '—'}</td>
                    <td className="p-2.5 text-right font-mono font-medium">
                      {formatUsd(it.price)}
                    </td>
                    <td className="p-2.5 text-right">
                      <button
                        onClick={() => handleSingleEdit(it)}
                        className="text-xs text-emerald-700 hover:underline"
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
        <h2 className="text-base font-semibold">Sent Change Files & Hub ACK/REJ Status</h2>
        {changeFiles.length === 0 ? (
          <p className="text-sm text-slate-500">No change files sent yet.</p>
        ) : (
          <div className="space-y-3">
            {changeFiles.map((cf) => (
              <div key={cf.id} className="border rounded p-3 text-xs space-y-2">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="font-mono font-bold">{cf.changeId}</span> · {cf.storeId} ·{' '}
                    <span className="font-semibold">{cf.status}</span>
                    {cf.errorCode && (
                      <span className="ml-2 text-red-700">
                        ({cf.errorCode}: {cf.errorMessage})
                      </span>
                    )}
                  </div>
                  {cf.items.some((i) => i.result === 'REJECTED') && (
                    <button
                      onClick={() => handleResendRejected(cf)}
                      className="px-2.5 py-1 bg-amber-600 text-white rounded text-xs"
                    >
                      Fix & Resend Rejected
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                  {cf.items.map((it) => (
                    <div key={it.id} className="bg-slate-50 p-2 rounded flex justify-between">
                      <span>
                        {it.itemCode}:{it.variant} ({formatUsd(it.oldPrice)} →{' '}
                        {formatUsd(it.newPrice)})
                      </span>
                      <span
                        className={
                          it.result === 'APPLIED'
                            ? 'text-emerald-700 font-semibold'
                            : it.result === 'REJECTED'
                              ? 'text-red-700 font-semibold'
                              : 'text-slate-600'
                        }
                      >
                        {it.result ?? 'PENDING'}
                        {it.errorCode ? ` (${it.errorCode})` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
