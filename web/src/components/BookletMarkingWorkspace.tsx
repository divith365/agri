import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Eraser,
  FileWarning,
  History,
  KeyRound,
  MessageSquare,
  Pen,
  RotateCcw,
  Save,
  Search,
  Send,
  Undo2
} from 'lucide-react';
import {
  evaluateBookletMarks,
  formatHalfMarks,
  RESCAN_REASONS,
  type AnnotationStroke,
  type BookletWorkspaceDTO,
  type MarkEntryInput,
  type RescanReason
} from '@agri/shared';
import { api } from '../lib/api';
import { AnnotationCanvas } from './AnnotationCanvas';
import { PdfReferenceViewer } from './PdfReferenceViewer';

interface BookletMarkingWorkspaceProps {
  mode: 'valuator' | 'reviewer';
  initialWorkspace: BookletWorkspaceDTO;
  onBack: () => void;
}

export function BookletMarkingWorkspace({
  mode,
  initialWorkspace,
  onBack
}: BookletMarkingWorkspaceProps) {
  const [workspace, setWorkspace] = useState<BookletWorkspaceDTO>(initialWorkspace);
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [marksMap, setMarksMap] = useState<Map<string, MarkEntryInput>>(() => {
    const map = new Map<string, MarkEntryInput>();
    for (const m of initialWorkspace.marks) {
      map.set(m.questionId, m);
    }
    return map;
  });
  const [rowVersion, setRowVersion] = useState(initialWorkspace.booklet.rowVersion);
  const [viewedIds, setViewedIds] = useState<Set<string>>(
    () => new Set(initialWorkspace.viewedPageIds)
  );
  const [activeSeconds, setActiveSeconds] = useState(initialWorkspace.booklet.activeSeconds);

  // Annotation state
  const [tool, setTool] = useState<'none' | 'pen' | 'tick' | 'cross' | 'circle'>('none');
  const [strokesByPage, setStrokesByPage] = useState<Map<string, AnnotationStroke[]>>(() => {
    const map = new Map<string, AnnotationStroke[]>();
    for (const a of initialWorkspace.annotations) {
      const existing = map.get(a.pageId) ?? [];
      map.set(a.pageId, [...existing, ...a.strokes]);
    }
    return map;
  });

  // Search & Reference PDF viewer
  const [qSearch, setQSearch] = useState('');
  const [refPdf, setRefPdf] = useState<{ kind: 'question_paper' | 'answer_key'; page: number } | null>(
    null
  );

  // Comments & History
  const [commentText, setCommentText] = useState('');
  const [showHistory, setShowHistory] = useState(false);

  // Modals: Rescan (valuator) / Return (reviewer)
  const [showRescan, setShowRescan] = useState(false);
  const [rescanPages, setRescanPages] = useState<number[]>([]);
  const [rescanReason, setRescanReason] = useState<RescanReason>('blurred');
  const [rescanDetail, setRescanDetail] = useState('');

  const [showReturn, setShowReturn] = useState(false);
  const [returnComment, setReturnComment] = useState('');
  const [mobilePane, setMobilePane] = useState<'sheet' | 'marks'>('sheet');

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const currentPage = workspace.pages[selectedPageIdx] ?? null;
  const pageStreamPrefix = mode === 'valuator' ? '/api/valuation' : '/api/review';
  const readOnly =
    mode === 'valuator'
      ? workspace.booklet.state !== 'in_progress'
      : workspace.booklet.state !== 'under_review';

  // Record page view when valuator views a page
  useEffect(() => {
    if (mode !== 'valuator' || !currentPage || readOnly) return;
    if (viewedIds.has(currentPage.id)) return;
    api.valuation
      .markPageViewed(workspace.booklet.id, currentPage.id)
      .then(() => {
        setViewedIds((prev) => new Set(prev).add(currentPage.id));
      })
      .catch(() => {});
  }, [mode, currentPage?.id, workspace.booklet.id, readOnly]);

  // Valuator 15s heartbeat
  useEffect(() => {
    if (mode !== 'valuator' || readOnly) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      api.valuation
        .heartbeat(workspace.booklet.id)
        .then((res) => {
          setActiveSeconds(res.activeSeconds);
        })
        .catch(() => {});
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [mode, workspace.booklet.id, readOnly]);

  const marksArray = useMemo(() => Array.from(marksMap.values()), [marksMap]);
  const liveSummary = useMemo(
    () => evaluateBookletMarks(workspace.sections, workspace.questions, marksArray),
    [workspace.sections, workspace.questions, marksArray]
  );

  const parentQuestionIds = useMemo(
    () => new Set(workspace.questions.filter((q) => q.parentId !== null).map((q) => q.parentId!)),
    [workspace.questions]
  );

  // Periodic 30-second draft autosave
  useEffect(() => {
    if (readOnly) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void saveDraft(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [readOnly, marksArray, rowVersion, currentPage?.id, strokesByPage]);

  async function saveDraft(isAuto = false) {
    if (readOnly) return;
    setSaving(true);
    setErrorMsg('');
    try {
      if (marksArray.length > 0) {
        const res =
          mode === 'valuator'
            ? await api.valuation.saveMarks(workspace.booklet.id, rowVersion, marksArray)
            : await api.review.overrideMarks(workspace.booklet.id, rowVersion, marksArray);
        setRowVersion(res.rowVersion);
      }
      if (workspace.paper.annotateOn && currentPage) {
        const strokes = strokesByPage.get(currentPage.id) ?? [];
        if (strokes.length > 0) {
          if (mode === 'valuator') {
            await api.valuation.saveAnnotations(workspace.booklet.id, currentPage.id, strokes);
          } else {
            await api.review.saveAnnotations(workspace.booklet.id, currentPage.id, strokes);
          }
        }
      }
      const timeStr = new Date().toLocaleTimeString();
      setStatusMsg(isAuto ? `Autosaved at ${timeStr}` : `Draft saved at ${timeStr}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save draft');
    } finally {
      setSaving(false);
    }
  }

  async function persistMark(entry: MarkEntryInput) {
    if (readOnly) return;
    const nextMap = new Map(marksMap);
    nextMap.set(entry.questionId, entry);
    setMarksMap(nextMap);
    setSaving(true);
    setErrorMsg('');
    try {
      const res =
        mode === 'valuator'
          ? await api.valuation.saveMarks(workspace.booklet.id, rowVersion, [entry])
          : await api.review.overrideMarks(workspace.booklet.id, rowVersion, [entry]);
      setRowVersion(res.rowVersion);
      setStatusMsg(`Saved at ${new Date().toLocaleTimeString()}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save marks');
    } finally {
      setSaving(false);
    }
  }

  function handleMarkSelect(questionId: string, halfMarks: number | null, notAnswered: boolean) {
    const existing = marksMap.get(questionId);
    const defaultPage = currentPage?.pageNo ?? 1;
    const entry: MarkEntryInput = {
      questionId,
      halfMarks: notAnswered ? null : halfMarks,
      notAnswered,
      startPage: notAnswered ? null : (existing?.startPage ?? defaultPage),
      pageOrder: existing?.pageOrder ?? 0
    };
    void persistMark(entry);
  }

  function handleStartPageChange(questionId: string, startPage: number) {
    const existing = marksMap.get(questionId);
    if (!existing || existing.notAnswered) return;
    void persistMark({ ...existing, startPage });
  }

  async function savePageAnnotations(pageId: string, strokes: AnnotationStroke[]) {
    setStrokesByPage((prev) => new Map(prev).set(pageId, strokes));
    if (readOnly || !workspace.paper.annotateOn) return;
    try {
      if (mode === 'valuator') {
        await api.valuation.saveAnnotations(workspace.booklet.id, pageId, strokes);
      } else {
        await api.review.saveAnnotations(workspace.booklet.id, pageId, strokes);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save annotation');
    }
  }

  async function handleAddComment(e: React.FormEvent) {
    e.preventDefault();
    if (!commentText.trim()) return;
    setErrorMsg('');
    try {
      if (mode === 'valuator') {
        await api.valuation.addComment(workspace.booklet.id, currentPage?.id ?? null, commentText.trim());
      } else {
        await api.review.addComment(workspace.booklet.id, currentPage?.id ?? null, commentText.trim());
      }
      const reloaded =
        mode === 'valuator'
          ? await api.valuation.openBooklet(workspace.booklet.id)
          : await api.review.openBooklet(workspace.booklet.id);
      setWorkspace(reloaded);
      setCommentText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add comment');
    }
  }

  async function handleSubmitBooklet() {
    setErrorMsg('');
    try {
      await api.valuation.submitBooklet(workspace.booklet.id);
      onBack();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Submit failed');
    }
  }

  async function handleRequestRescan(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    try {
      await api.valuation.requestRescan(workspace.booklet.id, rescanPages, rescanReason, rescanDetail);
      onBack();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Rescan request failed');
    }
  }

  async function handleApprove() {
    setErrorMsg('');
    try {
      await api.review.approveBooklet(workspace.booklet.id);
      onBack();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Approve failed');
    }
  }

  async function handleReturn(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    try {
      await api.review.returnBooklet(workspace.booklet.id, returnComment);
      onBack();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Return failed');
    }
  }

  const minSec = workspace.paper.minSeconds;
  const remainingSec = Math.max(0, minSec - activeSeconds);
  const currentStrokes = currentPage ? (strokesByPage.get(currentPage.id) ?? []) : [];

  const returnComments = workspace.comments.filter((c) => c.kind === 'return');

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Back
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold text-emerald-800">
                {workspace.booklet.dummyCode}
              </span>
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                {workspace.booklet.state.replace('_', ' ')}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              {workspace.paper.subjectCode} — {workspace.paper.subjectName}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {workspace.paper.hasQuestionPaper && (
            <button
              type="button"
              onClick={() => setRefPdf({ kind: 'question_paper', page: 1 })}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Question Paper
            </button>
          )}
          {workspace.paper.hasAnswerKey && (
            <button
              type="button"
              onClick={() => setRefPdf({ kind: 'answer_key', page: 1 })}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              Answer Key
            </button>
          )}

          {mode === 'valuator' && (
            <div className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700">
              <Clock className="h-3.5 w-3.5" />
              {activeSeconds}s / {minSec}s
              {remainingSec > 0 && <span className="text-amber-700">({remainingSec}s left)</span>}
            </div>
          )}

          <div className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800">
            Total: {formatHalfMarks(liveSummary.totalHalfMarks)} / {formatHalfMarks(liveSummary.maxHalfMarks)}
          </div>

          {!readOnly && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveDraft(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              Save Draft
            </button>
          )}

          {mode === 'valuator' && !readOnly && (
            <>
              <button
                type="button"
                onClick={() => setShowRescan(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <FileWarning className="h-3.5 w-3.5" />
                Rescan
              </button>
              <button
                type="button"
                onClick={() => void handleSubmitBooklet()}
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <Send className="h-3.5 w-3.5" />
                Submit
              </button>
            </>
          )}

          {mode === 'reviewer' && (
            <>
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700"
              >
                <History className="h-3.5 w-3.5" />
                History ({workspace.markHistory?.length ?? 0})
              </button>
              {!readOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowReturn(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Return
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleApprove()}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {returnComments.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4" />
            Returned for Revaluation:
          </div>
          {returnComments.map((c) => (
            <p key={c.id} className="mt-1">
              {c.text} — <span className="text-amber-700">{c.userName}</span>
            </p>
          ))}
        </div>
      )}

      {errorMsg && <div className="rounded-lg bg-red-50 p-3 text-xs text-red-700">{errorMsg}</div>}
      {statusMsg && !errorMsg && (
        <div className="text-right text-[11px] text-slate-400">
          {saving ? 'Saving...' : statusMsg}
        </div>
      )}

      {showHistory && workspace.markHistory && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h3 className="text-xs font-bold text-slate-900 mb-2">Mark Edit History</h3>
          <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 text-xs">
            {workspace.markHistory.map((h) => (
              <div key={h.id} className="flex justify-between py-1.5">
                <span>
                  Q{h.questionNumber}:{' '}
                  {h.oldNotAnswered ? 'Not answered' : h.oldHalfMarks !== null ? h.oldHalfMarks / 2 : 'Pending'} →{' '}
                  <strong>
                    {h.newNotAnswered ? 'Not answered' : h.newHalfMarks !== null ? h.newHalfMarks / 2 : 'Pending'}
                  </strong>
                </span>
                <span className="text-slate-500">
                  {h.userName} • {new Date(h.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Mobile / Tablet Pane Switcher */}
      <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-300 bg-white p-1.5 lg:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('sheet')}
          className={`rounded-lg py-2 text-xs font-semibold transition ${
            mobilePane === 'sheet' ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          Answer Sheet ({workspace.pages.length}p)
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('marks')}
          className={`rounded-lg py-2 text-xs font-semibold transition ${
            mobilePane === 'marks' ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-100'
          }`}
        >
          Marks ({formatHalfMarks(liveSummary.totalHalfMarks)}/{formatHalfMarks(liveSummary.maxHalfMarks)})
        </button>
      </div>

      {/* Split-pane Desktop / Tabbed Mobile */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left: Answer Sheet Viewer + Annotations */}
        <div className={`lg:col-span-7 space-y-3 ${mobilePane === 'sheet' ? 'block' : 'hidden lg:block'}`}>
          {/* Page Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto rounded-xl border border-slate-200 bg-white p-2">
            {workspace.pages.map((p, idx) => {
              const viewed = viewedIds.has(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPageIdx(idx)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                    idx === selectedPageIdx
                      ? 'bg-emerald-700 text-white'
                      : viewed
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <span>p.{p.pageNo}</span>
                  {viewed && <Check className="h-3 w-3" />}
                </button>
              );
            })}
          </div>

          {/* Annotation Toolbar */}
          {workspace.paper.annotateOn && !readOnly && currentPage && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs">
              <span className="font-medium text-slate-500">Annotate:</span>
              {(['none', 'pen', 'tick', 'cross', 'circle'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTool(t)}
                  className={`rounded-md px-2.5 py-1 capitalize ${
                    tool === t ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {t === 'pen' && <Pen className="mr-1 inline h-3 w-3" />}
                  {t === 'none' ? 'View' : t}
                </button>
              ))}
              <button
                type="button"
                onClick={() =>
                  currentStrokes.length > 0 &&
                  void savePageAnnotations(currentPage.id, currentStrokes.slice(0, -1))
                }
                className="ml-auto inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-slate-700"
              >
                <Undo2 className="h-3 w-3" />
                Undo
              </button>
              <button
                type="button"
                onClick={() => void savePageAnnotations(currentPage.id, [])}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-slate-700"
              >
                <Eraser className="h-3 w-3" />
                Clear
              </button>
            </div>
          )}

          {/* Page Image + SVG Overlay */}
          {currentPage && (
            <div className="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-900">
              <img
                src={`${pageStreamPrefix}/booklets/${workspace.booklet.id}/pages/${currentPage.id}`}
                alt={`Answer page ${currentPage.pageNo}`}
                className="w-full select-none object-contain"
              />
              <AnnotationCanvas
                strokes={currentStrokes}
                tool={tool}
                disabled={readOnly || !workspace.paper.annotateOn}
                onChange={(next) => void savePageAnnotations(currentPage.id, next)}
              />
            </div>
          )}

          {/* Page Comments */}
          {workspace.paper.commentOn && (
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <MessageSquare className="h-3.5 w-3.5" />
                Comments
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto text-xs">
                {workspace.comments
                  .filter((c) => c.kind === 'page')
                  .map((c) => (
                    <div key={c.id} className="rounded bg-slate-50 px-2.5 py-1.5">
                      <span className="font-semibold text-slate-800">{c.userName}: </span>
                      <span className="text-slate-700">{c.text}</span>
                    </div>
                  ))}
              </div>
              {!readOnly && (
                <form onSubmit={(e) => void handleAddComment(e)} className="flex gap-2">
                  <input
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Add page comment..."
                    className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    Add
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Right: Marks Entry Panel */}
        <div className={`lg:col-span-5 space-y-3 ${mobilePane === 'marks' ? 'block' : 'hidden lg:block'}`}>
          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-slate-400" />
              <input
                value={qSearch}
                onChange={(e) => setQSearch(e.target.value)}
                placeholder="Search question number or text..."
                className="w-full text-xs outline-none"
              />
            </div>
          </div>

          <div className="max-h-[75vh] space-y-3 overflow-y-auto pr-1">
            {liveSummary.sections.map((sec) => (
              <div key={sec.sectionId} className="rounded-xl border border-slate-200 bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold text-slate-800">
                  <span>
                    {sec.name} {sec.answerAnyN ? `(Any ${sec.answerAnyN})` : ''}
                  </span>
                  <span>
                    {formatHalfMarks(sec.awardedHalfMarks)} / {formatHalfMarks(sec.maxHalfMarks)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100">
                  {sec.questions.map((top) => {
                    const qMeta = workspace.questions.find((q) => q.id === top.questionId);
                    if (
                      qSearch.trim() &&
                      !top.number.toLowerCase().includes(qSearch.toLowerCase()) &&
                      !(qMeta?.text ?? '').toLowerCase().includes(qSearch.toLowerCase())
                    ) {
                      return null;
                    }

                    return (
                      <div key={top.questionId} className="p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">Q{top.number}</span>
                            {top.extraNotCounted && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                Extra, not counted
                              </span>
                            )}
                          </div>
                          <span className="font-semibold text-slate-700">
                            {formatHalfMarks(top.awardedHalfMarks)} / {formatHalfMarks(top.maxHalfMarks)}
                          </span>
                        </div>

                        {top.leaves.map((leaf) => {
                          const leafMeta = workspace.questions.find((q) => q.id === leaf.questionId);
                          const currentEntry = marksMap.get(leaf.questionId);
                          const isParentAlsoLeaf = !parentQuestionIds.has(top.questionId) && leaf.questionId === top.questionId;

                          const buttons: number[] = [];
                          for (let hm = 0; hm <= leaf.maxHalfMarks; hm++) {
                            buttons.push(hm);
                          }

                          return (
                            <div
                              key={leaf.questionId}
                              className={`rounded-lg border border-slate-100 bg-slate-50/60 p-2.5 space-y-2 ${
                                !isParentAlsoLeaf ? 'ml-3' : ''
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <div>
                                  {!isParentAlsoLeaf && (
                                    <span className="font-semibold text-slate-900 mr-1.5">
                                      ({leaf.number})
                                    </span>
                                  )}
                                  {leafMeta?.text && (
                                    <span className="text-slate-600">{leafMeta.text}</span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {leafMeta?.paperPage && workspace.paper.hasQuestionPaper && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRefPdf({ kind: 'question_paper', page: leafMeta.paperPage! })
                                      }
                                      className="rounded bg-white px-1.5 py-0.5 text-[10px] text-blue-700 border border-blue-200"
                                    >
                                      QP p.{leafMeta.paperPage}
                                    </button>
                                  )}
                                  {leafMeta?.keyPage && workspace.paper.hasAnswerKey && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setRefPdf({ kind: 'answer_key', page: leafMeta.keyPage! })
                                      }
                                      className="rounded bg-white px-1.5 py-0.5 text-[10px] text-emerald-700 border border-emerald-200"
                                    >
                                      Key p.{leafMeta.keyPage}
                                    </button>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-1">
                                {buttons.map((hm) => {
                                  const selected =
                                    !currentEntry?.notAnswered && currentEntry?.halfMarks === hm;
                                  return (
                                    <button
                                      key={hm}
                                      type="button"
                                      disabled={readOnly}
                                      onClick={() => handleMarkSelect(leaf.questionId, hm, false)}
                                      className={`min-w-8 rounded px-2 py-1 text-xs font-semibold transition ${
                                        selected
                                          ? 'bg-emerald-700 text-white'
                                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                                      }`}
                                    >
                                      {formatHalfMarks(hm)}
                                    </button>
                                  );
                                })}
                                <button
                                  type="button"
                                  disabled={readOnly}
                                  onClick={() => handleMarkSelect(leaf.questionId, null, true)}
                                  className={`rounded px-2 py-1 text-xs font-medium ${
                                    currentEntry?.notAnswered
                                      ? 'bg-slate-800 text-white'
                                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                                  }`}
                                >
                                  Not answered
                                </button>
                              </div>

                              {!currentEntry?.notAnswered && currentEntry?.halfMarks !== null && currentEntry?.halfMarks !== undefined && (
                                <div className="flex items-center gap-2 text-[11px] text-slate-600">
                                  <span>Start page:</span>
                                  <select
                                    disabled={readOnly}
                                    value={currentEntry.startPage ?? ''}
                                    onChange={(e) =>
                                      handleStartPageChange(leaf.questionId, Number(e.target.value))
                                    }
                                    className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-xs"
                                  >
                                    {workspace.pages.map((p) => (
                                      <option key={p.id} value={p.pageNo}>
                                        p.{p.pageNo}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Reference PDF Modal */}
      {refPdf && (
        <PdfReferenceViewer
          url={`${pageStreamPrefix}/papers/${workspace.paper.id}/files/${refPdf.kind}`}
          title={refPdf.kind === 'question_paper' ? 'Question Paper' : 'Answer Key'}
          initialPage={refPdf.page}
          onClose={() => setRefPdf(null)}
        />
      )}

      {/* Rescan Modal (Valuator) */}
      {showRescan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleRequestRescan(e)}
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-900">Request Booklet Rescan</h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason</label>
              <select
                value={rescanReason}
                onChange={(e) => setRescanReason(e.target.value as RescanReason)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                {RESCAN_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r.replace('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Flagged Pages</label>
              <div className="flex flex-wrap gap-1.5">
                {workspace.pages.map((p) => (
                  <label
                    key={p.id}
                    className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-xs cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={rescanPages.includes(p.pageNo)}
                      onChange={() =>
                        setRescanPages((prev) =>
                          prev.includes(p.pageNo)
                            ? prev.filter((x) => x !== p.pageNo)
                            : [...prev, p.pageNo]
                        )
                      }
                    />
                    p.{p.pageNo}
                  </label>
                ))}
              </div>
            </div>
            <textarea
              value={rescanDetail}
              onChange={(e) => setRescanDetail(e.target.value)}
              placeholder="Optional details for scan team..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              rows={3}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRescan(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Submit Rescan Request
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Return for Revaluation Modal (Reviewer) */}
      {showReturn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={(e) => void handleReturn(e)}
            className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-900">Return for Revaluation</h3>
            <textarea
              value={returnComment}
              onChange={(e) => setReturnComment(e.target.value)}
              placeholder="Explain what needs revaluation (required)..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs"
              rows={4}
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowReturn(false)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Return Booklet
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
