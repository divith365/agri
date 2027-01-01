import { Hono } from 'hono';
import {
  assertTransitionBooklet,
  isValidMobile,
  normalizeMobile,
  ROLES,
  validatePaperStructure,
  type CreatedUserCredential,
  type PaperDTO,
  type QuestionImportPreviewResult,
  type QuestionImportPreviewRow,
  type Role,
  type StudentImportPreviewResult,
  type StudentImportPreviewRow,
  type UserDTO,
  type UserImportPreviewResult,
  type UserImportPreviewRow
} from '@agri/shared';
import type { AppEnv } from '../env';
import { writeAuditLog } from '../lib/audit';
import {
  createNotification,
  loadBookletWorkspace,
  loadPaperStructure,
  notifyScanTeamForPaper,
  streamR2Object,
  toBookletSummaryDTO,
  toPaperDTO,
  type BookletRow,
  type PaperRow
} from '../lib/booklets';
import { generateRandomPin, hashPin } from '../lib/crypto';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';

const IMPORTABLE_ROLES = new Set<Exclude<Role, 'moderator'>>(['valuator', 'reviewer', 'scan_team']);

interface UserRow {
  id: string;
  name: string;
  mobile: string;
  role: Role;
  failed_attempts: number;
  locked: number;
  must_change_pin: number;
  active: number;
  created_at: string;
  updated_at: string;
}

function toUserDTO(row: UserRow): UserDTO {
  return {
    id: row.id,
    name: row.name,
    mobile: row.mobile,
    role: row.role,
    active: row.active === 1,
    locked: row.locked === 1,
    failedAttempts: row.failed_attempts,
    mustChangePin: row.must_change_pin === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function parseImportRole(value: unknown): Exclude<Role, 'moderator'> | null {
  if (typeof value !== 'string') return null;
  return IMPORTABLE_ROLES.has(value as Exclude<Role, 'moderator'>)
    ? (value as Exclude<Role, 'moderator'>)
    : null;
}

interface RawImportRow {
  rowNumber?: unknown;
  name?: unknown;
  mobile?: unknown;
}

async function validateImportRows(
  db: D1Database,
  role: Exclude<Role, 'moderator'>,
  rawRows: RawImportRow[]
): Promise<UserImportPreviewResult> {
  const existingRows = await db.prepare('SELECT mobile FROM users').all<{ mobile: string }>();
  const existingMobiles = new Set(existingRows.results.map((r) => r.mobile));

  const seenInSheet = new Map<string, number[]>();
  const normalizedRows = rawRows.map((raw, idx) => {
    const rowNumber =
      typeof raw.rowNumber === 'number' && Number.isInteger(raw.rowNumber) ? raw.rowNumber : idx + 2;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const mobile = typeof raw.mobile === 'string' || typeof raw.mobile === 'number'
      ? normalizeMobile(String(raw.mobile))
      : '';
    if (isValidMobile(mobile)) {
      const occurrences = seenInSheet.get(mobile) ?? [];
      occurrences.push(rowNumber);
      seenInSheet.set(mobile, occurrences);
    }
    return { rowNumber, name, mobile };
  });

  const rows: UserImportPreviewRow[] = normalizedRows.map((item) => {
    const errors: string[] = [];
    if (item.name.length < 2) {
      errors.push('Name is required (minimum 2 characters)');
    }
    if (!isValidMobile(item.mobile)) {
      errors.push('Mobile number must be exactly 10 digits');
    } else {
      const occurrences = seenInSheet.get(item.mobile) ?? [];
      if (occurrences.length > 1) {
        errors.push(`Duplicate mobile in file (rows ${occurrences.join(', ')})`);
      }
      if (existingMobiles.has(item.mobile)) {
        errors.push('Mobile number already registered');
      }
    }
    return {
      rowNumber: item.rowNumber,
      name: item.name,
      mobile: item.mobile,
      errors
    };
  });

  const errorCount = rows.filter((r) => r.errors.length > 0).length;
  return {
    role,
    valid: rows.length > 0 && errorCount === 0,
    totalRows: rows.length,
    validCount: rows.length - errorCount,
    errorCount,
    rows
  };
}

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.use('*', requireAuth(), requireRole('moderator'));

adminRoutes.get('/users', async (c) => {
  const roleParam = c.req.query('role');
  const activeParam = c.req.query('active');
  const lockedParam = c.req.query('locked');
  const queryParam = c.req.query('q')?.trim();

  const clauses: string[] = [];
  const bindings: unknown[] = [];

  if (roleParam && (ROLES as readonly string[]).includes(roleParam)) {
    clauses.push('role = ?');
    bindings.push(roleParam);
  }
  if (activeParam === '1' || activeParam === '0') {
    clauses.push('active = ?');
    bindings.push(Number(activeParam));
  }
  if (lockedParam === '1' || lockedParam === '0') {
    clauses.push('locked = ?');
    bindings.push(Number(lockedParam));
  }
  if (queryParam) {
    clauses.push('(LOWER(name) LIKE ? OR mobile LIKE ?)');
    bindings.push(`%${queryParam.toLowerCase()}%`, `%${queryParam}%`);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `SELECT id, name, mobile, role, failed_attempts, locked, must_change_pin, active, created_at, updated_at
               FROM users ${whereSql}
               ORDER BY created_at DESC, name ASC`;

  const result = await c.env.DB.prepare(sql).bind(...bindings).all<UserRow>();
  return c.json({ users: result.results.map(toUserDTO) });
});

adminRoutes.post('/users', async (c) => {
  if (!c.env.PIN_SECRET) {
    return c.json({ error: 'Server PIN_SECRET is not configured' }, 500);
  }

  let body: { name?: unknown; mobile?: unknown; role?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const rawMobile = typeof body.mobile === 'string' ? body.mobile : '';
  const role = typeof body.role === 'string' ? body.role : '';

  if (name.length < 2) {
    return c.json({ error: 'Name must be at least 2 characters' }, 400);
  }
  if (!isValidMobile(rawMobile)) {
    return c.json({ error: 'Mobile number must be 10 digits' }, 400);
  }
  if (!(ROLES as readonly string[]).includes(role)) {
    return c.json({ error: 'Invalid role' }, 400);
  }

  const mobile = normalizeMobile(rawMobile);
  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE mobile = ?')
    .bind(mobile)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: 'Mobile number already registered' }, 409);
  }

  const initialPin = generateRandomPin();
  const pinHash = await hashPin(initialPin, c.env.PIN_SECRET);
  const id = crypto.randomUUID();

  await c.env.DB.prepare(
    `INSERT INTO users (id, name, mobile, role, pin_hash, failed_attempts, locked, must_change_pin, active)
     VALUES (?, ?, ?, ?, ?, 0, 0, 1, 1)`
  )
    .bind(id, name, mobile, role, pinHash)
    .run();

  const created = await c.env.DB.prepare(
    `SELECT id, name, mobile, role, failed_attempts, locked, must_change_pin, active, created_at, updated_at
     FROM users WHERE id = ?`
  )
    .bind(id)
    .first<UserRow>();

  const actor = c.get('user');
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'user_created',
    entity: 'user',
    entityId: id,
    detail: { name, mobile, role },
    ipAddress: c.get('clientIp')
  });

  return c.json({ user: toUserDTO(created!), initialPin }, 201);
});

