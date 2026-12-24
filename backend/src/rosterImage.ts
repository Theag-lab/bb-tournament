import type { Context } from 'hono';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import {
  ROSTER_IMAGE_ALLOWED_CONTENT_TYPES,
  ROSTER_IMAGE_MAX_SIZE_BYTES,
  ROSTER_PDF_CONTENT_TYPE,
  ROSTER_PDF_MAX_SIZE_BYTES,
  type ConfirmRosterImageUploadRequest,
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
    !!check?.sheet && !!check.analysis?.race && !!check.ruleset?.tier && !check.issues.some((i) => i.level === 'error');
  team.rosterStatus = clean ? 'validated' : 'created';
  team.rosterValidatedAutomatically = clean;
}

export async function confirmUpload(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const teamId = c.req.param('teamId')!;
  const password = c.req.query('password');
  const token = c.req.query('token');
  const body = await c.req.json<ConfirmRosterImageUploadRequest>().catch(() => null);
  const pdf = body?.pdf === true;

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
    team.rosterImage = pdf ? { updatedAt: new Date().toISOString(), pdf: true } : { updatedAt: new Date().toISOString() };
    team.rosterSheet = rosterSheet;
    applyAutomaticValidation(t, team);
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
      applyAutomaticValidation(t, tm);
    }
  });
  return c.json(toAdminTournamentView(await storage.getTournament(tournamentId)));
}
