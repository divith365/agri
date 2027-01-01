import type { Context } from 'hono';
import {
  canViewMarks,
  canViewRegisterNumber,
  evaluateBookletMarks,
  validateMarkInput,
  type AnnotationStroke,
  type BookletCommentDTO,
  type BookletPageDTO,
  type BookletState,
  type BookletSummaryDTO,
  type BookletWorkspaceDTO,
  type MarkEntryInput,
  type MarkHistoryDTO,
  type PageAnnotationDTO,
  type PaperDTO,
  type PaperSectionDTO,
  type PaperStatus,
  type QuestionDTO,
  type Role
} from '@agri/shared';
import type { AppEnv } from '../env';

export interface PaperRow {
  id: string;
  year: string;
  programme: string;
  specialisation: string;
  semester: string;
  subject_code: string;
  subject_name: string;
  max_half_marks: number;
  expected_booklet_count: number;
  min_seconds: number;
  annotate_on: number;
  comment_on: number;
  status: PaperStatus;
  created_at: string;
  updated_at: string;
}

export interface BookletRow {
  id: string;
  paper_id: string;
  student_id: string;
  dummy_code: string;
  state: BookletState;
  valuator_id: string | null;
  reviewer_id: string | null;
  uploaded_by: string;
  original_pdf_r2_key: string;
  page_count: number;
  active_seconds: number;
  last_heartbeat_at: string | null;
  last_session_id: string | null;
  total_half_marks: number;
  row_version: number;
  assigned_at: string | null;
  submitted_at: string | null;
  approved_at: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  valuator_name?: string | null;
  reviewer_name?: string | null;
  register_no?: string | null;
  student_name?: string | null;
  subject_code?: string;
  subject_name?: string;
  min_seconds?: number;
  max_half_marks?: number;
}