adminRoutes.patch('/users/:id', async (c) => {
  const id = c.req.param('id');
  const actor = c.get('user');

  let body: { name?: unknown; active?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, name, mobile, role, failed_attempts, locked, must_change_pin, active, created_at, updated_at
     FROM users WHERE id = ?`
  )
    .bind(id)
    .first<UserRow>();

  if (!existing) {
    return c.json({ error: 'User not found' }, 404);
  }

  const nextName = typeof body.name === 'string' ? body.name.trim() : existing.name;
  if (nextName.length < 2) {
    return c.json({ error: 'Name must be at least 2 characters' }, 400);
  }

  const nextActive =
    typeof body.active === 'boolean' ? (body.active ? 1 : 0) : existing.active;

  if (id === actor.id && nextActive === 0) {
    return c.json({ error: 'You cannot deactivate your own moderator account' }, 400);
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare(
      `UPDATE users
       SET name = ?, active = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).bind(nextName, nextActive, id)
  ];

  if (nextActive === 0) {
    stmts.push(c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id));
  }

  await c.env.DB.batch(stmts);

  const updated = await c.env.DB.prepare(
    `SELECT id, name, mobile, role, failed_attempts, locked, must_change_pin, active, created_at, updated_at
     FROM users WHERE id = ?`
  )
    .bind(id)
    .first<UserRow>();

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'user_updated',
    entity: 'user',
    entityId: id,
    detail: { name: nextName, active: nextActive === 1 },
    ipAddress: c.get('clientIp')
  });

  return c.json({ user: toUserDTO(updated!) });
});

