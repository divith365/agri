import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderedPdfPage {
  pageNo: number;
  blob: Blob;
  previewUrl: string;
}

export async function renderPdfToWebpPages(
  file: File,
  options?: { scale?: number; quality?: number; maxPages?: number }
): Promise<RenderedPdfPage[]> {
  const scale = options?.scale ?? 1.5;
  const quality = options?.quality ?? 0.84;
  const maxPages = options?.maxPages ?? 20;

  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data }).promise;
  const pageCount = pdf.numPages;

  if (pageCount < 1 || pageCount > maxPages) {
    throw new Error(`PDF has ${pageCount} pages; allowed range is 1 to ${maxPages} pages.`);
  }

  const pages: RenderedPdfPage[] = [];
  for (let pageNo = 1; pageNo <= pageCount; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(`Failed to encode page ${pageNo} as WebP`))),
        'image/webp',
        quality
      );
    });

    pages.push({
      pageNo,
      blob,
      previewUrl: URL.createObjectURL(blob)
    });
  }

  return pages;
}

export { pdfjsLib };
