import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  isValidMobile,
  ROLE_LABELS,
  ROLES,
  type CreatedUserCredential,
  type Role,
  type UserDTO,
  type UserImportPreviewResult,
  type UserImportRowInput
} from '@agri/shared';
import {
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  KeyRound,
  LockOpen,
  Plus,
  Search,
  Upload,
  UserCheck,
  UserX,
  X
} from 'lucide-react';
import { useAuth } from '../../auth/AuthContext';
import { api, ApiError } from '../../lib/api';
import {
  downloadGeneratedPinsExcel,
  downloadUserTemplate,
  parseUserImportFile
} from '../../lib/excel';

type ImportableRole = Exclude<Role, 'moderator'>;

export function UsersPage() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Create user modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newMobile, setNewMobile] = useState('');
  const [newRole, setNewRole] = useState<Role>('valuator');
  const [creating, setCreating] = useState(false);

  // One-time revealed PIN banner (from single create or PIN reset)
  const [revealedPin, setRevealedPin] = useState<{
    title: string;
    name: string;
    mobile: string;
    pin: string;
  } | null>(null);
  const [copiedPin, setCopiedPin] = useState(false);

  // Excel import state
  const [importRole, setImportRole] = useState<ImportableRole>('valuator');
  const [importRows, setImportRows] = useState<UserImportRowInput[]>([]);
  const [importPreview, setImportPreview] = useState<UserImportPreviewResult | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importedCredentials, setImportedCredentials] = useState<{
    role: ImportableRole;
    created: CreatedUserCredential[];
  } | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: { role?: string; active?: string; locked?: string; q?: string } = {};
      if (roleFilter !== 'all') params.role = roleFilter;
      if (statusFilter === 'active') params.active = '1';
      if (statusFilter === 'inactive') params.active = '0';
      if (statusFilter === 'locked') params.locked = '1';
      if (searchQuery.trim()) params.q = searchQuery.trim();
      const res = await api.admin.listUsers(params);
      setUsers(res.users);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load users.');
    } finally {
      setLoading(false);
    }
  }, [roleFilter, statusFilter, searchQuery]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (newName.trim().length < 2) {
      setError('Name must be at least 2 characters.');
      return;
    }
    if (!isValidMobile(newMobile)) {
      setError('Mobile number must be 10 digits.');
      return;
    }

    setCreating(true);
    try {
      const res = await api.admin.createUser({
        name: newName.trim(),
        mobile: newMobile,
        role: newRole
      });
      setRevealedPin({
        title: 'User Created — Initial PIN (shown once)',
        name: res.user.name,
        mobile: res.user.mobile,
        pin: res.initialPin
      });
      setCopiedPin(false);
      setNewName('');
      setNewMobile('');
      setShowAddModal(false);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create user.');
    } finally {
      setCreating(false);
    }
  }

  async function handleUnlock(target: UserDTO) {
    setError(null);
    try {
      await api.admin.unlockUser(target.id);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to unlock user.');
    }
  }

  async function handleResetPin(target: UserDTO) {
    if (!window.confirm(`Reset PIN for ${target.name} (${target.mobile})? All active sessions for this user will be signed out.`)) {
      return;
    }
    setError(null);
    try {
      const res = await api.admin.resetPin(target.id);
      setRevealedPin({
        title: 'PIN Reset — New Initial PIN (shown once, all sessions ended)',
        name: res.user.name,
        mobile: res.user.mobile,
        pin: res.initialPin
      });
      setCopiedPin(false);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to reset PIN.');
    }
  }

  async function handleToggleActive(target: UserDTO) {
    setError(null);
    try {
      await api.admin.updateUser(target.id, { active: !target.active });
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to update user.');
    }
  }

  async function handleExcelSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setImportedCredentials(null);
    setImportFileName(file.name);
    try {
      const parsed = await parseUserImportFile(file);
      if (parsed.length === 0) {
        setImportRows([]);
        setImportPreview(null);
        setError('The uploaded Excel file has no data rows.');
        return;
      }
      setImportRows(parsed);
      const preview = await api.admin.previewUserImport(importRole, parsed);
      setImportPreview(preview);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to read or preview Excel file.');
      setImportRows([]);
      setImportPreview(null);
    } finally {
      e.target.value = '';
    }
  }

  async function handleRoleChangeForImport(nextRole: ImportableRole) {
    setImportRole(nextRole);
    setImportedCredentials(null);
    if (importRows.length > 0) {
      try {
        const preview = await api.admin.previewUserImport(nextRole, importRows);
        setImportPreview(preview);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Failed to preview import.');
      }
    }
  }

  async function handleCommitImport() {
    if (!importPreview || !importPreview.valid) return;
    setImporting(true);
    setError(null);
    try {
      const res = await api.admin.commitUserImport(importRole, importRows);
      setImportedCredentials({ role: importRole, created: res.created });
      setImportRows([]);
      setImportPreview(null);
      setImportFileName(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Import commit failed.');
    } finally {
      setImporting(false);
    }
  }

  function copyPin(pin: string) {
    void navigator.clipboard?.writeText(pin);
    setCopiedPin(true);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Users & Access Control</h1>
          <p className="text-sm text-slate-600">
            Create users, import role rosters via Excel, unlock accounts, and reset PINs.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {revealedPin && (
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 sm:flex-row sm:items-center">
          <div>
            <div className="text-sm font-semibold text-emerald-900">{revealedPin.title}</div>
            <div className="mt-0.5 text-sm text-emerald-800">
              {revealedPin.name} ({revealedPin.mobile}) — Temporary PIN:{' '}
              <span className="rounded bg-white px-2 py-0.5 font-mono text-base font-bold tracking-widest text-emerald-900 border border-emerald-200">
                {revealedPin.pin}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => copyPin(revealedPin.pin)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <Copy className="h-3.5 w-3.5" />
              {copiedPin ? 'Copied' : 'Copy PIN'}
            </button>
            <button
              type="button"
              onClick={() => setRevealedPin(null)}
              className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Compact single-line action bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 shadow-xs">
        <button
          type="button"
          onClick={() => setShowAddModal(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
        >
          <Plus className="h-3.5 w-3.5" />
          Add User
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            Bulk Import:
          </span>
          <select
            aria-label="Import role"
            value={importRole}
            onChange={(e) => void handleRoleChangeForImport(e.target.value as ImportableRole)}
            className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
          >
            <option value="valuator">Valuators</option>
            <option value="reviewer">Reviewers</option>
            <option value="scan_team">Scan Team</option>
          </select>

          <button
            type="button"
            onClick={() => void downloadUserTemplate(importRole)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
            Template (.xlsx)
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800">
            <Upload className="h-3.5 w-3.5" />
            Upload Excel
            <input
              type="file"
              accept=".xlsx"
              className="hidden"
              onChange={(e) => void handleExcelSelected(e)}
            />
          </label>
        </div>
      </div>

      {/* Add Single User Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Plus className="h-4 w-4 text-emerald-700" />
                <h2 className="text-base font-semibold text-slate-900">Add Single User</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateUser(e)} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Dr. Kavitha Rao"
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">10-Digit Mobile</label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={newMobile}
                  onChange={(e) => setNewMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder="9845000000"
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Role</label>
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value as Role)}
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
                >
                  {creating ? 'Creating...' : 'Create User & Generate PIN'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {(importPreview || importedCredentials) && (
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">

          {importPreview && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3.5 py-2.5 text-sm">
                <div>
                  <span className="font-medium text-slate-800">{importFileName}</span>
                  <span className="mx-2 text-slate-400">·</span>
                  <span className="text-emerald-700 font-medium">
                    {importPreview.validCount} valid
                  </span>
                  {importPreview.errorCount > 0 && (
                    <>
                      <span className="mx-2 text-slate-400">·</span>
                      <span className="font-semibold text-red-700">
                        {importPreview.errorCount} with errors
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setImportPreview(null);
                      setImportRows([]);
                      setImportFileName(null);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={!importPreview.valid || importing}
                    onClick={() => void handleCommitImport()}
                    className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {importing
                      ? 'Importing...'
                      : `Import ${importPreview.validCount} ${ROLE_LABELS[importRole]}`}
                  </button>
                </div>
              </div>

              <div className="max-h-60 overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Row</th>
                      <th className="px-3 py-2 font-semibold">Name</th>
                      <th className="px-3 py-2 font-semibold">Mobile</th>
                      <th className="px-3 py-2 font-semibold">Validation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {importPreview.rows.map((row) => (
                      <tr
                        key={row.rowNumber}
                        className={row.errors.length > 0 ? 'bg-red-50/70' : 'bg-white'}
                      >
                        <td className="px-3 py-2 font-mono text-slate-500">{row.rowNumber}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {row.name || '—'}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          {row.mobile || '—'}
                        </td>
                        <td className="px-3 py-2">
                          {row.errors.length === 0 ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Valid
                            </span>
                          ) : (
                            <span className="font-medium text-red-700">
                              {row.errors.join('; ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {importedCredentials && (
            <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-emerald-900">
                  Imported {importedCredentials.created.length}{' '}
                  {ROLE_LABELS[importedCredentials.role]} accounts — Initial PINs (shown once)
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void downloadGeneratedPinsExcel(
                      importedCredentials.role,
                      importedCredentials.created
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Credentials (.xlsx)
                </button>
              </div>
              <div className="max-h-48 overflow-auto rounded border border-emerald-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="bg-emerald-50 text-emerald-900">
                    <tr>
                      <th className="px-3 py-2">Name</th>
                      <th className="px-3 py-2">Mobile</th>
                      <th className="px-3 py-2">Initial PIN</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {importedCredentials.created.map((item) => (
                      <tr key={item.user.id}>
                        <td className="px-3 py-1.5 font-medium">{item.user.name}</td>
                        <td className="px-3 py-1.5 font-mono">{item.user.mobile}</td>
                        <td className="px-3 py-1.5 font-mono font-bold text-emerald-800">
                          {item.initialPin}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Directory table */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-col justify-between gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by role"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="all">All Roles</option>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="locked">Locked</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name or mobile..."
              className="w-full rounded-lg border border-slate-300 py-1.5 pl-9 pr-3 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Name</th>
                <th className="px-4 py-3 font-semibold">Mobile</th>
                <th className="px-4 py-3 font-semibold">Role</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    Loading users...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    No matching users found.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  return (
                    <tr key={u.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {u.name}
                        {isSelf && (
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                            You
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-700">{u.mobile}</td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {ROLE_LABELS[u.role]}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {u.active ? (
                            <span className="inline-flex rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                              Active
                            </span>
                          ) : (
                            <span className="inline-flex rounded-full bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-600">
                              Inactive
                            </span>
                          )}
                          {u.locked && (
                            <span className="inline-flex rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                              Locked ({u.failedAttempts} fails)
                            </span>
                          )}
                          {u.mustChangePin && (
                            <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                              PIN change pending
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {u.locked && (
                            <button
                              type="button"
                              onClick={() => void handleUnlock(u)}
                              className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100"
                            >
                              <LockOpen className="h-3.5 w-3.5" />
                              Unlock
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleResetPin(u)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Reset PIN
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(u)}
                              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium ${
                                u.active
                                  ? 'border-slate-200 bg-white text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                              }`}
                            >
                              {u.active ? (
                                <>
                                  <UserX className="h-3.5 w-3.5" />
                                  Deactivate
                                </>
                              ) : (
                                <>
                                  <UserCheck className="h-3.5 w-3.5" />
                                  Activate
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
