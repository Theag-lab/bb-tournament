import type { Context } from 'hono';
import type { CreateBackupResponse, ListBackupsResponse, Tournament } from '@bb-tournament/shared';
import * as storage from '../storage';
import { requireAdmin } from '../auth';
import { AppError, badRequest, notFound } from '../errors';
import { toAdminTournamentView } from '../sanitize';

export async function listBackups(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const token = c.req.query('token');

  const tournament = await storage.getTournament(tournamentId);
  requireAdmin(tournament, token);

  const backups = await storage.listBackups(tournamentId);
  const response: ListBackupsResponse = { backups };
  return c.json(response);
}

export async function createBackup(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const token = c.req.query('token');

  const tournament = await storage.getTournament(tournamentId);
  requireAdmin(tournament, token);

  const backup: CreateBackupResponse = await storage.backupTournament(tournamentId);
  return c.json(backup, 201);
}

/**
 * Replaces the tournament with one of its backups — irreversible: everything since that backup is
 * lost (the frontend asks for confirmation). Kept from the current tournament: its id, admin
 * token (an older token may since have been shared or changed) and public listing setting, which
 * are about access, not the tournament's state.
 */
export async function restoreBackup(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const token = c.req.query('token');
  const index = Number(c.req.param('index'));
  if (!Number.isInteger(index) || index < 1) throw badRequest('Invalid backup index');

  const current = await storage.getTournament(tournamentId);
  requireAdmin(current, token);

  let backup: Tournament;
  try {
    backup = await storage.getTournament(`${tournamentId}-bkp-${index}`);
  } catch (e) {
    if (e instanceof AppError && e.statusCode === 404) throw notFound(`Backup #${index} not found`, 'backup_not_found');
    throw e;
  }

  const restored = await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    const keep = { id: tournamentId, adminToken: t.adminToken, isPublic: t.isPublic };
    for (const key of Object.keys(t)) delete (t as unknown as Record<string, unknown>)[key];
    Object.assign(t, structuredClone(backup), keep);
    return t;
  });
  // FUMBBL tracking may differ between the backup and what it replaces.
  await storage.setFumbblSubscription(tournamentId, restored.fumbbl?.enabled === true);

  return c.json(toAdminTournamentView(restored));
}
