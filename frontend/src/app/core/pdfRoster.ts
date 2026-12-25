/**
 * Renders the first page of a roster PDF (bbtc.pl export, maralpin sheet…) to a PNG, shown on the
 * site in place of a screenshot; the PDF itself is kept for the automatic roster check.
 * pdf.js is loaded on demand: only coaches sending a PDF download it.
 */
const TARGET_WIDTH_PX = 1600;

export async function renderPdfFirstPage(file: Blob): Promise<Blob> {
  const pdfjs = await import('pdfjs-dist');
  // Copied from node_modules by angular.json ("assets").
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: TARGET_WIDTH_PX / page.getViewport({ scale: 1 }).width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas indisponible');
    // White background: PDF pages are transparent where nothing is drawn.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Rendu du PDF impossible'))), 'image/png')
    );
  } finally {
    await doc.destroy();
  }
}
