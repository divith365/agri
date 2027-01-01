import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  FileText,
  FileWarning,
  Send,
  Upload
} from 'lucide-react';
import type {
  BookletPageDTO,
  BookletSummaryDTO,
  PaperDTO,
  RescanRequestDTO
} from '@agri/shared';
import { api } from '../../lib/api';
import { exportPaperResultsExcel, exportPaperResultsPdf } from '../../lib/excel';
import { renderPdfToWebpPages, type RenderedPdfPage } from '../../lib/pdf';

export function ScanWorkspacePage() {
  const [tab, setTab] = useState<'papers' | 'rescans'>('papers');
  const [papers, setPapers] = useState<PaperDTO[]>([]);
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [booklets, setBooklets] = useState<BookletSummaryDTO[]>([]);
  const [rescans, setRescans] = useState<RescanRequestDTO[]>([]);

  // Booklet upload state
  const [registerNo, setRegisterNo] = useState('');
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [renderedPages, setRenderedPages] = useState<RenderedPdfPage[]>([]);
  const [coverPageNo, setCoverPageNo] = useState(1);
  const [rendering, setRendering] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Preview / mark ready modal
  const [previewBooklet, setPreviewBooklet] = useState<BookletSummaryDTO | null>(null);
  const [previewPages, setPreviewPages] = useState<BookletPageDTO[]>([]);
  const [previewCoverNo, setPreviewCoverNo] = useState(1);

  // Rescan fulfillment state
  const [activeRescan, setActiveRescan] = useState<RescanRequestDTO | null>(null);
  const [rescanPdf, setRescanPdf] = useState<File | null>(null);
  const [rescanRendered, setRescanRendered] = useState<RenderedPdfPage[]>([]);
  const [rescanReplaceAll, setRescanReplaceAll] = useState(false);

  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function loadAll() {
    try {
      const [pRes, rRes] = await Promise.all([
        api.scan.listPapers(),
        api.scan.listRescanQueue()
      ]);
      setPapers(pRes.papers);
      setRescans(rRes.requests);
      if (!selectedPaperId && pRes.papers.length > 0) {
        setSelectedPaperId(pRes.papers[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load scan workspace');
    }
  }

  async function loadBooklets(paperId: string) {
    try {
      const res = await api.scan.listPaperBooklets(paperId);
      setBooklets(res.booklets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load booklets');
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  useEffect(() => {
    if (selectedPaperId) void loadBooklets(selectedPaperId);
  }, [selectedPaperId]);

  const selectedPaper = papers.find((p) => p.id === selectedPaperId) ?? null;

  async function handleReferenceUpload(kind: 'question_paper' | 'answer_key', file: File) {
    if (!selectedPaperId) return;
    setError('');
    setMessage('');
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('file', file);
    try {
      await api.scan.uploadPaperFile(selectedPaperId, fd);
      setMessage(`Uploaded ${kind.replace('_', ' ')} (${file.name}).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reference upload failed');
    }
  }

  async function handleSelectBookletPdf(file: File) {
    setError('');
    setRendering(true);
    setPdfFile(file);
    try {
      const pages = await renderPdfToWebpPages(file);
      setRenderedPages(pages);
      setCoverPageNo(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to render PDF');
      setRenderedPages([]);
    } finally {
      setRendering(false);
    }
  }

  async function handleUploadBooklet(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedPaperId || !pdfFile || renderedPages.length === 0) return;
    setError('');
    setMessage('');
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('registerNo', registerNo.trim().toUpperCase());
      fd.append('coverPageNo', String(coverPageNo));
      fd.append('pdf', pdfFile);
      for (const p of renderedPages) {
        fd.append(`page_${p.pageNo}`, p.blob, `page_${p.pageNo}.webp`);
      }
      const res = await api.scan.uploadBooklet(selectedPaperId, fd);
      setMessage(`Uploaded booklet for ${registerNo.toUpperCase()} — Dummy Code: ${res.dummyCode}`);
      setRegisterNo('');
      setPdfFile(null);
      setRenderedPages([]);
      await loadBooklets(selectedPaperId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function openPreview(b: BookletSummaryDTO) {
    setPreviewBooklet(b);
    const res = await api.scan.listBookletPages(b.id);
    setPreviewPages(res.pages);
    const cover = res.pages.find((p) => p.isCover);
    setPreviewCoverNo(cover?.pageNo ?? 1);
  }

  async function handleMarkReady(bookletId: string, coverNo?: number) {
    setError('');
    try {
      await api.scan.markReady(bookletId, coverNo);
      setPreviewBooklet(null);
      setMessage('Booklet confirmed and marked Ready for valuation.');
      if (selectedPaperId) await loadBooklets(selectedPaperId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark ready');
    }
  }

  async function handleSelectRescanPdf(file: File) {
    setError('');
    setRescanPdf(file);
    try {
      const pages = await renderPdfToWebpPages(file);
      setRescanRendered(pages);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to render replacement PDF');
    }
  }

  async function handleFulfillRescan(e: React.FormEvent) {
    e.preventDefault();
    if (!activeRescan || rescanRendered.length === 0) return;
    setError('');
    setMessage('');
    const fd = new FormData();
    fd.append('replaceAll', String(rescanReplaceAll));
    if (rescanPdf) fd.append('pdf', rescanPdf);

    if (rescanReplaceAll) {
      for (const p of rescanRendered) {
        fd.append(`page_${p.pageNo}`, p.blob, `page_${p.pageNo}.webp`);
      }
    } else {
      const targetNos = activeRescan.pageNos;
      for (let i = 0; i < targetNos.length; i++) {
        const pageNo = targetNos[i]!;
        const rendered = rescanRendered[i] ?? rescanRendered[0]!;
        fd.append(`page_${pageNo}`, rendered.blob, `page_${pageNo}.webp`);
      }
    }

    try {
      await api.scan.fulfillRescan(activeRescan.bookletId, fd);
      setMessage(`Rescan fulfilled for ${activeRescan.dummyCode}.`);
      setActiveRescan(null);
      setRescanPdf(null);
      setRescanRendered([]);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Rescan fulfillment failed');
    }
  }

  async function handlePublishPaper() {
    if (!selectedPaperId) return;
    setError('');
    try {
      const res = await api.scan.publishPaper(selectedPaperId);
      setMessage(`Published ${res.publishedCount} booklet result(s).`);
      await loadAll();
      await loadBooklets(selectedPaperId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Publish failed');
    }
  }

  async function handleExport(format: 'excel' | 'pdf') {
    if (!selectedPaperId) return;
    setError('');
    try {
      const res = await api.scan.getPaperExport(selectedPaperId);
      if (format === 'excel') await exportPaperResultsExcel(res.paper, res.rows);
      else await exportPaperResultsPdf(res.paper, res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Scan Team Workspace</h1>
          <p className="mt-1 text-sm text-slate-600">
            Upload reference PDFs & answer booklets, confirm cover pages, fulfill rescans, and publish results.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setTab('papers')}
            className={`rounded-lg px-3 py-2 text-xs font-semibold ${
              tab === 'papers' ? 'bg-emerald-700 text-white' : 'border border-slate-200 bg-white text-slate-700'
            }`}
          >
            Assigned Papers ({papers.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('rescans')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
              tab === 'rescans' ? 'bg-amber-600 text-white' : 'border border-slate-200 bg-white text-slate-700'
            }`}
          >
            <FileWarning className="h-3.5 w-3.5" />
            Rescan Queue ({rescans.length})
          </button>
        </div>
      </div>

      {message && <div className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {tab === 'papers' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-2">
            {papers.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                No papers match your semester scan assignments yet.
              </div>
            ) : (
              papers.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPaperId(p.id)}
                  className={`w-full rounded-xl border p-4 text-left transition ${
                    selectedPaperId === p.id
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
                </button>
              ))
            )}
          </div>

          <div className="lg:col-span-8 space-y-5">
            {selectedPaper && (
              <>
                {/* Reference Files & Publish */}
                <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        {selectedPaper.subjectCode} — {selectedPaper.subjectName}
                      </h2>
                      <p className="text-xs text-slate-500">
                        QP: {selectedPaper.hasQuestionPaper ? 'Uploaded' : 'Missing'} • Answer Key:{' '}
                        {selectedPaper.hasAnswerKey ? 'Uploaded' : 'Missing'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                        <Upload className="h-3.5 w-3.5" />
                        Upload QP PDF
                        <input
                          type="file"
                          accept="application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void handleReferenceUpload('question_paper', f);
                          }}
                        />
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                        <Upload className="h-3.5 w-3.5" />
                        Upload Answer Key PDF
                        <input
                          type="file"
                          accept="application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (f) void handleReferenceUpload('answer_key', f);
                          }}
                        />
                      </label>
                      {selectedPaper.status === 'released' && (
                        <button
                          type="button"
                          onClick={() => void handlePublishPaper()}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Publish Results
                        </button>
                      )}
                      {(selectedPaper.status === 'released' || selectedPaper.status === 'published') && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleExport('excel')}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700"
                          >
                            <FileSpreadsheet className="h-3.5 w-3.5" />
                            Excel
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleExport('pdf')}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            PDF
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Booklet Upload */}
                <form
                  onSubmit={(e) => void handleUploadBooklet(e)}
                  className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
                >
                  <h3 className="text-sm font-semibold text-slate-900">Upload Student Booklet PDF</h3>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <input
                      placeholder="Student Register No (e.g. UASD26AGR001)"
                      value={registerNo}
                      onChange={(e) => setRegisterNo(e.target.value)}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      required
                    />
                    <input
                      type="file"
                      accept="application/pdf"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleSelectBookletPdf(f);
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs"
                      required
                    />
                    <div>
                      <label className="block text-[11px] text-slate-500">Cover Page No</label>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, renderedPages.length)}
                        value={coverPageNo}
                        onChange={(e) => setCoverPageNo(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
                      />
                    </div>
                  </div>

                  {rendering && <p className="text-xs text-slate-500">Rendering PDF pages to WebP...</p>}
                  {renderedPages.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs text-slate-600">
                        Rendered {renderedPages.length} page(s). Click a page to mark it as the Cover Page (hidden from valuators/reviewers):
                      </p>
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                        {renderedPages.map((p) => (
                          <button
                            key={p.pageNo}
                            type="button"
                            onClick={() => setCoverPageNo(p.pageNo)}
                            className={`relative overflow-hidden rounded border p-1 ${
                              coverPageNo === p.pageNo ? 'border-emerald-600 ring-2 ring-emerald-500' : 'border-slate-200'
                            }`}
                          >
                            <img src={p.previewUrl} alt={`Page ${p.pageNo}`} className="h-20 w-full object-cover" />
                            <div className="mt-1 text-[10px] font-medium">
                              p.{p.pageNo} {coverPageNo === p.pageNo && '(Cover)'}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={uploading || rendering || renderedPages.length === 0}
                    className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-40"
                  >
                    {uploading ? 'Uploading to R2...' : 'Upload Booklet & Generate Dummy Code'}
                  </button>
                </form>

                {/* Uploaded Booklets List */}
                <div className="rounded-xl border border-slate-200 bg-white shadow-xs">
                  <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900">
                    Uploaded Booklets ({booklets.length})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2">Register No</th>
                          <th className="px-3 py-2">Student</th>
                          <th className="px-3 py-2">Dummy Code</th>
                          <th className="px-3 py-2">Pages</th>
                          <th className="px-3 py-2">State</th>
                          <th className="px-3 py-2">Marks</th>
                          <th className="px-3 py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {booklets.map((b) => (
                          <tr key={b.id}>
                            <td className="px-3 py-2 font-mono">{b.registerNo}</td>
                            <td className="px-3 py-2">{b.studentName}</td>
                            <td className="px-3 py-2 font-mono font-semibold text-emerald-800">{b.dummyCode}</td>
                            <td className="px-3 py-2">{b.pageCount}</td>
                            <td className="px-3 py-2 capitalize">{b.state.replace('_', ' ')}</td>
                            <td className="px-3 py-2">
                              {b.totalHalfMarks !== null ? `${b.totalHalfMarks / 2}` : 'Hidden'}
                            </td>
                            <td className="px-3 py-2">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => void openPreview(b)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-slate-700 hover:bg-slate-50"
                                >
                                  <Eye className="h-3 w-3" />
                                  Preview
                                </button>
                                {b.state === 'uploaded' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleMarkReady(b.id)}
                                    className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-1 font-semibold text-white"
                                  >
                                    <CheckCircle2 className="h-3 w-3" />
                                    Mark Ready
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'rescans' && (
        <div className="space-y-4">
          {rescans.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No open rescan requests.
            </div>
          ) : (
            rescans.map((r) => (
              <div key={r.id} className="rounded-xl border border-amber-200 bg-white p-5 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono text-sm font-bold text-slate-900">{r.dummyCode}</span>
                    <span className="ml-2 text-xs text-slate-600">
                      {r.subjectCode} — {r.subjectName}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveRescan(r);
                      setRescanReplaceAll(r.reason === 'wrong_booklet');
                    }}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    Upload Rescan
                  </button>
                </div>
                <div className="text-xs text-slate-700">
                  <strong>Reason:</strong> {r.reason.replace('_', ' ')} •{' '}
                  <strong>Flagged Pages:</strong> {r.pageNos.length ? r.pageNos.join(', ') : 'Full booklet'} •{' '}
                  <strong>Raised by:</strong> {r.raisedByName}
                  {r.detail && <p className="mt-1 text-slate-600">{r.detail}</p>}
                </div>
              </div>
            ))
          )}

          {activeRescan && (
            <form
              onSubmit={(e) => void handleFulfillRescan(e)}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Fulfill Rescan for {activeRescan.dummyCode}
              </h3>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={rescanReplaceAll}
                  onChange={(e) => setRescanReplaceAll(e.target.checked)}
                />
                Replace entire booklet (instead of only flagged pages {activeRescan.pageNos.join(', ')})
              </label>
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleSelectRescanPdf(f);
                }}
                className="block text-xs"
                required
              />
              {rescanRendered.length > 0 && (
                <p className="text-xs text-emerald-700">
                  Rendered {rescanRendered.length} replacement page(s) ready to upload.
                </p>
              )}
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={rescanRendered.length === 0}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  Submit Rescan
                </button>
                <button
                  type="button"
                  onClick={() => setActiveRescan(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs text-slate-700"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {previewBooklet && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Preview {previewBooklet.dummyCode} ({previewBooklet.registerNo})
                </h3>
                <p className="text-xs text-slate-500">Select cover page and confirm readiness.</p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewBooklet(null)}
                className="rounded border border-slate-200 px-3 py-1 text-xs"
              >
                Close
              </button>
            </div>
            <div className="grid flex-1 grid-cols-2 gap-3 overflow-y-auto p-5 sm:grid-cols-3">
              {previewPages.map((p) => (
                <div
                  key={p.id}
                  onClick={() => setPreviewCoverNo(p.pageNo)}
                  className={`cursor-pointer rounded-lg border p-2 ${
                    previewCoverNo === p.pageNo ? 'border-emerald-600 ring-2 ring-emerald-500' : 'border-slate-200'
                  }`}
                >
                  <img
                    src={`/api/scan/booklets/${previewBooklet.id}/pages/${p.id}`}
                    alt={`Page ${p.pageNo}`}
                    className="h-48 w-full object-contain bg-slate-50"
                  />
                  <div className="mt-1 text-center text-xs font-medium">
                    Page {p.pageNo} {previewCoverNo === p.pageNo && '(Cover Page)'}
                  </div>
                </div>
              ))}
            </div>
            {previewBooklet.state === 'uploaded' && (
              <div className="border-t border-slate-200 px-5 py-3 text-right">
                <button
                  type="button"
                  onClick={() => void handleMarkReady(previewBooklet.id, previewCoverNo)}
                  className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white"
                >
                  Confirm Cover Page (p.{previewCoverNo}) & Mark Ready
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
