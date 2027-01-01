import { Hono } from 'hono';
import {
  assertTransitionBooklet,
  RESCAN_REASONS,
  validateBookletSubmit,
  type AnnotationStroke,
  type MarkEntryInput,
  type PaperStatus,
  type RescanReason
} from '@agri/shared';
import type { AppEnv } from '../env';
import { writeAuditLog } from '../lib/audit';
import {
  createNotification,
  loadBookletWorkspace,
  notifyScanTeamForPaper,
  saveAndEvaluateMarks,
  streamR2Object,
  toBookletSummaryDTO,
  type BookletRow
} from '../lib/booklets';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';

export const valuationRoutes = new Hono<AppEnv>();

valuationRoutes.use('*', requireAuth(), requireRole('valuator'));

const VALUATOR_ACTIVE_STATES = new Set(['assigned', 'in_progress', 'revaluation']);

valuationRoutes.get('/booklets', async (c) => {
  const actor = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT b.*, p.subject_code, p.subject_name, p.min_seconds, p.max_half_marks, p.status AS paper_status
     FROM booklets b
     JOIN papers p ON p.id = b.paper_id
     WHERE b.valuator_id = ?
     ORDER BY
       CASE b.state
         WHEN 'revaluation' THEN 1
         WHEN 'in_progress' THEN 2
         WHEN 'assigned' THEN 3
         ELSE 4
       END,
       b.assigned_at DESC`
  )
    .bind(actor.id)
    .all<BookletRow & { paper_status: PaperStatus }>();

  return c.json({
    booklets: rows.results.map((r) => toBookletSummaryDTO(r, 'valuator', r.paper_status))
  });
});

valuationRoutes.get('/booklets/:id', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const b = await c.env.DB.prepare('SELECT id, valuator_id, state FROM booklets WHERE id = ?')
    .bind(bookletId)
    .first<{ id: string; valuator_id: string | null; state: 'assigned' | 'revaluation' | 'in_progress' }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.valuator_id !== actor.id) return c.json({ error: 'Forbidden' }, 403);
  if (!VALUATOR_ACTIVE_STATES.has(b.state)) {
    return c.json({ error: `Booklet is in state "${b.state}" and is not open for valuation` }, 403);
  }

  if (b.state === 'assigned' || b.state === 'revaluation') {
    assertTransitionBooklet(b.state, 'in_progress', 'valuator');
    await c.env.DB.prepare(
      `UPDATE booklets SET state = 'in_progress', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    )
      .bind(bookletId)
      .run();

    await writeAuditLog(c.env.DB, {
      userId: actor.id,
      action: b.state === 'revaluation' ? 'valuation_reopened' : 'valuation_started',
      entity: 'booklet',
      entityId: bookletId,
      detail: { from: b.state, to: 'in_progress' },
      ipAddress: c.get('clientIp')
    });
  }

  const workspace = await loadBookletWorkspace(c.env.DB, bookletId, 'valuator', actor.id, {
    includeHistory: false,
    includeCover: false
  });
  return c.json(workspace);
});

valuationRoutes.get('/booklets/:id/pages/:pageId', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const pageId = c.req.param('pageId');

  const row = await c.env.DB.prepare(
    `SELECT bp.r2_key, bp.is_cover, bp.current, b.valuator_id, b.state
     FROM booklet_pages bp
     JOIN booklets b ON b.id = bp.booklet_id
     WHERE bp.id = ? AND bp.booklet_id = ?`
  )
    .bind(pageId, bookletId)
    .first<{ r2_key: string; is_cover: number; current: number; valuator_id: string | null; state: string }>();

  if (!row) return c.json({ error: 'Page not found' }, 404);
  if (row.valuator_id !== actor.id || !VALUATOR_ACTIVE_STATES.has(row.state)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (row.is_cover === 1) {
    return c.json({ error: 'Cover page is restricted' }, 403);
  }
  if (row.current !== 1) {
    return c.json({ error: 'Superseded page version is no longer accessible' }, 403);
  }
  return streamR2Object(c, row.r2_key, 'image/webp');
});

