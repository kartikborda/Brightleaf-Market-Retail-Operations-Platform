'use client';

import { useEffect, useState } from 'react';
import { apiFetch, formatUsd } from '@/lib/api';

interface AccountRow {
  accountId: string;
  businessName: string;
  homeStore: string;
  creditLimit: string;
  terms: string;
  status: string;
  totalCharged: string;
}

interface StatementResponse {
  account: {
    accountId: string;
    businessName: string;
    homeStore: string;
    creditLimit: string;
    terms: string;
    status: string;
  };
  month: string;
  statementPeriod: string;
  openingBalance: string;
  totalCharges: string;
  totalPayments: string;
  amountDue: string;
  charges: Array<{
    id: number;
    storeId: string;
    transactionSeq: number;
    amount: string;
    businessDate: string;
  }>;
}

export default function AccountsPage() {
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [statement, setStatement] = useState<StatementResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<AccountRow[]>('/business-accounts')
      .then((list) => {
        setAccounts(list);
        if (list.length > 0) loadStatement(list[0].accountId);
      })
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  async function loadStatement(accountId: string) {
    try {
      const res = await apiFetch<StatementResponse>(
        `/business-accounts/${encodeURIComponent(accountId)}/statement?month=2026-10`
      );
      setStatement(res);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Business Accounts & Monthly Statement</h1>
        <p className="text-sm text-slate-500">
          Read-only visibility from Hub terminal records (maintained at Hub terminal only)
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded text-sm">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading accounts...</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-slate-50 text-left text-slate-600">
                <th className="p-3">Account ID</th>
                <th className="p-3">Business Name</th>
                <th className="p-3">Home Store</th>
                <th className="p-3">Terms</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Credit Limit</th>
                <th className="p-3 text-right">Period Charges</th>
                <th className="p-3 text-right">Statement</th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.accountId} className="border-b border-slate-100">
                  <td className="p-3 font-mono text-xs">{a.accountId}</td>
                  <td className="p-3 font-medium">{a.businessName}</td>
                  <td className="p-3 text-xs">{a.homeStore}</td>
                  <td className="p-3 text-xs">{a.terms}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded text-xs font-semibold ${
                        a.status === 'ACTIVE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {a.status}
                    </span>
                  </td>
                  <td className="p-3 text-right font-mono">{formatUsd(a.creditLimit)}</td>
                  <td className="p-3 text-right font-mono font-semibold">
                    {formatUsd(a.totalCharged)}
                  </td>
                  <td className="p-3 text-right">
                    <button
                      onClick={() => loadStatement(a.accountId)}
                      className="text-xs text-emerald-700 hover:underline"
                    >
                      View Statement
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {statement && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-start gap-4 border-b pb-3">
            <div>
              <h2 className="text-lg font-bold">
                Monthly Statement — {statement.account.businessName} ({statement.account.accountId})
              </h2>
              <p className="text-xs text-slate-500">
                Period: {statement.statementPeriod} · Terms: {statement.account.terms}
              </p>
            </div>
            <div className="text-right">
              <div className="text-xs text-slate-500">Amount Due</div>
              <div className="text-2xl font-bold font-mono text-slate-900">
                {formatUsd(statement.amountDue)}
              </div>
            </div>
          </div>

          {statement.charges.length === 0 ? (
            <p className="text-sm text-slate-500">No charges recorded for {statement.month}.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2">Business Date</th>
                  <th className="py-2">Store</th>
                  <th className="py-2">Transaction Seq</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {statement.charges.map((c) => (
                  <tr key={c.id} className="border-b border-slate-100">
                    <td className="py-2 text-xs">{c.businessDate}</td>
                    <td className="py-2 text-xs">{c.storeId}</td>
                    <td className="py-2 font-mono text-xs">#{c.transactionSeq}</td>
                    <td className="py-2 text-right font-mono">{formatUsd(c.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
