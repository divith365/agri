import type { BookletState, Role } from './types';

export interface BookletTransitionRule {
  from: BookletState;
  to: BookletState;
  action: string;
  allowedRoles: readonly Role[];
}

export const BOOKLET_TRANSITIONS: readonly BookletTransitionRule[] = [
  { from: 'uploaded', to: 'ready', action: 'mark_ready', allowedRoles: ['scan_team'] },
  { from: 'ready', to: 'assigned', action: 'assign', allowedRoles: ['moderator'] },
  { from: 'assigned', to: 'in_progress', action: 'open_valuation', allowedRoles: ['valuator'] },
  { from: 'in_progress', to: 'rescan_requested', action: 'request_rescan', allowedRoles: ['valuator'] },
  { from: 'rescan_requested', to: 'assigned', action: 'upload_rescan', allowedRoles: ['scan_team'] },
  { from: 'in_progress', to: 'submitted', action: 'submit', allowedRoles: ['valuator'] },
  { from: 'submitted', to: 'under_review', action: 'open_review', allowedRoles: ['reviewer'] },
  { from: 'under_review', to: 'approved', action: 'approve', allowedRoles: ['reviewer'] },
  { from: 'under_review', to: 'revaluation', action: 'return_revaluation', allowedRoles: ['reviewer'] },
  { from: 'revaluation', to: 'in_progress', action: 'reopen_valuation', allowedRoles: ['valuator'] },
  { from: 'approved', to: 'published', action: 'publish', allowedRoles: ['scan_team'] }
];

export function findBookletTransition(
  from: BookletState,
  to: BookletState
): BookletTransitionRule | undefined {
  return BOOKLET_TRANSITIONS.find((rule) => rule.from === from && rule.to === to);
}

export function canTransitionBooklet(
  from: BookletState,
  to: BookletState,
  role: Role
): boolean {
  const rule = findBookletTransition(from, to);
  if (!rule) return false;
  return rule.allowedRoles.includes(role);
}

export function assertTransitionBooklet(
  from: BookletState,
  to: BookletState,
  role: Role
): BookletTransitionRule {
  const rule = findBookletTransition(from, to);
  if (!rule) {
    throw new Error(`Invalid booklet state transition: ${from} -> ${to}`);
  }
  if (!rule.allowedRoles.includes(role)) {
    throw new Error(`Role "${role}" is not allowed to transition booklet from ${from} to ${to}`);
  }
  return rule;
}
