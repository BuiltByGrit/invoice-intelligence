import { useEffect, useRef, useState } from 'react';
import type { InvoiceRecord } from '../shared/types';
import type { Workspace } from './workspace';

const MAX_PAGES = 10;

/**
 * PDFs are drawn onto a canvas instead of being handed to the browser's viewer, so scripts,
 * links and forms inside an untrusted document are never active.
 */
async function drawPdf(blob: Blob, host: HTMLElement, signal: AbortSignal): Promise<string | null> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href;
  const task = pdfjs.getDocument({ data: await blob.arrayBuffer(), enableXfa: false, stopAtErrors: false });
  try {
    const pdf = await task.promise;
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
      const page = await pdf.getPage(n);
      if (signal.aborted) return null;
      const viewport = page.getViewport({ scale: 1400 / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `Page ${n} of the original invoice`);
      await page.render({ canvas, viewport }).promise;
      if (signal.aborted) return null;
      host.append(canvas);
    }
    return pdf.numPages > MAX_PAGES ? `Showing the first ${MAX_PAGES} of ${pdf.numPages} pages.` : null;
  } finally {
    await task.destroy();
  }
}

export function Preview({ workspace, invoice }: { workspace: Workspace; invoice: InvoiceRecord }) {
  const host = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>('Loading the original…');
  const { id, mimeType, documentAvailable } = invoice;

  useEffect(() => {
    if (!documentAvailable) return;
    const controller = new AbortController();
    const element = host.current!;
    let url = '';
    void (async () => {
      try {
        const blob = await workspace.document(id);
        if (controller.signal.aborted) return;
        if (mimeType === 'application/pdf') {
          const message = await drawPdf(blob, element, controller.signal);
          if (!controller.signal.aborted) setNote(message);
        } else {
          url = URL.createObjectURL(blob);
          const image = new Image();
          image.alt = 'The original invoice';
          image.src = url;
          await image.decode();
          if (controller.signal.aborted) return;
          element.append(image);
          setNote(null);
        }
      } catch {
        if (!controller.signal.aborted) setNote('The original could not be displayed. The file may be damaged or password-protected.');
      }
    })();
    return () => {
      controller.abort();
      element.replaceChildren();
      if (url) URL.revokeObjectURL(url);
    };
  }, [workspace, id, mimeType, documentAvailable]);

  return (
    <section className="preview" aria-label="Original document">
      <div className="preview-bar">
        <strong>Original document</strong>
        <span title={invoice.fileName}>{invoice.fileName}</span>
      </div>
      <div className="paper" ref={host} />
      {documentAvailable ? note && <p className="preview-note">{note}</p> : <p className="preview-note">The original was deleted at the end of its retention period.</p>}
    </section>
  );
}