adminRoutes.post('/users/:id/unlock', async (c) => {
  const id = c.req.param('id');
  const actor = c.get('user');

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!existing) {
    return c.json({ error: 'User not found' }, 404);
  }

  await c.env.DB.prepare(
    `UPDATE users
     SET locked = 0, failed_attempts = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  )
    .bind(id)
    .run();

  const updated = await c.env.DB.prepare(
    `SELECT id, name, mobile, role, failed_attempts, locked, must_change_pin, active, created_at, updated_at
     FROM users WHERE id = ?`
  )
    .bind(id)
    .first<UserRow>();

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'user_unlocked',
    entity: 'user',
    entityId: id,
    ipAddress: c.get('clientIp')
  });

  return c.json({ user: toUserDTO(updated!) });
});

adminRoutes.post('/users/:id/reset-pin', async (c) => {
  if (!c.env.PIN_SECRET) {
    return c.json({ error: 'Server PIN_SECRET is not configured' }, 500);
  }

  const id = c.req.param('id');
  const actor = c.get('user');

  const existing = await c.env.DB.prepare('SELECT id FROM users WHERE id = ?')
    .bind(id)
    .first<{ id: string }>();
  if (!existing) {
    return c.json({ error: 'User not found' }, 404);
  }

  const newPin = generateRandomPin();
  const pinHash = await hashPin(newPin, c.env.PIN_SECRET);

  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE users
       SET pin_hash = ?, failed_attempts = 0, locked = 0, must_change_pin = 1,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).bind(pinHash, id),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id)
  ]);

  const updated = await c.env.DB.prepare(
    `SELECT id, name, mobile, role, failed_attempts, locked, must_change_pin, active, created_at, updated_at
     FROM users WHERE id = ?`
  )
    .bind(id)
    .first<UserRow>();

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'pin_reset',
    entity: 'user',
    entityId: id,
    ipAddress: c.get('clientIp')
  });

  return c.json({ user: toUserDTO(updated!), initialPin: newPin });
});

adminRoutes.post('/users/import/preview', async (c) => {
  let body: { role?: unknown; rows?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const role = parseImportRole(body.role);
  if (!role) {
    return c.json({ error: 'Role must be valuator, reviewer, or scan_team' }, 400);
  }
  if (!Array.isArray(body.rows)) {
    return c.json({ error: 'rows must be an array' }, 400);
  }

  const preview = await validateImportRows(c.env.DB, role, body.rows as RawImportRow[]);
  return c.json(preview);
});

adminRoutes.post('/users/import/commit', async (c) => {
  if (!c.env.PIN_SECRET) {
    return c.json({ error: 'Server PIN_SECRET is not configured' }, 500);
  }

  let body: { role?: unknown; rows?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }

  const role = parseImportRole(body.role);
  if (!role) {
    return c.json({ error: 'Role must be valuator, reviewer, or scan_team' }, 400);
  }
  if (!Array.isArray(body.rows) || body.rows.length === 0) {
    return c.json({ error: 'No rows provided for import' }, 400);
  }

  const preview = await validateImportRows(c.env.DB, role, body.rows as RawImportRow[]);
  if (!preview.valid) {
    return c.json(
      { error: 'Import blocked: fix all row errors before importing', preview },
      400
    );
  }

  const pendingCreates = await Promise.all(
    preview.rows.map(async (row) => {
      const id = crypto.randomUUID();
      const initialPin = generateRandomPin();
      const pinHash = await hashPin(initialPin, c.env.PIN_SECRET);
      return { id, name: row.name, mobile: row.mobile, initialPin, pinHash };
    })
  );

  const insertStmts = pendingCreates.map((item) =>
    c.env.DB.prepare(
      `INSERT INTO users (id, name, mobile, role, pin_hash, failed_attempts, locked, must_change_pin, active)
       VALUES (?, ?, ?, ?, ?, 0, 0, 1, 1)`
    ).bind(item.id, item.name, item.mobile, role, item.pinHash)
  );

  try {
    await c.env.DB.batch(insertStmts);
  } catch {
    return c.json({ error: 'Import failed due to conflicting mobile numbers; nothing imported' }, 409);
  }

  const ids = pendingCreates.map((p) => p.id);
  const placeholders = ids.map(() => '?').join(', ');
  const fetched = await c.env.DB.prepare(
    `SELECT id, name, mobile, role, failed_attempts, locked, must_change_pin, active, created_at, updated_at
     FROM users WHERE id IN (${placeholders})`
  )
    .bind(...ids)
    .all<UserRow>();

  const dtoById = new Map(fetched.results.map((r) => [r.id, toUserDTO(r)]));
  const created: CreatedUserCredential[] = pendingCreates.map((p) => ({
    user: dtoById.get(p.id)!,
    initialPin: p.initialPin
  }));

  const actor = c.get('user');
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'users_imported',
    entity: 'user_import',
    entityId: role,
    detail: { count: created.length, role },
    ipAddress: c.get('clientIp')
  });

  return c.json({ created }, 201);
});

// ==================== PAPERS & STRUCTURE (Phase 2) ====================

adminRoutes.get('/papers', async (c) => {
  const rows = await c.env.DB.prepare('SELECT * FROM papers ORDER BY created_at DESC').all<PaperRow>();
  const countsRows = await c.env.DB.prepare(
    'SELECT paper_id, state, COUNT(*) AS cnt FROM booklets GROUP BY paper_id, state'
  ).all<{ paper_id: string; state: string; cnt: number }>();

  const filesRows = await c.env.DB.prepare('SELECT paper_id, kind FROM paper_files').all<{
    paper_id: string;
    kind: string;
  }>();

  const countsByPaper = new Map<string, Record<string, number>>();
  const totalByPaper = new Map<string, number>();
  for (const r of countsRows.results) {
    const map = countsByPaper.get(r.paper_id) ?? {};
    map[r.state] = r.cnt;
    countsByPaper.set(r.paper_id, map);
    totalByPaper.set(r.paper_id, (totalByPaper.get(r.paper_id) ?? 0) + r.cnt);
  }

  const filesByPaper = new Map<string, Set<string>>();
  for (const f of filesRows.results) {
    const set = filesByPaper.get(f.paper_id) ?? new Set<string>();
    set.add(f.kind);
    filesByPaper.set(f.paper_id, set);
  }

  const papers: PaperDTO[] = rows.results.map((r) => {
    const dto = toPaperDTO(r);
    dto.bookletCounts = countsByPaper.get(r.id) ?? {};
    dto.totalUploaded = totalByPaper.get(r.id) ?? 0;
    const fset = filesByPaper.get(r.id);
    dto.hasQuestionPaper = fset?.has('question_paper') ?? false;
    dto.hasAnswerKey = fset?.has('answer_key') ?? false;
    return dto;
  });

  return c.json({ papers });
});

adminRoutes.post('/papers', async (c) => {
  const body = await c.req.json<{
    year?: string;
    programme?: string;
    specialisation?: string;
    semester?: string;
    subjectCode?: string;
    subjectName?: string;
    maxHalfMarks?: number;
    expectedBookletCount?: number;
    minSeconds?: number;
    annotateOn?: boolean;
    commentOn?: boolean;
  }>().catch(() => null);

  const year = body?.year?.trim() ?? '';
  const programme = body?.programme?.trim() ?? '';
  const specialisation = body?.specialisation?.trim() ?? '';
  const semester = body?.semester?.trim() ?? '';
  const subjectCode = body?.subjectCode?.trim().toUpperCase() ?? '';
  const subjectName = body?.subjectName?.trim() ?? '';
  const maxHalfMarks = body?.maxHalfMarks ?? 100;
  const expectedBookletCount = body?.expectedBookletCount ?? 0;
  const minSeconds = body?.minSeconds ?? 180;
  const annotateOn = body?.annotateOn !== false ? 1 : 0;
  const commentOn = body?.commentOn !== false ? 1 : 0;

  if (!year || !programme || !semester || !subjectCode || !subjectName) {
    return c.json({ error: 'Year, programme, semester, subject code, and subject name are required' }, 400);
  }
  if (!Number.isInteger(maxHalfMarks) || maxHalfMarks <= 0) {
    return c.json({ error: 'maxHalfMarks must be a positive integer' }, 400);
  }

  const id = crypto.randomUUID();
  try {
    await c.env.DB.prepare(
      `INSERT INTO papers (
        id, year, programme, specialisation, semester, subject_code, subject_name,
        max_half_marks, expected_booklet_count, min_seconds, annotate_on, comment_on, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`
    )
      .bind(
        id,
        year,
        programme,
        specialisation,
        semester,
        subjectCode,
        subjectName,
        maxHalfMarks,
        expectedBookletCount,
        minSeconds,
        annotateOn,
        commentOn
      )
      .run();
  } catch {
    return c.json({ error: 'A paper with this year, programme, specialisation, semester, and subject code already exists' }, 409);
  }

  const row = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(id).first<PaperRow>();
  const actor = c.get('user');
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'paper_created',
    entity: 'paper',
    entityId: id,
    detail: { subjectCode, year, programme, semester },
    ipAddress: c.get('clientIp')
  });

  return c.json({ paper: toPaperDTO(row!) }, 201);
});

adminRoutes.get('/papers/:id', async (c) => {
  const structure = await loadPaperStructure(c.env.DB, c.req.param('id'));
  if (!structure) return c.json({ error: 'Paper not found' }, 404);
  return c.json(structure);
});

adminRoutes.patch('/papers/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(id).first<PaperRow>();
  if (!existing) return c.json({ error: 'Paper not found' }, 404);

  const body = await c.req.json<{
    year?: string;
    programme?: string;
    specialisation?: string;
    semester?: string;
    subjectCode?: string;
    subjectName?: string;
    maxHalfMarks?: number;
    expectedBookletCount?: number;
    minSeconds?: number;
    annotateOn?: boolean;
    commentOn?: boolean;
  }>().catch(() => null);

  if (!body) return c.json({ error: 'Invalid request body' }, 400);

  const isLocked = existing.status !== 'draft';
  if (
    isLocked &&
    (body.year !== undefined ||
      body.programme !== undefined ||
      body.specialisation !== undefined ||
      body.semester !== undefined ||
      body.subjectCode !== undefined ||
      body.maxHalfMarks !== undefined)
  ) {
    return c.json({ error: 'Paper metadata is locked after first booklet assignment' }, 409);
  }

  const year = body.year !== undefined ? body.year.trim() : existing.year;
  const programme = body.programme !== undefined ? body.programme.trim() : existing.programme;
  const specialisation = body.specialisation !== undefined ? body.specialisation.trim() : existing.specialisation;
  const semester = body.semester !== undefined ? body.semester.trim() : existing.semester;
  const subjectCode = body.subjectCode !== undefined ? body.subjectCode.trim().toUpperCase() : existing.subject_code;
  const subjectName = body.subjectName !== undefined ? body.subjectName.trim() : existing.subject_name;
  const maxHalfMarks = body.maxHalfMarks !== undefined ? body.maxHalfMarks : existing.max_half_marks;
  const expectedBookletCount =
    body.expectedBookletCount !== undefined ? body.expectedBookletCount : existing.expected_booklet_count;
  const minSeconds = body.minSeconds !== undefined ? body.minSeconds : existing.min_seconds;
  const annotateOn = body.annotateOn !== undefined ? (body.annotateOn ? 1 : 0) : existing.annotate_on;
  const commentOn = body.commentOn !== undefined ? (body.commentOn ? 1 : 0) : existing.comment_on;

  await c.env.DB.prepare(
    `UPDATE papers
     SET year = ?, programme = ?, specialisation = ?, semester = ?, subject_code = ?, subject_name = ?,
         max_half_marks = ?, expected_booklet_count = ?, min_seconds = ?, annotate_on = ?, comment_on = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  )
    .bind(
      year,
      programme,
      specialisation,
      semester,
      subjectCode,
      subjectName,
      maxHalfMarks,
      expectedBookletCount,
      minSeconds,
      annotateOn,
      commentOn,
      id
    )
    .run();

  const updated = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(id).first<PaperRow>();
  return c.json({ paper: toPaperDTO(updated!) });
});

