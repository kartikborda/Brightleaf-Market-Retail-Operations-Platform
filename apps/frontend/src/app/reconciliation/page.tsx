'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatUsd } from '@/lib/api';

interface ComparisonLine {
  key: string;
  label: string;
  category: string;
  reported: string | null;
  computed: string | null;
  difference: string | null;
  status: 'MATCHED' | 'MISMATCH' | 'REVIEW_REQUIRED';
  explanation?: string;
}

interface ShiftCashComparison {
  shiftNo: number;
  hasSummary: boolean;
  openingFloat: string | null;
  cashTendersNet: string;
  completedCashDrops: string;
  cancelledCashDropsCount: number;
  expectedCash: string | null;
  countedCash: string | null;
  difference: string | null;
  status: 'MATCHED' | 'MISMATCH' | 'REVIEW_REQUIRED';
  explanation?: string;
}

interface ReconResponse {
  storeId: string;
  businessDate: string;
  overallStatus: 'MATCHED' | 'MISMATCH' | 'REVIEW_REQUIRED';
  hasEodSummary: boolean;
  quarantinedFiles: Array<{ filename: string; reason: string | null }>;
  flaggedTransactionsCount: number;
  summaryTotals: ComparisonLine[];
  internalConsistency: ComparisonLine[];
  departments: ComparisonLine[];
  tenders: ComparisonLine[];
  taxes: ComparisonLine[];
  giftCards: ComparisonLine[];
  shifts: ShiftCashComparison[];
}

function StatusBadge({ status }: { status: string }) {
  const cls =
    status === 'MATCHED'
      ? 'bg-emerald-100 text-emerald-800'
      : status === 'MISMATCH'
        ? 'bg-red-100 text-red-800'
        : 'bg-amber-100 text-amber-800';
  return <span className={`px-2 py-0.5 rounded text-xs font-semibold ${cls}`}>{status}</span>;
}

export default function ReconciliationPage() {
  const [storeId, setStoreId] = useState('BL01');
  const [date, setDate] = useState('2026-10-01');
  const [data, setData] = useState<ReconResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ReconResponse>(
        `/reconciliation?storeId=${encodeURIComponent(storeId)}&date=${encodeURIComponent(date)}`
      );
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [storeId, date]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">End-of-Day Reconciliation</h1>
          <p className="text-sm text-slate-500">
            Independent TLOG recomputation compared against Hub EOD & SHIFT summaries
          </p>
        </div>
        <div className="flex items-center gap-3">
          <select
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
            className="border border-slate-300 rounded-md px-3 py-1.5 text-sm bg-white"
          >
            <option value="BL01">BL01 — Riverside</option>
            <option value="BL02">BL02 — Old Town</option>
          </select>
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="border border-slate-300 rounded-md px-3 py-1.5 text-sm bg-white"
          />
          {data && <StatusBadge status={data.overallStatus} />}
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">Running reconciliation...</div>
      ) : !data ? null : (
        <div className="space-y-6">
          <ComparisonSection title="Summary Totals" lines={data.summaryTotals} />
          <ComparisonSection title="Hub Internal Consistency Checks" lines={data.internalConsistency} />

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <h2 className="text-base font-semibold mb-3">Shift Cash Reconciliation</h2>
            {data.shifts.length === 0 ? (
              <p className="text-sm text-slate-500">No shift data for this day.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-2">Shift</th>
                      <th className="py-2 text-right">Opening Float</th>
                      <th className="py-2 text-right">Net Cash Tenders</th>
                      <th className="py-2 text-right">Cash Drops (OK)</th>
                      <th className="py-2 text-right">Expected Cash</th>
                      <th className="py-2 text-right">Counted Cash</th>
                      <th className="py-2 text-right">Diff</th>
                      <th className="py-2 pl-4">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.shifts.map((s) => (
                      <tr key={s.shiftNo} className="border-b border-slate-100">
                        <td className="py-2 font-medium">Shift {s.shiftNo}</td>
                        <td className="py-2 text-right font-mono">{formatUsd(s.openingFloat)}</td>
                        <td className="py-2 text-right font-mono">{formatUsd(s.cashTendersNet)}</td>
                        <td className="py-2 text-right font-mono">
                          {formatUsd(s.completedCashDrops)}
                          {s.cancelledCashDropsCount > 0 && (
                            <span className="block text-[11px] text-slate-400">
                              ({s.cancelledCashDropsCount} cancelled excl.)
                            </span>
                          )}
                        </td>
                        <td className="py-2 text-right font-mono">{formatUsd(s.expectedCash)}</td>
                        <td className="py-2 text-right font-mono">{formatUsd(s.countedCash)}</td>
                        <td className="py-2 text-right font-mono font-semibold">
                          {formatUsd(s.difference)}
                        </td>
                        <td className="py-2 pl-4">
                          <StatusBadge status={s.status} />
                          {s.explanation && (
                            <div className="text-xs text-slate-600 mt-1">{s.explanation}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <ComparisonSection title="Tenders" lines={data.tenders} />
          <ComparisonSection title="Taxes" lines={data.taxes} />
          <ComparisonSection title="Gift Card Loads" lines={data.giftCards} />
          <ComparisonSection title="Departments" lines={data.departments} />
        </div>
      )}
    </div>
  );
}

function ComparisonSection({ title, lines }: { title: string; lines: ComparisonLine[] }) {
  if (lines.length === 0) return null;
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4">
      <h2 className="text-base font-semibold mb-3">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-slate-500">
              <th className="py-2">Line</th>
              <th className="py-2 text-right">Hub Reported</th>
              <th className="py-2 text-right">TLOG Computed</th>
              <th className="py-2 text-right">Difference</th>
              <th className="py-2 pl-4">Status & Explanation</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} className="border-b border-slate-100">
                <td className="py-2 font-medium">{l.label}</td>
                <td className="py-2 text-right font-mono">{formatUsd(l.reported)}</td>
                <td className="py-2 text-right font-mono">{formatUsd(l.computed)}</td>
                <td className="py-2 text-right font-mono font-semibold">
                  {formatUsd(l.difference)}
                </td>
                <td className="py-2 pl-4">
                  <StatusBadge status={l.status} />
                  {l.explanation && (
                    <div className="text-xs text-slate-600 mt-1">{l.explanation}</div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
