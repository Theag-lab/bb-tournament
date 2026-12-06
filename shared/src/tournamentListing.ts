/**
 * The public tournaments page (/tournaments): which tournaments are upcoming, in progress or
 * finished, and the summary shown for each.
 */
import type { Tournament, TournamentFormat, TournamentMode } from './types';

/** upcoming = no round launched yet; ongoing = a round launched; finished = every round played. */
export type TournamentStatus = 'upcoming' | 'ongoing' | 'finished';

export interface TournamentListing {
  id: string;
  name: string;
  organizerCoachName: string;
  mode: TournamentMode;
  format: TournamentFormat;
  status: TournamentStatus;
  /** Coaches signed up (substitutes included). */
  teamCount: number;
  /** Highest launched round (0 when none), and the planned number of rounds where there is one. */
  currentRound: number;
  roundCount: number | null;
  createdAt: string;
}

const UNPLAYED: ReadonlySet<string> = new Set(['pending', 'accepted', 'awaiting_confirmation']);

/**
 * `knockoutChampionTeamId`: the winner of the final in 'pools_knockout' mode (null while the
 * bracket is still being played), the only way such a tournament is finished.
 *
 * A ladder has no rounds and no planned end: upcoming until a first match is played, then ongoing.
 */
export function tournamentStatus(t: Tournament, knockoutChampionTeamId: string | null = null): TournamentStatus {
  if (t.mode === 'ladder') {
    return t.challenges.some((c) => c.status === 'completed') ? 'ongoing' : 'upcoming';
  }
  const launched = t.rounds.filter((r) => r.status === 'launched');
  if (launched.length === 0) return 'upcoming';
  if (t.mode === 'pools_knockout') return knockoutChampionTeamId ? 'finished' : 'ongoing';

  const launchedNumbers = new Set(launched.map((r) => r.number));
  const allRoundsLaunched = t.roundCount !== null && launched.length >= t.roundCount;
  const allMatchesPlayed = t.challenges.every((c) => c.round === null || !launchedNumbers.has(c.round) || !UNPLAYED.has(c.status));
  return allRoundsLaunched && allMatchesPlayed ? 'finished' : 'ongoing';
}

export function tournamentListing(t: Tournament, knockoutChampionTeamId: string | null = null): TournamentListing {
  const launched = t.rounds.filter((r) => r.status === 'launched').map((r) => r.number);
  return {
    id: t.id,
    name: t.name,
    organizerCoachName: t.organizerCoachName,
    mode: t.mode,
    format: t.format,
    status: tournamentStatus(t, knockoutChampionTeamId),
    teamCount: t.teams.length,
    currentRound: launched.length ? Math.max(...launched) : 0,
    roundCount: t.roundCount,
    createdAt: t.createdAt,
  };
}
