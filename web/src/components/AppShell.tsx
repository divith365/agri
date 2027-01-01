import { Link, useLocation } from 'react-router-dom';
import { ROLE_HOME_PATH, ROLE_LABELS, type Role } from '@agri/shared';
import {
  BookOpen,
  ClipboardCheck,
  FileCheck2,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  ScanLine,
  ShieldCheck,
  Users
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../auth/AuthContext';
import { NotificationBell } from './NotificationBell';

interface NavItem {
  label: string;
  to: string;
  icon: ReactNode;
}

const ROLE_NAV_ITEMS: Record<Role, NavItem[]> = {
  moderator: [
    { label: 'Dashboard', to: '/moderator', icon: <LayoutDashboard className="h-4 w-4" /> },
    { label: 'Papers', to: '/moderator/papers', icon: <BookOpen className="h-4 w-4" /> },
    { label: 'Students', to: '/moderator/students', icon: <GraduationCap className="h-4 w-4" /> },
    { label: 'Scan Mapping', to: '/moderator/scan-assignments', icon: <MapPin className="h-4 w-4" /> },
    { label: 'Users', to: '/moderator/users', icon: <Users className="h-4 w-4" /> }
  ],
  scan_team: [
    { label: 'Scanning Queue', to: '/scan', icon: <ScanLine className="h-4 w-4" /> }
  ],
  valuator: [
    { label: 'My Booklets', to: '/valuator', icon: <ClipboardCheck className="h-4 w-4" /> }
  ],
  reviewer: [
    { label: 'Review Queue', to: '/reviewer', icon: <FileCheck2 className="h-4 w-4" /> }
  ]
};

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const location = useLocation();

  if (!user) return <>{children}</>;

  const navItems = user.mustChangePin ? [] : ROLE_NAV_ITEMS[user.role];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              to={user.mustChangePin ? '/change-pin' : ROLE_HOME_PATH[user.role]}
              className="flex items-center gap-2.5"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-700 text-white">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-slate-900 leading-tight">
                  UAS Dharwad Valuation
                </div>
                <div className="text-xs text-slate-500">Online Answer Sheet System</div>
              </div>
            </Link>

            {navItems.length > 0 && (
              <nav className="hidden items-center gap-1 sm:flex">
                {navItems.map((item) => {
                  const active = location.pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                        active
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {item.icon}
                      {item.label}
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-3">
            {!user.mustChangePin && <NotificationBell />}
            <div className="hidden text-right sm:block">
              <div className="text-sm font-medium text-slate-900">{user.name}</div>
              <div className="flex items-center justify-end gap-1.5 text-xs text-slate-500">
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                  {ROLE_LABELS[user.role]}
                </span>
                <span>{user.mobile}</span>
              </div>
            </div>

            {!user.mustChangePin && (
              <Link
                to="/change-pin"
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                title="Change PIN"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span className="hidden md:inline">Change PIN</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => void logout()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
