/**
 * Reads the roster out of a coach's roster PDF (bbtc.pl export, maralpin sheet…): text of the first
 * page with pdf.js, then the shared parser (shared/src/rosterSheet.ts). Never throws: a PDF that
 * can't be read gives a StoredRosterSheet with an error, and the upload goes through anyway.
 */
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { PdfTextItem, StoredRosterSheet } from '@bb-tournament/shared';
import { parseRosterSheet } from '@bb-tournament/shared/dist/rosterSheet';
import { assetsBucketName, rosterPdfKey } from './rosterImage';

const s3 = new S3Client({});

/** Positioned text items of the first page. pdf.js (~3 MB) is only loaded when a PDF is read. */
export async function firstPageText(data: Uint8Array): Promise<PdfTextItem[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Run pdf.js's worker code in this process (no worker threads in a Lambda).
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, verbosity: 0 }).promise;
  try {
    const content = await (await doc.getPage(1)).getTextContent();
    const items: PdfTextItem[] = [];
    for (const item of content.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      items.push([item.str, item.transform[4], item.transform[5], item.width, item.height]);
    }
    return items;
  } finally {
    await doc.destroy();
  }
}

export function readRosterSheetFromPdf(data: Uint8Array): Promise<StoredRosterSheet> {
  return firstPageText(data).then(
    (items) => {
      const sheet = parseRosterSheet(items);
      return {
        readAt: new Date().toISOString(),
        sheet,
        error: sheet ? null : "Aucun tableau de joueurs trouvé en première page du PDF (est-ce bien une feuille d'équipe ?).",
      };
    },
    (err: unknown) => {
      console.warn('roster PDF unreadable', err);
      return { readAt: new Date().toISOString(), sheet: null, error: "Ce PDF n'a pas pu être lu." };
    }
  );
}

/** Reads the PDF stored for a team. */
export async function readStoredRosterSheet(tournamentId: string, teamId: string): Promise<StoredRosterSheet> {
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: assetsBucketName(), Key: rosterPdfKey(tournamentId, teamId) }));
    const bytes = await res.Body!.transformToByteArray();
    return await readRosterSheetFromPdf(bytes);
  } catch (err) {
    console.warn('roster PDF missing', tournamentId, teamId, err);
    return { readAt: new Date().toISOString(), sheet: null, error: 'PDF introuvable.' };
  }
}
