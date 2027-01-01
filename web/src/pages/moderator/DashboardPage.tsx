import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, CheckCircle2, Clock, FileWarning, Layers } from 'lucide-react';
import type { DashboardStatsDTO } from '@agri/shared';
import { api } from '../../lib/api';

export function DashboardPage() {
  const [stats, setStats] = useState<DashboardStatsDTO | null>(null);
  const [paperFilter, setPaperFilter] = useState<'all' | 'approved' | 'rescan'>('all');
  const [error, setError] = useState('');

  useEffect(() => {
    api.admin
      .getDashboard()
      .then(setStats)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard'));
  }, []);

  if (error) {
    return <div className="rounded-lg bg-red-50 p-4 text-sm text-red-700">{error}</div>;
  }
  if (!stats) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading analytics...</div>;
  }

  const filteredPapers = stats.papers.filter((p) => {
    if (paperFilter === 'approved') return p.approvedCount + p.publishedCount > 0;
    if (paperFilter === 'rescan') return p.rescanCount > 0;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Moderator Analytics Dashboard</h1>
          <p className="mt-1 text-sm text-slate-600">
            Live valuation progress, booklet states, and rescan alerts across all papers.
          </p>
        </div>
        <Link
          to="/moderator/papers"
          className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          Manage Papers & Assign
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          to="/moderator/papers"
          className="block rounded-xl border border-slate-200 bg-white p-4 shadow-xs transition hover:border-emerald-400 hover:bg-emerald-50/20"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Papers</span>
            <BookOpen className="h-4 w-4 text-emerald-700" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{stats.totalPapers}</div>
          <div className="mt-1 text-[11px] font-medium text-emerald-700">Open Papers →</div>
        </Link>
        <button
          type="button"
          onClick={() => setPaperFilter('all')}
          className={`rounded-xl border bg-white p-4 text-left shadow-xs transition hover:border-blue-400 ${
            paperFilter === 'all' ? 'border-blue-500 ring-2 ring-blue-500/20' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Booklets</span>
            <Layers className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{stats.totalBooklets}</div>
          <div className="mt-1 text-[11px] text-slate-500">Show all papers</div>
        </button>
        <button
          type="button"
          onClick={() => setPaperFilter((f) => (f === 'approved' ? 'all' : 'approved'))}
          className={`rounded-xl border bg-white p-4 text-left shadow-xs transition hover:border-emerald-400 ${
            paperFilter === 'approved' ? 'border-emerald-600 ring-2 ring-emerald-500/20' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Approved / Published</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {(stats.bookletsByState['approved'] ?? 0) + (stats.bookletsByState['published'] ?? 0)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">Filter approved papers</div>
        </button>
        <button
          type="button"
          onClick={() => setPaperFilter((f) => (f === 'rescan' ? 'all' : 'rescan'))}
          className={`rounded-xl border bg-white p-4 text-left shadow-xs transition hover:border-amber-400 ${
            paperFilter === 'rescan' ? 'border-amber-600 ring-2 ring-amber-500/20' : 'border-slate-200'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Open Rescan Requests</span>
            <FileWarning className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">{stats.openRescans}</div>
          <div className="mt-1 text-[11px] text-slate-500">Filter rescan papers</div>
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900">
            Paper Progress {paperFilter !== 'all' && `(${paperFilter})`}
          </h2>
          {paperFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setPaperFilter('all')}
              className="text-xs font-medium text-emerald-700 hover:underline"
            >
              Show All
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Subject</th>
                <th className="px-4 py-2.5">Programme / Sem</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Uploaded / Expected</th>
                <th className="px-4 py-2.5">In Progress</th>
                <th className="px-4 py-2.5">Review Queue</th>
                <th className="px-4 py-2.5">Approved</th>
                <th className="px-4 py-2.5">Rescans</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPapers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                    No papers match this filter.
                  </td>
                </tr>
              ) : (
                filteredPapers.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      <Link to="/moderator/papers" className="text-emerald-800 hover:underline">
                        {p.subjectCode} — {p.subjectName}
                      </Link>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      {p.year} | {p.programme} | {p.semester}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium capitalize text-slate-700">
                        {p.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      {p.totalUploaded} / {p.expectedBookletCount}
                    </td>
                    <td className="px-4 py-2.5">{p.inProgressCount}</td>
                    <td className="px-4 py-2.5">{p.submittedCount}</td>
                    <td className="px-4 py-2.5 font-medium text-emerald-700">
                      {p.approvedCount + p.publishedCount}
                    </td>
                    <td className="px-4 py-2.5 text-amber-700">{p.rescanCount}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-3">
          <Clock className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">Valuator Workload</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Valuator</th>
                <th className="px-4 py-2.5">Mobile</th>
                <th className="px-4 py-2.5">Assigned</th>
                <th className="px-4 py-2.5">In Progress</th>
                <th className="px-4 py-2.5">Revaluation</th>
                <th className="px-4 py-2.5">Submitted / Review</th>
                <th className="px-4 py-2.5">Approved</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.valuatorProgress.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No active valuators found.
                  </td>
                </tr>
              ) : (
                stats.valuatorProgress.map((v) => (
                  <tr key={v.userId}>
                    <td className="px-4 py-2.5 font-medium text-slate-900">{v.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{v.mobile}</td>
                    <td className="px-4 py-2.5">{v.assigned}</td>
                    <td className="px-4 py-2.5">{v.inProgress}</td>
                    <td className="px-4 py-2.5 text-amber-700">{v.revaluation}</td>
                    <td className="px-4 py-2.5">{v.submitted}</td>
                    <td className="px-4 py-2.5 font-medium text-emerald-700">{v.approved}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
