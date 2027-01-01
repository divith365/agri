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

export interface ExtractedSectionDraft {
  id: string;
  name: string;
  answerAnyN: number | null;
}

export interface ExtractedQuestionDraft {
  id: string;
  sectionId: string;
  parentId: string | null;
  number: string;
  maxHalfMarks: number;
  text: string;
  paperPage: number;
  keyPage: number | null;
}

export async function extractStructureFromPdfUrl(url: string): Promise<{
  hasText: boolean;
  sections: ExtractedSectionDraft[];
  questions: ExtractedQuestionDraft[];
}> {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('Question Paper PDF not uploaded yet');
  const buf = await res.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;

  let totalChars = 0;
  const sections: ExtractedSectionDraft[] = [];
  const questions: ExtractedQuestionDraft[] = [];

  let currentSection: ExtractedSectionDraft | null = null;
  const ensureSection = (name = 'Part A', answerAnyN: number | null = null) => {
    if (!currentSection) {
      currentSection = { id: crypto.randomUUID(), name, answerAnyN };
      sections.push(currentSection);
    }
    return currentSection;
  };

  const seenQNumbers = new Set<string>();

  for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
    const page = await pdf.getPage(pageNo);
    const tc = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of tc.items as Array<{ str?: string; transform?: number[] }>) {
      const str = item.str ?? '';
      totalChars += str.trim().length;
      const y = item.transform?.[5] ?? null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 4) {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = str;
      } else {
        currentLine += (currentLine && str ? ' ' : '') + str;
      }
      if (y !== null) lastY = y;
    }
    if (currentLine.trim()) lines.push(currentLine.trim());

    for (const line of lines) {
      // Detect section header e.g. "Part A (Answer any 2)" or "Section I - Attempt any 5"
      const secMatch = /^(?:part|section)\s*[-:]?\s*([A-Z0-9IVX]+)\b(.*)$/i.exec(line);
      if (secMatch) {
        const anyMatch = /(?:answer|attempt)\s+any\s+(\d+)/i.exec(line);
        const sec: ExtractedSectionDraft = {
          id: crypto.randomUUID(),
          name: `Part ${secMatch[1]!.toUpperCase()}`,
          answerAnyN: anyMatch ? Number(anyMatch[1]) : null
        };
        currentSection = sec;
        sections.push(sec);
        continue;
      }

      // Update answerAnyN if on its own line
      const standaloneAny = /(?:answer|attempt)\s+any\s+(\d+)/i.exec(line);
      if (standaloneAny && currentSection && currentSection.answerAnyN === null) {
        currentSection.answerAnyN = Number(standaloneAny[1]);
      }

      // Detect question line e.g. "1. Define soil... (5 marks)" or "Q1. ... [10]"
      const qMatch = /^(?:Q\.?\s*)?(\d+[a-z]?)[.)]\s+(.+)$/i.exec(line);
      if (qMatch) {
        const num = qMatch[1]!;
        if (seenQNumbers.has(num)) continue;
        seenQNumbers.add(num);
        const rest = qMatch[2]!;
        const marksMatch =
          /(?:\(|\[)(\d+(?:\.5)?)\s*(?:marks?|m)?(?:\)|\])|(\d+(?:\.5)?)\s*(?:marks?)\b/i.exec(rest);
        const marksVal = marksMatch ? Number(marksMatch[1] ?? marksMatch[2]) : 5;
        const sec = ensureSection();
        questions.push({
          id: crypto.randomUUID(),
          sectionId: sec.id,
          parentId: null,
          number: num,
          maxHalfMarks: Math.max(1, Math.round(marksVal * 2)),
          text: rest.slice(0, 140),
          paperPage: pageNo,
          keyPage: null
        });
      }
    }
  }

  return {
    hasText: totalChars >= 20,
    sections,
    questions
  };
}

export { pdfjsLib };
