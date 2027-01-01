import { Hono } from 'hono';
import {
  assertTransitionBooklet,
  type AnnotationStroke,
  type MarkEntryInput,
  type PaperStatus
} from '@agri/shared';
import type { AppEnv } from '../env';
import { writeAuditLog } from '../lib/audit';
import {
  createNotification,
  loadBookletWorkspace,
  saveAndEvaluateMarks,
  streamR2Object,
  toBookletSummaryDTO,
  type BookletRow
} from '../lib/booklets';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';

export const reviewRoutes = new Hono<AppEnv>();

reviewRoutes.use('*', requireAuth(), requireRole('reviewer'));

const REVIEWER_VIEW_STATES = new Set(['submitted', 'under_review', 'approved', 'revaluation']);

reviewRoutes.get('/queue', async (c) => {
  const actor = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT b.*, vu.name AS valuator_name,
            p.subject_code, p.subject_name, p.min_seconds, p.max_half_marks, p.status AS paper_status
     FROM booklets b
     JOIN papers p ON p.id = b.paper_id
     LEFT JOIN users vu ON vu.id = b.valuator_id
     WHERE b.reviewer_id = ? AND b.state IN ('submitted', 'under_review', 'approved', 'revaluation')
     ORDER BY
       CASE b.state
         WHEN 'under_review' THEN 1
         WHEN 'submitted' THEN 2
         WHEN 'revaluation' THEN 3
         ELSE 4
       END,
       b.submitted_at DESC`
  )
    .bind(actor.id)
    .all<BookletRow & { paper_status: PaperStatus }>();

  return c.json({
    booklets: rows.results.map((r) => toBookletSummaryDTO(r, 'reviewer', r.paper_status))
  });
});

reviewRoutes.get('/booklets/:id', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const b = await c.env.DB.prepare('SELECT id, reviewer_id, state FROM booklets WHERE id = ?')
    .bind(bookletId)
    .first<{ id: string; reviewer_id: string | null; state: 'submitted' | 'under_review' }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.reviewer_id !== actor.id) return c.json({ error: 'Forbidden' }, 403);
  if (!REVIEWER_VIEW_STATES.has(b.state)) {
    return c.json({ error: `Booklet is in state "${b.state}"` }, 403);
  }

  if (b.state === 'submitted') {
    assertTransitionBooklet('submitted', 'under_review', 'reviewer');
    await c.env.DB.prepare(
      `UPDATE booklets SET state = 'under_review', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    )
      .bind(bookletId)
      .run();

    await writeAuditLog(c.env.DB, {
      userId: actor.id,
      action: 'review_started',
      entity: 'booklet',
      entityId: bookletId,
      detail: { from: 'submitted', to: 'under_review' },
      ipAddress: c.get('clientIp')
    });
  }

  const workspace = await loadBookletWorkspace(c.env.DB, bookletId, 'reviewer', actor.id, {
    includeHistory: true,
    includeCover: false
  });
  return c.json(workspace);
});

reviewRoutes.get('/booklets/:id/pages/:pageId', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const pageId = c.req.param('pageId');

  const row = await c.env.DB.prepare(
    `SELECT bp.r2_key, bp.is_cover, bp.current, b.reviewer_id, b.state
     FROM booklet_pages bp
     JOIN booklets b ON b.id = bp.booklet_id
     WHERE bp.id = ? AND bp.booklet_id = ?`
  )
    .bind(pageId, bookletId)
    .first<{ r2_key: string; is_cover: number; current: number; reviewer_id: string | null; state: string }>();

  if (!row) return c.json({ error: 'Page not found' }, 404);
  if (row.reviewer_id !== actor.id || !REVIEWER_VIEW_STATES.has(row.state)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (row.is_cover === 1) return c.json({ error: 'Cover page is restricted' }, 403);
  if (row.current !== 1) return c.json({ error: 'Superseded page version is not accessible' }, 403);
  return streamR2Object(c, row.r2_key, 'image/webp');
});

reviewRoutes.get('/papers/:id/files/:kind', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const kind = c.req.param('kind');
  if (kind !== 'question_paper' && kind !== 'answer_key') {
    return c.json({ error: 'Invalid file kind' }, 400);
  }

  const mapped = await c.env.DB.prepare(
    'SELECT id FROM reviewer_maps WHERE paper_id = ? AND reviewer_id = ? LIMIT 1'
  )
    .bind(paperId, actor.id)
    .first();
  if (!mapped) return c.json({ error: 'Forbidden' }, 403);

  const file = await c.env.DB.prepare('SELECT r2_key FROM paper_files WHERE paper_id = ? AND kind = ?')
    .bind(paperId, kind)
    .first<{ r2_key: string }>();
  if (!file) return c.json({ error: 'Reference file not uploaded' }, 404);
  return streamR2Object(c, file.r2_key, 'application/pdf');
});