adminRoutes.get('/papers/:id/structure', async (c) => {
  const structure = await loadPaperStructure(c.env.DB, c.req.param('id'));
  if (!structure) return c.json({ error: 'Paper not found' }, 404);
  return c.json(structure);
});

adminRoutes.put('/papers/:id/structure', async (c) => {
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (paper.status !== 'draft') {
    return c.json({ error: 'Paper structure is locked after first booklet assignment' }, 409);
  }

  const body = await c.req.json<{
    sections: Array<{ id: string; name: string; answerAnyN: number | null; sortOrder: number }>;
    questions: Array<{
      id: string;
      sectionId: string;
      parentId: string | null;
      number: string;
      maxHalfMarks: number;
      text?: string;
      shortAnswer?: string;
      paperPage?: number | null;
      keyPage?: number | null;
      sortOrder: number;
    }>;
  }>().catch(() => null);

  if (!body || !Array.isArray(body.sections) || !Array.isArray(body.questions)) {
    return c.json({ error: 'sections and questions arrays are required' }, 400);
  }

  const validation = validatePaperStructure(body.sections, body.questions);
  if (!validation.ok) {
    return c.json({ error: validation.errors[0], errors: validation.errors }, 400);
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM questions WHERE paper_id = ?').bind(paperId),
    c.env.DB.prepare('DELETE FROM paper_sections WHERE paper_id = ?').bind(paperId)
  ];

  for (const s of body.sections) {
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO paper_sections (id, paper_id, name, answer_any_n, sort_order) VALUES (?, ?, ?, ?, ?)'
      ).bind(s.id, paperId, s.name.trim(), s.answerAnyN, s.sortOrder)
    );
  }

  // Insert parents before children to satisfy parent_id FK
  const parents = body.questions.filter((q) => q.parentId === null);
  const children = body.questions.filter((q) => q.parentId !== null);
  for (const q of [...parents, ...children]) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        q.id,
        paperId,
        q.sectionId,
        q.parentId,
        q.number.trim(),
        q.maxHalfMarks,
        (q.text ?? '').trim(),
        (q.shortAnswer ?? '').trim(),
        q.paperPage ?? null,
        q.keyPage ?? null,
        q.sortOrder
      )
    );
  }

  if (validation.computedMaxHalfMarks > 0) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE papers SET max_half_marks = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).bind(validation.computedMaxHalfMarks, paperId)
    );
  }

  await c.env.DB.batch(stmts);

  const actor = c.get('user');
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'paper_structure_updated',
    entity: 'paper',
    entityId: paperId,
    detail: { sectionCount: body.sections.length, questionCount: body.questions.length },
    ipAddress: c.get('clientIp')
  });

  const structure = await loadPaperStructure(c.env.DB, paperId);
  return c.json(structure);
});

interface RawQuestionImportRow {
  rowNumber?: unknown;
  sectionName?: unknown;
  answerAnyN?: unknown;
  number?: unknown;
  parentNumber?: unknown;
  maxMarks?: unknown;
  text?: unknown;
  shortAnswer?: unknown;
  paperPage?: unknown;
  keyPage?: unknown;
}

function validateQuestionImportRows(rawRows: RawQuestionImportRow[]): QuestionImportPreviewResult {
  const rows: QuestionImportPreviewRow[] = [];
  const seenNumbers = new Set<string>();
  const parentNumbers = new Set<string>();

  const normalized = rawRows.map((raw, idx) => {
    const rowNumber = typeof raw.rowNumber === 'number' ? raw.rowNumber : idx + 2;
    const sectionName = typeof raw.sectionName === 'string' ? raw.sectionName.trim() : '';
    const answerAnyN =
      raw.answerAnyN === null || raw.answerAnyN === undefined || raw.answerAnyN === ''
        ? null
        : Number(raw.answerAnyN);
    const number = typeof raw.number === 'string' || typeof raw.number === 'number'
      ? String(raw.number).trim()
      : '';
    const parentNumber =
      raw.parentNumber === null || raw.parentNumber === undefined || String(raw.parentNumber).trim() === ''
        ? null
        : String(raw.parentNumber).trim();
    const maxMarks = Number(raw.maxMarks);
    const text = typeof raw.text === 'string' ? raw.text.trim() : '';
    const shortAnswer = typeof raw.shortAnswer === 'string' ? raw.shortAnswer.trim() : '';
    const paperPage =
      raw.paperPage === null || raw.paperPage === undefined || raw.paperPage === ''
        ? null
        : Number(raw.paperPage);
    const keyPage =
      raw.keyPage === null || raw.keyPage === undefined || raw.keyPage === ''
        ? null
        : Number(raw.keyPage);

    if (!parentNumber && number) {
      parentNumbers.add(number);
    }

    return {
      rowNumber,
      sectionName,
      answerAnyN,
      number,
      parentNumber,
      maxMarks,
      text,
      shortAnswer,
      paperPage,
      keyPage
    };
  });

  for (const item of normalized) {
    const errors: string[] = [];
    if (!item.sectionName) errors.push('Section name is required');
    if (item.answerAnyN !== null && (!Number.isInteger(item.answerAnyN) || item.answerAnyN < 1)) {
      errors.push('AnswerAnyN must be blank or a positive integer');
    }
    if (!item.number) {
      errors.push('Question number is required');
    } else if (seenNumbers.has(item.number)) {
      errors.push(`Duplicate question number "${item.number}"`);
    } else {
      seenNumbers.add(item.number);
    }
    if (item.parentNumber && !parentNumbers.has(item.parentNumber)) {
      errors.push(`Parent question "${item.parentNumber}" not found as a top-level question`);
    }
    if (Number.isNaN(item.maxMarks) || item.maxMarks < 0 || !Number.isInteger(Math.round(item.maxMarks * 2))) {
      errors.push('MaxMarks must be a non-negative number in 0.5 increments');
    } else if (Math.abs(item.maxMarks * 2 - Math.round(item.maxMarks * 2)) > 1e-6) {
      errors.push('MaxMarks must be in 0.5 increments');
    }
    if (item.paperPage !== null && (!Number.isInteger(item.paperPage) || item.paperPage < 1)) {
      errors.push('PaperPage must be a positive integer');
    }
    if (item.keyPage !== null && (!Number.isInteger(item.keyPage) || item.keyPage < 1)) {
      errors.push('KeyPage must be a positive integer');
    }
    rows.push({ ...item, errors });
  }

  const errorCount = rows.filter((r) => r.errors.length > 0).length;
  return {
    valid: rows.length > 0 && errorCount === 0,
    totalRows: rows.length,
    validCount: rows.length - errorCount,
    errorCount,
    rows
  };
}

