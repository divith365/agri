import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { pdfjsLib } from '../lib/pdf';

interface PdfReferenceViewerProps {
  url: string;
  title: string;
  initialPage?: number;
  onClose: () => void;
}

export function PdfReferenceViewer({ url, title, initialPage = 1, onClose }: PdfReferenceViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pageNum, setPageNum] = useState(initialPage);
  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setPageNum(initialPage);
  }, [initialPage]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error('Reference PDF not available');
        return res.arrayBuffer();
      })
      .then((buf) => pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise)
      .then((doc) => {
        if (cancelled) return;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load PDF');
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    const clamped = Math.max(1, Math.min(pageNum, pdfDoc.numPages));
    pdfDoc.getPage(clamped).then(async (page) => {
      if (cancelled || !canvasRef.current) return;
      const viewport = page.getViewport({ scale: 1.35 });
      const canvas = canvasRef.current;
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    });
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageNum]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            {numPages > 0 && (
              <p className="text-xs text-slate-500">
                Page {pageNum} of {numPages}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {numPages > 0 && (
              <>
                <button
                  type="button"
                  disabled={pageNum <= 1}
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  className="rounded-md border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={pageNum >= numPages}
                  onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
                  className="rounded-md border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-4 text-center">
          {loading && <div className="py-12 text-sm text-slate-500">Rendering PDF...</div>}
          {error && <div className="py-12 text-sm text-red-600">{error}</div>}
          {!loading && !error && <canvas ref={canvasRef} className="mx-auto rounded bg-white shadow" />}
        </div>
      </div>
    </div>
  );
}