valuationRoutes.get('/papers/:id/files/:kind', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const kind = c.req.param('kind');
  if (kind !== 'question_paper' && kind !== 'answer_key') {
    return c.json({ error: 'Invalid file kind' }, 400);
  }

  const assigned = await c.env.DB.prepare(
    'SELECT id FROM booklets WHERE paper_id = ? AND valuator_id = ? LIMIT 1'
  )
    .bind(paperId, actor.id)
    .first();
  if (!assigned) return c.json({ error: 'Forbidden' }, 403);

  const file = await c.env.DB.prepare('SELECT r2_key FROM paper_files WHERE paper_id = ? AND kind = ?')
    .bind(paperId, kind)
    .first<{ r2_key: string }>();
  if (!file) return c.json({ error: 'Reference file not uploaded' }, 404);
  return streamR2Object(c, file.r2_key, 'application/pdf');
});

valuationRoutes.post('/booklets/:id/pages/:pageId/view', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const pageId = c.req.param('pageId');

  const row = await c.env.DB.prepare(
    `SELECT bp.id, bp.is_cover, bp.current, b.valuator_id, b.state
     FROM booklet_pages bp
     JOIN booklets b ON b.id = bp.booklet_id
     WHERE bp.id = ? AND bp.booklet_id = ?`
  )
    .bind(pageId, bookletId)
    .first<{ id: string; is_cover: number; current: number; valuator_id: string | null; state: string }>();

  if (!row) return c.json({ error: 'Page not found' }, 404);
  if (row.valuator_id !== actor.id || row.state !== 'in_progress') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (row.is_cover === 1 || row.current !== 1) {
    return c.json({ error: 'Only current non-cover pages can be marked viewed' }, 400);
  }

  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO page_views (id, booklet_id, page_id, user_id) VALUES (?, ?, ?, ?)`
  )
    .bind(crypto.randomUUID(), bookletId, pageId, actor.id)
    .run();

  return c.json({ ok: true });
});

valuationRoutes.post('/booklets/:id/heartbeat', async (c) => {
  const actor = c.get('user');
  const sessionId = c.get('sessionId');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    `SELECT id, valuator_id, state, active_seconds, last_heartbeat_at, last_session_id
     FROM booklets WHERE id = ?`
  )
    .bind(bookletId)
    .first<{
      id: string;
      valuator_id: string | null;
      state: string;
      active_seconds: number;
      last_heartbeat_at: string | null;
      last_session_id: string | null;
    }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.valuator_id !== actor.id || b.state !== 'in_progress') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const nowMs = Date.now();
  const lastMs = b.last_heartbeat_at ? Date.parse(b.last_heartbeat_at) : null;
  const elapsedSec = lastMs ? Math.max(0, Math.floor((nowMs - lastMs) / 1000)) : 5;

  // Reject/ignore parallel session heartbeat if another session beat within the last 15 seconds
  if (b.last_session_id && b.last_session_id !== sessionId && elapsedSec < 15) {
    return c.json({ activeSeconds: b.active_seconds, ignored: true });
  }

  const delta = lastMs === null ? 5 : Math.min(15, elapsedSec);
  const newActiveSeconds = b.active_seconds + delta;

  await c.env.DB.prepare(
    `UPDATE booklets
     SET active_seconds = ?, last_heartbeat_at = ?, last_session_id = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  )
    .bind(newActiveSeconds, new Date(nowMs).toISOString(), sessionId, bookletId)
    .run();

  return c.json({ activeSeconds: newActiveSeconds, delta });
});