adminRoutes.post('/papers/:id/questions/import/preview', async (c) => {
  const body = await c.req.json<{ rows?: RawQuestionImportRow[] }>().catch(() => null);
  if (!body || !Array.isArray(body.rows)) {
    return c.json({ error: 'rows array is required' }, 400);
  }
  return c.json(validateQuestionImportRows(body.rows));
});

adminRoutes.post('/papers/:id/questions/import/commit', async (c) => {
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (paper.status !== 'draft') {
    return c.json({ error: 'Paper structure is locked after first booklet assignment' }, 409);
  }

  const body = await c.req.json<{ rows?: RawQuestionImportRow[] }>().catch(() => null);
  if (!body || !Array.isArray(body.rows)) {
    return c.json({ error: 'rows array is required' }, 400);
  }

  const preview = validateQuestionImportRows(body.rows);
  if (!preview.valid) {
    return c.json({ error: 'Question import has validation errors', preview }, 400);
  }

  const sectionMap = new Map<string, { id: string; name: string; answerAnyN: number | null; sortOrder: number }>();
  for (const r of preview.rows) {
    if (!sectionMap.has(r.sectionName)) {
      sectionMap.set(r.sectionName, {
        id: crypto.randomUUID(),
        name: r.sectionName,
        answerAnyN: r.answerAnyN,
        sortOrder: sectionMap.size + 1
      });
    }
  }

  const questionIdByNumber = new Map<string, string>();
  for (const r of preview.rows) {
    questionIdByNumber.set(r.number, crypto.randomUUID());
  }

  const sections = Array.from(sectionMap.values());
  const questions = preview.rows.map((r, idx) => ({
    id: questionIdByNumber.get(r.number)!,
    sectionId: sectionMap.get(r.sectionName)!.id,
    parentId: r.parentNumber ? questionIdByNumber.get(r.parentNumber)! : null,
    number: r.number,
    maxHalfMarks: Math.round(r.maxMarks * 2),
    text: r.text,
    shortAnswer: r.shortAnswer,
    paperPage: r.paperPage,
    keyPage: r.keyPage,
    sortOrder: idx + 1
  }));

  const validation = validatePaperStructure(sections, questions);
  if (!validation.ok) {
    return c.json({ error: validation.errors[0], errors: validation.errors }, 400);
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM questions WHERE paper_id = ?').bind(paperId),
    c.env.DB.prepare('DELETE FROM paper_sections WHERE paper_id = ?').bind(paperId)
  ];

  for (const s of sections) {
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO paper_sections (id, paper_id, name, answer_any_n, sort_order) VALUES (?, ?, ?, ?, ?)'
      ).bind(s.id, paperId, s.name, s.answerAnyN, s.sortOrder)
    );
  }

  const parents = questions.filter((q) => q.parentId === null);
  const children = questions.filter((q) => q.parentId !== null);
  for (const q of [...parents, ...children]) {
    stmts.push(
      c.env.DB.prepare(
        `INSERT INTO questions (id, paper_id, section_id, parent_id, number, max_half_marks, text, short_answer, paper_page, key_page, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        q.id,
        paperId,
        q.sectionId,
        q.parentId,
        q.number,
        q.maxHalfMarks,
        q.text,
        q.shortAnswer,
        q.paperPage,
        q.keyPage,
        q.sortOrder
      )
    );
  }

  if (validation.computedMaxHalfMarks > 0) {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE papers SET max_half_marks = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).bind(validation.computedMaxHalfMarks, paperId)
    );
  }

  await c.env.DB.batch(stmts);
  const structure = await loadPaperStructure(c.env.DB, paperId);
  return c.json(structure, 201);
});

// ==================== STUDENTS (Phase 2) ====================

adminRoutes.get('/students', async (c) => {
  const q = c.req.query('q')?.trim() ?? '';
  const rows = q
    ? await c.env.DB.prepare(
        `SELECT * FROM students WHERE register_no LIKE ? OR name LIKE ? ORDER BY register_no ASC LIMIT 200`
      )
        .bind(`%${q}%`, `%${q}%`)
        .all<{ id: string; register_no: string; name: string; programme: string; semester: string; created_at: string }>()
    : await c.env.DB.prepare('SELECT * FROM students ORDER BY register_no ASC LIMIT 500').all<{
        id: string;
        register_no: string;
        name: string;
        programme: string;
        semester: string;
        created_at: string;
      }>();

  return c.json({
    students: rows.results.map((s) => ({
      id: s.id,
      registerNo: s.register_no,
      name: s.name,
      programme: s.programme,
      semester: s.semester,
      createdAt: s.created_at
    }))
  });
});

interface RawStudentImportRow {
  rowNumber?: unknown;
  registerNo?: unknown;
  name?: unknown;
  programme?: unknown;
  semester?: unknown;
}

async function validateStudentImportRows(
  db: D1Database,
  rawRows: RawStudentImportRow[]
): Promise<StudentImportPreviewResult> {
  const existing = await db.prepare('SELECT register_no FROM students').all<{ register_no: string }>();
  const existingSet = new Set(existing.results.map((r) => r.register_no.toUpperCase()));

  const seen = new Map<string, number[]>();
  const normalized = rawRows.map((raw, idx) => {
    const rowNumber = typeof raw.rowNumber === 'number' ? raw.rowNumber : idx + 2;
    const registerNo =
      typeof raw.registerNo === 'string' || typeof raw.registerNo === 'number'
        ? String(raw.registerNo).trim().toUpperCase()
        : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const programme = typeof raw.programme === 'string' ? raw.programme.trim() : '';
    const semester = typeof raw.semester === 'string' || typeof raw.semester === 'number'
      ? String(raw.semester).trim()
      : '';
    if (registerNo) {
      const list = seen.get(registerNo) ?? [];
      list.push(rowNumber);
      seen.set(registerNo, list);
    }
    return { rowNumber, registerNo, name, programme, semester };
  });

  const rows: StudentImportPreviewRow[] = normalized.map((item) => {
    const errors: string[] = [];
    if (!item.registerNo) errors.push('Register number is required');
    else {
      const occ = seen.get(item.registerNo) ?? [];
      if (occ.length > 1) errors.push(`Duplicate register number in file (rows ${occ.join(', ')})`);
      if (existingSet.has(item.registerNo)) errors.push('Register number already exists');
    }
    if (item.name.length < 2) errors.push('Student name is required (min 2 characters)');
    return { ...item, errors };
  });

  const errorCount = rows.filter((r) => r.errors.length > 0).length;
  return {
    valid: rows.length > 0 && errorCount === 0,
    totalRows: rows.length,
    validCount: rows.length - errorCount,
    errorCount,
    rows
  };
}

adminRoutes.post('/students/import/preview', async (c) => {
  const body = await c.req.json<{ rows?: RawStudentImportRow[] }>().catch(() => null);
  if (!body || !Array.isArray(body.rows)) {
    return c.json({ error: 'rows array is required' }, 400);
  }
  return c.json(await validateStudentImportRows(c.env.DB, body.rows));
});

adminRoutes.post('/students/import/commit', async (c) => {
  const body = await c.req.json<{ rows?: RawStudentImportRow[] }>().catch(() => null);
  if (!body || !Array.isArray(body.rows)) {
    return c.json({ error: 'rows array is required' }, 400);
  }
  const preview = await validateStudentImportRows(c.env.DB, body.rows);
  if (!preview.valid) {
    return c.json({ error: 'Student import has validation errors', preview }, 400);
  }

  const stmts = preview.rows.map((r) =>
    c.env.DB.prepare(
      'INSERT INTO students (id, register_no, name, programme, semester) VALUES (?, ?, ?, ?, ?)'
    ).bind(crypto.randomUUID(), r.registerNo, r.name, r.programme, r.semester)
  );
  await c.env.DB.batch(stmts);

  const actor = c.get('user');
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'students_imported',
    entity: 'student',
    entityId: 'batch',
    detail: { count: preview.rows.length },
    ipAddress: c.get('clientIp')
  });

  return c.json({ importedCount: preview.rows.length }, 201);
});

// ==================== SCAN ASSIGNMENTS & REVIEWER MAPS (Phase 2) ====================

adminRoutes.get('/scan-assignments', async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT sa.*, u.name AS user_name, u.mobile AS user_mobile
     FROM scan_assignments sa
     JOIN users u ON u.id = sa.user_id
     ORDER BY sa.year DESC, sa.programme ASC, sa.semester ASC, u.name ASC`
  ).all<{
    id: string;
    year: string;
    programme: string;
    semester: string;
    user_id: string;
    user_name: string;
    user_mobile: string;
    created_at: string;
  }>();

  return c.json({
    assignments: rows.results.map((r) => ({
      id: r.id,
      year: r.year,
      programme: r.programme,
      semester: r.semester,
      userId: r.user_id,
      userName: r.user_name,
      userMobile: r.user_mobile,
      createdAt: r.created_at
    }))
  });
});

