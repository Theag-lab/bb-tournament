import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCustomStatLeaderboards,
  computeMatchScore,
  computeSquadStandings,
  computeStandings,
  headToHeadWinner,
  recomputeMatchPoints,
  DEFAULT_INDIVIDUAL_SCORING,
  buchholzCut,
} from './scoring';
import {
  customTiebreakerCriterion,
  DEFAULT_SQUAD_SCORING,
  type Challenge,
  type CustomStatCategoryConfig,
  type IndividualScoringConfig,
  type MatchResult,
  type Squad,
  type SquadScoringConfig,
  type SubmitResultRequest,
  type Team,
} from './types';

function customCategory(overrides: Partial<CustomStatCategoryConfig> = {}): CustomStatCategoryConfig {
  return {
    id: 'interceptions',
    name: 'Interceptions',
    precision: '',
    enabled: true,
    rawPoints: { basis: 'total', multiplier: 0 },
    ...overrides,
  };
}

function config(overrides: Partial<IndividualScoringConfig> = {}): IndividualScoringConfig {
  return {
    mode: DEFAULT_INDIVIDUAL_SCORING.mode,
    pointsWin: DEFAULT_INDIVIDUAL_SCORING.pointsWin,
    pointsDraw: DEFAULT_INDIVIDUAL_SCORING.pointsDraw,
    pointsLoss: DEFAULT_INDIVIDUAL_SCORING.pointsLoss,
    pointsConcessionPenalty: DEFAULT_INDIVIDUAL_SCORING.pointsConcessionPenalty,
    tiebreakers: [...DEFAULT_INDIVIDUAL_SCORING.tiebreakers],
    td: { ...DEFAULT_INDIVIDUAL_SCORING.td },
    cas: { ...DEFAULT_INDIVIDUAL_SCORING.cas },
    agg: { ...DEFAULT_INDIVIDUAL_SCORING.agg },
    ...overrides,
  };
}

function resultInput(overrides: Partial<SubmitResultRequest> = {}): SubmitResultRequest {
  return {
    playedAt: '2026-01-01',
    team1Td: 0,
    team2Td: 0,
    team1Cas: 0,
    team2Cas: 0,
    team1Agg: 0,
    team2Agg: 0,
    concededByTeamId: null,
    ...overrides,
  };
}

/** Builds a completed MatchResult from raw stats, for feeding directly into standings functions. */
function matchResult(overrides: Partial<MatchResult> & Pick<MatchResult, 'team1Td' | 'team2Td'>): MatchResult {
  return {
    team1Cas: 0,
    team2Cas: 0,
    team1Agg: 0,
    team2Agg: 0,
    customStats: {},
    team1Points: 0,
    team2Points: 0,
    concededByTeamId: null,
    submittedByTeamId: 't1',
    submittedAt: '2026-01-01T00:00:00.000Z',
    confirmedByTeamId: 't2',
    completedAt: '2026-01-01T00:00:00.000Z',
    playedAt: '2026-01-01',
    ...overrides,
  };
}

function completedChallenge(
  team1Id: string,
  team2Id: string,
  round: number | null,
  result: MatchResult,
  status: Challenge['status'] = 'completed'
): Challenge {
  return {
    id: `${team1Id}-vs-${team2Id}-r${round}`,
    team1Id,
    team2Id,
    status,
    round,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    result,
  };
}

describe('computeMatchScore — points_tiebreaker mode (classic)', () => {
  test('awards pointsWin/pointsDraw/pointsLoss by TD comparison', () => {
    const cfg = config();
    const win = computeMatchScore(resultInput({ team1Td: 2, team2Td: 1 }), 't1', 't2', cfg);
    assert.equal(win.team1Points, cfg.pointsWin);
    assert.equal(win.team2Points, cfg.pointsLoss);

    const draw = computeMatchScore(resultInput({ team1Td: 1, team2Td: 1 }), 't1', 't2', cfg);
    assert.equal(draw.team1Points, cfg.pointsDraw);
    assert.equal(draw.team2Points, cfg.pointsDraw);
  });

  test('concession forces a 3-0 score and applies pointsConcessionPenalty to the conceder', () => {
    const cfg = config();
    const score = computeMatchScore(resultInput({ concededByTeamId: 't2', team1Td: 0, team2Td: 0 }), 't1', 't2', cfg);
    assert.equal(score.team1Td, 3);
    assert.equal(score.team2Td, 0);
    assert.equal(score.team1Cas, 3);
    assert.equal(score.team1Agg, 3);
    assert.equal(score.team1Points, cfg.pointsWin);
    assert.equal(score.team2Points, cfg.pointsConcessionPenalty);
  });

  test('rejects a concededByTeamId that is neither participant', () => {
    assert.throws(() => computeMatchScore(resultInput({ concededByTeamId: 'nobody' }), 't1', 't2', config()));
  });

  test('clamps negative/fractional stat inputs', () => {
    const score = computeMatchScore(resultInput({ team1Td: -3, team2Td: 2.9 }), 't1', 't2', config());
    assert.equal(score.team1Td, 0);
    assert.equal(score.team2Td, 2);
  });
});

describe('computeMatchScore — raw_points mode', () => {
  test('400 pts for a win + 3 pts per TD scored (total basis)', () => {
    const cfg = config({
      mode: 'raw_points',
      pointsWin: 400,
      pointsDraw: 100,
      pointsLoss: 0,
      td: { basis: 'total', multiplier: 3 },
    });
    const score = computeMatchScore(resultInput({ team1Td: 3, team2Td: 1 }), 't1', 't2', cfg);
    assert.equal(score.team1Points, 400 + 3 * 3);
    assert.equal(score.team2Points, 0 + 3 * 1);
  });

  test('diff basis uses the net stat difference instead of the raw total', () => {
    const cfg = config({ mode: 'raw_points', td: { basis: 'diff', multiplier: 10 } });
    const score = computeMatchScore(resultInput({ team1Td: 3, team2Td: 1 }), 't1', 't2', cfg);
    assert.equal(score.team1Points, cfg.pointsWin + 10 * (3 - 1));
    assert.equal(score.team2Points, cfg.pointsLoss + 10 * (1 - 3));
  });

  test('multiplier 0 disables a component entirely', () => {
    const cfg = config({ mode: 'raw_points', cas: { basis: 'total', multiplier: 0 } });
    const withCas = computeMatchScore(resultInput({ team1Td: 1, team2Td: 0, team1Cas: 99 }), 't1', 't2', cfg);
    const withoutCas = computeMatchScore(resultInput({ team1Td: 1, team2Td: 0, team1Cas: 0 }), 't1', 't2', cfg);
    assert.equal(withCas.team1Points, withoutCas.team1Points);
  });

  test('td/cas/agg components stack additively', () => {
    const cfg = config({
      mode: 'raw_points',
      pointsWin: 0,
      pointsDraw: 0,
      pointsLoss: 0,
      td: { basis: 'total', multiplier: 1 },
      cas: { basis: 'total', multiplier: 2 },
      agg: { basis: 'total', multiplier: 5 },
    });
    const score = computeMatchScore(
      resultInput({ team1Td: 2, team2Td: 0, team1Cas: 3, team2Cas: 0, team1Agg: 1, team2Agg: 0 }),
      't1',
      't2',
      cfg
    );
    assert.equal(score.team1Points, 2 * 1 + 3 * 2 + 1 * 5);
  });
});

