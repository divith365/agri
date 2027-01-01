import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardCheck, Clock } from 'lucide-react';
import type { BookletSummaryDTO } from '@agri/shared';
import { api } from '../../lib/api';

export function ValuatorQueuePage() {
  const [booklets, setBooklets] = useState<BookletSummaryDTO[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api.valuation
      .listBooklets()
      .then((res) => setBooklets(res.booklets))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load assigned booklets'));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">My Assigned Booklets</h1>
        <p className="mt-1 text-sm text-slate-600">
          Open an assigned or returned booklet to begin or continue online valuation.
        </p>
      </div>

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {booklets.length === 0 ? (
          <div className="col-span-full rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No booklets assigned to you yet.
          </div>
        ) : (
          booklets.map((b) => {
            const canOpen = ['assigned', 'in_progress', 'revaluation'].includes(b.state);
            return (
              <div
                key={b.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-sm font-bold text-emerald-800">{b.dummyCode}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                        b.state === 'revaluation'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {b.state.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="mt-2 text-sm font-semibold text-slate-900">
                    {b.subjectCode} — {b.subjectName}
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-xs text-slate-500">
                    <span>{b.pageCount} pages</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {b.activeSeconds}s / {b.minSeconds ?? 180}s
                    </span>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-700">
                    Marks: {b.totalHalfMarks !== null ? b.totalHalfMarks / 2 : 0} /{' '}
                    {b.maxHalfMarks ? b.maxHalfMarks / 2 : '—'}
                  </span>
                  {canOpen ? (
                    <Link
                      to={`/valuator/booklets/${b.id}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <ClipboardCheck className="h-3.5 w-3.5" />
                      {b.state === 'assigned' ? 'Start Valuation' : 'Open'}
                    </Link>
                  ) : (
                    <span className="text-xs text-slate-400 capitalize">{b.state.replace('_', ' ')}</span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
