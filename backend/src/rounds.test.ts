import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_INDIVIDUAL_SCORING,
  DEFAULT_MATCH_SHEET_CONFIG,
  DEFAULT_ROUND_TIMER,
  type Challenge,
  type Pool,
  type Team,
  type Tournament,
} from '@bb-tournament/shared';
import {
  cancelRound,
  draftPick,
  draftUnpick,
  generateNextRound,
  pairAvoidingRematches,
  pairRoundSquads,
  pairSquadsInOrder,
  pickTriangle,
  rerandomizeRound,
  planTriangle,
  swapRoundMatches,
} from './rounds';
import { launchKnockoutPhase } from './bracket';

function team(id: string, poolId: string | null): Team {
  return {
    id,
    password: 'password123',
    name: id,
    coachName: id,
    race: 'Human',
    nafNumber: null,
    squadId: null,
    poolId,
    createdAt: '2026-01-01T00:00:00.000Z',
    rosterImage: null,
    rosterStatus: 'created',
  };
}

function pool(id: string, name: string): Pool {
  return { id, name, createdAt: '2026-01-01T00:00:00.000Z' };
}

function baseTournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    id: 't1',
    name: 'Coupe de Test',
    description: '',
    organizerCoachName: 'Jean Organisateur',
    requireRosterValidation: false,
    requireResultConfirmation: true,
    showTeamNames: true,
    mode: 'ladder',
    roundCount: null,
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
    adminToken: 'admin-token',
    createdAt: '2026-01-01T00:00:00.000Z',
    teams: [],
    challenges: [],
    ...overrides,
  };
}

function poolsKnockoutTournament(overrides: Partial<Tournament> = {}): Tournament {
  return baseTournament({
    mode: 'pools_knockout',
    poolSize: 2,
    poolRoundCount: 1,
    qualifiersPerPool: 1,
    pools: [pool('pA', 'Poule A'), pool('pB', 'Poule B')],
    teams: [team('a1', 'pA'), team('a2', 'pA'), team('b1', 'pB'), team('b2', 'pB')],
    ...overrides,
  });
}

/** Completes every challenge of the given round with a plain team1-wins-2-0 result. */
function completeRound(t: Tournament, roundNumber: number): void {
  for (const c of t.challenges) {
    if (c.round !== roundNumber) continue;
    c.status = 'completed';
    c.result = {
      playedAt: '2026-01-01',
      team1Td: 2,
      team2Td: 0,
      team1Cas: 0,
      team2Cas: 0,
      team1Agg: 0,
      team2Agg: 0,
      customStats: {},
      concededByTeamId: null,
      team1Points: 5,
      team2Points: 0,
      submittedByTeamId: c.team1Id,
      submittedAt: '2026-01-01T00:00:00.000Z',
      confirmedByTeamId: c.team2Id,
      completedAt: '2026-01-01T00:00:00.000Z',
    };
  }
}

describe('generateNextRound — mode dispatch', () => {
  test('ladder mode still refuses round generation entirely', () => {
    assert.throws(() => generateNextRound(baseTournament({ mode: 'ladder' })));
  });

  test('pools_knockout dispatches to pool-phase pairing (scoped per pool)', () => {
    const t = poolsKnockoutTournament();
    generateNextRound(t);
    assert.equal(t.rounds.length, 1);
    const pairs = t.challenges.filter((c) => c.round === 1);
    assert.equal(pairs.length, 2);
    const poolOfTeam = (id: string) => t.teams.find((tm) => tm.id === id)!.poolId;
    for (const c of pairs) {
      assert.equal(poolOfTeam(c.team1Id), poolOfTeam(c.team2Id));
    }
  });

  test('pools_knockout refuses to generate the first knockout round before the final phase is launched', () => {
    const t = poolsKnockoutTournament();
    generateNextRound(t); // round 1 (pool phase)
    completeRound(t, 1);
    // Round 2 would be the first knockout round, but launchKnockoutPhase was never called.
    assert.throws(() => generateNextRound(t), /knockout_not_launched|pas encore été lancée/i);
  });

  test('once the final phase is launched, generateNextRound dispatches subsequent knockout rounds too', () => {
    const t = poolsKnockoutTournament();
    generateNextRound(t); // round 1 (pool phase)
    completeRound(t, 1);
    launchKnockoutPhase(t); // creates round 2 (the final, here — only 2 qualifiers)
    assert.equal(t.rounds.length, 2);
    // The bracket is already down to its final match; generating "round 3" should refuse — nothing left to pair.
    completeRound(t, 2);
    assert.throws(() => generateNextRound(t), /knockout_complete|déjà terminé/i);
  });
});

