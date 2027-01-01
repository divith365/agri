import { useEffect, useState } from 'react';
import {
  BookOpen,
  Download,
  FileSpreadsheet,
  FileText,
  Lock,
  Plus,
  Send,
  Upload,
  Users
} from 'lucide-react';
import type {
  BookletSummaryDTO,
  PaperDTO,
  PaperSectionDTO,
  QuestionDTO,
  QuestionImportPreviewResult,
  QuestionImportRowInput,
  ReviewerMapDTO,
  UserDTO
} from '@agri/shared';
import { api } from '../../lib/api';
import {
  downloadQuestionTemplate,
  exportPaperResultsExcel,
  exportPaperResultsPdf,
  parseQuestionImportFile
} from '../../lib/excel';

export function PapersPage() {
  const [papers, setPapers] = useState<PaperDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'structure' | 'reviewers' | 'booklets'>('structure');

  const [paperDetail, setPaperDetail] = useState<{
    paper: PaperDTO;
    sections: PaperSectionDTO[];
    questions: QuestionDTO[];
  } | null>(null);
  const [booklets, setBooklets] = useState<BookletSummaryDTO[]>([]);
  const [reviewerMaps, setReviewerMaps] = useState<ReviewerMapDTO[]>([]);
  const [valuators, setValuators] = useState<UserDTO[]>([]);
  const [reviewers, setReviewers] = useState<UserDTO[]>([]);

  // Create paper modal state
  const [showCreate, setShowCreate] = useState(false);
  const [newPaper, setNewPaper] = useState({
    year: '2026-27',
    programme: 'BSc Agriculture',
    specialisation: '',
    semester: 'Sem 1',
    subjectCode: '',
    subjectName: '',
    maxHalfMarks: 100,
    expectedBookletCount: 30,
    minSeconds: 180,
    annotateOn: true,
    commentOn: true
  });

  // Question import state
  const [qPreview, setQPreview] = useState<QuestionImportPreviewResult | null>(null);
  const [qRows, setQRows] = useState<QuestionImportRowInput[]>([]);

  // Reviewer mapping draft
  const [mapDraft, setMapDraft] = useState<Record<string, string>>({});

  // Equal split assignment state
  const [assignValuatorIds, setAssignValuatorIds] = useState<string[]>([]);
  const [manualAssign, setManualAssign] = useState<Record<string, string>>({});
  const [reassignTarget, setReassignTarget] = useState<Record<string, string>>({});

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function loadPapers() {
    const [pRes, vRes, rRes] = await Promise.all([
      api.admin.listPapers(),
      api.admin.listUsers({ role: 'valuator', active: '1' }),
      api.admin.listUsers({ role: 'reviewer', active: '1' })
    ]);
    setPapers(pRes.papers);
    setValuators(vRes.users);
    setReviewers(rRes.users);
    if (!selectedId && pRes.papers.length > 0) {
      setSelectedId(pRes.papers[0]!.id);
    }
  }

  async function loadSelected(id: string) {
    try {
      const [detail, bRes, rmRes] = await Promise.all([
        api.admin.getPaper(id),
        api.admin.listPaperBooklets(id),
        api.admin.listReviewerMaps(id)
      ]);
      setPaperDetail(detail);
      setBooklets(bRes.booklets);
      setReviewerMaps(rmRes.maps);
      const draft: Record<string, string> = {};
      for (const m of rmRes.maps) {
        draft[m.valuatorId] = m.reviewerId;
      }
      setMapDraft(draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load paper details');
    }
  }

  useEffect(() => {
    void loadPapers();
  }, []);

  useEffect(() => {
    if (selectedId) void loadSelected(selectedId);
  }, [selectedId]);

  async function handleCreatePaper(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await api.admin.createPaper(newPaper);
      setShowCreate(false);
      setMessage(`Created paper ${res.paper.subjectCode}.`);
      await loadPapers();
      setSelectedId(res.paper.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create paper');
    }
  }

  async function handleQuestionFile(e: React.ChangeEvent<HTMLInputElement>) {
    if (!selectedId) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      const rows = await parseQuestionImportFile(file);
      const preview = await api.admin.previewQuestionImport(selectedId, rows);
      setQRows(rows);
      setQPreview(preview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse question Excel');
    }
  }

  async function handleCommitQuestions() {
    if (!selectedId || !qPreview?.valid) return;
    setError('');
    try {
      await api.admin.commitQuestionImport(selectedId, qRows);
      setQPreview(null);
      setQRows([]);
      setMessage('Question paper structure imported.');
      await loadSelected(selectedId);
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import questions');
    }
  }

  async function handleSaveReviewerMaps() {
    if (!selectedId) return;
    setError('');
    setMessage('');
    const mappings = Object.entries(mapDraft)
      .filter(([, revId]) => Boolean(revId))
      .map(([valuatorId, reviewerId]) => ({ valuatorId, reviewerId }));
    try {
      await api.admin.saveReviewerMaps(selectedId, mappings);
      setMessage(`Saved ${mappings.length} valuator-reviewer mapping(s).`);
      await loadSelected(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save reviewer maps');
    }
  }

  async function handleEqualAssign() {
    if (!selectedId || assignValuatorIds.length === 0) return;
    setError('');
    setMessage('');
    try {
      const res = await api.admin.assignBooklets(selectedId, {
        mode: 'equal',
        valuatorIds: assignValuatorIds
      });
      setMessage(`Assigned ${res.assignedCount} ready booklet(s) equally.`);
      await loadSelected(selectedId);
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assignment failed');
    }
  }

  async function handleManualAssign(bookletId: string) {
    if (!selectedId) return;
    const valuatorId = manualAssign[bookletId];
    if (!valuatorId) return;
    setError('');
    try {
      await api.admin.assignBooklets(selectedId, {
        mode: 'manual',
        assignments: [{ bookletId, valuatorId }]
      });
      setMessage('Booklet assigned.');
      await loadSelected(selectedId);
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Manual assignment failed');
    }
  }

  async function handleReassign(bookletId: string) {
    const valuatorId = reassignTarget[bookletId];
    if (!valuatorId || !selectedId) return;
    if (!window.confirm('Reassigning resets timer, marks, page views, and annotations for this booklet. Continue?')) {
      return;
    }
    setError('');
    try {
      await api.admin.reassignBooklet(bookletId, valuatorId);
      setMessage('Booklet reassigned.');
      await loadSelected(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reassignment failed');
    }
  }

  async function handleReleasePaper() {
    if (!selectedId || !paperDetail) return;
    const approvedCount = booklets.filter((b) => b.state === 'approved').length;
    if (approvedCount < paperDetail.paper.expectedBookletCount) {
      const ok = window.confirm(
        `Warning: Only ${approvedCount} approved booklets compared to expected ${paperDetail.paper.expectedBookletCount} (e.g., absentees). Proceed with release?`
      );
      if (!ok) return;
    }
    setError('');
    try {
      await api.admin.releasePaper(selectedId);
      setMessage('Paper released to Scan Team for decoding & publishing.');
      await loadSelected(selectedId);
      await loadPapers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Release failed');
    }
  }

  async function handleExport(format: 'excel' | 'pdf') {
    if (!selectedId) return;
    setError('');
    try {
      const res = await api.admin.getPaperExport(selectedId);
      if (format === 'excel') {
        await exportPaperResultsExcel(res.paper, res.rows);
      } else {
        await exportPaperResultsPdf(res.paper, res.rows);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  }

  const readyBooklets = booklets.filter((b) => b.state === 'ready');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Papers, Structure & Assignment</h1>
          <p className="mt-1 text-sm text-slate-600">
            Configure subject papers, choice rules, reviewer mappings, assign booklets, and release results.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          <Plus className="h-4 w-4" />
          New Paper
        </button>
      </div>

      {message && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {showCreate && (
        <form onSubmit={(e) => void handleCreatePaper(e)} className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Create Subject Paper</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              placeholder="Academic Year (e.g. 2026-27)"
              value={newPaper.year}
              onChange={(e) => setNewPaper({ ...newPaper, year: e.target.value })}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
            <input
              placeholder="Programme (e.g. BSc Agriculture)"
              value={newPaper.programme}
              onChange={(e) => setNewPaper({ ...newPaper, programme: e.target.value })}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
            <input
              placeholder="Semester (e.g. Sem 1)"
              value={newPaper.semester}
              onChange={(e) => setNewPaper({ ...newPaper, semester: e.target.value })}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
            <input
              placeholder="Subject Code (e.g. AGR101)"
              value={newPaper.subjectCode}
              onChange={(e) => setNewPaper({ ...newPaper, subjectCode: e.target.value })}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
            <input
              placeholder="Subject Name"
              value={newPaper.subjectName}
              onChange={(e) => setNewPaper({ ...newPaper, subjectName: e.target.value })}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
              required
            />
            <input
              placeholder="Specialisation (optional)"
              value={newPaper.specialisation}
              onChange={(e) => setNewPaper({ ...newPaper, specialisation: e.target.value })}
              className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
            />
            <div>
              <label className="block text-[11px] text-slate-500">Expected Booklets</label>
              <input
                type="number"
                min={0}
                value={newPaper.expectedBookletCount}
                onChange={(e) => setNewPaper({ ...newPaper, expectedBookletCount: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500">Min Valuation Time (sec)</label>
              <input
                type="number"
                min={0}
                value={newPaper.minSeconds}
                onChange={(e) => setNewPaper({ ...newPaper, minSeconds: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
              />
            </div>
            <div className="flex items-center gap-4 pt-4 text-xs">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newPaper.annotateOn}
                  onChange={(e) => setNewPaper({ ...newPaper, annotateOn: e.target.checked })}
                />
                Annotations
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={newPaper.commentOn}
                  onChange={(e) => setNewPaper({ ...newPaper, commentOn: e.target.checked })}
                />
                Comments
              </label>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white">
              Create Paper
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Paper Selector Sidebar */}
        <div className="lg:col-span-4 space-y-2">
          {papers.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setSelectedId(p.id)}
              className={`w-full rounded-xl border p-4 text-left transition ${
                selectedId === p.id
                  ? 'border-emerald-600 bg-emerald-50/40'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-emerald-800">{p.subjectCode}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                  {p.status}
                </span>
              </div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{p.subjectName}</div>
              <div className="mt-1 text-xs text-slate-500">
                {p.year} • {p.programme} • {p.semester}
              </div>
              <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-600">
                <span>Max: {p.maxHalfMarks / 2}</span>
                <span>Uploaded: {p.totalUploaded ?? 0}/{p.expectedBookletCount}</span>
              </div>
            </button>
          ))}
        </div>

        {/* Selected Paper Workspace */}
        <div className="lg:col-span-8">
          {!paperDetail ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Select or create a paper to configure its structure and booklets.
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900">
                      {paperDetail.paper.subjectCode} — {paperDetail.paper.subjectName}
                    </h2>
                    {paperDetail.paper.status !== 'draft' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        <Lock className="h-3 w-3" />
                        {paperDetail.paper.status}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    Max Marks: {paperDetail.paper.maxHalfMarks / 2} • Min Time: {paperDetail.paper.minSeconds}s
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExport('excel')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Excel
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport('pdf')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    PDF
                  </button>
                  {paperDetail.paper.status === 'locked' && (
                    <button
                      type="button"
                      onClick={() => void handleReleasePaper()}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Release Paper
                    </button>
                  )}
                </div>
              </div>

              <div className="flex border-b border-slate-200 px-5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setTab('structure')}
                  className={`border-b-2 px-4 py-2.5 ${
                    tab === 'structure'
                      ? 'border-emerald-700 text-emerald-800'
                      : 'border-transparent text-slate-600'
                  }`}
                >
                  <BookOpen className="mr-1.5 inline h-3.5 w-3.5" />
                  Sections & Questions ({paperDetail.questions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('reviewers')}
                  className={`border-b-2 px-4 py-2.5 ${
                    tab === 'reviewers'
                      ? 'border-emerald-700 text-emerald-800'
                      : 'border-transparent text-slate-600'
                  }`}
                >
                  <Users className="mr-1.5 inline h-3.5 w-3.5" />
                  Reviewer Map ({reviewerMaps.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab('booklets')}
                  className={`border-b-2 px-4 py-2.5 ${
                    tab === 'booklets'
                      ? 'border-emerald-700 text-emerald-800'
                      : 'border-transparent text-slate-600'
                  }`}
                >
                  Booklets & Assign ({booklets.length})
                </button>
              </div>

              <div className="p-5">
                {tab === 'structure' && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs text-slate-600">
                        Import sections, choice rules (`AnswerAnyN`), questions, sub-questions, and QP/Key page anchors via Excel.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void downloadQuestionTemplate()}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Template
                        </button>
                        {paperDetail.paper.status === 'draft' && (
                          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800">
                            <Upload className="h-3.5 w-3.5" />
                            Import Questions Excel
                            <input
                              type="file"
                              accept=".xlsx,.xls"
                              className="hidden"
                              onChange={(e) => void handleQuestionFile(e)}
                            />
                          </label>
                        )}
                      </div>
                    </div>

                    {qPreview && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-900">
                            Question Import Preview ({qPreview.validCount}/{qPreview.totalRows} valid)
                          </span>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setQPreview(null)}
                              className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={!qPreview.valid}
                              onClick={() => void handleCommitQuestions()}
                              className="rounded bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-40"
                            >
                              Commit Structure
                            </button>
                          </div>
                        </div>
                        <div className="max-h-48 overflow-y-auto text-xs">
                          {qPreview.rows.map((r) => (
                            <div key={r.rowNumber} className="flex justify-between border-b border-slate-200 py-1">
                              <span>
                                [{r.sectionName}] Q{r.number} ({r.maxMarks}m)
                              </span>
                              <span className={r.errors.length ? 'text-red-600' : 'text-emerald-700'}>
                                {r.errors.length ? r.errors.join('; ') : 'Valid'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {paperDetail.sections.map((sec) => {
                      const secQs = paperDetail.questions.filter((q) => q.sectionId === sec.id);
                      return (
                        <div key={sec.id} className="rounded-lg border border-slate-200">
                          <div className="flex items-center justify-between bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800">
                            <span>{sec.name}</span>
                            <span>
                              {sec.answerAnyN ? `Answer any ${sec.answerAnyN}` : 'Answer all'}
                            </span>
                          </div>
                          <div className="divide-y divide-slate-100">
                            {secQs.map((q) => (
                              <div
                                key={q.id}
                                className={`flex items-center justify-between px-4 py-2 text-xs ${
                                  q.parentId ? 'pl-8 bg-slate-50/40' : ''
                                }`}
                              >
                                <div>
                                  <span className="font-semibold text-slate-900">Q{q.number}</span>
                                  {q.text && <span className="ml-2 text-slate-600">{q.text}</span>}
                                </div>
                                <div className="flex items-center gap-3 text-slate-500">
                                  {q.paperPage && <span>QP p.{q.paperPage}</span>}
                                  {q.keyPage && <span>Key p.{q.keyPage}</span>}
                                  <span className="font-semibold text-slate-900">{q.maxHalfMarks / 2}m</span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {tab === 'reviewers' && (
                  <div className="space-y-4">
                    <p className="text-xs text-slate-600">
                      Map each Valuator to a Reviewer for this paper before assigning booklets.
                    </p>
                    <div className="space-y-2">
                      {valuators.map((v) => (
                        <div
                          key={v.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 px-4 py-2.5 text-xs"
                        >
                          <div>
                            <span className="font-semibold text-slate-900">{v.name}</span>
                            <span className="ml-2 text-slate-500">({v.mobile})</span>
                          </div>
                          <select
                            value={mapDraft[v.id] ?? ''}
                            onChange={(e) => setMapDraft({ ...mapDraft, [v.id]: e.target.value })}
                            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                          >
                            <option value="">-- Select Reviewer --</option>
                            {reviewers.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name} ({r.mobile})
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSaveReviewerMaps()}
                      className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      Save Reviewer Mappings
                    </button>
                  </div>
                )}

                {tab === 'booklets' && (
                  <div className="space-y-5">
                    {readyBooklets.length > 0 && (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                        <div className="text-xs font-semibold text-emerald-900">
                          Equal-Split Assignment ({readyBooklets.length} ready booklet(s))
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {valuators.map((v) => (
                            <label
                              key={v.id}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={assignValuatorIds.includes(v.id)}
                                onChange={() =>
                                  setAssignValuatorIds((prev) =>
                                    prev.includes(v.id) ? prev.filter((x) => x !== v.id) : [...prev, v.id]
                                  )
                                }
                              />
                              {v.name}
                            </label>
                          ))}
                        </div>
                        <button
                          type="button"
                          disabled={assignValuatorIds.length === 0}
                          onClick={() => void handleEqualAssign()}
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
                        >
                          Assign Equally
                        </button>
                      </div>
                    )}

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-3 py-2">Dummy Code</th>
                            <th className="px-3 py-2">State</th>
                            <th className="px-3 py-2">Valuator</th>
                            <th className="px-3 py-2">Marks</th>
                            <th className="px-3 py-2">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {booklets.map((b) => (
                            <tr key={b.id}>
                              <td className="px-3 py-2 font-mono font-semibold text-slate-900">
                                {b.dummyCode}
                                {b.registerNo && (
                                  <div className="text-[10px] font-normal text-slate-500">
                                    {b.registerNo} ({b.studentName})
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 capitalize">{b.state.replace('_', ' ')}</td>
                              <td className="px-3 py-2">{b.valuatorName ?? '—'}</td>
                              <td className="px-3 py-2">
                                {b.totalHalfMarks !== null ? `${b.totalHalfMarks / 2}` : '—'}
                              </td>
                              <td className="px-3 py-2">
                                {b.state === 'ready' && (
                                  <div className="flex items-center gap-1.5">
                                    <select
                                      value={manualAssign[b.id] ?? ''}
                                      onChange={(e) =>
                                        setManualAssign({ ...manualAssign, [b.id]: e.target.value })
                                      }
                                      className="rounded border border-slate-200 px-2 py-1 text-xs"
                                    >
                                      <option value="">Select valuator</option>
                                      {valuators.map((v) => (
                                        <option key={v.id} value={v.id}>
                                          {v.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => void handleManualAssign(b.id)}
                                      className="rounded bg-slate-800 px-2 py-1 text-white"
                                    >
                                      Assign
                                    </button>
                                  </div>
                                )}
                                {['assigned', 'in_progress', 'rescan_requested', 'submitted', 'under_review', 'revaluation'].includes(
                                  b.state
                                ) && (
                                  <div className="flex items-center gap-1.5">
                                    <select
                                      value={reassignTarget[b.id] ?? ''}
                                      onChange={(e) =>
                                        setReassignTarget({ ...reassignTarget, [b.id]: e.target.value })
                                      }
                                      className="rounded border border-slate-200 px-2 py-1 text-xs"
                                    >
                                      <option value="">Reassign to...</option>
                                      {valuators.map((v) => (
                                        <option key={v.id} value={v.id}>
                                          {v.name}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() => void handleReassign(b.id)}
                                      className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-800"
                                    >
                                      Reassign
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