describe('computeStandings', () => {
  const teams: Team[] = [
    { id: 't1' } as Team,
    { id: 't2' } as Team,
    { id: 't3' } as Team,
    { id: 't4' } as Team,
  ];

  test('sorts by total points first', () => {
    const cfg = config();
    const challenges: Challenge[] = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0, team1Points: 5, team2Points: 0 })),
      completedChallenge('t3', 't4', 1, matchResult({ team1Td: 1, team2Td: 1, team1Points: 2, team2Points: 2 })),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    assert.equal(standings[0].teamId, 't1');
    assert.equal(standings[0].points, 5);
  });

  test("W/D/L record is always the classic TD-based outcome, independent of the points formula", () => {
    // t1 "wins" on raw score (TD diff bonus) despite LOSING on TD comparison (1 < 2) — its W/D/L
    // record must still reflect the loss, not the points total.
    const cfg = config({
      mode: 'raw_points',
      pointsWin: 0,
      pointsDraw: 0,
      pointsLoss: 0,
      td: { basis: 'total', multiplier: 1 },
      cas: { basis: 'total', multiplier: 100 },
    });
    const challenges: Challenge[] = [
      completedChallenge(
        't1',
        't2',
        1,
        matchResult({ team1Td: 1, team2Td: 2, team1Cas: 5, team2Cas: 0, team1Points: 501, team2Points: 2 })
      ),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    const t1 = standings.find((s) => s.teamId === 't1')!;
    const t2 = standings.find((s) => s.teamId === 't2')!;
    assert.equal(t1.points, 501, 'sanity: t1 does lead on raw points');
    assert.equal(t1.losses, 1);
    assert.equal(t1.wins, 0);
    assert.equal(t2.wins, 1);
    assert.equal(t2.losses, 0);
  });

  test('opponentScore (Buchholz) sums opponents final points', () => {
    const cfg = config();
    const challenges: Challenge[] = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0, team1Points: 5, team2Points: 0 })),
      completedChallenge('t2', 't3', 2, matchResult({ team1Td: 1, team2Td: 1, team1Points: 2, team2Points: 2 })),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    const t1 = standings.find((s) => s.teamId === 't1')!;
    // t1's only opponent (t2) ends with 0 (from round 1) + 2 (from round 2) = 2 points.
    assert.equal(t1.opponentScore, 2);
  });

  test('Buchholz cut 1 / cut 2 drop the weakest opponents', () => {
    const cfg = config();
    // t1 meets t2, t3 and t4; their final points differ, so the cuts drop the lowest first.
    const challenges: Challenge[] = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0, team1Points: 5, team2Points: 0 })),
      completedChallenge('t1', 't3', 2, matchResult({ team1Td: 1, team2Td: 1, team1Points: 2, team2Points: 2 })),
      completedChallenge('t1', 't4', 3, matchResult({ team1Td: 0, team2Td: 1, team1Points: 0, team2Points: 5 })),
      completedChallenge('t2', 't3', 4, matchResult({ team1Td: 1, team2Td: 0, team1Points: 5, team2Points: 0 })),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    const of = (id: string) => standings.find((s) => s.teamId === id)!;
    // Final points: t2 5, t3 2, t4 5 -> t1's opponents [5, 2, 5].
    assert.equal(of('t1').opponentScore, 12);
    assert.equal(of('t1').opponentScoreCut1, 10);
    assert.equal(of('t1').opponentScoreCut2, 5);
    // t4 played once: cutting removes everything.
    assert.equal(of('t4').opponentScoreCut1, 0);
  });

  test('buchholzCut', () => {
    assert.equal(buchholzCut([5, 2, 5, 9], 1), 19);
    assert.equal(buchholzCut([5, 2, 5, 9], 2), 14);
    assert.equal(buchholzCut([3], 2), 0);
    assert.equal(buchholzCut([], 1), 0);
  });

  for (const [criterion, setup, expectedFirst] of [
    [
      'fewest_td_conceded',
      (): Challenge[] => [
        completedChallenge('t1', 't3', 1, matchResult({ team1Td: 1, team2Td: 1, team1Points: 2, team2Points: 2 })),
        completedChallenge('t2', 't4', 1, matchResult({ team1Td: 3, team2Td: 3, team1Points: 2, team2Points: 2 })),
      ],
      't1',
    ],
    [
      'net_td',
      (): Challenge[] => [
        completedChallenge('t1', 't3', 1, matchResult({ team1Td: 5, team2Td: 1, team1Points: 2, team2Points: 2 })),
        completedChallenge('t2', 't4', 1, matchResult({ team1Td: 2, team2Td: 1, team1Points: 2, team2Points: 2 })),
      ],
      't1',
    ],
    [
      'most_td_scored',
      (): Challenge[] => [
        completedChallenge('t1', 't3', 1, matchResult({ team1Td: 3, team2Td: 3, team1Points: 2, team2Points: 2 })),
        completedChallenge('t2', 't4', 1, matchResult({ team1Td: 1, team2Td: 1, team1Points: 2, team2Points: 2 })),
      ],
      't1',
    ],
    [
      'net_cas',
      (): Challenge[] => [
        completedChallenge(
          't1',
          't3',
          1,
          matchResult({ team1Td: 1, team2Td: 1, team1Cas: 4, team2Cas: 0, team1Points: 2, team2Points: 2 })
        ),
        completedChallenge(
          't2',
          't4',
          1,
          matchResult({ team1Td: 1, team2Td: 1, team1Cas: 1, team2Cas: 0, team1Points: 2, team2Points: 2 })
        ),
      ],
      't1',
    ],
    [
      'net_agg',
      (): Challenge[] => [
        completedChallenge(
          't1',
          't3',
          1,
          matchResult({ team1Td: 1, team2Td: 1, team1Agg: 4, team2Agg: 0, team1Points: 2, team2Points: 2 })
        ),
        completedChallenge(
          't2',
          't4',
          1,
          matchResult({ team1Td: 1, team2Td: 1, team1Agg: 1, team2Agg: 0, team1Points: 2, team2Points: 2 })
        ),
      ],
      't1',
    ],
  ] as const) {
    test(`tiebreaker "${criterion}" alone breaks a tie at equal points`, () => {
      const cfg = config({ tiebreakers: [criterion] });
      const standings = computeStandings(teams, setup(), cfg);
      assert.equal(standings[0].teamId, expectedFirst);
    });
  }

  test('tiebreakers apply in the configured order, not the historical default order', () => {
    // t1 and t2 tie on points (2 each); t1 concedes fewer TD (better fewest_td_conceded) but t2's
    // sole opponent (t4) ends with more final points than t1's sole opponent (t3), giving t2 the
    // better opponentScore. With tiebreakers=[opponent_score, fewest_td_conceded], t2 must rank
    // first — the opposite of what fewest_td_conceded-first would produce. t3/t4 are kept below
    // t1/t2 on points so they don't just win outright on the primary points sort.
    const cfg = config({ tiebreakers: ['opponent_score', 'fewest_td_conceded'] });
    const challenges: Challenge[] = [
      completedChallenge('t1', 't3', 1, matchResult({ team1Td: 1, team2Td: 0, team1Points: 2, team2Points: 0 })),
      completedChallenge('t2', 't4', 1, matchResult({ team1Td: 5, team2Td: 5, team1Points: 2, team2Points: 1 })),
    ];
    const standings = computeStandings([...teams], challenges, cfg);
    assert.equal(standings[0].teamId, 't2');
  });

  test('raw_points mode ignores the tiebreakers list entirely', () => {
    const cfg = config({
      mode: 'raw_points',
      pointsWin: 0,
      pointsDraw: 0,
      pointsLoss: 0,
      td: { basis: 'total', multiplier: 0 },
      tiebreakers: ['fewest_td_conceded'], // must be ignored in raw_points mode
    });
    // Both teams end at 0 raw points but t2 "should" win fewest_td_conceded if it were honored.
    const challenges: Challenge[] = [
      completedChallenge('t1', 't3', 1, matchResult({ team1Td: 1, team2Td: 0, team1Points: 0, team2Points: 0 })),
      completedChallenge('t2', 't4', 1, matchResult({ team1Td: 9, team2Td: 9, team1Points: 0, team2Points: 0 })),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    // Result must still be a full, deterministic order (stable random fallback), and must not
    // throw despite an empty effective tiebreaker list.
    assert.equal(standings.length, 4);
  });

  test('unfinished/uncompleted challenges do not affect standings', () => {
    const cfg = config();
    const challenges: Challenge[] = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0, team1Points: 5, team2Points: 0 }), 'awaiting_confirmation'),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    assert.ok(standings.every((s) => s.gamesPlayed === 0 && s.points === 0));
  });

  test('tiebreaker "head_to_head" ranks the team that won their direct meeting first, despite equal points', () => {
    const cfg = config({ tiebreakers: ['head_to_head'] });
    const challenges: Challenge[] = [
      // t1 beats t2 directly.
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0, team1Points: 5, team2Points: 0 })),
      // t2 then beats t3 to end up level on points with t1 (5 each) despite having lost to t1.
      completedChallenge('t2', 't3', 2, matchResult({ team1Td: 2, team2Td: 0, team1Points: 5, team2Points: 0 })),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    const t1 = standings.find((s) => s.teamId === 't1')!;
    const t2 = standings.find((s) => s.teamId === 't2')!;
    assert.equal(t1.points, t2.points, 'sanity: t1 and t2 must actually be tied on points');
    assert.equal(standings[0].teamId, 't1');
  });

  test('head_to_head falls through to the next criterion when the tied teams never met', () => {
    const cfg = config({ tiebreakers: ['head_to_head', 'fewest_td_conceded'] });
    const challenges: Challenge[] = [
      // t1 and t2 never play each other; both reach 2 points via draws against different opponents,
      // with t1 conceding fewer TD than t2 in its own draw.
      completedChallenge('t1', 't3', 1, matchResult({ team1Td: 1, team2Td: 1, team1Points: 2, team2Points: 2 })),
      completedChallenge('t2', 't4', 1, matchResult({ team1Td: 3, team2Td: 3, team1Points: 2, team2Points: 2 })),
    ];
    const standings = computeStandings(teams, challenges, cfg);
    assert.equal(standings[0].teamId, 't1');
  });
});

