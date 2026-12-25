import type { Context } from 'hono';
import type { DraftPickRequest, DraftUnpickRequest, PairRoundSquadsRequest, RerandomizeRoundRequest, SwapRoundMatchesRequest } from '@bb-tournament/shared';
import * as storage from '../storage';
import { authenticateTeam, isAdmin, requireAdmin } from '../auth';
import { cancelRound as cancelLastRound, draftPick as applyDraftPick, draftUnpick as applyDraftUnpick, generateNextRound, launchRound, pairRoundSquads, rerandomizeRound, swapRoundMatches } from '../rounds';
import { launchKnockoutPhase } from '../bracket';
import { toAdminTournamentView, toPublicTournament } from '../sanitize';
import { badRequest, forbidden } from '../errors';

function parseRoundNumber(c: Context): number {
  const raw = c.req.param('roundNumber');
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw badRequest('Invalid round number');
  return n;
}

export async function generateRound(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const token = c.req.query('token');

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    generateNextRound(t);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toAdminTournamentView(tournament), 201);
}

export async function swapMatches(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const roundNumber = parseRoundNumber(c);
  const token = c.req.query('token');
  const body = await c.req.json<SwapRoundMatchesRequest>().catch(() => null);
  if (!body?.teamId1 || !body?.teamId2) throw badRequest('teamId1 and teamId2 are required');

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    swapRoundMatches(t, roundNumber, body.teamId1, body.teamId2);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toAdminTournamentView(tournament));
}

export async function pairSquads(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const roundNumber = parseRoundNumber(c);
  const token = c.req.query('token');
  const body = await c.req.json<PairRoundSquadsRequest>().catch(() => null);
  if (!body?.squadId1 || !body?.squadId2) throw badRequest('squadId1 and squadId2 are required');

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    pairRoundSquads(t, roundNumber, body.squadId1, body.squadId2);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toAdminTournamentView(tournament));
}

export async function rerandomize(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const roundNumber = parseRoundNumber(c);
  const token = c.req.query('token');
  const body = await c.req.json<RerandomizeRoundRequest>().catch(() => null);

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    rerandomizeRound(t, roundNumber, body?.keepLocks !== false);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toAdminTournamentView(tournament));
}

export async function launchKnockout(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const token = c.req.query('token');

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    launchKnockoutPhase(t);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toAdminTournamentView(tournament), 201);
}

export async function launch(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const roundNumber = parseRoundNumber(c);
  const token = c.req.query('token');

  // Checked up front (before spending a backup copy) rather than inside the update's own
  // requireAdmin check further down.
  requireAdmin(await storage.getTournament(tournamentId), token);
  await storage.backupTournament(tournamentId);

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    launchRound(t, roundNumber);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toAdminTournamentView(tournament));
}

export async function cancelRound(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const roundNumber = parseRoundNumber(c);
  const token = c.req.query('token');

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    cancelLastRound(t, roundNumber);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(toAdminTournamentView(tournament));
}

/**
 * Draft mode: a coach chooses an opponent for themselves or for a squadmate still without one
 * (a captain can draft for the squad), or the admin for anyone. Coach auth: `teamId` + `password`.
 */
export async function draftPick(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const roundNumber = parseRoundNumber(c);
  const token = c.req.query('token');
  const authTeamId = c.req.query('teamId');
  const password = c.req.query('password');
  const body = await c.req.json<DraftPickRequest>().catch(() => null);
  if (!body?.teamId || !body?.opponentTeamId) throw badRequest('teamId and opponentTeamId are required');

  let viewerTeamId: string | null = null;
  await storage.updateTournament(tournamentId, (t) => {
    if (!isAdmin(t, token)) {
      const me = authenticateTeam(t, authTeamId, password);
      const forTeam = t.teams.find((tm) => tm.id === body.teamId);
      if (!forTeam || !me.squadId || forTeam.squadId !== me.squadId) {
        throw forbidden('Vous ne pouvez choisir que pour un coach de votre équipe', 'not_squadmate');
      }
      viewerTeamId = me.id;
    }
    applyDraftPick(t, roundNumber, body.teamId, body.opponentTeamId);
  });

  const tournament = await storage.getTournament(tournamentId);
  return c.json(viewerTeamId ? toPublicTournament(tournament, viewerTeamId) : toAdminTournamentView(tournament));
}

/** Draft mode, admin: cancels a choice (match not played yet). */
export async function draftUnpick(c: Context) {
  const tournamentId = c.req.param('tournamentId')!;
  const roundNumber = parseRoundNumber(c);
  const token = c.req.query('token');
  const body = await c.req.json<DraftUnpickRequest>().catch(() => null);
  if (!body?.teamId) throw badRequest('teamId is required');

  await storage.updateTournament(tournamentId, (t) => {
    requireAdmin(t, token);
    applyDraftUnpick(t, roundNumber, body.teamId);
  });

  return c.json(toAdminTournamentView(await storage.getTournament(tournamentId)));
}
