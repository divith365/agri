import { Link } from 'react-router-dom';
import { ROLE_HOME_PATH, ROLE_LABELS } from '@agri/shared';
import { ClipboardCheck, FileCheck2, ScanLine, ShieldAlert, Users } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';

export function ModeratorOverviewPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Moderator Portal</h1>
        <p className="mt-1 text-sm text-slate-600">
          Phase 1 active: User management, PIN resets, account unlocks, and Excel roster imports.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Link
          to="/moderator/users"
          className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-emerald-400"
        >
          <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-700">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-semibold text-slate-900">Users & Excel Import</h2>
            <p className="mt-1 text-xs text-slate-600">
              Manage moderators, scan teams, valuators, and reviewers; unlock accounts and reset PINs.
            </p>
          </div>
        </Link>
      </div>
    </div>
  );
}

export function ScanWorkspacePage() {
  const { user } = useAuth();
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-700">
          <ScanLine className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Scan Team Workspace</h1>
          <p className="text-sm text-slate-600">
            Signed in as {user?.name} ({ROLE_LABELS.scan_team}). Booklet upload, cover confirmation,
            rescan queue, and publishing workflows arrive in Phases 3, 5, and 6.
          </p>
        </div>
      </div>
    </div>
  );
}

export function ValuatorWorkspacePage() {
  const { user } = useAuth();
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-700">
          <ClipboardCheck className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Valuator Workspace</h1>
          <p className="text-sm text-slate-600">
            Signed in as {user?.name} ({ROLE_LABELS.valuator}). Assigned booklets and the online
            valuation screen arrive in Phase 4.
          </p>
        </div>
      </div>
    </div>
  );
}

export function ReviewerWorkspacePage() {
  const { user } = useAuth();
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-xs">
      <div className="flex items-center gap-3">
        <div className="rounded-lg bg-emerald-50 p-2.5 text-emerald-700">
          <FileCheck2 className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-slate-900">Reviewer Workspace</h1>
          <p className="text-sm text-slate-600">
            Signed in as {user?.name} ({ROLE_LABELS.reviewer}). Review queues, mark overrides, and
            approvals arrive in Phase 5.
          </p>
        </div>
      </div>
    </div>
  );
}

export function AccessDeniedPage() {
  const { user } = useAuth();
  const home = user ? ROLE_HOME_PATH[user.role] : '/login';
  return (
    <div className="mx-auto max-w-md rounded-xl border border-red-200 bg-white p-6 text-center shadow-xs">
      <ShieldAlert className="mx-auto h-10 w-10 text-red-600" />
      <h1 className="mt-3 text-lg font-bold text-slate-900">Access Restricted</h1>
      <p className="mt-1 text-sm text-slate-600">
        Your role does not have permission to open this screen.
      </p>
      <Link
        to={home}
        className="mt-4 inline-block rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
      >
        Return to My Workspace
      </Link>
    </div>
  );
}