describe('headToHeadWinner', () => {
  test('returns null when the two teams never met', () => {
    const challenges = [completedChallenge('t1', 't3', 1, matchResult({ team1Td: 1, team2Td: 0 }))];
    assert.equal(headToHeadWinner(challenges, 't1', 't2'), null);
  });

  test('returns the winner of their single meeting', () => {
    const challenges = [completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0 }))];
    assert.equal(headToHeadWinner(challenges, 't1', 't2'), 't1');
    assert.equal(headToHeadWinner(challenges, 't2', 't1'), 't1');
  });

  test('returns null when their single meeting was a draw', () => {
    const challenges = [completedChallenge('t1', 't2', 1, matchResult({ team1Td: 1, team2Td: 1 }))];
    assert.equal(headToHeadWinner(challenges, 't1', 't2'), null);
  });

  test('returns null when they split two meetings evenly', () => {
    const challenges = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('t2', 't1', 2, matchResult({ team1Td: 2, team2Td: 0 })),
    ];
    assert.equal(headToHeadWinner(challenges, 't1', 't2'), null);
  });

  test('returns the dominant team across multiple meetings', () => {
    const challenges = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('t2', 't1', 2, matchResult({ team1Td: 0, team2Td: 1 })), // t1 wins again
    ];
    assert.equal(headToHeadWinner(challenges, 't1', 't2'), 't1');
  });

  test('ignores non-completed challenges between the pair', () => {
    const challenges = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 2, team2Td: 0 }), 'awaiting_confirmation'),
    ];
    assert.equal(headToHeadWinner(challenges, 't1', 't2'), null);
  });

  test('ignores matches not involving both teams', () => {
    const challenges = [
      completedChallenge('t1', 't3', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('t4', 't2', 1, matchResult({ team1Td: 2, team2Td: 0 })),
    ];
    assert.equal(headToHeadWinner(challenges, 't1', 't2'), null);
  });
});

