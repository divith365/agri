import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ClipboardCheck, Clock, FileWarning, Layers, RotateCcw } from 'lucide-react';
import type { BookletSummaryDTO } from '@agri/shared';
import { api } from '../../lib/api';

type FilterTab = 'all' | 'assigned' | 'in_progress' | 'revaluation' | 'rescan_requested' | 'completed';

export function ValuatorQueuePage() {
  const [booklets, setBooklets] = useState<BookletSummaryDTO[]>([]);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [error, setError] = useState('');

  useEffect(() => {
    api.valuation
      .listBooklets()
      .then((res) => setBooklets(res.booklets))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load assigned booklets'));
  }, []);

  const counts = useMemo(() => {
    const c = {
      total: booklets.length,
      assigned: 0,
      inProgress: 0,
      revaluation: 0,
      rescanRequested: 0,
      completed: 0
    };
    for (const b of booklets) {
      if (b.state === 'assigned') c.assigned++;
      else if (b.state === 'in_progress') c.inProgress++;
      else if (b.state === 'revaluation') c.revaluation++;
      else if (b.state === 'rescan_requested') c.rescanRequested++;
      else c.completed++;
    }
    return c;
  }, [booklets]);

  const filtered = useMemo(() => {
    if (filter === 'all') return booklets;
    if (filter === 'completed') {
      return booklets.filter((b) =>
        ['submitted', 'under_review', 'approved', 'published'].includes(b.state)
      );
    }
    return booklets.filter((b) => b.state === filter);
  }, [booklets, filter]);

  const cards: Array<{ key: FilterTab; label: string; count: number; icon: React.ReactNode; tone: string }> = [
    { key: 'all', label: 'Total Assigned', count: counts.total, icon: <Layers className="h-4 w-4 text-slate-600" />, tone: 'border-slate-200' },
    { key: 'assigned', label: 'Pending Start', count: counts.assigned, icon: <Clock className="h-4 w-4 text-blue-600" />, tone: 'border-blue-200' },
    { key: 'in_progress', label: 'In Progress', count: counts.inProgress, icon: <ClipboardCheck className="h-4 w-4 text-emerald-700" />, tone: 'border-emerald-200' },
    { key: 'revaluation', label: 'Revaluation', count: counts.revaluation, icon: <RotateCcw className="h-4 w-4 text-amber-600" />, tone: 'border-amber-200' },
    { key: 'rescan_requested', label: 'Rescan Requested', count: counts.rescanRequested, icon: <FileWarning className="h-4 w-4 text-rose-600" />, tone: 'border-rose-200' },
    { key: 'completed', label: 'Submitted / Done', count: counts.completed, icon: <CheckCircle2 className="h-4 w-4 text-emerald-600" />, tone: 'border-emerald-200' }
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Valuator Dashboard</h1>
        <p className="mt-1 text-sm text-slate-600">
          Track pending, in-progress, returned, and rescan-requested booklets, or resume a saved draft.
        </p>
      </div>

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {/* Summary Dashboard Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {cards.map((card) => (
          <button
            key={card.key}
            type="button"
            onClick={() => setFilter(card.key)}
            className={`rounded-xl border bg-white p-3.5 text-left shadow-xs transition ${
              filter === card.key
                ? 'border-emerald-600 ring-2 ring-emerald-500/20'
                : `${card.tone} hover:border-slate-300`
            }`}
          >
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
              <span>{card.label}</span>
              {card.icon}
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-900">{card.count}</div>
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.length === 0 ? (
          <div className="col-span-full rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No booklets in this category.
          </div>
        ) : (
          filtered.map((b) => {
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
                          : b.state === 'rescan_requested'
                          ? 'bg-rose-100 text-rose-800'
                          : b.state === 'in_progress'
                          ? 'bg-emerald-100 text-emerald-800'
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
                      {b.state === 'assigned' ? 'Start Valuation' : 'Resume Draft'}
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
