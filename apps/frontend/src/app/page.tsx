'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { apiFetch, formatUsd } from '@/lib/api';

interface DashboardResponse {
  storeId: string;
  businessDate: string;
  headline: {
    totalSales: string;
    counterSales: string;
    selfCheckoutSales: string;
    transactionCount: number;
    averageBasket: string | null;
    averageBasketFormula: string;
    giftCardLoads: string;
    taxTotal: string;
    grandTotal: string;
  };
  salesByHour: Array<{ hour: string; sales: string; transactions: number }>;
  tenders: Array<{ tenderType: string; count: number; amount: string }>;
  departments: Array<{ code: string; name: string; quantity: string; sales: string }>;
  watchList: Array<{
    id: number;
    seq: number;
    eventType: string;
    status: string;
    deviceId: string;
    staffId: string;
    staffName: string | null;
    time: string;
    amount: string;
    detail: string;
  }>;
  dataStatus: {
    flaggedTransactions: number;
    quarantinedFiles: number;
    hasEodSummary: boolean;
  };
}

export default function DashboardPage() {
  const [storeId, setStoreId] = useState('BL01');
  const [date, setDate] = useState('2026-10-01');
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDates = useCallback(async () => {
    try {
      const rows = await apiFetch<Array<{ storeId: string; businessDate: string }>>(
        `/dates?storeId=${storeId}`
      );
      const dates = rows.map((r) => r.businessDate);
      setAvailableDates(dates);
      if (dates.length > 0 && !dates.includes(date)) {
        setDate(dates[0]);
      }
    } catch {
      // ignore if server not up yet
    }
  }, [storeId, date]);

  const loadDashboard = useCallback(async () => {
    try {
      setError(null);
      const res = await apiFetch<DashboardResponse>(
        `/dashboard?storeId=${encodeURIComponent(storeId)}&date=${encodeURIComponent(date)}`
      );
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [storeId, date]);

  useEffect(() => {
    loadDates();
  }, [loadDates]);

  useEffect(() => {
    setLoading(true);
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      loadDashboard();
      loadDates();
    }, 5000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadDashboard, loadDates]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Daily Operations Dashboard</h1>
          <p className="text-sm text-slate-500">
            Live store performance, tenders, departments, and exception watch list
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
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
            list="available-dates"
            className="border border-slate-300 rounded-md px-3 py-1.5 text-sm bg-white"
          />
          <datalist id="available-dates">
            {availableDates.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
          <label className="flex items-center gap-1.5 text-sm text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="rounded"
            />
            Auto-refresh (5s)
          </label>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-md text-sm">
          Failed to load dashboard: {error}
        </div>
      )}

      {data && (data.dataStatus.flaggedTransactions > 0 || data.dataStatus.quarantinedFiles > 0) && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-2.5 rounded-md text-sm flex flex-wrap gap-4">
          {data.dataStatus.quarantinedFiles > 0 && (
            <span>
              <strong>{data.dataStatus.quarantinedFiles}</strong> quarantined file(s) in Import Audit
            </span>
          )}
          {data.dataStatus.flaggedTransactions > 0 && (
            <span>
              <strong>{data.dataStatus.flaggedTransactions}</strong> flagged transaction(s) with
              unknown references
            </span>
          )}
        </div>
      )}

      {loading && !data ? (
        <div className="text-sm text-slate-500 py-12 text-center">Loading dashboard data...</div>
      ) : !data || data.headline.transactionCount === 0 ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-slate-500 text-sm">
          No completed transactions imported yet for {storeId} on {date}.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiCard label="Net Sales" value={formatUsd(data.headline.totalSales)} />
            <KpiCard label="Counter (R*)" value={formatUsd(data.headline.counterSales)} />
            <KpiCard label="Self-Checkout (K*)" value={formatUsd(data.headline.selfCheckoutSales)} />
            <KpiCard label="Transactions" value={String(data.headline.transactionCount)} />
            <KpiCard
              label="Avg Basket"
              value={formatUsd(data.headline.averageBasket)}
              sub="Net sales ÷ txns"
            />
            <KpiCard
              label="Gift Card Loads"
              value={formatUsd(data.headline.giftCardLoads)}
              sub="Liability (not sales)"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <h2 className="text-base font-semibold mb-3">Sales by Hour (Pacific)</h2>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.salesByHour.map((h) => ({
                    hour: h.hour,
                    sales: Number(h.sales),
                    transactions: h.transactions,
                  }))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="hour" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip formatter={(v: number) => [`$${v.toFixed(2)}`, 'Net Sales']} />
                  <Bar dataKey="sales" fill="#059669" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <h2 className="text-base font-semibold mb-3">Tenders</h2>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2">Tender</th>
                    <th className="py-2 text-right">Count</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.tenders.map((t) => (
                    <tr key={t.tenderType} className="border-b border-slate-100">
                      <td className="py-2 font-medium">{t.tenderType}</td>
                      <td className="py-2 text-right">{t.count}</td>
                      <td className="py-2 text-right font-mono">{formatUsd(t.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-4">
              <h2 className="text-base font-semibold mb-3">Departments</h2>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-2">Dept</th>
                      <th className="py-2 text-right">Qty</th>
                      <th className="py-2 text-right">Sales</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.departments.map((d) => (
                      <tr key={d.code} className="border-b border-slate-100">
                        <td className="py-2">
                          <span className="font-mono text-xs text-slate-500 mr-1.5">{d.code}</span>
                          {d.name}
                        </td>
                        <td className="py-2 text-right font-mono">{d.quantity}</td>
                        <td className="py-2 text-right font-mono">{formatUsd(d.sales)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <h2 className="text-base font-semibold mb-3">
              Exception & Cash Watch List (Newest First)
            </h2>
            {data.watchList.length === 0 ? (
              <p className="text-sm text-slate-500">No voids, refunds, no-sales, or cash drops.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-slate-500">
                      <th className="py-2">Time</th>
                      <th className="py-2">Event</th>
                      <th className="py-2">Seq</th>
                      <th className="py-2">Device</th>
                      <th className="py-2">Staff</th>
                      <th className="py-2 text-right">Amount</th>
                      <th className="py-2 pl-4">Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.watchList.map((w, idx) => (
                      <tr key={`${w.id}-${w.eventType}-${idx}`} className="border-b border-slate-100">
                        <td className="py-2 whitespace-nowrap text-xs text-slate-600">
                          {new Date(w.time).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>
                        <td className="py-2">
                          <span className="px-2 py-0.5 rounded text-xs font-medium bg-slate-100 text-slate-800">
                            {w.eventType}
                          </span>
                        </td>
                        <td className="py-2 font-mono text-xs">{w.seq}</td>
                        <td className="py-2 font-mono text-xs">{w.deviceId}</td>
                        <td className="py-2 text-xs">
                          {w.staffName ? `${w.staffName} (${w.staffId})` : w.staffId}
                        </td>
                        <td className="py-2 text-right font-mono">{formatUsd(w.amount)}</td>
                        <td className="py-2 pl-4 text-xs text-slate-600">{w.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function KpiCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-white border border-slate-200 rounded-lg p-3.5">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="text-xl font-bold text-slate-900 mt-1 font-mono">{value}</div>
      {sub && <div className="text-[11px] text-slate-400 mt-0.5">{sub}</div>}
    </div>
  );
}
