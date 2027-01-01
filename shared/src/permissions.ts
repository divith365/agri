import type { BookletState, PaperStatus, Role } from './types';

export const ROLE_HOME_PATH: Record<Role, string> = {
  moderator: '/moderator',
  scan_team: '/scan',
  valuator: '/valuator',
  reviewer: '/reviewer'
};

export const ROLE_ALLOWED_ROUTE_PREFIXES: Record<Role, readonly string[]> = {
  moderator: ['/moderator', '/change-pin'],
  scan_team: ['/scan', '/change-pin'],
  valuator: ['/valuator', '/change-pin'],
  reviewer: ['/reviewer', '/change-pin']
};

export function canAccessRoute(role: Role, pathname: string): boolean {
  const prefixes = ROLE_ALLOWED_ROUTE_PREFIXES[role];
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export type PermissionAction =
  | 'users:manage'
  | 'users:import'
  | 'users:unlock'
  | 'users:reset_pin'
  | 'papers:manage'
  | 'papers:release'
  | 'assignments:manage'
  | 'booklets:upload'
  | 'booklets:mark_ready'
  | 'booklets:rescan_fulfill'
  | 'booklets:publish'
  | 'booklets:value'
  | 'booklets:request_rescan'
  | 'booklets:submit'
  | 'booklets:review'
  | 'booklets:approve'
  | 'booklets:return'
  | 'dashboard:view'
  | 'exports:download';

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<PermissionAction>> = {
  moderator: new Set<PermissionAction>([
    'users:manage',
    'users:import',
    'users:unlock',
    'users:reset_pin',
    'papers:manage',
    'papers:release',
    'assignments:manage',
    'dashboard:view',
    'exports:download'
  ]),
  scan_team: new Set<PermissionAction>([
    'booklets:upload',
    'booklets:mark_ready',
    'booklets:rescan_fulfill',
    'booklets:publish',
    'exports:download'
  ]),
  valuator: new Set<PermissionAction>([
    'booklets:value',
    'booklets:request_rescan',
    'booklets:submit'
  ]),
  reviewer: new Set<PermissionAction>([
    'booklets:review',
    'booklets:approve',
    'booklets:return'
  ])
};

export function hasPermission(role: Role, action: PermissionAction): boolean {
  return ROLE_PERMISSIONS[role].has(action);
}

export function canViewCoverPage(role: Role): boolean {
  return role === 'scan_team';
}

export function canViewOriginalPdf(role: Role): boolean {
  return role === 'scan_team' || role === 'moderator';
}

export function canViewRegisterNumber(role: Role, bookletState: BookletState): boolean {
  if (role === 'scan_team') return true;
  if (role === 'moderator') return bookletState === 'published';
  return false;
}

export function canViewMarks(role: Role, paperStatus: PaperStatus): boolean {
  if (role === 'scan_team') {
    return paperStatus === 'released' || paperStatus === 'published';
  }
  return true;
}

export function normalizeMobile(input: string): string {
  return input.trim().replace(/[\s-]+/g, '');
}

export function isValidMobile(input: string): boolean {
  const normalized = normalizeMobile(input);
  return /^\d{10}$/.test(normalized);
}

export function isValidPin(input: string): boolean {
  return /^\d{6}$/.test(input);
}

export function formatHalfMarks(halfMarks: number): string {
  if (halfMarks % 2 === 0) {
    return String(halfMarks / 2);
  }
  return (halfMarks / 2).toFixed(1);
}
