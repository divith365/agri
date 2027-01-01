import { Hono } from 'hono';
import {
  canViewMarks,
  evaluateBookletMarks,
  type BookletState,
  type DashboardStatsDTO,
  type MarkEntryInput,
  type PaperExportRowDTO
} from '@agri/shared';
import type { AppEnv } from '../env';
import { loadPaperStructure, toPaperDTO, type PaperRow } from '../lib/booklets';
import { requireAuth } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';

export const reportRoutes = new Hono<AppEnv>();

reportRoutes.use('*', requireAuth());

reportRoutes.get('/dashboard', requireRole('moderator'), async (c) => {
  const papersRes = await c.env.DB.prepare('SELECT * FROM papers ORDER BY created_at DESC').all<PaperRow>();
  const bookletsRes = await c.env.DB.prepare(
    'SELECT paper_id, state, valuator_id, COUNT(*) AS cnt FROM booklets GROUP BY paper_id, state, valuator_id'
  ).all<{ paper_id: string; state: BookletState; valuator_id: string | null; cnt: number }>();

  const rescanRes = await c.env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM rescan_requests WHERE status = 'open'`
  ).first<{ cnt: number }>();

  const valuatorsRes = await c.env.DB.prepare(
    `SELECT id, name, mobile FROM users WHERE role = 'valuator' AND active = 1 ORDER BY name ASC`
  ).all<{ id: string; name: string; mobile: string }>();

  const bookletsByState: Record<string, number> = {};
  let totalBooklets = 0;

  const paperAgg = new Map<
    string,
    {
      totalUploaded: number;
      approvedCount: number;
      publishedCount: number;
      inProgressCount: number;
      submittedCount: number;
      rescanCount: number;
    }
  >();

  const valAgg = new Map<
    string,
    { assigned: number; inProgress: number; submitted: number; approved: number; revaluation: number }
  >();

  for (const row of bookletsRes.results) {
    totalBooklets += row.cnt;
    bookletsByState[row.state] = (bookletsByState[row.state] ?? 0) + row.cnt;

    const p = paperAgg.get(row.paper_id) ?? {
      totalUploaded: 0,
      approvedCount: 0,
      publishedCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      rescanCount: 0
    };
    p.totalUploaded += row.cnt;
    if (row.state === 'approved') p.approvedCount += row.cnt;
    if (row.state === 'published') p.publishedCount += row.cnt;
    if (row.state === 'in_progress') p.inProgressCount += row.cnt;
    if (row.state === 'submitted' || row.state === 'under_review') p.submittedCount += row.cnt;
    if (row.state === 'rescan_requested') p.rescanCount += row.cnt;
    paperAgg.set(row.paper_id, p);

    if (row.valuator_id) {
      const v = valAgg.get(row.valuator_id) ?? {
        assigned: 0,
        inProgress: 0,
        submitted: 0,
        approved: 0,
        revaluation: 0
      };
      if (row.state === 'assigned') v.assigned += row.cnt;
      if (row.state === 'in_progress') v.inProgress += row.cnt;
      if (row.state === 'submitted' || row.state === 'under_review') v.submitted += row.cnt;
      if (row.state === 'approved' || row.state === 'published') v.approved += row.cnt;
      if (row.state === 'revaluation') v.revaluation += row.cnt;
      valAgg.set(row.valuator_id, v);
    }
  }

  const stats: DashboardStatsDTO = {
    totalPapers: papersRes.results.length,
    totalBooklets,
    bookletsByState,
    openRescans: rescanRes?.cnt ?? 0,
    papers: papersRes.results.map((p) => {
      const agg = paperAgg.get(p.id) ?? {
        totalUploaded: 0,
        approvedCount: 0,
        publishedCount: 0,
        inProgressCount: 0,
        submittedCount: 0,
        rescanCount: 0
      };
      return {
        id: p.id,
        subjectCode: p.subject_code,
        subjectName: p.subject_name,
        year: p.year,
        programme: p.programme,
        semester: p.semester,
        status: p.status,
        expectedBookletCount: p.expected_booklet_count,
        ...agg
      };
    }),
    valuatorProgress: valuatorsRes.results.map((u) => {
      const v = valAgg.get(u.id) ?? {
        assigned: 0,
        inProgress: 0,
        submitted: 0,
        approved: 0,
        revaluation: 0
      };
      return {
        userId: u.id,
        name: u.name,
        mobile: u.mobile,
        ...v
      };
    })
  };

  return c.json(stats);
});

reportRoutes.get('/papers/:id/export', requireRole('moderator', 'scan_team'), async (c) => {
  const actor = c.get('user');
  const paperId = c.req.param('id');

  const structure = await loadPaperStructure(c.env.DB, paperId);
  if (!structure) return c.json({ error: 'Paper not found' }, 404);

  if (!canViewMarks(actor.role, structure.paper.status)) {
    return c.json({ error: 'Results cannot be exported until the paper is released' }, 403);
  }

  if (actor.role === 'scan_team') {
    const assigned = await c.env.DB.prepare(
      `SELECT id FROM scan_assignments WHERE user_id = ? AND year = ? AND programme = ? AND semester = ?`
    )
      .bind(actor.id, structure.paper.year, structure.paper.programme, structure.paper.semester)
      .first();
    if (!assigned) return c.json({ error: 'Forbidden' }, 403);
  }

  const booklets = await c.env.DB.prepare(
    `SELECT b.id, b.dummy_code, b.state, b.total_half_marks, s.register_no, s.name AS student_name
     FROM booklets b
     JOIN students s ON s.id = b.student_id
     WHERE b.paper_id = ?
     ORDER BY s.register_no ASC`
  )
    .bind(paperId)
    .all<{
      id: string;
      dummy_code: string;
      state: BookletState;
      total_half_marks: number;
      register_no: string;
      student_name: string;
    }>();

  const marksRes = await c.env.DB.prepare(
    `SELECT m.booklet_id, m.question_id, m.half_marks, m.not_answered, m.start_page, m.page_order
     FROM marks m
     JOIN booklets b ON b.id = m.booklet_id
     WHERE b.paper_id = ?`
  )
    .bind(paperId)
    .all<{
      booklet_id: string;
      question_id: string;
      half_marks: number | null;
      not_answered: number;
      start_page: number | null;
      page_order: number;
    }>();

  const marksByBooklet = new Map<string, MarkEntryInput[]>();
  for (const m of marksRes.results) {
    const list = marksByBooklet.get(m.booklet_id) ?? [];
    list.push({
      questionId: m.question_id,
      halfMarks: m.half_marks,
      notAnswered: m.not_answered === 1,
      startPage: m.start_page,
      pageOrder: m.page_order
    });
    marksByBooklet.set(m.booklet_id, list);
  }

  const rows: PaperExportRowDTO[] = booklets.results.map((b) => {
    const summary = evaluateBookletMarks(
      structure.sections,
      structure.questions,
      marksByBooklet.get(b.id) ?? []
    );

    const questionMarks: PaperExportRowDTO['questionMarks'] = [];
    for (const sec of summary.sections) {
      for (const top of sec.questions) {
        for (const leaf of top.leaves) {
          questionMarks.push({
            questionNumber: leaf.number,
            awardedHalfMarks: leaf.status === 'marked' ? leaf.halfMarks : null,
            notAnswered: leaf.status === 'not_answered',
            extraNotCounted: top.extraNotCounted
          });
        }
      }
    }

    const revealIdentity =
      actor.role === 'scan_team' || (actor.role === 'moderator' && b.state === 'published');

    return {
      registerNo: revealIdentity ? b.register_no : 'MASKED',
      studentName: revealIdentity ? b.student_name : 'MASKED (Pre-Publish)',
      dummyCode: b.dummy_code,
      state: b.state,
      totalHalfMarks: summary.totalHalfMarks,
      maxHalfMarks: summary.maxHalfMarks,
      sectionMarks: summary.sections.map((s) => ({
        sectionName: s.name,
        awardedHalfMarks: s.awardedHalfMarks,
        maxHalfMarks: s.maxHalfMarks
      })),
      questionMarks
    };
  });

  return c.json({
    paper: structure.paper,
    rows
  });
});
