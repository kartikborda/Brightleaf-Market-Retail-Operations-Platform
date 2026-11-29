'use client';

import { useState } from 'react';
import { apiFetch } from '@/lib/api';

interface AskResponse {
  question: string;
  supported: boolean;
  selectedTool: string | null;
  validatedParams: Record<string, unknown> | null;
  answer: string;
  columns: string[];
  rows: Array<Record<string, string | number>>;
}

const EXAMPLES = [
  'How did bakery sales do from 2026-10-01 to 2026-10-14?',
  'Which staff member had the most voids from 2026-10-01 to 2026-10-14?',
  'What is the tender breakdown for BL01 from 2026-10-01 to 2026-10-14?',
  'What is the reconciliation status for BL01 on 2026-10-01?',
];

export default function AskPage() {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState<AskResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submitQuestion(qText: string) {
    if (!qText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AskResponse>('/ask', {
        method: 'POST',
        body: JSON.stringify({ question: qText }),
      });
      setResult(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Ask Your Stores (Module 5B)</h1>
        <p className="text-sm text-slate-500">
          Plain-English queries backed by a fixed allowlist of validated backend functions (no raw SQL)
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion(question);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask a question about sales, departments, tenders, voids, or reconciliation..."
          className="flex-1 border border-slate-300 rounded-md px-3 py-2 text-sm bg-white"
        />
        <button
          type="submit"
          disabled={loading}
          className="bg-emerald-600 text-white px-5 py-2 rounded-md text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
        >
          {loading ? 'Querying...' : 'Ask'}
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {EXAMPLES.map((ex) => (
          <button
            key={ex}
            onClick={() => {
              setQuestion(ex);
              submitQuestion(ex);
            }}
            className="text-xs bg-white border border-slate-200 rounded-full px-3 py-1 hover:bg-slate-100 text-slate-700"
          >
            {ex}
          </button>
        ))}
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded text-sm">
          {error}
        </div>
      )}

      {result && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="text-sm text-slate-900 font-medium">{result.answer}</div>

          {result.selectedTool && (
            <div className="bg-slate-50 border border-slate-200 rounded p-3 text-xs font-mono text-slate-700">
              Tool: <strong>{result.selectedTool}</strong> · Params:{' '}
              {JSON.stringify(result.validatedParams)}
            </div>
          )}

          {result.rows.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-slate-50 text-left text-slate-600">
                    {result.columns.map((c) => (
                      <th key={c} className="p-2.5">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((row, idx) => (
                    <tr key={idx} className="border-b border-slate-100">
                      {result.columns.map((c) => (
                        <td key={c} className="p-2.5 font-mono text-xs">
                          {String(row[c] ?? '—')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
