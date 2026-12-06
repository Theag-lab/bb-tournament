import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { tournamentListing, tournamentStatus } from './tournamentListing';
import { DEFAULT_INDIVIDUAL_SCORING } from './scoring';
import { DEFAULT_MATCH_SHEET_CONFIG, DEFAULT_ROUND_TIMER, type Challenge, type Tournament } from './types';

function tournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    id: 'cup',
    name: 'Coupe',
    description: '',
    organizerCoachName: 'Orga',
    requireRosterValidation: false,
    requireResultConfirmation: true,
    showTeamNames: true,
    mode: 'swiss',
    roundCount: 2,
    rounds: [],
    format: 'individual',
    squadSize: null,
    squadScoring: null,
    squads: [],
    poolSize: null,
    poolRoundCount: null,
    qualifiersPerPool: null,
    pools: [],
    knockoutSeeds: null,
    individualScoring: DEFAULT_INDIVIDUAL_SCORING,
    matchSheetConfig: DEFAULT_MATCH_SHEET_CONFIG,
    customStatCategories: [],
    roundTimer: DEFAULT_ROUND_TIMER,
    adminToken: 'secret',
    createdAt: '2026-01-01T00:00:00.000Z',
    teams: [],
    challenges: [],
    ...overrides,
  };
}

function challenge(round: number | null, status: Challenge['status']): Challenge {
  return {
    id: `${round}-${status}-${Math.random()}`,
    team1Id: 'a',
    team2Id: 'b',
    status,
    round,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    result: null,
  };
}

describe('tournamentStatus', () => {
  test('swiss: upcoming until a round is launched (a draft round does not count)', () => {
    assert.equal(tournamentStatus(tournament()), 'upcoming');
    assert.equal(tournamentStatus(tournament({ rounds: [{ number: 1, status: 'draft' }] })), 'upcoming');
  });

  test('swiss: ongoing once a round is launched, while rounds or matches remain', () => {
    const r1 = { number: 1, status: 'launched' as const };
    const r2 = { number: 2, status: 'launched' as const };
    assert.equal(tournamentStatus(tournament({ rounds: [r1], challenges: [challenge(1, 'completed')] })), 'ongoing');
    assert.equal(
      tournamentStatus(tournament({ rounds: [r1, r2], challenges: [challenge(1, 'completed'), challenge(2, 'awaiting_confirmation')] })),
      'ongoing'
    );
  });

  test('swiss: finished when every round is launched and every match played', () => {
    const rounds = [
      { number: 1, status: 'launched' as const },
      { number: 2, status: 'launched' as const },
    ];
    assert.equal(
      tournamentStatus(tournament({ rounds, challenges: [challenge(1, 'completed'), challenge(2, 'completed'), challenge(2, 'cancelled')] })),
      'finished'
    );
  });

  test('pools_knockout: finished only once the final has a winner', () => {
    const t = tournament({ mode: 'pools_knockout', roundCount: null, rounds: [{ number: 1, status: 'launched' }] });
    assert.equal(tournamentStatus(t), 'ongoing');
    assert.equal(tournamentStatus(t, 'team-1'), 'finished');
  });

  test('ladder: upcoming until a first match is played, then ongoing (no planned end)', () => {
    const t = tournament({ mode: 'ladder', roundCount: null });
    assert.equal(tournamentStatus({ ...t, challenges: [challenge(null, 'accepted')] }), 'upcoming');
    assert.equal(tournamentStatus({ ...t, challenges: [challenge(null, 'completed')] }), 'ongoing');
  });
});

describe('tournamentListing', () => {
  test('summarises without leaking the admin token', () => {
    const listing = tournamentListing(tournament({ rounds: [{ number: 1, status: 'launched' }, { number: 2, status: 'draft' }] }));
    assert.equal(listing.currentRound, 1);
    assert.equal(listing.status, 'ongoing');
    assert.doesNotMatch(JSON.stringify(listing), /secret/);
  });
});