function challenge(id: string, team1Id: string, team2Id: string, round: number): Challenge {
  return {
    id,
    team1Id,
    team2Id,
    status: 'accepted',
    round,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    result: null,
  };
}

describe('swapRoundMatches', () => {
  // Pilaf vs Theag, Thot vs Harti — picking Theag and Harti should produce Theag vs Harti,
  // with the two leftover coaches (Pilaf and Thot) automatically paired together.
  function roundOfFour(): Tournament {
    return baseTournament({
      mode: 'swiss',
      teams: [team('pilaf', null), team('theag', null), team('thot', null), team('harti', null)],
      rounds: [{ number: 1, status: 'draft' }],
      challenges: [challenge('m1', 'pilaf', 'theag', 1), challenge('m2', 'thot', 'harti', 1)],
    });
  }

  test('pits the two chosen coaches against each other, pairing the leftovers together', () => {
    const t = roundOfFour();
    swapRoundMatches(t, 1, 'theag', 'harti');

    const m1 = t.challenges.find((c) => c.id === 'm1')!;
    const m2 = t.challenges.find((c) => c.id === 'm2')!;
    assert.deepEqual(new Set([m1.team1Id, m1.team2Id]), new Set(['theag', 'harti']));
    assert.deepEqual(new Set([m2.team1Id, m2.team2Id]), new Set(['pilaf', 'thot']));
  });

  test('works regardless of which side (team1/team2) each coach is currently on', () => {
    const t = roundOfFour();
    // 'pilaf' is a team1Id, 'harti' is a team2Id — opposite sides of their matches.
    swapRoundMatches(t, 1, 'pilaf', 'harti');

    const m1 = t.challenges.find((c) => c.id === 'm1')!;
    const m2 = t.challenges.find((c) => c.id === 'm2')!;
    assert.deepEqual(new Set([m1.team1Id, m1.team2Id]), new Set(['pilaf', 'harti']));
    assert.deepEqual(new Set([m2.team1Id, m2.team2Id]), new Set(['thot', 'theag']));
  });

  test('rejects pairing a coach against themselves', () => {
    const t = roundOfFour();
    assert.throws(() => swapRoundMatches(t, 1, 'theag', 'theag'), /themselves/);
  });

  test('two coaches already playing each other: match unchanged, pairing locked', () => {
    const t = roundOfFour();
    swapRoundMatches(t, 1, 'pilaf', 'theag');
    const m1 = t.challenges.find((c) => c.id === 'm1')!;
    assert.deepEqual([m1.team1Id, m1.team2Id], ['pilaf', 'theag']);
    assert.deepEqual(t.rounds[0].lockedPairs, [['pilaf', 'theag']]);
  });

  test('rejects editing a launched round', () => {
    const t = roundOfFour();
    t.rounds[0].status = 'launched';
    assert.throws(() => swapRoundMatches(t, 1, 'theag', 'harti'), /round_not_draft|draft round/);
  });

  test('team format: rejects a swap that would pit two players from the same squad against each other', () => {
    const t = baseTournament({
      mode: 'swiss',
      format: 'team',
      squads: [
        { id: 'sA', name: 'Squad A', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'sB', name: 'Squad B', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      teams: [
        { ...team('a1', null), squadId: 'sA' },
        { ...team('a2', null), squadId: 'sA' },
        { ...team('b1', null), squadId: 'sB' },
        { ...team('b2', null), squadId: 'sB' },
      ],
      rounds: [{ number: 1, status: 'draft' }],
      challenges: [challenge('m1', 'a1', 'b1', 1), challenge('m2', 'a2', 'b2', 1)],
    });

    // Pairing a1 (squad A) against a2 (squad A) would leave b1 vs b2 — both same-squad matches.
    assert.throws(() => swapRoundMatches(t, 1, 'a1', 'a2'), /same squad/);
  });

  test('team format: allows a swap that keeps both squads facing each other', () => {
    const t = baseTournament({
      mode: 'swiss',
      format: 'team',
      squads: [
        { id: 'sA', name: 'Squad A', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'sB', name: 'Squad B', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      teams: [
        { ...team('a1', null), squadId: 'sA' },
        { ...team('a2', null), squadId: 'sA' },
        { ...team('b1', null), squadId: 'sB' },
        { ...team('b2', null), squadId: 'sB' },
      ],
      rounds: [{ number: 1, status: 'draft' }],
      challenges: [challenge('m1', 'a1', 'b1', 1), challenge('m2', 'a2', 'b2', 1)],
    });

    // Pit a1 against b2 directly (both cross-squad) — leaves a2 vs b1, also cross-squad.
    swapRoundMatches(t, 1, 'a1', 'b2');
    const m1 = t.challenges.find((c) => c.id === 'm1')!;
    const m2 = t.challenges.find((c) => c.id === 'm2')!;
    assert.deepEqual(new Set([m1.team1Id, m1.team2Id]), new Set(['a1', 'b2']));
    assert.deepEqual(new Set([m2.team1Id, m2.team2Id]), new Set(['a2', 'b1']));
  });
});

describe('cancelRound', () => {
  function launchedRoundOfFour(): Tournament {
    return baseTournament({
      mode: 'swiss',
      teams: [team('pilaf', null), team('theag', null), team('thot', null), team('harti', null)],
      rounds: [{ number: 1, status: 'launched' }],
      challenges: [challenge('m1', 'pilaf', 'theag', 1), challenge('m2', 'thot', 'harti', 1)],
    });
  }

  test('deletes the last launched round and its matches, so it can be generated again', () => {
    const t = launchedRoundOfFour();
    t.roundCount = 3;
    cancelRound(t, 1);
    assert.equal(t.rounds.length, 0);
    assert.equal(t.challenges.length, 0);
    generateNextRound(t);
    assert.equal(t.rounds.length, 1);
    assert.equal(t.challenges.filter((c) => c.round === 1).length, 2);
  });

  test('deletes a draft round too', () => {
    const t = launchedRoundOfFour();
    t.rounds[0].status = 'draft';
    cancelRound(t, 1);
    assert.equal(t.rounds.length, 0);
  });

  test('keeps earlier rounds and their matches', () => {
    const t = launchedRoundOfFour();
    t.rounds.push({ number: 2, status: 'draft' });
    t.challenges.push(challenge('m3', 'pilaf', 'thot', 2));
    cancelRound(t, 2);
    assert.deepEqual(t.rounds.map((r) => r.number), [1]);
    assert.deepEqual(t.challenges.map((c) => c.id), ['m1', 'm2']);
  });

  test('cancelling the first knockout round un-launches the knockout phase', () => {
    const t = poolsKnockoutTournament();
    generateNextRound(t);
    completeRound(t, 1);
    launchKnockoutPhase(t);
    cancelRound(t, 2);
    assert.equal(t.knockoutSeeds, null);
    assert.equal(t.rounds.length, 1);
    launchKnockoutPhase(t);
    assert.equal(t.rounds.length, 2);
  });

  test('rejects an earlier round once a later round already exists', () => {
    const t = launchedRoundOfFour();
    t.rounds.push({ number: 2, status: 'draft' });
    t.challenges.push(challenge('m3', 'pilaf', 'thot', 2));
    assert.throws(() => cancelRound(t, 1), /last round/);
  });

  test('rejects once any match in the round has a result', () => {
    const t = launchedRoundOfFour();
    const m1 = t.challenges.find((c) => c.id === 'm1')!;
    m1.status = 'awaiting_confirmation';
    m1.result = {
      playedAt: '2026-01-01',
      team1Td: 2,
      team2Td: 0,
      team1Cas: 0,
      team2Cas: 0,
      team1Agg: 0,
      team2Agg: 0,
      customStats: {},
      concededByTeamId: null,
      team1Points: 5,
      team2Points: 0,
      submittedByTeamId: 'pilaf',
      submittedAt: '2026-01-01T00:00:00.000Z',
      confirmedByTeamId: null,
      completedAt: null,
    };
    assert.throws(() => cancelRound(t, 1), /has been played/);
  });

  test('rejects a nonexistent round number', () => {
    const t = launchedRoundOfFour();
    assert.throws(() => cancelRound(t, 99), /last round/);
  });
});

describe('team format round preparation', () => {
  const squad = (id: string) => ({ id, name: id, createdAt: '2026-01-01T00:00:00.000Z' });
  const member = (id: string, squadId: string) => ({ ...team(id, null), squadId });

  // Four squads of two: A vs B and C vs D in round 1 (draft).
  function fourSquads(): Tournament {
    return baseTournament({
      mode: 'swiss',
      format: 'team',
      roundCount: 3,
      squads: [squad('A'), squad('B'), squad('C'), squad('D')],
      teams: ['A', 'B', 'C', 'D'].flatMap((s) => [member(`${s.toLowerCase()}1`, s), member(`${s.toLowerCase()}2`, s)]),
      rounds: [{ number: 1, status: 'draft' }],
      challenges: [
        challenge('m1', 'a1', 'b1', 1),
        challenge('m2', 'a2', 'b2', 1),
        challenge('m3', 'c1', 'd1', 1),
        challenge('m4', 'c2', 'd2', 1),
      ],
    });
  }

  const squadOf = (id: string) => id[0].toUpperCase();
  const squadPairings = (t: Tournament) =>
    new Set(t.challenges.filter((c) => c.round === 1).map((c) => [squadOf(c.team1Id), squadOf(c.team2Id)].sort().join('')));
  const hasMatch = (t: Tournament, a: string, b: string) =>
    t.challenges.some((c) => c.round === 1 && ((c.team1Id === a && c.team2Id === b) || (c.team1Id === b && c.team2Id === a)));

  test('pairing two squads re-pairs their former opponents together, every coach still playing once', () => {
    const t = fourSquads();
    pairRoundSquads(t, 1, 'A', 'C');
    assert.deepEqual(squadPairings(t), new Set(['AC', 'BD']));
    const playing = t.challenges.filter((c) => c.round === 1).flatMap((c) => [c.team1Id, c.team2Id]);
    assert.equal(playing.length, 8);
    assert.equal(new Set(playing).size, 8);
    assert.deepEqual(t.rounds[0].lockedSquadPairs, [['A', 'C']]);
  });

  test('re-paired confrontations take the place of the ones they replace, others keep their table', () => {
    const t = fourSquads();
    t.squads.push(squad('E'), squad('F'));
    t.teams.push(member('e1', 'E'), member('f1', 'F'));
    t.challenges.push(challenge('m5', 'e1', 'f1', 1));
    // Tables: 1 = A-B, 2 = C-D, 3 = E-F. Re-pairing C and E leaves table 1 (A-B) untouched and first.
    pairRoundSquads(t, 1, 'C', 'E');
    const order = t.challenges.map((c) => [squadOf(c.team1Id), squadOf(c.team2Id)].sort().join(''));
    assert.deepEqual(order.slice(0, 2), ['AB', 'AB']);
    assert.deepEqual(new Set(order.slice(2)), new Set(['CE', 'DF']));
  });

  test('pairing two coaches stays inside their squad confrontation and locks it', () => {
    const t = fourSquads();
    swapRoundMatches(t, 1, 'a1', 'b2');
    assert.deepEqual(squadPairings(t), new Set(['AB', 'CD']));
    assert.ok(hasMatch(t, 'a1', 'b2'));
    assert.ok(hasMatch(t, 'a2', 'b1'));
    assert.deepEqual(t.rounds[0].lockedPairs, [['a1', 'b2']]);
    assert.deepEqual(t.rounds[0].lockedSquadPairs, [['a1', 'b2'].map(squadOf)]);
  });

  test('rejects pairing two coaches whose squads do not face each other', () => {
    const t = fourSquads();
    assert.throws(() => swapRoundMatches(t, 1, 'a1', 'c1'), /squads_not_paired|faites d'abord/);
  });

  test('can pull a coach on a bye (uneven squads) into a match', () => {
    const t = fourSquads();
    t.teams.push(member('b3', 'B')); // b3 has no match this round
    swapRoundMatches(t, 1, 'a1', 'b3');
    assert.ok(hasMatch(t, 'a1', 'b3'));
    assert.ok(!t.challenges.some((c) => c.team1Id === 'b1' || c.team2Id === 'b1'), 'b1 now takes the bye');
  });

  test('redrawing round 1 keeps forced squad and coach pairings', () => {
    const t = fourSquads();
    pairRoundSquads(t, 1, 'A', 'C');
    swapRoundMatches(t, 1, 'a1', 'c2');
    for (let i = 0; i < 20; i++) {
      rerandomizeRound(t, 1, true);
      assert.ok(squadPairings(t).has('AC'));
      assert.ok(hasMatch(t, 'a1', 'c2'));
      assert.ok(hasMatch(t, 'a2', 'c1'));
    }
  });

  test('redrawing without keeping locks forgets them', () => {
    const t = fourSquads();
    pairRoundSquads(t, 1, 'A', 'C');
    rerandomizeRound(t, 1, false);
    assert.deepEqual(t.rounds[0].lockedSquadPairs, []);
    assert.equal(t.challenges.filter((c) => c.round === 1).length, 4);
  });

  test('redrawing is refused outside round 1', () => {
    const t = fourSquads();
    t.rounds = [{ number: 1, status: 'launched' }, { number: 2, status: 'draft' }];
    assert.throws(() => rerandomizeRound(t, 2, true), /round_not_redrawable|round 1/);
  });
});

describe('team format with an odd number of squads (triangle)', () => {
  const squad = (id: string) => ({ id, name: id, createdAt: '2026-01-01T00:00:00.000Z' });
  const member = (id: string, squadId: string) => ({ ...team(id, null), squadId });
  const squadOf = (id: string) => id[0].toUpperCase();

  /** `ids` squads of 4 members each (a1..a4, b1..b4, ...), swiss over 5 rounds, nothing generated yet. */
  function squads(ids: string[]): Tournament {
    return baseTournament({
      mode: 'swiss',
      format: 'team',
      roundCount: 5,
      squadSize: 4,
      squads: ids.map(squad),
      teams: ids.flatMap((s) => [1, 2, 3, 4].map((n) => member(`${s.toLowerCase()}${n}`, s))),
    });
  }

  /** Opposing squads of each squad in the given round. */
  function opponents(t: Tournament, round: number): Map<string, string[]> {
    const map = new Map<string, string[]>();
    for (const c of t.challenges.filter((ch) => ch.round === round)) {
      const [x, y] = [squadOf(c.team1Id), squadOf(c.team2Id)];
      map.set(x, [...(map.get(x) ?? []), y]);
      map.set(y, [...(map.get(y) ?? []), x]);
    }
    return map;
  }

  test('every coach plays once; three squads play 2 boards against each of the two others', () => {
    const t = squads(['A', 'B', 'C', 'D', 'E']);
    generateNextRound(t);
    const round = t.challenges.filter((c) => c.round === 1);
    const playing = round.flatMap((c) => [c.team1Id, c.team2Id]);
    assert.equal(playing.length, 20);
    assert.equal(new Set(playing).size, 20);
    const bySquad = opponents(t, 1);
    const triangle = [...bySquad].filter(([, opp]) => new Set(opp).size === 2);
    assert.equal(triangle.length, 3);
    for (const [squadId, opp] of triangle) {
      for (const other of new Set(opp)) assert.equal(opp.filter((o) => o === other).length, 2, `${squadId} vs ${other}`);
    }
    assert.ok(round.every((c) => squadOf(c.team1Id) !== squadOf(c.team2Id)));
  });

  test('rounds 2+: no two coaches of the triangle meet again', () => {
    const t = squads(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    for (let r = 1; r <= 4; r++) {
      generateNextRound(t);
      t.rounds[r - 1].status = 'launched';
      const tri = new Set([...opponents(t, r)].filter(([, opp]) => new Set(opp).size === 2).map(([id]) => id));
      assert.equal(tri.size, 3);
      for (const m of t.challenges.filter((c) => c.round === r && tri.has(squadOf(c.team1Id)))) {
        const before = t.challenges.filter((c) => c.round !== null && c.round < r);
        assert.ok(
          !before.some((c) => [c.team1Id, c.team2Id].sort().join() === [m.team1Id, m.team2Id].sort().join()),
          `${m.team1Id} and ${m.team2Id} meet again in round ${r}`
        );
      }
      completeRound(t, r);
    }
  });

  test('pickTriangle: bottom trio first, moving up while its coaches would meet again', () => {
    // Standings A..G (G last). Any trio with both G and F forces a coach rematch.
    const rematches = (tri: string[]) => (tri.includes('G') && tri.includes('F') ? 1 : 0);
    assert.deepEqual(pickTriangle(['A', 'B', 'C', 'D', 'E', 'F', 'G'], rematches), ['G', 'E', 'D']);
    // No rematch anywhere: plain bottom three, whether or not they already played a triangle.
    assert.deepEqual(pickTriangle(['A', 'B', 'C', 'D', 'E']), ['E', 'D', 'C']);
    // Every trio forces rematches: the one with the fewest.
    assert.deepEqual(pickTriangle(['A', 'B', 'C', 'D'], (tri) => (tri.includes('A') ? 1 : 2)), ['D', 'C', 'A']);
  });

  test('planTriangle: coaches who already faced B face C this time, nobody meets again', () => {
    const members: Record<string, string[]> = { A: ['A1', 'A2', 'A3', 'A4'], B: ['B1', 'B2', 'B3', 'B4'], C: ['C1', 'C2', 'C3', 'C4'] };
    const prior = new Map([
      ['A1', new Set(['B1'])],
      ['A2', new Set(['B2'])],
      ['B1', new Set(['A1'])],
      ['B2', new Set(['A2'])],
    ]);
    const { pairs, rematches } = planTriangle(['A', 'B', 'C'], (sq) => members[sq], (id) => id[0], prior);
    assert.equal(rematches, 0);
    const opponentOf = (coach: string) => pairs.find((p) => p.includes(coach))!.find((x) => x !== coach)!;
    assert.equal(opponentOf('A1')[0], 'C');
    assert.equal(opponentOf('A2')[0], 'C');
    assert.equal(pairs.length, 6);
    // No history: alternating halves by rank, 1st vs 1st.
    const plain = planTriangle(['A', 'B', 'C'], (sq) => members[sq], (id) => id[0], new Map()).pairs;
    assert.deepEqual(plain.slice(0, 2), [['A1', 'B1'], ['A3', 'B3']]);
  });

  test('pairAvoidingRematches: avoids two coaches meeting again, rank order otherwise', () => {
    const faced = (x: string, y: string) => x === 'A1' && y === 'B1';
    assert.deepEqual(pairAvoidingRematches(['A1', 'A2'], ['B1', 'B2'], faced), [['A1', 'B2'], ['A2', 'B1']]);
    assert.deepEqual(pairAvoidingRematches(['A1', 'A2'], ['B1', 'B2'], () => false), [['A1', 'B1'], ['A2', 'B2']]);
  });

  test('the same triangle again (rematch fallback): every coach faces the other squad, no coach rematch', () => {
    const t = squads(['A', 'B', 'C']);
    generateNextRound(t);
    t.rounds[0].status = 'launched';
    completeRound(t, 1);
    generateNextRound(t);
    const round1 = t.challenges.filter((c) => c.round === 1);
    const round2 = t.challenges.filter((c) => c.round === 2);
    assert.equal(round2.length, 6);
    const opponentIn = (round: Challenge[], coach: string) => {
      const c = round.find((m) => m.team1Id === coach || m.team2Id === coach)!;
      return c.team1Id === coach ? c.team2Id : c.team1Id;
    };
    for (const coach of t.teams.map((tm) => tm.id)) {
      assert.notEqual(squadOf(opponentIn(round2, coach)), squadOf(opponentIn(round1, coach)), `${coach} faces the same squad again`);
    }
  });

  test('even number of squads: no two coaches meet twice over the rounds', () => {
    // 4 squads of 4 over 5 rounds: squads must meet again, coaches never.
    const t = squads(['A', 'B', 'C', 'D']);
    t.roundCount = 5;
    const seen = new Set<string>();
    for (let r = 1; r <= 5; r++) {
      generateNextRound(t);
      t.rounds[r - 1].status = 'launched';
      for (const c of t.challenges.filter((m) => m.round === r)) {
        const key = [c.team1Id, c.team2Id].sort().join();
        assert.ok(!seen.has(key), `${key} meet again in round ${r}`);
        seen.add(key);
      }
      completeRound(t, r);
    }
  });

  test('pairSquadsInOrder: a never-met squad first, then a met one without coach rematch', () => {
    const met = new Map([
      ['A', new Set(['B', 'C'])],
      ['B', new Set(['A'])],
      ['C', new Set(['A'])],
    ]);
    // A met B and C; B would force coach rematches, C would not.
    const rematches = (pair: string[]) => (pair.includes('A') && pair.includes('B') ? 2 : 0);
    assert.deepEqual(pairSquadsInOrder(['A', 'B', 'C', 'D'], met, rematches), [['A', 'D'], ['B', 'C']]);
    const metD = new Map([...met, ['A', new Set(['B', 'C', 'D'])]]);
    assert.deepEqual(pairSquadsInOrder(['A', 'B', 'C', 'D'], metD, rematches), [['A', 'C'], ['B', 'D']]);
  });

  test('pairing a triangle squad with another confrontation forms a new triangle', () => {
    const t = squads(['A', 'B', 'C', 'D', 'E']);
    generateNextRound(t);
    const bySquad = opponents(t, 1);
    const inTriangle = [...bySquad].filter(([, opp]) => new Set(opp).size === 2).map(([id]) => id);
    const outside = [...bySquad.keys()].find((id) => !inTriangle.includes(id))!;
    pairRoundSquads(t, 1, inTriangle[0], outside);
    const after = opponents(t, 1);
    assert.deepEqual(new Set(after.get(inTriangle[0])), new Set([outside]));
    assert.equal([...after].filter(([, opp]) => new Set(opp).size === 2).length, 3);
    assert.equal(t.challenges.filter((c) => c.round === 1).length, 10);
  });

  test('redrawing round 1 keeps a triangle', () => {
    const t = squads(['A', 'B', 'C']);
    generateNextRound(t);
    rerandomizeRound(t, 1, false);
    const bySquad = opponents(t, 1);
    assert.ok([...bySquad.values()].every((opp) => new Set(opp).size === 2));
  });
});

describe('rerandomizeRound — individual format', () => {
  test('keeps forced pairings and includes late registrations', () => {
    const t = baseTournament({
      mode: 'swiss',
      roundCount: 3,
      teams: ['p1', 'p2', 'p3', 'p4'].map((id) => team(id, null)),
      rounds: [{ number: 1, status: 'draft' }],
      challenges: [challenge('m1', 'p1', 'p2', 1), challenge('m2', 'p3', 'p4', 1)],
    });
    swapRoundMatches(t, 1, 'p1', 'p3');
    t.teams.push(team('p5', null), team('p6', null));
    rerandomizeRound(t, 1, true);
    const round1 = t.challenges.filter((c) => c.round === 1);
    assert.equal(round1.length, 3);
    assert.ok(round1.some((c) => new Set([c.team1Id, c.team2Id]).has('p1') && new Set([c.team1Id, c.team2Id]).has('p3')));
  });
});

describe('swiss with draft (team format)', () => {
  const squad = (id: string) => ({ id, name: `Squad ${id}`, createdAt: '2026-01-01T00:00:00.000Z' });
  const members = (squadId: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ ...team(`${squadId}${i + 1}`, null), squadId }));
  const draftTournament = (squadIds: string[], size = 3) =>
    baseTournament({
      mode: 'swiss',
      roundCount: 3,
      format: 'team',
      squadSize: size,
      teamPairing: 'swiss_draft',
      squads: squadIds.map(squad),
      teams: squadIds.flatMap((id) => members(id, size)),
    });
  const launch = (t: Tournament, n: number) => (t.rounds.find((r) => r.number === n)!.status = 'launched');

  test('a round stores the squad confrontations, without coach matches', () => {
    const t = draftTournament(['A', 'B']);
    generateNextRound(t);
    assert.deepEqual([...t.rounds[0].squadGroups![0]].sort(), ['A', 'B']);
    assert.equal(t.challenges.length, 0);
  });

  test('coaches choose among the remaining opponents; the last two are paired automatically', () => {
    const t = draftTournament(['A', 'B']);
    generateNextRound(t);
    assert.throws(() => draftPick(t, 1, 'A1', 'B1'), /round_not_launched|pas encore lancée/);
    launch(t, 1);
    draftPick(t, 1, 'A1', 'B3');
    assert.throws(() => draftPick(t, 1, 'A2', 'B3'), /plus disponible/);
    assert.throws(() => draftPick(t, 1, 'A2', 'A3'), /plus disponible/);
    draftPick(t, 1, 'B1', 'A2'); // either side may choose
    const pairs = t.challenges.map((c) => [c.team1Id, c.team2Id].sort().join('-')).sort();
    assert.deepEqual(pairs, ['A1-B3', 'A2-B1', 'A3-B2']);
    // The confrontation's first squad stays on the team1 side.
    const first = t.rounds[0].squadGroups![0][0];
    assert.ok(t.challenges.every((c) => c.team1Id.startsWith(first)));
  });

  test('the next round waits for every choice; the admin can cancel a choice', () => {
    const t = draftTournament(['A', 'B']);
    generateNextRound(t);
    launch(t, 1);
    draftPick(t, 1, 'A1', 'B1');
    assert.throws(() => generateNextRound(t), /previous_round_unfinished|choisi leur adversaire/);
    draftUnpick(t, 1, 'B1');
    assert.equal(t.challenges.length, 0);
    draftPick(t, 1, 'A1', 'B2');
    draftPick(t, 1, 'A2', 'B1');
    completeRound(t, 1);
    generateNextRound(t);
    assert.equal(t.rounds.length, 2);
  });

  test('a triangle (odd number of squads) is paired automatically', () => {
    const t = draftTournament(['A', 'B', 'C'], 2);
    generateNextRound(t);
    assert.equal(t.rounds[0].squadGroups![0].length, 3);
    assert.equal(t.challenges.length, 3);
  });

  test('uneven squads: the extra coach gets a bye once the other side is exhausted', () => {
    const t = draftTournament(['A', 'B'], 2);
    t.teams.push({ ...team('A3', null), squadId: 'A' });
    generateNextRound(t);
    launch(t, 1);
    draftPick(t, 1, 'B1', 'A3');
    draftPick(t, 1, 'B2', 'A1');
    assert.equal(t.challenges.length, 2);
    completeRound(t, 1);
    generateNextRound(t); // A2's bye doesn't block the next round
  });

  test('re-pairing squads in a draft round updates the confrontations', () => {
    const t = draftTournament(['A', 'B', 'C', 'D'], 2);
    generateNextRound(t);
    const [x, y] = t.rounds[0].squadGroups![0];
    const other = t.rounds[0].squadGroups![1][0];
    pairRoundSquads(t, 1, x, other);
    const groups = t.rounds[0].squadGroups!.map((g) => [...g].sort().join(''));
    assert.ok(groups.includes([x, other].sort().join('')));
    assert.equal(groups.length, 2);
    assert.ok(!groups.includes([x, y].sort().join('')));
  });
});
