import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileCheck2 } from 'lucide-react';
import type { BookletSummaryDTO } from '@agri/shared';
import { api } from '../../lib/api';

export function ReviewerQueuePage() {
  const [booklets, setBooklets] = useState<BookletSummaryDTO[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.review
      .listQueue()
      .then((res) => setBooklets(res.booklets))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load review queue'));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Reviewer Queue</h1>
        <p className="mt-1 text-sm text-slate-600">
          Review submitted booklets, override marks if needed, approve, or return for revaluation.
        </p>
      </div>

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Dummy Code</th>
              <th className="px-4 py-2.5">Subject</th>
              <th className="px-4 py-2.5">Valuator</th>
              <th className="px-4 py-2.5">Marks</th>
              <th className="px-4 py-2.5">State</th>
              <th className="px-4 py-2.5">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {booklets.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  No booklets in your review queue.
                </td>
              </tr>
            ) : (
              booklets.map((b) => (
                <tr key={b.id}>
                  <td className="px-4 py-2.5 font-mono font-bold text-emerald-800">{b.dummyCode}</td>
                  <td className="px-4 py-2.5">
                    {b.subjectCode} — {b.subjectName}
                  </td>
                  <td className="px-4 py-2.5">{b.valuatorName ?? '—'}</td>
                  <td className="px-4 py-2.5 font-semibold">
                    {b.totalHalfMarks !== null ? b.totalHalfMarks / 2 : '—'} /{' '}
                    {b.maxHalfMarks ? b.maxHalfMarks / 2 : '—'}
                  </td>
                  <td className="px-4 py-2.5 capitalize">{b.state.replace('_', ' ')}</td>
                  <td className="px-4 py-2.5">
                    <Link
                      to={`/reviewer/booklets/${b.id}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white hover:bg-emerald-800"
                    >
                      <FileCheck2 className="h-3.5 w-3.5" />
                      {b.state === 'approved' ? 'View' : 'Review'}
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
