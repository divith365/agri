import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Eye,
  KeyRound,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload,
  Wand2
} from 'lucide-react';
import {
  validatePaperStructure,
  type PaperDTO,
  type PaperSectionDTO,
  type QuestionDTO
} from '@agri/shared';
import { api } from '../lib/api';
import { extractStructureFromPdfUrl } from '../lib/pdf';
import { PdfReferenceViewer } from './PdfReferenceViewer';

interface DraftSection {
  id: string;
  name: string;
  answerAnyN: number | null;
}

interface DraftQuestion {
  id: string;
  sectionId: string;
  parentId: string | null;
  number: string;
  maxHalfMarks: number;
  text: string;
  shortAnswer: string;
  paperPage: number | null;
  keyPage: number | null;
}

interface ModeratorStructureBuilderProps {
  paper: PaperDTO;
  initialSections: PaperSectionDTO[];
  initialQuestions: QuestionDTO[];
  onUpdated: () => Promise<void>;
}

export function ModeratorStructureBuilder({
  paper,
  initialSections,
  initialQuestions,
  onUpdated
}: ModeratorStructureBuilderProps) {
  const [sections, setSections] = useState<DraftSection[]>([]);
  const [questions, setQuestions] = useState<DraftQuestion[]>([]);
  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refPdf, setRefPdf] = useState<'question_paper' | 'answer_key' | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    setSections(
      initialSections.map((s) => ({
        id: s.id,
        name: s.name,
        answerAnyN: s.answerAnyN
      }))
    );
    setQuestions(
      initialQuestions.map((q) => ({
        id: q.id,
        sectionId: q.sectionId,
        parentId: q.parentId,
        number: q.number,
        maxHalfMarks: q.maxHalfMarks,
        text: q.text,
        shortAnswer: q.shortAnswer,
        paperPage: q.paperPage,
        keyPage: q.keyPage
      }))
    );
    setMsg('');
    setErr('');
  }, [paper.id, initialSections, initialQuestions]);

  const isDraft = paper.status === 'draft';

  const validation = useMemo(() => {
    if (sections.length === 0) {
      return { ok: false, errors: ['Add at least one section'], computedMaxHalfMarks: 0 };
    }
    return validatePaperStructure(
      sections.map((s, idx) => ({ ...s, sortOrder: idx + 1 })),
      questions.map((q, idx) => ({ ...q, sortOrder: idx + 1 }))
    );
  }, [sections, questions]);

  async function handlePdfUpload(kind: 'question_paper' | 'answer_key', file: File) {
    setErr('');
    setMsg('');
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('file', file);
    try {
      await api.admin.uploadPaperFile(paper.id, fd);
      setMsg(`Uploaded ${kind.replace('_', ' ')} (${file.name}).`);
      await onUpdated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'PDF upload failed');
    }
  }

  async function handleAutoExtract() {
    if (!paper.hasQuestionPaper) return;
    setExtracting(true);
    setErr('');
    setMsg('');
    try {
      const res = await extractStructureFromPdfUrl(`/api/admin/papers/${paper.id}/files/question_paper`);
      if (!res.hasText) {
        setErr(
          'This PDF appears to be a scanned image (no selectable text). Use "+ Add Section" and "+ Add Q" while viewing the PDF.'
        );
        return;
      }
      if (res.questions.length === 0) {
        setErr('No numbered questions detected automatically. You can add them manually below.');
        return;
      }
      setSections(res.sections);
      setQuestions(
        res.questions.map((q) => ({
          ...q,
          shortAnswer: ''
        }))
      );
      setMsg(`Auto-detected ${res.sections.length} section(s) and ${res.questions.length} question(s). Review and click Save Structure.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'PDF extraction failed');
    } finally {
      setExtracting(false);
    }
  }

  function addSection() {
    const label = String.fromCharCode(65 + sections.length);
    setSections((prev) => [
      ...prev,
      { id: crypto.randomUUID(), name: `Part ${label}`, answerAnyN: null }
    ]);
  }

  function addQuestion(sectionId: string, parentId: string | null = null) {
    if (parentId) {
      const siblings = questions.filter((q) => q.parentId === parentId);
      const parent = questions.find((q) => q.id === parentId);
      const letter = String.fromCharCode(97 + siblings.length);
      setQuestions((prev) => [
        ...prev,
        {
          id: crypto.randomUUID(),
          sectionId,
          parentId,
          number: `${parent?.number ?? '1'}${letter}`,
          maxHalfMarks: 4,
          text: '',
          shortAnswer: '',
          paperPage: parent?.paperPage ?? 1,
          keyPage: null
        }
      ]);
      return;
    }

    const topCount = questions.filter((q) => q.parentId === null).length;
    setQuestions((prev) => [
      ...prev,
      {
        id: crypto.randomUUID(),
        sectionId,
        parentId: null,
        number: String(topCount + 1),
        maxHalfMarks: 10,
        text: '',
        shortAnswer: '',
        paperPage: 1,
        keyPage: null
      }
    ]);
  }

  function syncParentMax(nextQuestions: DraftQuestion[], parentId: string): DraftQuestion[] {
    const children = nextQuestions.filter((q) => q.parentId === parentId);
    if (children.length === 0) return nextQuestions;
    const sum = children.reduce((acc, c) => acc + c.maxHalfMarks, 0);
    return nextQuestions.map((q) => (q.id === parentId ? { ...q, maxHalfMarks: sum } : q));
  }

  function updateQuestion(id: string, patch: Partial<DraftQuestion>) {
    setQuestions((prev) => {
      const next = prev.map((q) => (q.id === id ? { ...q, ...patch } : q));
      const target = next.find((q) => q.id === id);
      if (target?.parentId) {
        return syncParentMax(next, target.parentId);
      }
      return next;
    });
  }

  function removeQuestion(id: string) {
    setQuestions((prev) => {
      const target = prev.find((q) => q.id === id);
      const filtered = prev.filter((q) => q.id !== id && q.parentId !== id);
      if (target?.parentId) {
        return syncParentMax(filtered, target.parentId);
      }
      return filtered;
    });
  }

  async function handleSaveStructure() {
    if (!validation.ok) {
      setErr(validation.errors[0] ?? 'Fix structure errors before saving');
      return;
    }
    setSaving(true);
    setErr('');
    setMsg('');
    try {
      await api.admin.saveStructure(paper.id, {
        sections: sections.map((s, idx) => ({ ...s, sortOrder: idx + 1 })),
        questions: questions.map((q, idx) => ({ ...q, sortOrder: idx + 1 }))
      });
      setMsg(`Structure saved (Max Total: ${validation.computedMaxHalfMarks / 2} marks).`);
      await onUpdated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save structure');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Reference PDFs + Extract Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5 text-emerald-700" />
            {paper.hasQuestionPaper ? 'Replace QP PDF' : 'Upload QP PDF'}
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handlePdfUpload('question_paper', f);
              }}
            />
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5 text-blue-700" />
            {paper.hasAnswerKey ? 'Replace Answer Key' : 'Upload Answer Key'}
            <input
              type="file"
              accept="application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handlePdfUpload('answer_key', f);
              }}
            />
          </label>
          {paper.hasQuestionPaper && (
            <button
              type="button"
              onClick={() => setRefPdf('question_paper')}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-800"
            >
              <Eye className="h-3.5 w-3.5" />
              View QP
            </button>
          )}
          {paper.hasAnswerKey && (
            <button
              type="button"
              onClick={() => setRefPdf('answer_key')}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800"
            >
              <KeyRound className="h-3.5 w-3.5" />
              View Key
            </button>
          )}
        </div>

        {isDraft && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!paper.hasQuestionPaper || extracting}
              onClick={() => void handleAutoExtract()}
              className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-40"
              title="Free browser text extraction for digital PDFs"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {extracting ? 'Reading PDF...' : 'Auto-Extract from PDF'}
            </button>
            <button
              type="button"
              disabled
              title="AI extraction is disabled to avoid API costs"
              className="inline-flex cursor-not-allowed items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-400"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Extract (Disabled)
            </button>
          </div>
        )}
      </div>

      {msg && <div className="rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-800">{msg}</div>}
      {err && <div className="rounded-lg bg-red-50 p-2.5 text-xs text-red-700">{err}</div>}

      {/* Marking Table Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-semibold text-slate-800">
            Computed Paper Max Total:{' '}
            <span className="font-mono text-emerald-800">
              {validation.computedMaxHalfMarks / 2} marks
            </span>
          </span>
          {!validation.ok && sections.length > 0 && (
            <span className="text-red-600">• {validation.errors[0]}</span>
          )}
        </div>

        {isDraft && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={addSection}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Section
            </button>
            <button
              type="button"
              disabled={!validation.ok || saving}
              onClick={() => void handleSaveStructure()}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Structure'}
            </button>
          </div>
        )}
      </div>

      {/* Sections & Questions Table */}
      {sections.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
          Upload a Question Paper PDF and click <strong>Auto-Extract from PDF</strong>, or click{' '}
          <strong>+ Add Section</strong> to build the marking table.
        </div>
      ) : (
        <div className="space-y-3">
          {sections.map((sec) => {
            const secTop = questions.filter((q) => q.sectionId === sec.id && q.parentId === null);
            return (
              <div key={sec.id} className="rounded-lg border border-slate-300 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      disabled={!isDraft}
                      value={sec.name}
                      onChange={(e) =>
                        setSections((prev) =>
                          prev.map((s) => (s.id === sec.id ? { ...s, name: e.target.value } : s))
                        )
                      }
                      className="w-32 rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-900"
                    />
                    <label className="inline-flex items-center gap-1.5 text-slate-600">
                      <span>Answer any</span>
                      <input
                        type="number"
                        min={1}
                        disabled={!isDraft}
                        placeholder="All"
                        value={sec.answerAnyN ?? ''}
                        onChange={(e) =>
                          setSections((prev) =>
                            prev.map((s) =>
                              s.id === sec.id
                                ? {
                                    ...s,
                                    answerAnyN: e.target.value === '' ? null : Number(e.target.value)
                                  }
                                : s
                            )
                          )
                        }
                        className="w-14 rounded border border-slate-300 bg-white px-2 py-1 text-center font-mono"
                      />
                    </label>
                  </div>

                  {isDraft && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => addQuestion(sec.id, null)}
                        className="inline-flex items-center gap-1 rounded border border-emerald-600 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-800 hover:bg-emerald-50"
                      >
                        <Plus className="h-3 w-3" />
                        Add Q
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSections((prev) => prev.filter((s) => s.id !== sec.id));
                          setQuestions((prev) => prev.filter((q) => q.sectionId !== sec.id));
                        }}
                        className="rounded p-1 text-red-600 hover:bg-red-50"
                        title="Delete Section"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-slate-100">
                  {secTop.map((q) => {
                    const subs = questions.filter((sub) => sub.parentId === q.id);
                    const hasSubs = subs.length > 0;
                    return (
                      <div key={q.id} className="text-xs">
                        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                          <input
                            disabled={!isDraft}
                            value={q.number}
                            onChange={(e) => updateQuestion(q.id, { number: e.target.value })}
                            className="w-14 rounded border border-slate-300 px-2 py-1 font-mono font-semibold"
                            placeholder="Q#"
                          />
                          <input
                            disabled={!isDraft}
                            value={q.text}
                            onChange={(e) => updateQuestion(q.id, { text: e.target.value })}
                            className="min-w-40 flex-1 rounded border border-slate-200 px-2 py-1"
                            placeholder="Question text (optional)"
                          />
                          <div className="flex items-center gap-1">
                            <span className="text-[11px] text-slate-500">Max:</span>
                            <input
                              type="number"
                              step="0.5"
                              min="0"
                              disabled={!isDraft || hasSubs}
                              value={q.maxHalfMarks / 2}
                              onChange={(e) =>
                                updateQuestion(q.id, {
                                  maxHalfMarks: Math.max(0, Math.round(Number(e.target.value) * 2))
                                })
                              }
                              className="w-16 rounded border border-slate-300 px-2 py-1 text-right font-mono disabled:bg-slate-100"
                            />
                          </div>
                          {isDraft && (
                            <>
                              <button
                                type="button"
                                onClick={() => addQuestion(sec.id, q.id)}
                                className="rounded border border-slate-200 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                              >
                                + Sub
                              </button>
                              <button
                                type="button"
                                onClick={() => removeQuestion(q.id)}
                                className="rounded p-1 text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>

                        {subs.map((sub) => (
                          <div
                            key={sub.id}
                            className="flex flex-wrap items-center gap-2 bg-slate-50/70 py-1.5 pl-8 pr-3"
                          >
                            <input
                              disabled={!isDraft}
                              value={sub.number}
                              onChange={(e) => updateQuestion(sub.id, { number: e.target.value })}
                              className="w-14 rounded border border-slate-300 bg-white px-2 py-1 font-mono font-semibold"
                            />
                            <input
                              disabled={!isDraft}
                              value={sub.text}
                              onChange={(e) => updateQuestion(sub.id, { text: e.target.value })}
                              className="min-w-40 flex-1 rounded border border-slate-200 bg-white px-2 py-1"
                              placeholder="Sub-question text"
                            />
                            <div className="flex items-center gap-1">
                              <span className="text-[11px] text-slate-500">Max:</span>
                              <input
                                type="number"
                                step="0.5"
                                min="0"
                                disabled={!isDraft}
                                value={sub.maxHalfMarks / 2}
                                onChange={(e) =>
                                  updateQuestion(sub.id, {
                                    maxHalfMarks: Math.max(0, Math.round(Number(e.target.value) * 2))
                                  })
                                }
                                className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-right font-mono"
                              />
                            </div>
                            {isDraft && (
                              <button
                                type="button"
                                onClick={() => removeQuestion(sub.id)}
                                className="rounded p-1 text-red-600 hover:bg-red-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {refPdf && (
        <PdfReferenceViewer
          url={`/api/admin/papers/${paper.id}/files/${refPdf}`}
          title={refPdf === 'question_paper' ? 'Question Paper' : 'Answer Key'}
          onClose={() => setRefPdf(null)}
        />
      )}
    </div>
  );
}
