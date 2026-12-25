/**
 * 'swiss_draft' team pairing (see TeamPairingMode): inside a squad-vs-squad confrontation, the
 * coaches choose their opponent among the opposing squad's coaches not yet chosen. Shared by the
 * backend (validating a choice) and the coach's page (offering the choice).
 */
import { activeSquadMembers, type Challenge, type Replacement, type RoundInfo, type Team } from './types';

export interface DraftInput {
  teams: Pick<Team, 'id' | 'squadId' | 'substitute'>[];
  replacements?: Replacement[] | null;
  challenges: Pick<Challenge, 'team1Id' | 'team2Id' | 'round'>[];
  rounds: Pick<RoundInfo, 'number' | 'squadGroups'>[];
}

/** One squad-vs-squad confrontation of a draft round, from one squad's side. */
export interface DraftConfrontation {
  squadId: string;
  opponentSquadId: string;
  /** Coaches of each side playing the round and not matched yet. */
  unpaired: string[];
  opponentUnpaired: string[];
}

function pairedIn(input: DraftInput, roundNumber: number): Set<string> {
  return new Set(input.challenges.filter((c) => c.round === roundNumber).flatMap((c) => [c.team1Id, c.team2Id]));
}

/**
 * The confrontation `squadId` plays in draft round `roundNumber`, or null when there is none to
 * draft (not a draft round, a triangle — paired automatically —, or the squad sits out).
 */
export function draftConfrontationOf(input: DraftInput, roundNumber: number, squadId: string): DraftConfrontation | null {
  const group = input.rounds.find((r) => r.number === roundNumber)?.squadGroups?.find((g) => g.includes(squadId));
  if (!group || group.length !== 2) return null;
  const opponentSquadId = group[0] === squadId ? group[1] : group[0];
  const paired = pairedIn(input, roundNumber);
  const unpairedOf = (id: string) =>
    [...activeSquadMembers(input.teams, input.replacements, id, roundNumber)].filter((teamId) => !paired.has(teamId));
  return { squadId, opponentSquadId, unpaired: unpairedOf(squadId), opponentUnpaired: unpairedOf(opponentSquadId) };
}

/** Coaches of draft round `roundNumber` still waiting for an opponent (byes of uneven squads excluded). */
export function draftPendingCoaches(input: DraftInput, roundNumber: number): string[] {
  const round = input.rounds.find((r) => r.number === roundNumber);
  const pending: string[] = [];
  for (const group of round?.squadGroups ?? []) {
    if (group.length !== 2) continue;
    const c = draftConfrontationOf(input, roundNumber, group[0]);
    // The longer side's extra coaches get a bye once the other side is exhausted.
    if (c && c.unpaired.length > 0 && c.opponentUnpaired.length > 0) pending.push(...c.unpaired, ...c.opponentUnpaired);
  }
  return pending;
}