describe('computeSquadStandings — board-diff round tiering', () => {
  const squads: Squad[] = [
    { id: 'A', name: 'A', createdAt: '2026-01-01' },
    { id: 'B', name: 'B', createdAt: '2026-01-01' },
  ];

  function squadTeams(count: number, squadId: string, prefix: string): Team[] {
    return Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}`, squadId } as Team));
  }

  test('regression: 3W/1D/1L then 2W/1D/2L nets one round win + one round draw (not 5W/2D/3L)', () => {
    const teams = [...squadTeams(5, 'A', 'a'), ...squadTeams(5, 'B', 'b')];
    const round1: Challenge[] = [
      completedChallenge('a0', 'b0', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('a1', 'b1', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('a2', 'b2', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('a3', 'b3', 1, matchResult({ team1Td: 1, team2Td: 1 })),
      completedChallenge('a4', 'b4', 1, matchResult({ team1Td: 0, team2Td: 2 })),
    ];
    const round2: Challenge[] = [
      completedChallenge('a0', 'b0', 2, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('a1', 'b1', 2, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('a2', 'b2', 2, matchResult({ team1Td: 1, team2Td: 1 })),
      completedChallenge('a3', 'b3', 2, matchResult({ team1Td: 0, team2Td: 2 })),
      completedChallenge('a4', 'b4', 2, matchResult({ team1Td: 0, team2Td: 2 })),
    ];
    const standings = computeSquadStandings(squads, teams, [...round1, ...round2], DEFAULT_SQUAD_SCORING);
    const a = standings.find((s) => s.squadId === 'A')!;
    const b = standings.find((s) => s.squadId === 'B')!;
    assert.deepEqual([a.wins, a.draws, a.losses], [1, 1, 0]);
    assert.deepEqual([b.wins, b.draws, b.losses], [0, 1, 1]);
  });

  // Board records for squads of 5: [team1Td, team2Td] per board, squad A always team1.
  const W: [number, number] = [2, 0];
  const D: [number, number] = [1, 1];
  const L: [number, number] = [0, 2];
  const roundOf = (boards: [number, number][]): Challenge[] =>
    boards.map(([t1, t2], i) => completedChallenge(`a${i}`, `b${i}`, 1, matchResult({ team1Td: t1, team2Td: t2 })));
  const pointsOf = (boards: [number, number][], scoring: Partial<SquadScoringConfig>) => {
    const teams = [...squadTeams(boards.length, 'A', 'a'), ...squadTeams(boards.length, 'B', 'b')];
    const standings = computeSquadStandings(squads, teams, roundOf(boards), scoring);
    return [standings.find((s) => s.squadId === 'A')!.points, standings.find((s) => s.squadId === 'B')!.points];
  };
  const bonus: Partial<SquadScoringConfig> = {
    ...DEFAULT_SQUAD_SCORING,
    bonusTiers: true,
    pointsBigWin: 5,
    pointsSmallLoss: 1,
    bigWinOutcomes: ['5-0-0', '4-1-0', '3-2-0'],
    smallLossOutcomes: ['2-0-3', '1-2-2'],
  };

  test('simple system by default: any win is a plain win, any loss a plain loss', () => {
    assert.deepEqual(pointsOf([W, W, W, W, W], DEFAULT_SQUAD_SCORING), [3, 0]);
    assert.deepEqual(pointsOf([W, W, W, L, L], DEFAULT_SQUAD_SCORING), [3, 0]);
    assert.deepEqual(pointsOf([W, W, D, L, L], DEFAULT_SQUAD_SCORING), [1, 1]);
  });

  test('bonus tiers: only the listed board records are a big win / small loss', () => {
    assert.deepEqual(pointsOf([W, W, W, D, D], bonus), [5, 0]); // 3-2-0 listed; mirror 0-2-3 not a small loss
    assert.deepEqual(pointsOf([W, W, W, W, L], bonus), [3, 0]); // 4-0-1 not listed, same +3 as 3-2-0
    assert.deepEqual(pointsOf([W, W, W, L, L], bonus), [3, 1]); // 3-0-2 plain win, 2-0-3 small loss
    assert.deepEqual(pointsOf([W, W, D, D, L], bonus), [3, 1]); // 2-2-1 plain win, 1-2-2 small loss
  });

  test('listed records are ignored while bonus tiers are off', () => {
    assert.deepEqual(pointsOf([W, W, W, D, D], { ...bonus, bonusTiers: false }), [3, 0]);
  });

  test('a stored board-diff config comes back as the simple system with its own win/draw/loss points', () => {
    const legacy = {
      smallMarginMaxDiff: 1,
      bigMarginMinDiff: 3,
      pointsBigWin: 5,
      pointsWin: 4,
      pointsSmallWin: 3,
      pointsDraw: 2,
      pointsSmallLoss: 1,
      pointsLoss: 0,
    } as Partial<SquadScoringConfig>;
    assert.deepEqual(pointsOf([W, W, W, W, W], legacy), [4, 0]);
    assert.deepEqual(pointsOf([W, W, W, L, L], legacy), [4, 0]);
    assert.deepEqual(pointsOf([W, W, D, L, L], legacy), [2, 2]);
  });

  test('board result is always the plain TD comparison, independent of any individual scoring config', () => {
    // Casualties/aggressions must never influence which side "wins" a board.
    const teams = [...squadTeams(1, 'A', 'a'), ...squadTeams(1, 'B', 'b')];
    const round: Challenge[] = [
      completedChallenge('a0', 'b0', 1, matchResult({ team1Td: 0, team2Td: 1, team1Cas: 50, team2Cas: 0 })),
    ];
    const standings = computeSquadStandings(squads, teams, round, DEFAULT_SQUAD_SCORING);
    const a = standings.find((s) => s.squadId === 'A')!;
    const b = standings.find((s) => s.squadId === 'B')!;
    assert.equal(a.losses, 1);
    assert.equal(b.wins, 1);
  });

  test('only completed matches count toward the round board tally', () => {
    const teams = [...squadTeams(3, 'A', 'a'), ...squadTeams(3, 'B', 'b')];
    const round: Challenge[] = [
      completedChallenge('a0', 'b0', 1, matchResult({ team1Td: 2, team2Td: 0 })), // completed: counts
      completedChallenge('a1', 'b1', 1, matchResult({ team1Td: 2, team2Td: 0 }), 'awaiting_confirmation'), // excluded
      { ...completedChallenge('a2', 'b2', 1, matchResult({ team1Td: 2, team2Td: 0 })), status: 'accepted', result: null }, // excluded
    ];
    const standings = computeSquadStandings(squads, teams, round, DEFAULT_SQUAD_SCORING);
    const a = standings.find((s) => s.squadId === 'A')!;
    // Only 1 board completed -> 1-0-0, not 3-0-0 from the other (uncounted) boards.
    const bigOnly3 = { ...DEFAULT_SQUAD_SCORING, bonusTiers: true, bigWinOutcomes: ['3-0-0'] };
    assert.equal(a.points, DEFAULT_SQUAD_SCORING.pointsWin);
    assert.equal(computeSquadStandings(squads, teams, round, bigOnly3).find((s) => s.squadId === 'A')!.points, DEFAULT_SQUAD_SCORING.pointsWin);
    assert.equal(a.gamesPlayed, 1);
  });

  test('concurrent round-matchups across different squad pairs do not leak into each other', () => {
    const threeSquads: Squad[] = [...squads, { id: 'C', name: 'C', createdAt: '2026-01-01' }];
    const teams = [...squadTeams(2, 'A', 'a'), ...squadTeams(2, 'B', 'b'), ...squadTeams(2, 'C', 'c')];
    // Round 1: A vs B (A sweeps), round... actually use round 1 for A-vs-B and round 2 for A-vs-C,
    // both involving squad A, to prove per-round-per-pair isolation.
    const challenges: Challenge[] = [
      completedChallenge('a0', 'b0', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('a1', 'b1', 1, matchResult({ team1Td: 2, team2Td: 0 })),
      completedChallenge('a0', 'c0', 2, matchResult({ team1Td: 0, team2Td: 2 })),
      completedChallenge('a1', 'c1', 2, matchResult({ team1Td: 1, team2Td: 1 })),
    ];
    const standings = computeSquadStandings(threeSquads, teams, challenges, DEFAULT_SQUAD_SCORING);
    const a = standings.find((s) => s.squadId === 'A')!;
    const b = standings.find((s) => s.squadId === 'B')!;
    const c = standings.find((s) => s.squadId === 'C')!;
    assert.deepEqual([a.wins, a.draws, a.losses], [1, 0, 1]); // won round 1 vs B, lost round 2 vs C
    assert.deepEqual([b.wins, b.draws, b.losses], [0, 0, 1]);
    assert.deepEqual([c.wins, c.draws, c.losses], [1, 0, 0]);
  });
});

describe('recomputeMatchPoints', () => {
  test('recomputes stored points from raw stats under a new config', () => {
    const result = matchResult({ team1Td: 2, team2Td: 0, team1Cas: 1, team1Points: 5, team2Points: 0 });
    const newCfg = config({ mode: 'raw_points', td: { basis: 'total', multiplier: 3 } });
    const { team1Points, team2Points } = recomputeMatchPoints(result, 't1', 't2', newCfg);
    assert.equal(team1Points, newCfg.pointsWin + 3 * 2);
    assert.equal(team2Points, newCfg.pointsLoss + 3 * 0);
  });

  test('preserves the concession penalty when recomputing a conceded match', () => {
    const result = matchResult({ team1Td: 0, team2Td: 3, concededByTeamId: 't1', team1Points: -5, team2Points: 5 });
    const newCfg = config({ pointsWin: 10, pointsConcessionPenalty: -99 });
    const { team1Points, team2Points } = recomputeMatchPoints(result, 't1', 't2', newCfg);
    assert.equal(team1Points, -99);
    assert.equal(team2Points, 10);
  });
});

describe('custom stat categories', () => {
  test('computeMatchScore records only enabled categories, defaulting missing values to 0', () => {
    const categories = [customCategory({ id: 'int', enabled: true }), customCategory({ id: 'off', enabled: false })];
    const score = computeMatchScore(
      resultInput({ team1Td: 1, team2Td: 0, customStats: { int: { team1: 2, team2: 1 } } }),
      't1',
      't2',
      config(),
      categories
    );
    assert.deepEqual(score.customStats, { int: { team1: 2, team2: 1 } });
    assert.equal((score.customStats as Record<string, unknown>)['off'], undefined);
  });

  test('a missing submitted value defaults to 0 for an enabled category', () => {
    const categories = [customCategory({ id: 'int', enabled: true })];
    const score = computeMatchScore(resultInput({ team1Td: 1, team2Td: 0 }), 't1', 't2', config(), categories);
    assert.deepEqual(score.customStats, { int: { team1: 0, team2: 0 } });
  });

  test('a concession zeroes every enabled category regardless of what was submitted', () => {
    const categories = [customCategory({ id: 'int', enabled: true })];
    const score = computeMatchScore(
      resultInput({ concededByTeamId: 't2', customStats: { int: { team1: 5, team2: 5 } } }),
      't1',
      't2',
      config(),
      categories
    );
    assert.deepEqual(score.customStats, { int: { team1: 0, team2: 0 } });
  });

  test('clamps negative/fractional custom stat inputs', () => {
    const categories = [customCategory({ id: 'int', enabled: true })];
    const score = computeMatchScore(
      resultInput({ team1Td: 1, team2Td: 0, customStats: { int: { team1: -2, team2: 1.9 } } }),
      't1',
      't2',
      config(),
      categories
    );
    assert.deepEqual(score.customStats, { int: { team1: 0, team2: 1 } });
  });

  test('raw_points mode: a custom stat contributes points like td/cas/agg', () => {
    const categories = [customCategory({ id: 'int', rawPoints: { basis: 'total', multiplier: 10 } })];
    const cfg = config({ mode: 'raw_points', pointsWin: 0, pointsDraw: 0, pointsLoss: 0 });
    const score = computeMatchScore(
      resultInput({ team1Td: 1, team2Td: 0, customStats: { int: { team1: 2, team2: 0 } } }),
      't1',
      't2',
      cfg,
      categories
    );
    assert.equal(score.team1Points, 2 * 10);
  });

  test('points_tiebreaker mode: a custom stat never affects points directly, only via tiebreaker', () => {
    const categories = [customCategory({ id: 'int', rawPoints: { basis: 'total', multiplier: 999 } })];
    const cfg = config(); // points_tiebreaker
    const score = computeMatchScore(
      resultInput({ team1Td: 1, team2Td: 0, customStats: { int: { team1: 2, team2: 0 } } }),
      't1',
      't2',
      cfg,
      categories
    );
    assert.equal(score.team1Points, cfg.pointsWin);
  });

  test('computeStandings accumulates for/against per category and breaks ties via custom: criterion', () => {
    const categories = [customCategory({ id: 'int' })];
    const teams: Team[] = [{ id: 't1' } as Team, { id: 't2' } as Team];
    const challenges: Challenge[] = [
      completedChallenge(
        't1',
        't2',
        1,
        matchResult({ team1Td: 1, team2Td: 1, customStats: { int: { team1: 3, team2: 1 } } })
      ),
    ];
    const cfg = config({ tiebreakers: [customTiebreakerCriterion('int')] });
    const standings = computeStandings(teams, challenges, cfg, categories);
    const s1 = standings.find((s) => s.teamId === 't1')!;
    const s2 = standings.find((s) => s.teamId === 't2')!;
    assert.deepEqual(s1.customStats['int'], { for: 3, against: 1 });
    assert.deepEqual(s2.customStats['int'], { for: 1, against: 3 });
    // Points are tied (both drew), so the 'int' net-diff tiebreaker must decide: t1 ranks first.
    assert.equal(standings[0].teamId, 't1');
  });

  test('computeCustomStatLeaderboards ranks by total "for" value, most first', () => {
    const categories = [customCategory({ id: 'int' })];
    const teams: Team[] = [{ id: 't1' } as Team, { id: 't2' } as Team, { id: 't3' } as Team];
    const challenges: Challenge[] = [
      completedChallenge('t1', 't2', 1, matchResult({ team1Td: 1, team2Td: 0, customStats: { int: { team1: 5, team2: 1 } } })),
      completedChallenge('t2', 't3', 2, matchResult({ team1Td: 1, team2Td: 0, customStats: { int: { team1: 2, team2: 0 } } })),
    ];
    const [leaderboard] = computeCustomStatLeaderboards(teams, challenges, categories);
    assert.equal(leaderboard.categoryId, 'int');
    assert.equal(leaderboard.name, 'Interceptions');
    assert.deepEqual(
      leaderboard.standings.map((s) => [s.teamId, s.total]),
      [
        ['t1', 5],
        ['t2', 3], // 1 (against t1) + 2 (against t3)
        ['t3', 0],
      ]
    );
  });

  test('computeCustomStatLeaderboards omits a disabled category entirely', () => {
    const categories = [customCategory({ id: 'int', enabled: false })];
    const teams: Team[] = [{ id: 't1' } as Team];
    assert.deepEqual(computeCustomStatLeaderboards(teams, [], categories), []);
  });
});

describe('computeSquadStandings — squad tiebreakers', () => {
  const squads: Squad[] = [
    { id: 'A', name: 'A', createdAt: '2026-01-01' },
    { id: 'B', name: 'B', createdAt: '2026-01-01' },
  ];
  const teams = [
    { id: 'a0', squadId: 'A' },
    { id: 'a1', squadId: 'A' },
    { id: 'b0', squadId: 'B' },
    { id: 'b1', squadId: 'B' },
  ] as Team[];
  // One board each (squad draw, net TD 0 for both). A's members total 6 pts (a losing bonus point),
  // B's 5 — but B is ahead on net casualties.
  const round: Challenge[] = [
    completedChallenge('a0', 'b0', 1, matchResult({ team1Td: 1, team2Td: 0, team1Points: 5, team2Points: 0 })),
    completedChallenge('a1', 'b1', 1, matchResult({ team1Td: 0, team2Td: 1, team2Cas: 1, team1Points: 1, team2Points: 5 })),
  ];

  test('sums the members\' individual standings points', () => {
    const standings = computeSquadStandings(squads, teams, round, DEFAULT_SQUAD_SCORING);
    assert.equal(standings.find((s) => s.squadId === 'A')!.memberPoints, 6);
    assert.equal(standings.find((s) => s.squadId === 'B')!.memberPoints, 5);
  });

  test('default order (net TD, net cas) is unchanged: B first on casualties', () => {
    const standings = computeSquadStandings(squads, teams, round, DEFAULT_SQUAD_SCORING);
    assert.deepEqual(standings.map((s) => s.squadId), ['B', 'A']);
  });

  test('a stored config without tiebreakers falls back to the default order', () => {
    const { tiebreakers: _omitted, ...legacy } = DEFAULT_SQUAD_SCORING;
    const standings = computeSquadStandings(squads, teams, round, legacy);
    assert.deepEqual(standings.map((s) => s.squadId), ['B', 'A']);
  });

  test('member_points first: A first on its members\' points', () => {
    const standings = computeSquadStandings(squads, teams, round, {
      ...DEFAULT_SQUAD_SCORING,
      tiebreakers: ['member_points', 'net_td', 'net_cas'],
    });
    assert.deepEqual(standings.map((s) => s.squadId), ['A', 'B']);
  });
});

describe('computeSquadStandings — squad head-to-head', () => {
  const squads: Squad[] = ['A', 'B', 'C', 'D'].map((id) => ({ id, name: id, createdAt: '2026-01-01' }));
  const teams = ['a', 'b', 'c', 'd'].map((id) => ({ id, squadId: id.toUpperCase() })) as Team[];
  // A beats B in round 1, then A and B both end on 4 squad points; B is far ahead on net TD.
  const challenges: Challenge[] = [
    completedChallenge('a', 'b', 1, matchResult({ team1Td: 1, team2Td: 0 })),
    completedChallenge('c', 'd', 1, matchResult({ team1Td: 1, team2Td: 0 })),
    completedChallenge('a', 'c', 2, matchResult({ team1Td: 0, team2Td: 1 })),
    completedChallenge('b', 'd', 2, matchResult({ team1Td: 5, team2Td: 0 })),
  ];
  const order = (tiebreakers: SquadScoringConfig['tiebreakers']) =>
    computeSquadStandings(squads, teams, challenges, { ...DEFAULT_SQUAD_SCORING, tiebreakers })
      .map((s) => s.squadId)
      .filter((id) => id === 'A' || id === 'B');

  test('A and B are level on squad points', () => {
    const standings = computeSquadStandings(squads, teams, challenges, DEFAULT_SQUAD_SCORING);
    assert.equal(standings.find((s) => s.squadId === 'A')!.points, standings.find((s) => s.squadId === 'B')!.points);
  });

  test('net TD puts B first, head-to-head puts A first', () => {
    assert.deepEqual(order(['net_td']), ['B', 'A']);
    assert.deepEqual(order(['head_to_head', 'net_td']), ['A', 'B']);
  });
});

describe('computeSquadStandings — squad opponent score', () => {
  const squads: Squad[] = ['A', 'B', 'C', 'D'].map((id) => ({ id, name: id, createdAt: '2026-01-01' }));
  const teams = ['a', 'b', 'c', 'd'].map((id) => ({ id, squadId: id.toUpperCase() })) as Team[];
  // Round 1: A beats C, B beats D. Round 2: C beats D, A and B draw.
  // Squad points (small win 3 / draw 2 / small loss 1): A 5, B 5, C 4, D 2.
  const challenges: Challenge[] = [
    completedChallenge('a', 'c', 1, matchResult({ team1Td: 1, team2Td: 0 })),
    completedChallenge('b', 'd', 1, matchResult({ team1Td: 1, team2Td: 0 })),
    completedChallenge('c', 'd', 2, matchResult({ team1Td: 1, team2Td: 0 })),
    completedChallenge('a', 'b', 2, matchResult({ team1Td: 1, team2Td: 1 })),
  ];

  test('sums the final squad points of every squad faced', () => {
    const standings = computeSquadStandings(squads, teams, challenges, DEFAULT_SQUAD_SCORING);
    const byId = (id: string) => standings.find((s) => s.squadId === id)!;
    assert.equal(byId('A').opponentScore, byId('C').points + byId('B').points);
    assert.equal(byId('B').opponentScore, byId('D').points + byId('A').points);
  });

  test('cut 1 / cut 2 drop the weakest rounds', () => {
    const standings = computeSquadStandings(squads, teams, challenges, DEFAULT_SQUAD_SCORING);
    const byId = (id: string) => standings.find((s) => s.squadId === id)!;
    const a = [byId('C').points, byId('B').points];
    assert.equal(byId('A').opponentScoreCut1, Math.max(...a));
    assert.equal(byId('A').opponentScoreCut2, 0);
  });

  test('opponent_score ranks the squad with the tougher schedule first', () => {
    const standings = computeSquadStandings(squads, teams, challenges, {
      ...DEFAULT_SQUAD_SCORING,
      tiebreakers: ['opponent_score'],
    });
    const ab = standings.map((s) => s.squadId).filter((id) => id === 'A' || id === 'B');
    assert.deepEqual(ab, ['A', 'B']);
  });
});

describe('computeSquadStandings — fewest individual losses', () => {
  const squads: Squad[] = ['A', 'B', 'C', 'D'].map((id) => ({ id, name: id, createdAt: '2026-01-01' }));
  const teams = ['a0', 'a1', 'b0', 'b1', 'c0', 'c1', 'd0', 'd1'].map((id) => ({ id, squadId: id[0].toUpperCase() })) as Team[];
  // Both A and B draw their round (board diff 0, same squad points, same net TD 0):
  // A with two drawn boards (0 lost), B with one won and one lost board (1 lost).
  const challenges: Challenge[] = [
    completedChallenge('a0', 'c0', 1, matchResult({ team1Td: 0, team2Td: 0 })),
    completedChallenge('a1', 'c1', 1, matchResult({ team1Td: 1, team2Td: 1 })),
    completedChallenge('b0', 'd0', 1, matchResult({ team1Td: 1, team2Td: 0 })),
    completedChallenge('b1', 'd1', 1, matchResult({ team1Td: 0, team2Td: 1 })),
  ];

  test('counts the members\' lost boards', () => {
    const standings = computeSquadStandings(squads, teams, challenges, DEFAULT_SQUAD_SCORING);
    const byId = (id: string) => standings.find((s) => s.squadId === id)!;
    assert.deepEqual([byId('A').individualLosses, byId('B').individualLosses], [0, 1]);
    assert.equal(byId('A').points, byId('B').points);
  });

  test('fewer individual losses ranks first, whatever the default random order says', () => {
    for (const tiebreakers of [['fewest_individual_losses'], ['net_td', 'fewest_individual_losses']] as const) {
      const standings = computeSquadStandings(squads, teams, challenges, { ...DEFAULT_SQUAD_SCORING, tiebreakers: [...tiebreakers] });
      const ab = standings.map((s) => s.squadId).filter((id) => id === 'A' || id === 'B');
      assert.deepEqual(ab, ['A', 'B']);
    }
  });
});

describe('roster_tier tiebreaker', () => {
  // Orc is tier 0, Human tier 2, Halflings tier 4 in the default tiers.
  const teams = [
    { id: 'orc', race: 'Orc', squadId: 'A' },
    { id: 'human', race: 'Human', squadId: 'A' },
    { id: 'flings', race: 'Halflings', squadId: 'B' },
    { id: 'mystery', race: 'Homebrew', squadId: 'B' },
  ] as Team[];
  // Every team ends on one draw 0-0: all level on points, TD and casualties.
  const draws: Challenge[] = [
    completedChallenge('orc', 'flings', 1, matchResult({ team1Td: 0, team2Td: 0, team1Points: 2, team2Points: 2 })),
    completedChallenge('human', 'mystery', 1, matchResult({ team1Td: 0, team2Td: 0, team1Points: 2, team2Points: 2 })),
  ];

  test('individual: the higher tier ranks first, a race in no tier counts as tier 0', () => {
    const standings = computeStandings(teams, draws, config({ tiebreakers: ['roster_tier'] }));
    assert.deepEqual(standings.slice(0, 2).map((s) => s.teamId), ['flings', 'human']);
  });

  test('individual: uses the tournament tiers when given', () => {
    const tiers = [{ races: ['Halflings'] }, { races: ['Orc'] }];
    const standings = computeStandings(teams, draws, config({ tiebreakers: ['roster_tier'] }), [], tiers);
    assert.equal(standings[0].teamId, 'orc');
  });

  test('squad: sums the members\' tiers', () => {
    const squads: Squad[] = [
      { id: 'A', name: 'A', createdAt: '2026-01-01' },
      { id: 'B', name: 'B', createdAt: '2026-01-01' },
    ];
    const scoring = { ...DEFAULT_SQUAD_SCORING, tiebreakers: ['roster_tier' as const] };
    // A = 0 + 2 = 2, B = 4 + 0 = 4.
    assert.deepEqual(computeSquadStandings(squads, teams, draws, scoring).map((s) => s.squadId), ['B', 'A']);
    // Swapped tiers: A = Orc(2) + Human(0) = 2, B = Halflings(0) = 0.
    const tiers = [{ races: ['Halflings', 'Human'] }, { races: [] }, { races: ['Orc'] }];
    assert.deepEqual(
      computeSquadStandings(squads, teams, draws, scoring, DEFAULT_INDIVIDUAL_SCORING, [], tiers).map((s) => s.squadId),
      ['A', 'B']
    );
  });
});

describe('computeSquadStandings — triangle round (odd number of squads)', () => {
  const squads: Squad[] = ['A', 'B', 'C'].map((id) => ({ id, name: id, createdAt: '2026-01-01' }));
  const teams = ['A', 'B', 'C'].flatMap((s) => [1, 2, 3, 4].map((n) => ({ id: `${s.toLowerCase()}${n}`, squadId: s }))) as Team[];
  const win = matchResult({ team1Td: 1, team2Td: 0 });
  const draw = matchResult({ team1Td: 0, team2Td: 0 });
  // A: 1-0-1 against B and 1-1-0 against C -> 2-1-1 over the round: a win.
  // B: 1-0-1 against A, 2-0-0 against C -> 3-0-1: a win. C: 0-1-1 vs A, 0-0-2 vs B -> 0-1-3: a loss.
  const round: Challenge[] = [
    completedChallenge('a1', 'b1', 1, win),
    completedChallenge('b2', 'a3', 1, win),
    completedChallenge('b3', 'c1', 1, win),
    completedChallenge('b4', 'c2', 1, win),
    completedChallenge('c3', 'a2', 1, draw),
    completedChallenge('a4', 'c4', 1, win),
  ];

  test('each squad is scored on its record over all its boards of the round', () => {
    const standings = computeSquadStandings(squads, teams, round, DEFAULT_SQUAD_SCORING);
    const of = (id: string) => standings.find((s) => s.squadId === id)!;
    assert.deepEqual([of('A').wins, of('A').draws, of('A').losses], [1, 0, 0]);
    assert.deepEqual([of('B').wins, of('B').draws, of('B').losses], [1, 0, 0]);
    assert.deepEqual([of('C').wins, of('C').draws, of('C').losses], [0, 0, 1]);
    assert.equal(of('A').points, DEFAULT_SQUAD_SCORING.pointsWin);
    assert.equal(of('C').points, DEFAULT_SQUAD_SCORING.pointsLoss);
  });

  test('opponent score averages the two opponents of the triangle', () => {
    const standings = computeSquadStandings(squads, teams, round, DEFAULT_SQUAD_SCORING);
    const of = (id: string) => standings.find((s) => s.squadId === id)!;
    const { pointsWin: w, pointsLoss: l } = DEFAULT_SQUAD_SCORING;
    assert.equal(of('C').opponentScore, (w + w) / 2);
    assert.equal(of('A').opponentScore, (w + l) / 2);
  });
});

describe('most_cas_caused tiebreaker', () => {
  const teams = [{ id: 'a', squadId: 'A' }, { id: 'b', squadId: 'B' }] as Team[];
  // One 0-0 draw: level on points and TD; a caused 1 casualty and suffered 3, b the reverse.
  const draw = [completedChallenge('a', 'b', 1, matchResult({ team1Td: 0, team2Td: 0, team1Cas: 1, team2Cas: 3, team1Points: 2, team2Points: 2 }))];

  test('individual: most casualties caused first, unlike the net differential', () => {
    assert.deepEqual(computeStandings(teams, draw, config({ tiebreakers: ['most_cas_caused'] })).map((s) => s.teamId), ['b', 'a']);
  });

  test('squad: most casualties caused first', () => {
    const squads: Squad[] = [
      { id: 'A', name: 'A', createdAt: '2026-01-01' },
      { id: 'B', name: 'B', createdAt: '2026-01-01' },
    ];
    const scoring = { ...DEFAULT_SQUAD_SCORING, tiebreakers: ['most_cas_caused' as const] };
    assert.deepEqual(computeSquadStandings(squads, teams, draw, scoring).map((s) => s.squadId), ['B', 'A']);
  });

  test('Skinks: tier 4 by default', () => {
    const skinks = [{ id: 's', race: 'Skinks' }, { id: 'l', race: 'Lizardmen' }] as Team[];
    const level = [completedChallenge('s', 'l', 1, matchResult({ team1Td: 0, team2Td: 0, team1Points: 2, team2Points: 2 }))];
    assert.equal(computeStandings(skinks, level, config({ tiebreakers: ['roster_tier'] }))[0].teamId, 's');
  });
});

test('new tournaments get the NAF World Cup 2027 scoring and tiebreakers', async () => {
  const { NEW_TOURNAMENT_INDIVIDUAL_SCORING: ind, NEW_TOURNAMENT_SQUAD_SCORING: squad } = await import('./index');
  assert.deepEqual(
    [ind.mode, ind.pointsWin, ind.pointsDraw, ind.pointsLoss, ind.pointsConcessionPenalty],
    ['points_tiebreaker', 5, 2, 0, -5]
  );
  assert.deepEqual(ind.tiebreakers, ['fewest_td_conceded', 'opponent_score_cut2', 'net_td', 'net_cas', 'random']);
  assert.deepEqual([squad.pointsWin, squad.pointsDraw, squad.pointsLoss, squad.bonusTiers], [5, 2, 0, false]);
  assert.deepEqual(squad.tiebreakers, [
    'opponent_score_cut1',
    'member_points',
    'fewest_individual_losses',
    'net_td',
    'net_cas',
    'random',
  ]);
});
