'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

interface ProcessedFileRow {
  id: number;
  filename: string;
  fileType: string;
  formatVersion: string | null;
  storeId: string | null;
  status: string;
  processedAt: string;
  recordsAccepted: number;
  recordsDuplicate: number;
  recordsFlagged: number;
  errors: number;
  quarantineReason: string | null;
}

export default function ImportsPage() {
  const [files, setFiles] = useState<ProcessedFileRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<ProcessedFileRow[]>('/imports')
      .then(setFiles)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Import Audit & Quarantine Log</h1>
        <p className="text-sm text-slate-500">
          Every outbox file processed, duplicate skipped, or quarantined for review
        </p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded text-sm">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading import history...</div>
        ) : files.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">No files imported yet.</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-slate-50 text-left text-slate-600">
                <th className="p-3">Filename</th>
                <th className="p-3">Type</th>
                <th className="p-3">Store</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Accepted</th>
                <th className="p-3 text-right">Dup Skipped</th>
                <th className="p-3 text-right">Flagged</th>
                <th className="p-3">Notes</th>
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.id} className="border-b border-slate-100">
                  <td className="p-3 font-mono text-xs">{f.filename}</td>
                  <td className="p-3 text-xs">
                    {f.fileType} {f.formatVersion ? `(${f.formatVersion})` : ''}
                  </td>
                  <td className="p-3 text-xs">{f.storeId ?? '—'}</td>
                  <td className="p-3">
                    <span
                      className={`px-2 py-0.5 rounded text-xs font-semibold ${
                        f.status === 'IMPORTED'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-red-100 text-red-800'
                      }`}
                    >
                      {f.status}
                    </span>
                  </td>
                  <td className="p-3 text-right font-mono">{f.recordsAccepted}</td>
                  <td className="p-3 text-right font-mono">{f.recordsDuplicate}</td>
                  <td className="p-3 text-right font-mono">{f.recordsFlagged}</td>
                  <td className="p-3 text-xs text-red-700">{f.quarantineReason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