adminRoutes.put('/scan-assignments', async (c) => {
  const body = await c.req.json<{
    year?: string;
    programme?: string;
    semester?: string;
    userIds?: string[];
  }>().catch(() => null);

  const year = body?.year?.trim() ?? '';
  const programme = body?.programme?.trim() ?? '';
  const semester = body?.semester?.trim() ?? '';
  const userIds = Array.isArray(body?.userIds) ? Array.from(new Set(body.userIds)) : null;

  if (!year || !programme || !semester || !userIds) {
    return c.json({ error: 'year, programme, semester, and userIds are required' }, 400);
  }

  for (const uid of userIds) {
    const u = await c.env.DB.prepare('SELECT id, role FROM users WHERE id = ? AND active = 1')
      .bind(uid)
      .first<{ id: string; role: Role }>();
    if (!u || u.role !== 'scan_team') {
      return c.json({ error: `User ${uid} is not an active scan_team member` }, 400);
    }
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM scan_assignments WHERE year = ? AND programme = ? AND semester = ?')
      .bind(year, programme, semester)
  ];
  for (const uid of userIds) {
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO scan_assignments (id, year, programme, semester, user_id) VALUES (?, ?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), year, programme, semester, uid)
    );
  }
  await c.env.DB.batch(stmts);

  return c.json({ ok: true, count: userIds.length });
});

adminRoutes.get('/papers/:id/reviewer-maps', async (c) => {
  const paperId = c.req.param('id');
  const rows = await c.env.DB.prepare(
    `SELECT rm.*, vu.name AS valuator_name, vu.mobile AS valuator_mobile,
            ru.name AS reviewer_name, ru.mobile AS reviewer_mobile
     FROM reviewer_maps rm
     JOIN users vu ON vu.id = rm.valuator_id
     JOIN users ru ON ru.id = rm.reviewer_id
     WHERE rm.paper_id = ?
     ORDER BY vu.name ASC`
  )
    .bind(paperId)
    .all<{
      id: string;
      paper_id: string;
      valuator_id: string;
      valuator_name: string;
      valuator_mobile: string;
      reviewer_id: string;
      reviewer_name: string;
      reviewer_mobile: string;
    }>();

  return c.json({
    maps: rows.results.map((r) => ({
      id: r.id,
      paperId: r.paper_id,
      valuatorId: r.valuator_id,
      valuatorName: r.valuator_name,
      valuatorMobile: r.valuator_mobile,
      reviewerId: r.reviewer_id,
      reviewerName: r.reviewer_name,
      reviewerMobile: r.reviewer_mobile
    }))
  });
});

adminRoutes.put('/papers/:id/reviewer-maps', async (c) => {
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT id FROM papers WHERE id = ?').bind(paperId).first();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);

  const body = await c.req.json<{
    mappings?: Array<{ valuatorId: string; reviewerId: string }>;
  }>().catch(() => null);

  if (!body || !Array.isArray(body.mappings)) {
    return c.json({ error: 'mappings array is required' }, 400);
  }

  for (const m of body.mappings) {
    const val = await c.env.DB.prepare('SELECT id, role FROM users WHERE id = ? AND active = 1')
      .bind(m.valuatorId)
      .first<{ id: string; role: Role }>();
    const rev = await c.env.DB.prepare('SELECT id, role FROM users WHERE id = ? AND active = 1')
      .bind(m.reviewerId)
      .first<{ id: string; role: Role }>();
    if (!val || val.role !== 'valuator') {
      return c.json({ error: `Invalid active valuator: ${m.valuatorId}` }, 400);
    }
    if (!rev || rev.role !== 'reviewer') {
      return c.json({ error: `Invalid active reviewer: ${m.reviewerId}` }, 400);
    }
  }

  const stmts: D1PreparedStatement[] = [
    c.env.DB.prepare('DELETE FROM reviewer_maps WHERE paper_id = ?').bind(paperId)
  ];
  for (const m of body.mappings) {
    stmts.push(
      c.env.DB.prepare(
        'INSERT INTO reviewer_maps (id, paper_id, valuator_id, reviewer_id) VALUES (?, ?, ?, ?)'
      ).bind(crypto.randomUUID(), paperId, m.valuatorId, m.reviewerId)
    );
  }
  await c.env.DB.batch(stmts);
  return c.json({ ok: true, count: body.mappings.length });
});