reviewRoutes.put('/booklets/:id/marks', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    'SELECT id, paper_id, page_count, reviewer_id, state FROM booklets WHERE id = ?'
  )
    .bind(bookletId)
    .first<{ id: string; paper_id: string; page_count: number; reviewer_id: string | null; state: string }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.reviewer_id !== actor.id || b.state !== 'under_review') {
    return c.json({ error: 'Booklet must be under_review to override marks' }, 403);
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

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'reviewer_marks_overridden',
    entity: 'booklet',
    entityId: bookletId,
    detail: { totalHalfMarks: result.marksSummary.totalHalfMarks },
    ipAddress: c.get('clientIp')
  });

  return c.json({ rowVersion: result.rowVersion, marksSummary: result.marksSummary });
});

reviewRoutes.put('/booklets/:id/pages/:pageId/annotations', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');
  const pageId = c.req.param('pageId');

  const row = await c.env.DB.prepare(
    `SELECT bp.id, bp.current, bp.is_cover, b.reviewer_id, b.state, p.annotate_on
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
      reviewer_id: string | null;
      state: string;
      annotate_on: number;
    }>();

  if (!row) return c.json({ error: 'Page not found' }, 404);
  if (row.reviewer_id !== actor.id || row.state !== 'under_review') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (row.annotate_on !== 1) return c.json({ error: 'Annotations are disabled' }, 403);

  const body = await c.req.json<{ strokes?: AnnotationStroke[] }>().catch(() => null);
  if (!body || !Array.isArray(body.strokes)) {
    return c.json({ error: 'strokes array is required' }, 400);
  }

  await c.env.DB.prepare(
    `INSERT INTO annotations (id, booklet_id, page_id, user_id, data)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (page_id, user_id) DO UPDATE SET
       data = excluded.data,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
  )
    .bind(crypto.randomUUID(), bookletId, pageId, actor.id, JSON.stringify(body.strokes))
    .run();

  return c.json({ ok: true });
});

reviewRoutes.post('/booklets/:id/comments', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    `SELECT b.id, b.reviewer_id, b.state, p.comment_on
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<{ id: string; reviewer_id: string | null; state: string; comment_on: number }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.reviewer_id !== actor.id || b.state !== 'under_review') {
    return c.json({ error: 'Forbidden' }, 403);
  }
  if (b.comment_on !== 1) return c.json({ error: 'Comments are disabled' }, 403);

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

reviewRoutes.post('/booklets/:id/approve', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare('SELECT id, reviewer_id, state, total_half_marks FROM booklets WHERE id = ?')
    .bind(bookletId)
    .first<{ id: string; reviewer_id: string | null; state: 'under_review'; total_half_marks: number }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.reviewer_id !== actor.id) return c.json({ error: 'Forbidden' }, 403);

  try {
    assertTransitionBooklet(b.state, 'approved', 'reviewer');
  } catch {
    return c.json({ error: `Cannot approve booklet from state "${b.state}"` }, 409);
  }

  await c.env.DB.prepare(
    `UPDATE booklets
     SET state = 'approved',
         approved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  )
    .bind(bookletId)
    .run();

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'booklet_approved',
    entity: 'booklet',
    entityId: bookletId,
    detail: { totalHalfMarks: b.total_half_marks },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, state: 'approved' });
});

reviewRoutes.post('/booklets/:id/return', async (c) => {
  const actor = c.get('user');
  const bookletId = c.req.param('id');

  const b = await c.env.DB.prepare(
    `SELECT b.id, b.reviewer_id, b.valuator_id, b.state, b.dummy_code, p.subject_code
     FROM booklets b JOIN papers p ON p.id = b.paper_id
     WHERE b.id = ?`
  )
    .bind(bookletId)
    .first<{
      id: string;
      reviewer_id: string | null;
      valuator_id: string | null;
      state: 'under_review';
      dummy_code: string;
      subject_code: string;
    }>();

  if (!b) return c.json({ error: 'Booklet not found' }, 404);
  if (b.reviewer_id !== actor.id) return c.json({ error: 'Forbidden' }, 403);

  try {
    assertTransitionBooklet(b.state, 'revaluation', 'reviewer');
  } catch {
    return c.json({ error: `Cannot return booklet from state "${b.state}"` }, 409);
  }

  const body = await c.req.json<{ comment?: string }>().catch(() => null);
  const comment = body?.comment?.trim() ?? '';
  if (comment.length < 3) {
    return c.json({ error: 'A return comment (minimum 3 characters) is required' }, 400);
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO comments (id, booklet_id, page_id, user_id, kind, text)
       VALUES (?, ?, NULL, ?, 'return', ?)`
    ).bind(crypto.randomUUID(), bookletId, actor.id, comment),
    c.env.DB.prepare(
      `UPDATE booklets SET state = 'revaluation', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
    ).bind(bookletId)
  ]);

  if (b.valuator_id) {
    await createNotification(
      c.env.DB,
      b.valuator_id,
      'booklet_returned',
      bookletId,
      `Booklet ${b.dummy_code} (${b.subject_code}) returned for revaluation: ${comment}`
    );
  }

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'booklet_returned_revaluation',
    entity: 'booklet',
    entityId: bookletId,
    detail: { comment },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, state: 'revaluation' });
});