valuationRoutes.put('/booklets/:id/marks', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    'SELECT id, paper_id, page_count, valuator_id, state FROM booklets WHERE id = ?'
  )
    .bind(bookletId)
    .first<{ id: string; paper_id: string; page_count: number; valuator_id: string | null; state: string }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.valuator_id !== actor.id || b.state !== 'in_progress') {
    return c.json({ error: 'Booklet is not open for valuation' }, 403);
  }

  const body = await c.req.json<{ rowVersion?: number; marks?: MarkEntryInput[] }>().catch(() => null);
  if (!body || !Array.isArray(body.marks) || typeof body.rowVersion !== 'number') {
    return c.json({ error: 'rowVersion and marks array are required' }, 400);
  }

  const result = await saveAndEvaluateMarks(c.env.DB, {
    bookletId,
    paperId: b.paper_id,
    pageCount: b.page_count,
    userId: actor.id,
    entries: body.marks,
    expectedRowVersion: body.rowVersion
  });

  if (!result.ok) {
    return c.json({ error: result.error }, result.status);
  }

  return c.json({ rowVersion: result.rowVersion, marksSummary: result.marksSummary });
});

valuationRoutes.put('/booklets/:id/pages/:pageId/annotations', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const pageId = c.req.param('pageId');

  const row = await c.env.DB.prepare(
    `SELECT bp.id, bp.current, bp.is_cover, b.valuator_id, b.state, p.annotate_on
     FROM booklet_pages bp
     JOIN booklets b ON b.id = bp.booklet_id
     JOIN papers p ON p.id = b.paper_id
     WHERE bp.id = ? AND bp.booklet_id = ?`
  )
    .bind(pageId, bookletId)
    .first<{
      id: string;
      current: number;
      is_cover: number;
      valuator_id: string | null;
      state: string;
      annotate_on: number;
    }>();

  if (!row) return c.json({ error: 'Page not found' }, 404);
  if (row.valuator_id !== actor.id || row.state !== 'in_progress') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (row.annotate_on !== 1) {
    return c.json({ error: 'Annotations are disabled for this paper' }, 403);
  }
  if (row.is_cover === 1 || row.current !== 1) {
    return c.json({ error: 'Cannot annotate cover or superseded page' }, 400);
  }

  const body = await c.req.json<{ strokes?: AnnotationStroke[] }>().catch(() => null);
  if (!body || !Array.isArray(body.strokes)) {
    return c.json({ error: 'strokes array is required' }, 400);
  }

  const dataJson = JSON.stringify(body.strokes);
  await c.env.DB.prepare(
    `INSERT INTO annotations (id, booklet_id, page_id, user_id, data)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (page_id, user_id) DO UPDATE SET
       data = excluded.data,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  )
    .bind(crypto.randomUUID(), bookletId, pageId, actor.id, dataJson)
    .run();

  return c.json({ ok: true });
});

valuationRoutes.post('/booklets/:id/comments', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    `SELECT b.id, b.valuator_id, b.state, p.comment_on
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<{ id: string; valuator_id: string | null; state: string; comment_on: number }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.valuator_id !== actor.id || b.state !== 'in_progress') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (b.comment_on !== 1) {
    return c.json({ error: 'Comments are disabled for this paper' }, 403);
  }

  const body = await c.req.json<{ pageId?: string | null; text?: string }>().catch(() => null);
  const text = body?.text?.trim() ?? '';
  if (!text) return c.json({ error: 'Comment text is required' }, 400);

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO comments (id, booklet_id, page_id, user_id, kind, text)
     VALUES (?, ?, ?, ?, 'page', ?)`
  )
    .bind(id, bookletId, body?.pageId ?? null, actor.id, text)
    .run();

  return c.json({ id, ok: true }, 201);
});

valuationRoutes.post('/booklets/:id/rescan', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    `SELECT b.id, b.valuator_id, b.state, b.dummy_code, b.page_count,
            p.year, p.programme, p.semester, p.subject_code
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<{
      id: string;
      valuator_id: string | null;
      state: 'in_progress';
      dummy_code: string;
      page_count: number;
      year: string;
      programme: string;
      semester: string;
      subject_code: string;
    }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.valuator_id !== actor.id) return c.json({ error: 'Forbidden' }, 403);

  try {
    assertTransitionBooklet(b.state, 'rescan_requested', 'valuator');
  } catch {
    return c.json({ error: `Cannot request rescan from state "${b.state}"` }, 409);
  }

  const body = await c.req.json<{
    pageNos?: number[];
    reason?: RescanReason;
    detail?: string;
  }>().catch(() => null);

  const pageNos = Array.isArray(body?.pageNos)
    ? body.pageNos.filter((n) => Number.isInteger(n) && n >= 1 && n <= b.page_count)
    : [];
  const reason = body?.reason;
  if (!reason || !RESCAN_REASONS.includes(reason)) {
    return c.json({ error: 'Valid rescan reason is required' }, 400);
  }
  if (pageNos.length === 0 && reason !== 'wrong_booklet') {
    return c.json({ error: 'Select at least one page for rescan' }, 400);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO rescan_requests (id, booklet_id, pages_json, reason, detail, status, raised_by)
       VALUES (?, ?, ?, ?, ?, 'open', ?)`
    ).bind(crypto.randomUUID(), bookletId, JSON.stringify(pageNos), reason, (body?.detail ?? '').trim(), actor.id),
    c.env.DB.prepare(
      `UPDATE booklets SET state = 'rescan_requested', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).bind(bookletId)
  ]);

  await notifyScanTeamForPaper(
    c.env.DB,
    b,
    'rescan_requested',
    bookletId,
    `Rescan requested for ${b.dummy_code} (${b.subject_code}): ${reason.replace('_', ' ')}.`
  );

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'rescan_requested',
    entity: 'booklet',
    entityId: bookletId,
    detail: { pageNos, reason },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, state: 'rescan_requested' });
});

