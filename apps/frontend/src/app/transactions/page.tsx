'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatUsd } from '@/lib/api';

interface TransactionSummary {
  id: number;
  storeId: string;
  seq: number;
  type: string;
  status: string;
  deviceId: string;
  staffId: string;
  shiftNo: number;
  businessDate: string;
  endTime: string;
  netAmount: string;
  taxAmount: string;
  giftCardLoads: string;
  grandTotal: string;
  flagged: boolean;
  lineCount: number;
  voidedLineCount: number;
  tenders: Array<{ tenderType: string; amount: string }>;
}

interface TransactionDetail {
  id: number;
  storeId: string;
  seq: number;
  type: string;
  status: string;
  deviceId: string;
  staffId: string;
  shiftNo: number;
  businessDate: string;
  startTime: string;
  endTime: string;
  originalSeq: number | null;
  netAmount: string;
  taxAmount: string;
  giftCardLoads: string;
  grandTotal: string;
  flagged: boolean;
  flagReasons: string[] | null;
  lines: Array<{
    id: number;
    lineNo: number;
    itemCode: string | null;
    variant: string | null;
    description: string;
    departmentCode: string | null;
    quantity: string;
    unitPrice: string;
    amount: string;
    taxGroup: string | null;
    voided: boolean;
    flagged: boolean;
    flagReason: string | null;
  }>;
  tenders: Array<{
    id: number;
    tenderType: string;
    amount: string;
    tendered: string | null;
    change: string | null;
    cardType: string | null;
    lastFour: string | null;
    wallet: string | null;
    accountId: string | null;
    cardSuffix: string | null;
  }>;
  taxes: Array<{ id: number; taxGroup: string; taxable: string; taxAmount: string }>;
  giftCardActivity: Array<{ id: number; action: string; cardLastFour: string; amount: string }>;
  cashDrop: { envelopeNo: string; amount: string; status: string } | null;
  processedFile: { filename: string; formatVersion: string | null } | null;
}