// ==================== BOOKLETS, ASSIGNMENT, REASSIGNMENT, RELEASE (Phase 3 & 6) ====================

adminRoutes.get('/papers/:id/booklets', async (c) => {
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);

  const rows = await c.env.DB.prepare(
    `SELECT b.*, vu.name AS valuator_name, ru.name AS reviewer_name,
            s.register_no, s.name AS student_name
     FROM booklets b
     LEFT JOIN users vu ON vu.id = b.valuator_id
     LEFT JOIN users ru ON ru.id = b.reviewer_id
     LEFT JOIN students s ON s.id = b.student_id
     WHERE b.paper_id = ?
     ORDER BY b.created_at DESC`
  )
    .bind(paperId)
    .all<BookletRow>();

  return c.json({
    booklets: rows.results.map((r) => toBookletSummaryDTO(r, 'moderator', paper.status))
  });
});

adminRoutes.post('/papers/:id/assign', async (c) => {
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);

  const qCount = await c.env.DB.prepare('SELECT COUNT(*) AS cnt FROM questions WHERE paper_id = ?')
    .bind(paperId)
    .first<{ cnt: number }>();
  if (!qCount || qCount.cnt === 0) {
    return c.json({ error: 'Paper must have questions configured before assigning booklets' }, 400);
  }

  const body = await c.req.json<{
    mode?: 'equal' | 'manual';
    valuatorIds?: string[];
    assignments?: Array<{ bookletId: string; valuatorId: string }>;
  }>().catch(() => null);

  if (!body || (body.mode !== 'equal' && body.mode !== 'manual')) {
    return c.json({ error: 'mode ("equal" or "manual") is required' }, 400);
  }

  const revMapRows = await c.env.DB.prepare(
    'SELECT valuator_id, reviewer_id FROM reviewer_maps WHERE paper_id = ?'
  )
    .bind(paperId)
    .all<{ valuator_id: string; reviewer_id: string }>();
  const reviewerByValuator = new Map(revMapRows.results.map((r) => [r.valuator_id, r.reviewer_id]));

  let pairs: Array<{ bookletId: string; valuatorId: string }> = [];

  if (body.mode === 'equal') {
    const valuatorIds = Array.isArray(body.valuatorIds) ? Array.from(new Set(body.valuatorIds)) : [];
    if (valuatorIds.length === 0) {
      return c.json({ error: 'valuatorIds array is required for equal-split assignment' }, 400);
    }
    const readyRows = await c.env.DB.prepare(
      `SELECT id FROM booklets WHERE paper_id = ? AND state = 'ready' ORDER BY created_at ASC`
    )
      .bind(paperId)
      .all<{ id: string }>();
    if (readyRows.results.length === 0) {
      return c.json({ error: 'No ready booklets available to assign' }, 400);
    }
    pairs = readyRows.results.map((b, idx) => ({
      bookletId: b.id,
      valuatorId: valuatorIds[idx % valuatorIds.length]!
    }));
  } else {
    if (!Array.isArray(body.assignments) || body.assignments.length === 0) {
      return c.json({ error: 'assignments array is required for manual assignment' }, 400);
    }
    pairs = body.assignments;
  }

  const actor = c.get('user');
  const stmts: D1PreparedStatement[] = [];
  const notifiedCountByValuator = new Map<string, number>();

  for (const pair of pairs) {
    const b = await c.env.DB.prepare('SELECT id, state, dummy_code FROM booklets WHERE id = ? AND paper_id = ?')
      .bind(pair.bookletId, paperId)
      .first<{ id: string; state: 'ready'; dummy_code: string }>();
    if (!b) return c.json({ error: `Booklet ${pair.bookletId} not found on this paper` }, 404);
    try {
      assertTransitionBooklet(b.state, 'assigned', 'moderator');
    } catch {
      return c.json({ error: `Booklet ${b.dummy_code} is in state "${b.state}" and cannot be assigned` }, 409);
    }

    const reviewerId = reviewerByValuator.get(pair.valuatorId);
    if (!reviewerId) {
      return c.json(
        { error: `Valuator ${pair.valuatorId} does not have a mapped reviewer for this paper` },
        400
      );
    }

    stmts.push(
      c.env.DB.prepare(
        `UPDATE booklets
         SET state = 'assigned', valuator_id = ?, reviewer_id = ?,
             assigned_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      ).bind(pair.valuatorId, reviewerId, pair.bookletId)
    );
    notifiedCountByValuator.set(pair.valuatorId, (notifiedCountByValuator.get(pair.valuatorId) ?? 0) + 1);
  }

  if (paper.status === 'draft') {
    stmts.push(
      c.env.DB.prepare(
        `UPDATE papers SET status = 'locked', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
      ).bind(paperId)
    );
  }

  await c.env.DB.batch(stmts);

  for (const [valId, count] of notifiedCountByValuator.entries()) {
    await createNotification(
      c.env.DB,
      valId,
      'booklet_assigned',
      null,
      `${count} booklet(s) assigned for ${paper.subject_code} (${paper.subject_name}).`
    );
  }

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'booklets_assigned',
    entity: 'paper',
    entityId: paperId,
    detail: { mode: body.mode, count: pairs.length },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, assignedCount: pairs.length });
});

