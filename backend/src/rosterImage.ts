import type { Context } from 'hono';
import { HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import {
  bbtcTeamIdOf,
  bbtcTeamPdfUrl,
  bbtcTeamUrl,
  ROSTER_IMAGE_ALLOWED_CONTENT_TYPES,
  ROSTER_IMAGE_MAX_SIZE_BYTES,
  ROSTER_PDF_CONTENT_TYPE,
  ROSTER_PDF_MAX_SIZE_BYTES,
  type ConfirmRosterImageUploadRequest,
  type ImportBbtcRosterRequest,
  type ImportBbtcRosterResponse,
  type RosterImageUploadUrlRequest,
  type RosterImageUploadUrlResponse,
  type Team,
  type Tournament,
} from '@bb-tournament/shared';
import * as storage from './storage';
import { authenticateTeam, isAdmin, requireAdmin } from './auth';
import { rosterChecksOf, toAdminTournamentView, toPublicTournament } from './sanitize';
import { readStoredRosterSheet } from './rosterPdf';
import { badRequest, forbidden, notFound } from './errors';

const s3 = new S3Client({});
const UPLOAD_URL_EXPIRY_SECONDS = 300;

export function assetsBucketName(): string {
  const bucket = process.env.ASSETS_BUCKET_NAME;
  if (!bucket) throw new Error('ASSETS_BUCKET_NAME env var is not set');
  return bucket;
}

export function rosterImageKey(tournamentId: string, teamId: string): string {
  return `roster-images/${tournamentId}/${teamId}`;
}

/** The coach's original PDF, when they sent one (the image is then its first page). */
export function rosterPdfKey(tournamentId: string, teamId: string): string {
  return `${rosterImageKey(tournamentId, teamId)}.pdf`;
}

/**
 * Verifies the caller may manage this team's roster image: either the admin (who can always
 * bypass the validation lock), or the team's own password — provided the roster hasn't already
 * been validated, at which point its image is frozen even for the owning coach.
 */
function assertCanManageRosterImage(
  tournament: Tournament,
  teamId: string,
  password: string | undefined,
  token: string | undefined
): void {
  if (isAdmin(tournament, token)) {
    if (!tournament.teams.some((t) => t.id === teamId)) throw notFound('Team not found');
    return;
  }
  const team = authenticateTeam(tournament, teamId, password);
  if (tournament.requireRosterValidation && team.rosterStatus === 'validated') {
    throw forbidden('This roster has been validated and can no longer be modified', 'roster_locked');
  }
}

export async function getUploadUrl(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const teamId = c.req.param('teamId')!;
  const password = c.req.query('password');
  const token = c.req.query('token');
  const body = await c.req.json<RosterImageUploadUrlRequest>().catch(() => null);
  const contentType = body?.contentType;
  const isPdf = contentType === ROSTER_PDF_CONTENT_TYPE;
  if (!contentType || (!isPdf && !(ROSTER_IMAGE_ALLOWED_CONTENT_TYPES as readonly string[]).includes(contentType))) {
    throw badRequest(
      `contentType must be one of: ${[...ROSTER_IMAGE_ALLOWED_CONTENT_TYPES, ROSTER_PDF_CONTENT_TYPE].join(', ')}`
    );
  }

  const tournament = await storage.getTournament(tournamentId);
  assertCanManageRosterImage(tournament, teamId, password, token);

  const { url, fields } = await createPresignedPost(s3, {
    Bucket: assetsBucketName(),
    Key: isPdf ? rosterPdfKey(tournamentId, teamId) : rosterImageKey(tournamentId, teamId),
    Conditions: [
      ['content-length-range', 0, isPdf ? ROSTER_PDF_MAX_SIZE_BYTES : ROSTER_IMAGE_MAX_SIZE_BYTES],
      ['eq', '$Content-Type', contentType],
    ],
    Fields: { 'Content-Type': contentType },
    Expires: UPLOAD_URL_EXPIRY_SECONDS,
  });

  const response: RosterImageUploadUrlResponse = { url, fields };
  return c.json(response);
}

const BBTC_FETCH_TIMEOUT_MS = 15_000;

/** Downloads a team's PDF from bbtc.pl (public, no login). */
async function fetchBbtcPdf(teamId: string): Promise<Uint8Array> {
  const unreachable = () =>
    badRequest(
      "Le PDF de cette équipe n'a pas pu être récupéré sur bbtc.pl. Vérifiez le lien, ou exportez le PDF et envoyez-le.",
      'bbtc_unreachable'
    );
  let res: Response;
  try {
    res = await fetch(bbtcTeamPdfUrl(teamId), {
      signal: AbortSignal.timeout(BBTC_FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'bb-tournament roster import' },
    });
  } catch (err) {
    console.warn('bbtc fetch failed', teamId, err);
    throw unreachable();
  }
  if (!res.ok || !(res.headers.get('content-type') ?? '').includes('pdf')) {
    console.warn('bbtc fetch: unexpected response', teamId, res.status, res.headers.get('content-type'));
    throw unreachable();
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > ROSTER_PDF_MAX_SIZE_BYTES || new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
    throw unreachable();
  }
  return bytes;
}

/**
 * The coach gives the link of their saved bbtc.pl team instead of a file: the PDF is fetched from
 * bbtc.pl and stored as the team's roster PDF, then sent back for the browser to render its first
 * page; the browser finishes like a PDF upload (image upload, then confirm with bbtcUrl).
 */
export async function importBbtcRoster(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const teamId = c.req.param('teamId')!;
  const password = c.req.query('password');
  const token = c.req.query('token');
  const body = await c.req.json<ImportBbtcRosterRequest>().catch(() => null);
  const bbtcId = typeof body?.url === 'string' ? bbtcTeamIdOf(body.url) : null;
  if (!bbtcId) {
    throw badRequest(
      'Lien bbtc.pl non reconnu : copiez le lien de votre équipe enregistrée (https://bbtc.pl/team/edit/…).',
      'bbtc_link_invalid'
    );
  }

  const tournament = await storage.getTournament(tournamentId);
  assertCanManageRosterImage(tournament, teamId, password, token);

  const pdf = await fetchBbtcPdf(bbtcId);
  await s3.send(
    new PutObjectCommand({
      Bucket: assetsBucketName(),
      Key: rosterPdfKey(tournamentId, teamId),
      Body: pdf,
      ContentType: ROSTER_PDF_CONTENT_TYPE,
    })
  );

  const response: ImportBbtcRosterResponse = {
    pdfBase64: Buffer.from(pdf).toString('base64'),
    bbtcUrl: bbtcTeamUrl(bbtcId),
  };
  return c.json(response);
}

/**
 * With a roster ruleset, a roster read from its PDF with no error is validated on the spot; with
 * errors it goes back to the coach (status 'created': fix and send again, or submit it anyway for
 * the organiser to decide). An already validated roster is left alone (only the admin can upload
 * then, and keeps the decision).
 */
export function applyAutomaticValidation(t: Tournament, team: Team): void {
  if (!t.rosterRuleset || !t.requireRosterValidation || team.rosterStatus === 'validated') return;
  const check = rosterChecksOf(t).get(team.id);
  const clean =
    !!check?.sheet && !!check.analysis?.race && !!check.ruleset?.tierName && !check.issues.some((i) => i.level === 'error');
  team.rosterStatus = clean ? 'validated' : 'created';
  team.rosterValidatedAutomatically = clean;
}

/**
 * After a team's roster changed: that team, then its squadmates still waiting ('created') with a
 * read roster — squad rules (Picbowl's shared gold) may have just become satisfied for them.
 */
export function applyAutomaticValidationWithSquad(t: Tournament, team: Team): void {
  applyAutomaticValidation(t, team);
  if (t.format !== 'team' || !team.squadId) return;
  for (const mate of t.teams) {
    if (mate.id !== team.id && mate.squadId === team.squadId && mate.rosterStatus === 'created' && mate.rosterSheet?.sheet) {
      applyAutomaticValidation(t, mate);
    }
  }
}

export async function confirmUpload(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const teamId = c.req.param('teamId')!;
  const password = c.req.query('password');
  const token = c.req.query('token');
  const body = await c.req.json<ConfirmRosterImageUploadRequest>().catch(() => null);
  const pdf = body?.pdf === true;
  const bbtcId = pdf && typeof body?.bbtcUrl === 'string' ? bbtcTeamIdOf(body.bbtcUrl) : null;

  const before = await storage.getTournament(tournamentId);
  if (before.rosterRuleset && !pdf) {
    throw badRequest('Ce tournoi demande le roster en PDF (export bbtc.pl), pas une capture d’écran.', 'roster_pdf_required');
  }

  if (pdf) {
    // Don't link a PDF that never made it to S3 (failed or skipped upload).
    try {
      await s3.send(new HeadObjectCommand({ Bucket: assetsBucketName(), Key: rosterPdfKey(tournamentId, teamId) }));
    } catch {
      throw badRequest('The roster PDF was not uploaded', 'roster_pdf_missing');
    }
  }
  // Read the roster out of the PDF now (never fails the upload: errors are stored for the admin).
  const rosterSheet = pdf ? await readStoredRosterSheet(tournamentId, teamId) : null;

  await storage.updateTournament(tournamentId, (t) => {
    assertCanManageRosterImage(t, teamId, password, token);
    const team = t.teams.find((tm) => tm.id === teamId);
    if (!team) throw notFound('Team not found');
    const updatedAt = new Date().toISOString();
    team.rosterImage = pdf
      ? { updatedAt, pdf: true, ...(bbtcId ? { bbtcUrl: bbtcTeamUrl(bbtcId) } : {}) }
      : { updatedAt };
    team.rosterSheet = rosterSheet;
    applyAutomaticValidationWithSquad(t, team);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toPublicTournament(tournament, teamId));
}

/**
 * Admin: reads a team's roster PDF again (after a parser improvement, or for a PDF sent before
 * the automatic check existed).
 */
export async function rereadRosterSheet(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const teamId = c.req.param('teamId')!;
  const token = c.req.query('token');
  const before = await storage.getTournament(tournamentId);
  requireAdmin(before, token);
  const team = before.teams.find((tm) => tm.id === teamId);
  if (!team) throw notFound('Team not found');
  if (!team.rosterImage?.pdf) throw badRequest('This team sent no roster PDF', 'roster_pdf_missing');

  const rosterSheet = await readStoredRosterSheet(tournamentId, teamId);
  await storage.updateTournament(tournamentId, (t) => {
    const tm = t.teams.find((x) => x.id === teamId);
    if (tm?.rosterImage?.pdf) {
      tm.rosterSheet = rosterSheet;
      applyAutomaticValidationWithSquad(t, tm);
    }
  });
  return c.json(toAdminTournamentView(await storage.getTournament(tournamentId)));
}
