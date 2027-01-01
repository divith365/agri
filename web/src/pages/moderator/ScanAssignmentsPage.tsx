import { useEffect, useState } from 'react';
import type { ScanAssignmentDTO, UserDTO } from '@agri/shared';
import { api } from '../../lib/api';

export function ScanAssignmentsPage() {
  const [assignments, setAssignments] = useState<ScanAssignmentDTO[]>([]);
  const [scanUsers, setScanUsers] = useState<UserDTO[]>([]);
  const [year, setYear] = useState('2026-27');
  const [programme, setProgramme] = useState('BSc Agriculture');
  const [semester, setSemester] = useState('Sem 1');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load() {
    try {
      const [aRes, uRes] = await Promise.all([
        api.admin.listScanAssignments(),
        api.admin.listUsers({ role: 'scan_team', active: '1' })
      ]);
      setAssignments(aRes.assignments);
      setScanUsers(uRes.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load scan assignments');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function toggleUser(id: string) {
    setSelectedUserIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await api.admin.saveScanAssignments({
        year: year.trim(),
        programme: programme.trim(),
        semester: semester.trim(),
        userIds: selectedUserIds
      });
      setMessage(`Saved scan team assignment for ${year} | ${programme} | ${semester}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save assignment');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Scan Team Semester Mapping</h1>
        <p className="mt-1 text-sm text-slate-600">
          Assign Scan Team members to a specific (Year, Programme, Semester). They only see matching papers.
        </p>
      </div>

      {message && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      <form onSubmit={(e) => void handleSave(e)} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-slate-700">Academic Year</label>
            <input
              type="text"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Programme</label>
            <input
              type="text"
              value={programme}
              onChange={(e) => setProgramme(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Semester</label>
            <input
              type="text"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700 mb-2">Select Scan Team Members</label>
          <div className="grid gap-2 sm:grid-cols-3">
            {scanUsers.map((u) => (
              <label
                key={u.id}
                className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50"
              >
                <input
                  type="checkbox"
                  checked={selectedUserIds.includes(u.id)}
                  onChange={() => toggleUser(u.id)}
                />
                <span className="font-medium text-slate-900">{u.name}</span>
                <span className="text-slate-500">({u.mobile})</span>
              </label>
            ))}
          </div>
        </div>

        <button
          type="submit"
          className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          Save Mapping
        </button>
      </form>

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
          Active Scan Assignments
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2.5">Year</th>
              <th className="px-4 py-2.5">Programme</th>
              <th className="px-4 py-2.5">Semester</th>
              <th className="px-4 py-2.5">Scan Team Member</th>
              <th className="px-4 py-2.5">Mobile</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {assignments.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                  No scan assignments configured yet.
                </td>
              </tr>
            ) : (
              assignments.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5">{a.year}</td>
                  <td className="px-4 py-2.5">{a.programme}</td>
                  <td className="px-4 py-2.5">{a.semester}</td>
                  <td className="px-4 py-2.5 font-medium text-slate-900">{a.userName}</td>
                  <td className="px-4 py-2.5 text-slate-600">{a.userMobile}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
