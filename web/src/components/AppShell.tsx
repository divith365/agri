import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ROLE_HOME_PATH, ROLE_LABELS, type Role } from '@agri/shared';
import {
  BookOpen,
  ChevronDown,
  ClipboardCheck,
  FileCheck2,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  ScanLine,
  ShieldCheck,
  Users,
  X
} from 'lucide-react';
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
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  if (!user) return <>{children}</>;

  const navItems = user.mustChangePin ? [] : ROLE_NAV_ITEMS[user.role];

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950">
      <header className="sticky top-0 z-20 border-b border-slate-300 bg-white shadow-xs">
        <div className="mx-auto flex max-w-screen-2xl items-center justify-between gap-3 px-3 py-2.5 sm:px-5">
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
              <nav className="hidden items-center gap-1 md:flex">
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

          <div className="flex items-center gap-2.5">
            {!user.mustChangePin && <NotificationBell />}

            {/* User Account Menu (Desktop) */}
            <div className="relative hidden md:block">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-left hover:bg-slate-50"
              >
                <div>
                  <div className="text-xs font-semibold text-slate-900 leading-tight">{user.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {ROLE_LABELS[user.role]} • {user.mobile}
                  </div>
                </div>
                <ChevronDown className="h-4 w-4 text-slate-400" />
              </button>

              {userMenuOpen && (
                <div
                  onMouseLeave={() => setUserMenuOpen(false)}
                  className="absolute right-0 z-40 mt-1.5 w-48 rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
                >
                  {!user.mustChangePin && (
                    <Link
                      to="/change-pin"
                      onClick={() => setUserMenuOpen(false)}
                      className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Change PIN
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      void logout();
                    }}
                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Logout
                  </button>
                </div>
              )}
            </div>

            {/* Mobile Menu Toggle */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex items-center justify-center rounded-md border border-slate-200 p-1.5 text-slate-700 md:hidden"
              aria-label="Toggle Menu"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Menu Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 space-y-1 md:hidden">
            <div className="mb-2 border-b border-slate-100 pb-2">
              <div className="text-sm font-semibold text-slate-900">{user.name}</div>
              <div className="text-xs text-slate-500">
                {ROLE_LABELS[user.role]} • {user.mobile}
              </div>
            </div>
            {navItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium ${
                    active ? 'bg-emerald-50 text-emerald-800' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </Link>
              );
            })}
            {!user.mustChangePin && (
              <Link
                to="/change-pin"
                onClick={() => setMobileMenuOpen(false)}
                className="flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <KeyRound className="h-4 w-4" />
                Change PIN
              </Link>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                void logout();
              }}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium text-red-600 hover:bg-red-50"
            >
              <LogOut className="h-4 w-4" />
              Logout
            </button>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-screen-2xl px-3 py-4 sm:px-5 sm:py-6">{children}</main>
    </div>
  );
}
