import { useEffect, useState } from 'react';
import { Download, Search, Upload } from 'lucide-react';
import type { StudentDTO, StudentImportPreviewResult, StudentImportRowInput } from '@agri/shared';
import { api } from '../../lib/api';
import { downloadStudentTemplate, parseStudentImportFile } from '../../lib/excel';

export function StudentsPage() {
  const [students, setStudents] = useState<StudentDTO[]>([]);
  const [search, setSearch] = useState('');
  const [preview, setPreview] = useState<StudentImportPreviewResult | null>(null);
  const [pendingRows, setPendingRows] = useState<StudentImportRowInput[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function load(q?: string) {
    try {
      const res = await api.admin.listStudents(q);
      setStudents(res.students);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load students');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setMessage('');
    try {
      const rows = await parseStudentImportFile(file);
      const res = await api.admin.previewStudentImport(rows);
      setPendingRows(rows);
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse student Excel file');
    }
  }

  async function handleCommit() {
    if (!preview?.valid) return;
    setError('');
    try {
      const res = await api.admin.commitStudentImport(pendingRows);
      setMessage(`Imported ${res.importedCount} student(s) successfully.`);
      setPreview(null);
      setPendingRows([]);
      await load(search);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Student Master List</h1>
          <p className="mt-1 text-sm text-slate-600">
            Pre-import student register numbers via Excel so Scan Team uploads are validated automatically.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void downloadStudentTemplate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            Download Template
          </button>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800">
            <Upload className="h-4 w-4" />
            Import Excel
            <input type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => void handleFile(e)} />
          </label>
        </div>
      </div>

      {message && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {preview && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Import Preview ({preview.validCount}/{preview.totalRows} valid)
            </h2>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!preview.valid}
                onClick={() => void handleCommit()}
                className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                Commit Import
              </button>
            </div>
          </div>
          <div className="mt-3 max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2">Row</th>
                  <th className="px-3 py-2">Register No</th>
                  <th className="px-3 py-2">Name</th>
                  <th className="px-3 py-2">Programme</th>
                  <th className="px-3 py-2">Semester</th>
                  <th className="px-3 py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {preview.rows.map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="px-3 py-2">{r.rowNumber}</td>
                    <td className="px-3 py-2 font-mono">{r.registerNo}</td>
                    <td className="px-3 py-2">{r.name}</td>
                    <td className="px-3 py-2">{r.programme}</td>
                    <td className="px-3 py-2">{r.semester}</td>
                    <td className="px-3 py-2">
                      {r.errors.length === 0 ? (
                        <span className="text-emerald-700">Valid</span>
                      ) : (
                        <span className="text-red-600">{r.errors.join('; ')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              void load(e.target.value);
            }}
            placeholder="Search by register number or student name..."
            className="w-full text-sm outline-none"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2.5">Register No</th>
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Programme</th>
                <th className="px-4 py-2.5">Semester</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {students.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-500">
                    No students found. Import an Excel roster to begin.
                  </td>
                </tr>
              ) : (
                students.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-2.5 font-mono font-medium text-slate-900">{s.registerNo}</td>
                    <td className="px-4 py-2.5 text-slate-800">{s.name}</td>
                    <td className="px-4 py-2.5 text-slate-600">{s.programme}</td>
                    <td className="px-4 py-2.5 text-slate-600">{s.semester}</td>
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
