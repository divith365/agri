import { describe, expect, it } from 'vitest';
import {
  assertTransitionBooklet,
  BOOKLET_STATES,
  BOOKLET_TRANSITIONS,
  canAccessRoute,
  canTransitionBooklet,
  canViewCoverPage,
  canViewMarks,
  canViewOriginalPdf,
  canViewRegisterNumber,
  hasPermission,
  ROLES
} from '@agri/shared';

describe('Role permissions, visibility, and booklet state machine', () => {
  it('isolates UI routes strictly per role', () => {
    expect(canAccessRoute('moderator', '/moderator')).toBe(true);
    expect(canAccessRoute('moderator', '/moderator/users')).toBe(true);
    expect(canAccessRoute('moderator', '/scan')).toBe(false);
    expect(canAccessRoute('moderator', '/valuator')).toBe(false);
    expect(canAccessRoute('moderator', '/reviewer')).toBe(false);

    expect(canAccessRoute('scan_team', '/scan')).toBe(true);
    expect(canAccessRoute('scan_team', '/moderator')).toBe(false);
    expect(canAccessRoute('scan_team', '/valuator')).toBe(false);

    expect(canAccessRoute('valuator', '/valuator')).toBe(true);
    expect(canAccessRoute('valuator', '/reviewer')).toBe(false);
    expect(canAccessRoute('valuator', '/moderator')).toBe(false);

    expect(canAccessRoute('reviewer', '/reviewer')).toBe(true);
    expect(canAccessRoute('reviewer', '/valuator')).toBe(false);
    expect(canAccessRoute('reviewer', '/scan')).toBe(false);

    for (const role of ROLES) {
      expect(canAccessRoute(role, '/change-pin')).toBe(true);
    }
  });

  it('enforces action permissions strictly per role', () => {
    expect(hasPermission('moderator', 'users:manage')).toBe(true);
    expect(hasPermission('moderator', 'users:reset_pin')).toBe(true);
    expect(hasPermission('moderator', 'booklets:value')).toBe(false);
    expect(hasPermission('moderator', 'booklets:approve')).toBe(false);

    expect(hasPermission('scan_team', 'booklets:upload')).toBe(true);
    expect(hasPermission('scan_team', 'booklets:publish')).toBe(true);
    expect(hasPermission('scan_team', 'users:manage')).toBe(false);
    expect(hasPermission('scan_team', 'booklets:value')).toBe(false);

    expect(hasPermission('valuator', 'booklets:value')).toBe(true);
    expect(hasPermission('valuator', 'booklets:submit')).toBe(true);
    expect(hasPermission('valuator', 'booklets:approve')).toBe(false);
    expect(hasPermission('valuator', 'exports:download')).toBe(false);

    expect(hasPermission('reviewer', 'booklets:review')).toBe(true);
    expect(hasPermission('reviewer', 'booklets:approve')).toBe(true);
    expect(hasPermission('reviewer', 'booklets:return')).toBe(true);
    expect(hasPermission('reviewer', 'booklets:request_rescan')).toBe(false);
  });

  it('enforces cover page, PDF, register number, and marks visibility rules', () => {
    // Cover page only visible to scan_team
    expect(canViewCoverPage('scan_team')).toBe(true);
    expect(canViewCoverPage('valuator')).toBe(false);
    expect(canViewCoverPage('reviewer')).toBe(false);
    expect(canViewCoverPage('moderator')).toBe(false);

    // Original PDF never served to valuator or reviewer
    expect(canViewOriginalPdf('valuator')).toBe(false);
    expect(canViewOriginalPdf('reviewer')).toBe(false);
    expect(canViewOriginalPdf('scan_team')).toBe(true);

    // Register number hidden from moderator until published, never shown to valuator/reviewer
    expect(canViewRegisterNumber('moderator', 'approved')).toBe(false);
    expect(canViewRegisterNumber('moderator', 'published')).toBe(true);
    expect(canViewRegisterNumber('valuator', 'published')).toBe(false);
    expect(canViewRegisterNumber('reviewer', 'published')).toBe(false);
    expect(canViewRegisterNumber('scan_team', 'uploaded')).toBe(true);

    // Marks hidden from scan_team until paper is released/published
    expect(canViewMarks('scan_team', 'draft')).toBe(false);
    expect(canViewMarks('scan_team', 'locked')).toBe(false);
    expect(canViewMarks('scan_team', 'released')).toBe(true);
    expect(canViewMarks('scan_team', 'published')).toBe(true);
  });

  it('accepts only the 11 documented booklet state transitions with authorized roles and rejects all others', () => {
    const allowedPairs = new Set(BOOKLET_TRANSITIONS.map((t) => `${t.from}->${t.to}`));
    expect(BOOKLET_TRANSITIONS).toHaveLength(11);

    for (const from of BOOKLET_STATES) {
      for (const to of BOOKLET_STATES) {
        const key = `${from}->${to}`;
        if (allowedPairs.has(key)) {
          const rule = BOOKLET_TRANSITIONS.find((t) => t.from === from && t.to === to)!;
          for (const role of ROLES) {
            if (rule.allowedRoles.includes(role)) {
              expect(canTransitionBooklet(from, to, role)).toBe(true);
              expect(() => assertTransitionBooklet(from, to, role)).not.toThrow();
            } else {
              expect(canTransitionBooklet(from, to, role)).toBe(false);
              expect(() => assertTransitionBooklet(from, to, role)).toThrow();
            }
          }
        } else {
          for (const role of ROLES) {
            expect(canTransitionBooklet(from, to, role)).toBe(false);
            expect(() => assertTransitionBooklet(from, to, role)).toThrow();
          }
        }
      }
    }
  });
});
