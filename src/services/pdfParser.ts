import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { SCHEMA_LIMITS } from '../types/studymind';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedPdfPage {
  pageNumber: number;
  text: string;
}

export interface ParsedPdfResult {
  pageCount: number;
  pages: ParsedPdfPage[];
  isLikelyScanned: boolean;
  totalCharacters: number;
}

export async function parsePdfFile(
  file: File,
  onProgress?: (current: number, total: number) => void,
): Promise<ParsedPdfResult> {
  try {
    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({
      data: arrayBuffer,
      disableFontFace: true,
      disableRange: true,
      disableStream: true,
    });
    const pdf = await loadingTask.promise;

    const pageCount = pdf.numPages;
    const pages: ParsedPdfPage[] = [];
    let totalCharacters = 0;

    // Limit to 120 pages max on low-end devices to prevent out-of-memory crashes
    const maxPagesToProcess = Math.min(pageCount, 120);

    for (let pageNum = 1; pageNum <= maxPagesToProcess; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const strings = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .filter(Boolean);
      const rawText = strings.join(' ').replace(/\s+/g, ' ').trim();
      const text = rawText.slice(0, SCHEMA_LIMITS.PAGE_TEXT_MAX);
      totalCharacters += text.length;
      pages.push({ pageNumber: pageNum, text });
      onProgress?.(pageNum, maxPagesToProcess);

      // Yield execution every 3 pages to keep Oppo A37f UI responsive
      if (pageNum % 3 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 8));
      }
    }

    const isLikelyScanned = maxPagesToProcess > 0 && totalCharacters < maxPagesToProcess * 25;
    return {
      pageCount: maxPagesToProcess,
      pages,
      isLikelyScanned,
      totalCharacters,
    };
  } catch (err) {
    throw new Error(
      'Unable to open file. The PDF may be corrupted, password-protected, or too large for this device memory. Try a smaller PDF file.',
    );
  }
}

export async function renderPdfPageToCanvas(
  fileOrUrl: File | string,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  scale = 1.35,
): Promise<number> {
  const src = typeof fileOrUrl === 'string' ? fileOrUrl : await fileOrUrl.arrayBuffer();
  const pdf = await pdfjsLib.getDocument(typeof src === 'string' ? { url: src } : { data: src }).promise;
  const safePage = Math.min(Math.max(1, pageNumber), pdf.numPages);
  const page = await pdf.getPage(safePage);
  const viewport = page.getViewport({ scale });
  const context = canvas.getContext('2d');
  if (!context) return pdf.numPages;
  canvas.height = viewport.height;
  canvas.width = viewport.width;
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  return pdf.numPages;
}

export async function renderPdfPageToBase64(fileOrUrl: File | string, pageNumber: number): Promise<string> {
  const canvas = document.createElement('canvas');
  await renderPdfPageToCanvas(fileOrUrl, pageNumber, canvas, 1.5);
  return canvas.toDataURL('image/png').split(',')[1] || '';
}