export function toPaperDTO(row: PaperRow): PaperDTO {
  return {
    id: row.id,
    year: row.year,
    programme: row.programme,
    specialisation: row.specialisation,
    semester: row.semester,
    subjectCode: row.subject_code,
    subjectName: row.subject_name,
    maxHalfMarks: row.max_half_marks,
    expectedBookletCount: row.expected_booklet_count,
    minSeconds: row.min_seconds,
    annotateOn: row.annotate_on === 1,
    commentOn: row.comment_on === 1,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function toBookletSummaryDTO(
  row: BookletRow,
  viewerRole: Role,
  paperStatus: PaperStatus
): BookletSummaryDTO {
  const showReg = canViewRegisterNumber(viewerRole, row.state);
  const showMarks = canViewMarks(viewerRole, paperStatus);
  return {
    id: row.id,
    paperId: row.paper_id,
    dummyCode: row.dummy_code,
    state: row.state,
    pageCount: row.page_count,
    valuatorId: row.valuator_id,
    valuatorName: row.valuator_name ?? null,
    reviewerId: row.reviewer_id,
    reviewerName: row.reviewer_name ?? null,
    activeSeconds: row.active_seconds,
    totalHalfMarks: showMarks ? row.total_half_marks : null,
    maxHalfMarks: row.max_half_marks,
    rowVersion: row.row_version,
    registerNo: showReg ? (row.register_no ?? null) : null,
    studentName: showReg ? (row.student_name ?? null) : null,
    assignedAt: row.assigned_at,
    submittedAt: row.submitted_at,
    approvedAt: row.approved_at,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    subjectCode: row.subject_code,
    subjectName: row.subject_name,
    minSeconds: row.min_seconds
  };
}

export async function loadPaperStructure(db: D1Database, paperId: string): Promise<{
  paper: PaperDTO;
  sections: PaperSectionDTO[];
  questions: QuestionDTO[];
} | null> {
  const paperRow = await db.prepare('SELECT * FROM papers WHERE id = ?').bind(paperId).first<PaperRow>();
  if (!paperRow) return null;

  const files = await db
    .prepare('SELECT kind FROM paper_files WHERE paper_id = ?')
    .bind(paperId)
    .all<{ kind: string }>();
  const fileKinds = new Set(files.results.map((f) => f.kind));

  const secRows = await db
    .prepare('SELECT * FROM paper_sections WHERE paper_id = ? ORDER BY sort_order ASC')
    .bind(paperId)
    .all<{ id: string; paper_id: string; name: string; answer_any_n: number | null; sort_order: number }>();

  const qRows = await db
    .prepare('SELECT * FROM questions WHERE paper_id = ? ORDER BY sort_order ASC')
    .bind(paperId)
    .all<{
      id: string;
      paper_id: string;
      section_id: string;
      parent_id: string | null;
      number: string;
      max_half_marks: number;
      text: string;
      short_answer: string;
      paper_page: number | null;
      key_page: number | null;
      sort_order: number;
    }>();

  const paper = toPaperDTO(paperRow);
  paper.hasQuestionPaper = fileKinds.has('question_paper');
  paper.hasAnswerKey = fileKinds.has('answer_key');

  return {
    paper,
    sections: secRows.results.map((s) => ({
      id: s.id,
      paperId: s.paper_id,
      name: s.name,
      answerAnyN: s.answer_any_n,
      sortOrder: s.sort_order
    })),
    questions: qRows.results.map((q) => ({
      id: q.id,
      paperId: q.paper_id,
      sectionId: q.section_id,
      parentId: q.parent_id,
      number: q.number,
      maxHalfMarks: q.max_half_marks,
      text: q.text,
      shortAnswer: q.short_answer,
      paperPage: q.paper_page,
      keyPage: q.key_page,
      sortOrder: q.sort_order
    }))
  };
}

export async function loadBookletWorkspace(
  db: D1Database,
  bookletId: string,
  viewerRole: Role,
  viewerUserId: string,
  options?: { includeHistory?: boolean; includeCover?: boolean }
): Promise<BookletWorkspaceDTO | null> {
  const bRow = await db
    .prepare(
      `SELECT b.*, vu.name AS valuator_name, ru.name AS reviewer_name,
              s.register_no, s.name AS student_name
       FROM booklets b
       LEFT JOIN users vu ON vu.id = b.valuator_id
       LEFT JOIN users ru ON ru.id = b.reviewer_id
       LEFT JOIN students s ON s.id = b.student_id
       WHERE b.id = ?`
    )
    .bind(bookletId)
    .first<BookletRow>();
  if (!bRow) return null;

  const structure = await loadPaperStructure(db, bRow.paper_id);
  if (!structure) return null;

  const pageClause = options?.includeCover ? 'current = 1' : 'current = 1 AND is_cover = 0';
  const pageRows = await db
    .prepare(`SELECT * FROM booklet_pages WHERE booklet_id = ? AND ${pageClause} ORDER BY page_no ASC`)
    .bind(bookletId)
    .all<{
      id: string;
      booklet_id: string;
      page_no: number;
      version: number;
      is_cover: number;
      current: number;
    }>();

  const viewRows = await db
    .prepare('SELECT page_id FROM page_views WHERE booklet_id = ? AND user_id = ?')
    .bind(bookletId, viewerUserId)
    .all<{ page_id: string }>();

  const markRows = await db
    .prepare('SELECT question_id, half_marks, not_answered, start_page, page_order FROM marks WHERE booklet_id = ?')
    .bind(bookletId)
    .all<{
      question_id: string;
      half_marks: number | null;
      not_answered: number;
      start_page: number | null;
      page_order: number;
    }>();

  const marks: MarkEntryInput[] = markRows.results.map((m) => ({
    questionId: m.question_id,
    halfMarks: m.half_marks,
    notAnswered: m.not_answered === 1,
    startPage: m.start_page,
    pageOrder: m.page_order
  }));

  const marksSummary = evaluateBookletMarks(structure.sections, structure.questions, marks);

  const currentPageIds = new Set(pageRows.results.map((p) => p.id));

  const annRows = await db
    .prepare('SELECT page_id, user_id, data, updated_at FROM annotations WHERE booklet_id = ?')
    .bind(bookletId)
    .all<{ page_id: string; user_id: string; data: string; updated_at: string }>();

  const annotations: PageAnnotationDTO[] = annRows.results
    .filter((a) => currentPageIds.has(a.page_id))
    .map((a) => {
      let strokes: AnnotationStroke[] = [];
      try {
        strokes = JSON.parse(a.data) as AnnotationStroke[];
      } catch {
        strokes = [];
      }
      return {
        pageId: a.page_id,
        userId: a.user_id,
        strokes,
        updatedAt: a.updated_at
      };
    });

  const commentRows = await db
    .prepare(
      `SELECT c.id, c.booklet_id, c.page_id, c.user_id, c.kind, c.text, c.created_at,
              u.name AS user_name, u.role AS user_role
       FROM comments c
       JOIN users u ON u.id = c.user_id
       WHERE c.booklet_id = ?
       ORDER BY c.created_at ASC`
    )
    .bind(bookletId)
    .all<{
      id: string;
      booklet_id: string;
      page_id: string | null;
      user_id: string;
      kind: 'page' | 'return';
      text: string;
      created_at: string;
      user_name: string;
      user_role: Role;
    }>();

  const comments: BookletCommentDTO[] = commentRows.results
    .filter((c) => c.page_id === null || currentPageIds.has(c.page_id))
    .map((c) => ({
      id: c.id,
      bookletId: c.booklet_id,
      pageId: c.page_id,
      userId: c.user_id,
      userName: c.user_name,
      userRole: c.user_role,
      kind: c.kind,
      text: c.text,
      createdAt: c.created_at
    }));

  let markHistory: MarkHistoryDTO[] | undefined;
  if (options?.includeHistory) {
    const histRows = await db
      .prepare(
        `SELECT mh.*, q.number AS question_number, u.name AS user_name
         FROM mark_history mh
         JOIN questions q ON q.id = mh.question_id
         JOIN users u ON u.id = mh.user_id
         WHERE mh.booklet_id = ?
         ORDER BY mh.created_at DESC`
      )
      .bind(bookletId)
      .all<{
        id: string;
        question_id: string;
        question_number: string;
        old_half_marks: number | null;
        old_not_answered: number | null;
        new_half_marks: number | null;
        new_not_answered: number;
        user_id: string;
        user_name: string;
        created_at: string;
      }>();
    markHistory = histRows.results.map((h) => ({
      id: h.id,
      questionId: h.question_id,
      questionNumber: h.question_number,
      oldHalfMarks: h.old_half_marks,
      oldNotAnswered: h.old_not_answered === null ? null : h.old_not_answered === 1,
      newHalfMarks: h.new_half_marks,
      newNotAnswered: h.new_not_answered === 1,
      userId: h.user_id,
      userName: h.user_name,
      createdAt: h.created_at
    }));
  }

  const pages: BookletPageDTO[] = pageRows.results.map((p) => ({
    id: p.id,
    bookletId: p.booklet_id,
    pageNo: p.page_no,
    version: p.version,
    isCover: p.is_cover === 1,
    current: p.current === 1
  }));

  return {
    booklet: toBookletSummaryDTO(bRow, viewerRole, structure.paper.status),
    paper: structure.paper,
    sections: structure.sections,
    questions: structure.questions,
    pages,
    viewedPageIds: viewRows.results.map((v) => v.page_id),
    marks,
    marksSummary,
    annotations,
    comments,
    markHistory
  };
}

export async function streamR2Object(
  c: Context<AppEnv>,
  r2Key: string,
  contentType: string
): Promise<Response> {
  const obj = await c.env.R2.get(r2Key);
  if (!obj) {
    return c.json({ error: 'File not found in storage' }, 404);
  }
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(obj.body as BodyInit, { status: 200, headers });
}

export async function createNotification(
  db: D1Database,
  userId: string,
  type: string,
  bookletId: string | null,
  message: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO notifications (id, user_id, type, booklet_id, message)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(crypto.randomUUID(), userId, type, bookletId, message)
    .run();
}

export async function notifyScanTeamForPaper(
  db: D1Database,
  paper: { year: string; programme: string; semester: string },
  type: string,
  bookletId: string | null,
  message: string
): Promise<void> {
  const assigned = await db
    .prepare(
      `SELECT sa.user_id FROM scan_assignments sa
       JOIN users u ON u.id = sa.user_id
       WHERE sa.year = ? AND sa.programme = ? AND sa.semester = ? AND u.active = 1`
    )
    .bind(paper.year, paper.programme, paper.semester)
    .all<{ user_id: string }>();

  for (const row of assigned.results) {
    await createNotification(db, row.user_id, type, bookletId, message);
  }
}

export async function generateDummyCode(db: D1Database): Promise<string> {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (let attempt = 0; attempt < 20; attempt++) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += alphabet[(bytes[i] ?? 0) % alphabet.length];
    }
    const code = `UASD-${suffix}`;
    const existing = await db
      .prepare('SELECT id FROM booklets WHERE dummy_code = ?')
      .bind(code)
      .first<{ id: string }>();
    if (!existing) return code;
  }
  return `UASD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export async function saveAndEvaluateMarks(
  db: D1Database,
  params: {
    bookletId: string;
    paperId: string;
    pageCount: number;
    userId: string;
    entries: MarkEntryInput[];
    expectedRowVersion?: number;
  }
): Promise<
  | { ok: true; rowVersion: number; marksSummary: ReturnType<typeof evaluateBookletMarks> }
  | { ok: false; status: 400 | 409; error: string }
> {
  const booklet = await db
    .prepare('SELECT id, row_version FROM booklets WHERE id = ?')
    .bind(params.bookletId)
    .first<{ id: string; row_version: number }>();
  if (!booklet) {
    return { ok: false, status: 400, error: 'Booklet not found' };
  }
  if (params.expectedRowVersion !== undefined && params.expectedRowVersion !== booklet.row_version) {
    return {
      ok: false,
      status: 409,
      error: 'Booklet was updated in another session or tab. Please reload.'
    };
  }

  const structure = await loadPaperStructure(db, params.paperId);
  if (!structure) {
    return { ok: false, status: 400, error: 'Paper structure not found' };
  }

  const parentIds = new Set(
    structure.questions.filter((q) => q.parentId !== null).map((q) => q.parentId!)
  );
  const questionMap = new Map(structure.questions.map((q) => [q.id, q]));

  const coverRows = await db
    .prepare('SELECT page_no FROM booklet_pages WHERE booklet_id = ? AND current = 1 AND is_cover = 1')
    .bind(params.bookletId)
    .all<{ page_no: number }>();
  const coverPageNos = new Set(coverRows.results.map((c) => c.page_no));

  for (const entry of params.entries) {
    const q = questionMap.get(entry.questionId);
    if (!q) {
      return { ok: false, status: 400, error: `Unknown question ID: ${entry.questionId}` };
    }
    const err = validateMarkInput(q, entry, {
      isLeaf: !parentIds.has(q.id),
      pageCount: params.pageCount,
      coverPageNos
    });
    if (err) {
      return { ok: false, status: 400, error: err };
    }
  }

  const existingMarksRows = await db
    .prepare('SELECT id, question_id, half_marks, not_answered, start_page, page_order FROM marks WHERE booklet_id = ?')
    .bind(params.bookletId)
    .all<{
      id: string;
      question_id: string;
      half_marks: number | null;
      not_answered: number;
      start_page: number | null;
      page_order: number;
    }>();

  const existingByQ = new Map(existingMarksRows.results.map((m) => [m.question_id, m]));
  const stmts: D1PreparedStatement[] = [];

  for (const entry of params.entries) {
    const prev = existingByQ.get(entry.questionId);
    const notAnsInt = entry.notAnswered ? 1 : 0;
    const halfMarks = entry.notAnswered ? null : entry.halfMarks;
    const startPage = entry.notAnswered ? null : entry.startPage;

    if (prev) {
      const changed =
        prev.half_marks !== halfMarks ||
        prev.not_answered !== notAnsInt;
      stmts.push(
        db
          .prepare(
            `UPDATE marks
             SET half_marks = ?, not_answered = ?, start_page = ?, page_order = ?, updated_by = ?,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE id = ?`
          )
          .bind(halfMarks, notAnsInt, startPage, entry.pageOrder ?? 0, params.userId, prev.id)
      );
      if (changed) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO mark_history (id, mark_id, booklet_id, question_id, old_half_marks, old_not_answered, new_half_marks, new_not_answered, user_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              prev.id,
              params.bookletId,
              entry.questionId,
              prev.half_marks,
              prev.not_answered,
              halfMarks,
              notAnsInt,
              params.userId
            )
        );
      }
    } else {
      const markId = crypto.randomUUID();
      stmts.push(
        db
          .prepare(
            `INSERT INTO marks (id, booklet_id, question_id, half_marks, not_answered, start_page, page_order, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            markId,
            params.bookletId,
            entry.questionId,
            halfMarks,
            notAnsInt,
            startPage,
            entry.pageOrder ?? 0,
            params.userId
          )
      );
      if (halfMarks !== null || entry.notAnswered) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO mark_history (id, mark_id, booklet_id, question_id, old_half_marks, old_not_answered, new_half_marks, new_not_answered, user_id)
               VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
            )
            .bind(
              crypto.randomUUID(),
              markId,
              params.bookletId,
              entry.questionId,
              halfMarks,
              notAnsInt,
              params.userId
            )
        );
      }
    }
  }

  if (stmts.length > 0) {
    await db.batch(stmts);
  }

  const allMarkRows = await db
    .prepare('SELECT question_id, half_marks, not_answered, start_page, page_order FROM marks WHERE booklet_id = ?')
    .bind(params.bookletId)
    .all<{
      question_id: string;
      half_marks: number | null;
      not_answered: number;
      start_page: number | null;
      page_order: number;
    }>();

  const allMarks: MarkEntryInput[] = allMarkRows.results.map((m) => ({
    questionId: m.question_id,
    halfMarks: m.half_marks,
    notAnswered: m.not_answered === 1,
    startPage: m.start_page,
    pageOrder: m.page_order
  }));

  const marksSummary = evaluateBookletMarks(structure.sections, structure.questions, allMarks);
  const newRowVersion = booklet.row_version + 1;

  const updateRes = await db
    .prepare(
      `UPDATE booklets
       SET total_half_marks = ?, row_version = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND row_version = ?`
    )
    .bind(marksSummary.totalHalfMarks, newRowVersion, params.bookletId, booklet.row_version)
    .run();

  if (!updateRes.meta.changes) {
    return { ok: false, status: 409, error: 'Concurrent update detected. Please reload.' };
  }

  return { ok: true, rowVersion: newRowVersion, marksSummary };
}
