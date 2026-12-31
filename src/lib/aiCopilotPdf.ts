import * as pdfjsLib from "pdfjs-dist";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.mjs",
  import.meta.url
).toString();

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface ExtractedPdfTextResult {
  text: string;
  pageCount: number;
  extractedPages: number;
  truncated: boolean;
}

/**
 * Extracts readable text from a base64-encoded PDF inside the renderer process
 * using Onicord's Vite-bundled pdfjs-dist worker.
 */
export async function extractPdfTextFromBase64(
  base64?: string | null,
  maxPages = 8,
  maxChars = 16000
): Promise<ExtractedPdfTextResult> {
  if (!base64 || typeof base64 !== "string") {
    return { text: "", pageCount: 0, extractedPages: 0, truncated: false };
  }

  const data = base64ToUint8Array(base64);
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;

  try {
    const pageCount = pdf.numPages || 0;
    const pagesToRead = Math.min(pageCount, Math.max(1, maxPages));
    const chunks: string[] = [];
    let totalLen = 0;
    let truncated = pageCount > pagesToRead;

    for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const pageText = (content?.items || [])
        .map((item) => ("str" in item && typeof item.str === "string" ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      if (pageText) {
        const block = `[Page ${pageNum}]\n${pageText}`;
        if (totalLen + block.length > maxChars) {
          const remaining = Math.max(0, maxChars - totalLen);
          if (remaining > 0) {
            chunks.push(block.slice(0, remaining));
          }
          truncated = true;
          break;
        }
        chunks.push(block);
        totalLen += block.length + 2;
      }
    }

    return {
      text: chunks.join("\n\n"),
      pageCount,
      extractedPages: chunks.length,
      truncated,
    };
  } finally {
    try {
      await pdf.destroy();
    } catch (_) {}
  }
}