export default function TransactionsPage() {
  const [storeId, setStoreId] = useState('');
  const [startDate, setStartDate] = useState('2026-10-01');
  const [endDate, setEndDate] = useState('2026-10-14');
  const [department, setDepartment] = useState('');
  const [tenderType, setTenderType] = useState('');
  const [eventType, setEventType] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [data, setData] = useState<{ total: number; items: TransactionSummary[] } | null>(null);
  const [selected, setSelected] = useState<TransactionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (storeId) qs.set('storeId', storeId);
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      if (department) qs.set('department', department);
      if (tenderType) qs.set('tenderType', tenderType);
      if (eventType) qs.set('eventType', eventType);
      if (search) qs.set('search', search);
      qs.set('page', String(page));
      qs.set('pageSize', '25');
      const res = await apiFetch<{ total: number; items: TransactionSummary[] }>(
        `/transactions?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [storeId, startDate, endDate, department, tenderType, eventType, search, page]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  async function openDetail(id: number) {
    try {
      const detail = await apiFetch<TransactionDetail>(`/transactions/${id}`);
      setSelected(detail);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold">Transaction Explorer</h1>

      <div className="bg-white border border-slate-200 rounded-lg p-4 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
        <select
          value={storeId}
          onChange={(e) => {
            setStoreId(e.target.value);
            setPage(1);
          }}
          className="border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        >
          <option value="">All Stores</option>
          <option value="BL01">BL01 Riverside</option>
          <option value="BL02">BL02 Old Town</option>
        </select>
        <input
          type="date"
          value={startDate}
          onChange={(e) => {
            setStartDate(e.target.value);
            setPage(1);
          }}
          className="border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        />
        <input
          type="date"
          value={endDate}
          onChange={(e) => {
            setEndDate(e.target.value);
            setPage(1);
          }}
          className="border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        />
        <input
          type="text"
          placeholder="Dept (e.g. 10)"
          value={department}
          onChange={(e) => {
            setDepartment(e.target.value);
            setPage(1);
          }}
          className="border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        />
        <select
          value={tenderType}
          onChange={(e) => {
            setTenderType(e.target.value);
            setPage(1);
          }}
          className="border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        >
          <option value="">All Tenders</option>
          <option value="CASH">CASH</option>
          <option value="CARD">CARD</option>
          <option value="MOBILE">MOBILE</option>
          <option value="GIFT">GIFT</option>
          <option value="ACCOUNT">ACCOUNT</option>
        </select>
        <select
          value={eventType}
          onChange={(e) => {
            setEventType(e.target.value);
            setPage(1);
          }}
          className="border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        >
          <option value="">All Events</option>
          <option value="SALE">SALE</option>
          <option value="REFUND">REFUND</option>
          <option value="CANCELLED">CANCELLED</option>
          <option value="LINE_VOID">Has Voided Line</option>
          <option value="NO_SALE">NO_SALE</option>
          <option value="CASH_DROP">CASH_DROP</option>
          <option value="FLAGGED">Flagged</option>
        </select>
        <input
          type="text"
          placeholder="Search seq, item, device..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          className="border border-slate-300 rounded px-2.5 py-1.5 text-sm"
        />
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading transactions...</div>
        ) : !data || data.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No transactions match the current filters.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-slate-600">
                <th className="p-3">Store</th>
                <th className="p-3">Date</th>
                <th className="p-3">Seq</th>
                <th className="p-3">Type / Status</th>
                <th className="p-3">Device</th>
                <th className="p-3">Tenders</th>
                <th className="p-3 text-right">Net</th>
                <th className="p-3 text-right">Tax</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3">Flags</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((tx) => (
                <tr
                  key={tx.id}
                  onClick={() => openDetail(tx.id)}
                  className="border-b border-slate-100 hover:bg-emerald-50 cursor-pointer"
                >
                  <td className="p-3 font-medium">{tx.storeId}</td>
                  <td className="p-3 text-xs">{tx.businessDate}</td>
                  <td className="p-3 font-mono text-xs">{tx.seq}</td>
                  <td className="p-3 text-xs">
                    <span className="font-medium">{tx.type}</span>{' '}
                    <span className="text-slate-500">({tx.status})</span>
                  </td>
                  <td className="p-3 font-mono text-xs">{tx.deviceId}</td>
                  <td className="p-3 text-xs">
                    {tx.tenders.map((t) => t.tenderType).join(', ') || '—'}
                  </td>
                  <td className="p-3 text-right font-mono">{formatUsd(tx.netAmount)}</td>
                  <td className="p-3 text-right font-mono">{formatUsd(tx.taxAmount)}</td>
                  <td className="p-3 text-right font-mono font-semibold">
                    {formatUsd(tx.grandTotal)}
                  </td>
                  <td className="p-3 text-xs">
                    {tx.flagged && (
                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800">
                        Flagged
                      </span>
                    )}
                    {tx.voidedLineCount > 0 && (
                      <span className="ml-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                        {tx.voidedLineCount} void
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {data && data.total > 25 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-slate-500">
            Showing page {page} ({data.total} total)
          </span>
          <div className="flex gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1 border rounded disabled:opacity-40"
            >
              Prev
            </button>
            <button
              disabled={page * 25 >= data.total}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 border rounded disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {selected && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-lg max-w-3xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex justify-between items-start">
              <div>
                <h2 className="text-lg font-bold">
                  {selected.storeId} · Transaction #{selected.seq}
                </h2>
                <p className="text-xs text-slate-500">
                  {selected.type} ({selected.status}) · Device {selected.deviceId} · Staff{' '}
                  {selected.staffId} · Shift {selected.shiftNo} · Source:{' '}
                  {selected.processedFile?.filename ?? 'N/A'}
                </p>
              </div>
              <button
                onClick={() => setSelected(null)}
                className="text-sm px-3 py-1 border rounded hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            {selected.flagged && selected.flagReasons && (
              <div className="bg-amber-50 border border-amber-200 text-amber-900 p-3 rounded text-xs">
                <strong>Flagged for review:</strong> {selected.flagReasons.join('; ')}
              </div>
            )}

            <div>
              <h3 className="text-sm font-semibold mb-2">Lines</h3>
              <table className="w-full text-xs border">
                <thead>
                  <tr className="bg-slate-50 border-b text-left">
                    <th className="p-2">#</th>
                    <th className="p-2">Item</th>
                    <th className="p-2">Dept</th>
                    <th className="p-2 text-right">Qty</th>
                    <th className="p-2 text-right">Price</th>
                    <th className="p-2 text-right">Amount</th>
                    <th className="p-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {selected.lines.map((l) => (
                    <tr
                      key={l.id}
                      className={`border-b ${l.voided ? 'line-through text-slate-400' : ''}`}
                    >
                      <td className="p-2">{l.lineNo}</td>
                      <td className="p-2">
                        {l.description}{' '}
                        {l.itemCode && (
                          <span className="text-slate-400">
                            ({l.itemCode}:{l.variant})
                          </span>
                        )}
                      </td>
                      <td className="p-2">{l.departmentCode ?? '—'}</td>
                      <td className="p-2 text-right font-mono">{l.quantity}</td>
                      <td className="p-2 text-right font-mono">{formatUsd(l.unitPrice)}</td>
                      <td className="p-2 text-right font-mono">{formatUsd(l.amount)}</td>
                      <td className="p-2">{l.voided ? 'VOID' : l.flagged ? 'FLAGGED' : 'OK'}</td>
                    </tr>
                  ))}
                  {selected.giftCardActivity.map((g) => (
                    <tr key={`gc-${g.id}`} className="border-b bg-blue-50/40">
                      <td className="p-2">GC</td>
                      <td className="p-2" colSpan={4}>
                        Gift Card {g.action} (****{g.cardLastFour})
                      </td>
                      <td className="p-2 text-right font-mono">{formatUsd(g.amount)}</td>
                      <td className="p-2">LIABILITY</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="border rounded p-3">
                <h3 className="font-semibold mb-1.5">Taxes</h3>
                {selected.taxes.length === 0 ? (
                  <p className="text-slate-400">None</p>
                ) : (
                  selected.taxes.map((t) => (
                    <div key={t.id} className="flex justify-between py-0.5">
                      <span>
                        {t.taxGroup} (taxable {formatUsd(t.taxable)})
                      </span>
                      <span className="font-mono">{formatUsd(t.taxAmount)}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="border rounded p-3">
                <h3 className="font-semibold mb-1.5">Tenders</h3>
                {selected.tenders.length === 0 ? (
                  <p className="text-slate-400">None</p>
                ) : (
                  selected.tenders.map((t) => (
                    <div key={t.id} className="flex justify-between py-0.5">
                      <span>
                        {t.tenderType}{' '}
                        {t.cardType ? `(${t.cardType} *${t.lastFour})` : ''}
                        {t.wallet ? `(${t.wallet})` : ''}
                        {t.accountId ? `(${t.accountId})` : ''}
                      </span>
                      <span className="font-mono">{formatUsd(t.amount)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