adminRoutes.post('/booklets/:id/reassign', async (c) => {
  const bookletId = c.req.param('id');
  const body = await c.req.json<{ valuatorId?: string }>().catch(() => null);
  const newValuatorId = body?.valuatorId?.trim() ?? '';
  if (!newValuatorId) return c.json({ error: 'valuatorId is required' }, 400);

  const booklet = await c.env.DB.prepare('SELECT * FROM booklets WHERE id = ?')
    .bind(bookletId)
    .first<BookletRow>();
  if (!booklet) return c.json({ error: 'Booklet not found' }, 404);
  if (booklet.state === 'approved' || booklet.state === 'published') {
    return c.json({ error: 'Cannot reassign an approved or published booklet' }, 409);
  }

  const val = await c.env.DB.prepare('SELECT id, role FROM users WHERE id = ? AND active = 1')
    .bind(newValuatorId)
    .first<{ id: string; role: Role }>();
  if (!val || val.role !== 'valuator') {
    return c.json({ error: 'Target user must be an active valuator' }, 400);
  }

  const revMap = await c.env.DB.prepare(
    'SELECT reviewer_id FROM reviewer_maps WHERE paper_id = ? AND valuator_id = ?'
  )
    .bind(booklet.paper_id, newValuatorId)
    .first<{ reviewer_id: string }>();
  if (!revMap) {
    return c.json({ error: 'Target valuator does not have a mapped reviewer for this paper' }, 400);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM marks WHERE booklet_id = ?').bind(bookletId),
    c.env.DB.prepare('DELETE FROM page_views WHERE booklet_id = ?').bind(bookletId),
    c.env.DB.prepare('DELETE FROM annotations WHERE booklet_id = ?').bind(bookletId),
    c.env.DB.prepare(
      `UPDATE booklets
       SET state = 'assigned', valuator_id = ?, reviewer_id = ?,
           active_seconds = 0, last_heartbeat_at = NULL, last_session_id = NULL,
           total_half_marks = 0, row_version = row_version + 1,
           assigned_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
           submitted_at = NULL,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`
    ).bind(newValuatorId, revMap.reviewer_id, bookletId)
  ]);

  await createNotification(
    c.env.DB,
    newValuatorId,
    'booklet_assigned',
    bookletId,
    `Booklet ${booklet.dummy_code} was reassigned to you.`
  );

  const actor = c.get('user');
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'booklet_reassigned',
    entity: 'booklet',
    entityId: bookletId,
    detail: { previousValuatorId: booklet.valuator_id, newValuatorId },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true });
});

adminRoutes.get('/booklets/:id', async (c) => {
  const actor = c.get('user');
  const workspace = await loadBookletWorkspace(c.env.DB, c.req.param('id'), 'moderator', actor.id, {
    includeHistory: true,
    includeCover: false
  });
  if (!workspace) return c.json({ error: 'Booklet not found' }, 404);
  return c.json(workspace);
});

adminRoutes.get('/booklets/:id/pages/:pageId', async (c) => {
  const page = await c.env.DB.prepare(
    'SELECT r2_key, is_cover FROM booklet_pages WHERE id = ? AND booklet_id = ?'
  )
    .bind(c.req.param('pageId'), c.req.param('id'))
    .first<{ r2_key: string; is_cover: number }>();

  if (!page) return c.json({ error: 'Page not found' }, 404);
  if (page.is_cover === 1) return c.json({ error: 'Cover page is restricted' }, 403);
  return streamR2Object(c, page.r2_key, 'image/webp');
});

adminRoutes.get('/papers/:id/files/:kind', async (c) => {
  const kind = c.req.param('kind');
  if (kind !== 'question_paper' && kind !== 'answer_key') {
    return c.json({ error: 'Invalid file kind' }, 400);
  }
  const file = await c.env.DB.prepare('SELECT r2_key FROM paper_files WHERE paper_id = ? AND kind = ?')
    .bind(c.req.param('id'), kind)
    .first<{ r2_key: string }>();
  if (!file) return c.json({ error: 'Reference file not uploaded' }, 404);
  return streamR2Object(c, file.r2_key, 'application/pdf');
});

adminRoutes.post('/papers/:id/files', async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT id FROM papers WHERE id = ?').bind(paperId).first();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);

  const form = await c.req.formData().catch(() => null);
  if (!form) return c.json({ error: 'Multipart form data required' }, 400);

  const kind = form.get('kind');
  const file = form.get('file');
  if (kind !== 'question_paper' && kind !== 'answer_key') {
    return c.json({ error: 'kind must be "question_paper" or "answer_key"' }, 400);
  }
  if (!(file instanceof File)) {
    return c.json({ error: 'PDF file is required' }, 400);
  }

  const folder = kind === 'question_paper' ? 'question-paper' : 'answer-key';
  const r2Key = `papers/${paperId}/${folder}/v${Date.now()}.pdf`;
  await c.env.R2.put(r2Key, await file.arrayBuffer(), {
    httpMetadata: { contentType: 'application/pdf' }
  });

  const existing = await c.env.DB.prepare('SELECT id FROM paper_files WHERE paper_id = ? AND kind = ?')
    .bind(paperId, kind)
    .first<{ id: string }>();

  if (existing) {
    await c.env.DB.prepare(
      'UPDATE paper_files SET r2_key = ?, filename = ?, uploaded_by = ? WHERE id = ?'
    )
      .bind(r2Key, file.name, actor.id, existing.id)
      .run();
  } else {
    await c.env.DB.prepare(
      'INSERT INTO paper_files (id, paper_id, kind, r2_key, filename, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(crypto.randomUUID(), paperId, kind, r2Key, file.name, actor.id)
      .run();
  }

  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'paper_file_uploaded',
    entity: 'paper',
    entityId: paperId,
    detail: { kind, filename: file.name },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, kind, filename: file.name }, 201);
});

adminRoutes.post('/papers/:id/release', async (c) => {
  const paperId = c.req.param('id');
  const paper = await c.env.DB.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paper) return c.json({ error: 'Paper not found' }, 404);
  if (paper.status === 'released' || paper.status === 'published') {
    return c.json({ error: `Paper is already ${paper.status}` }, 409);
  }

  const counts = await c.env.DB.prepare(
    `SELECT COUNT(*) AS total,
            SUM(CASE WHEN state = 'approved' THEN 1 ELSE 0 END) AS approved
     FROM booklets WHERE paper_id = ?`
  )
    .bind(paperId)
    .first<{ total: number; approved: number }>();

  if (!counts || counts.total === 0) {
    return c.json({ error: 'Cannot release a paper with zero uploaded booklets' }, 409);
  }
  if ((counts.approved ?? 0) < counts.total) {
    return c.json(
      { error: `All uploaded booklets must be approved before release (${counts.approved ?? 0}/${counts.total} approved)` },
      409
    );
  }

  await c.env.DB.prepare(
    `UPDATE papers SET status = 'released', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`
  )
    .bind(paperId)
    .run();

  await notifyScanTeamForPaper(
    c.env.DB,
    paper,
    'paper_released',
    null,
    `Paper ${paper.subject_code} (${paper.subject_name}) is released and ready for decoding & publishing.`
  );

  const actor = c.get('user');
  await writeAuditLog(c.env.DB, {
    userId: actor.id,
    action: 'paper_released',
    entity: 'paper',
    entityId: paperId,
    detail: { approvedCount: counts.approved, expectedCount: paper.expected_booklet_count },
    ipAddress: c.get('clientIp')
  });

  return c.json({ ok: true, status: 'released' });
});