valuationRoutes.post('/booklets/:id/submit', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    `SELECT b.id, b.paper_id, b.valuator_id, b.reviewer_id, b.state, b.dummy_code,
            b.active_seconds, p.min_seconds, p.subject_code
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<{
      id: string;
      paper_id: string;
      valuator_id: string | null;
      reviewer_id: string | null;
      state: 'in_progress';
      dummy_code: string;
      active_seconds: number;
      min_seconds: number;
      subject_code: string;
    }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.valuator_id !== actor.id) return c.json({ error: 'Forbidden' }, 403);

  try {
    assertTransitionBooklet(b.state, 'submitted', 'valuator');
  } catch {
    return c.json({ error: `Cannot submit booklet from state "${b.state}"` }, 409);
  }

  const workspace = await loadBookletWorkspace(c.env.DB, bookletId, 'valuator', actor.id, {
    includeHistory: false,
    includeCover: false
  });
  if (!workspace) return c.json({ error: 'Workspace not found' }, 404);

  const check = validateBookletSubmit({
    sections: workspace.sections,
    questions: workspace.questions,
    marks: workspace.marks,
    nonCoverPages: workspace.pages.map((p) => ({ id: p.id, pageNo: p.pageNo })),
    viewedPageIds: workspace.viewedPageIds,
    activeSeconds: b.active_seconds,
    minSeconds: b.min_seconds
  });

  if (!check.ok) {
    return c.json(
      {
        error: check.errors[0]?.message ?? 'Submit checks failed',
        errors: check.errors
      },
      422
    );
  }

  await c.env.DB.prepare(
    `UPDATE booklets
     SET state = 'submitted', total_half_marks = ?,
         submitted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  )
    .bind(check.marksSummary.totalHalfMarks, bookletId)
    .run();

  if (b.reviewer_id) {
    await createNotification(
      c.env.DB,
      b.reviewer_id,
      'booklet_submitted',
      bookletId,
      `Booklet ${b.dummy_code} (${b.subject_code}) submitted for review.`
    );
  }

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'booklet_submitted',
    entity: 'booklet',
    entityId: bookletId,
    detail: { totalHalfMarks: check.marksSummary.totalHalfMarks, activeSeconds: b.active_seconds },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, state: 'submitted', totalHalfMarks: check.marksSummary.totalHalfMarks });
});
