import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_INDIVIDUAL_SCORING } from './scoring';
import {
  formatTiebreakerValues,
  individualTiebreakerColumns,
  individualTiebreakerValue,
  squadTiebreakerColumns,
  squadTiebreakerValue,
} from './tiebreakerDisplay';
import { customTiebreakerCriterion, type IndividualScoringConfig, type SquadStandingEntry, type StandingEntry } from './types';

function entry(overrides: Partial<StandingEntry> = {}): StandingEntry {
  return {
    teamId: 't1', points: 9, wins: 3, draws: 0, losses: 0, tdFor: 12, tdAgainst: 2, casFor: 5, casAgainst: 2,
    aggFor: 1, aggAgainst: 3, gamesPlayed: 3, opponentScore: 3400, opponentScoreCut1: 3000, opponentScoreCut2: 2500,
    customStats: {}, ...overrides,
  };
}

function scoring(tiebreakers: IndividualScoringConfig['tiebreakers'], mode: IndividualScoringConfig['mode'] = 'points_tiebreaker'): IndividualScoringConfig {
  return { ...DEFAULT_INDIVIDUAL_SCORING, mode, tiebreakers };
}

describe('individual tiebreaker columns', () => {
  test('TD, Buchholz, CAS then random shows the first three values', () => {
    const cols = individualTiebreakerColumns(scoring(['net_td', 'opponent_score', 'net_cas', 'random']));
    assert.deepEqual(cols.map((c) => c.criterion), ['net_td', 'opponent_score', 'net_cas']);
    const s = entry();
    assert.equal(formatTiebreakerValues(cols.map((c) => individualTiebreakerValue(c.criterion, s, 'Orc'))), '10|3400|3');
  });

  test('head to head and random are skipped, and the list stops at three', () => {
    const cols = individualTiebreakerColumns(
      scoring(['head_to_head', 'random', 'most_td_scored', 'fewest_td_conceded', 'most_cas_caused', 'net_agg'])
    );
    assert.deepEqual(cols.map((c) => c.criterion), ['most_td_scored', 'fewest_td_conceded', 'most_cas_caused']);
  });

  test('raw points mode has no tiebreaker to show', () => {
    assert.deepEqual(individualTiebreakerColumns(scoring(['net_td'], 'raw_points')), []);
  });

  test('custom stat: named after its category, net value; a deleted category is skipped', () => {
    const crit = customTiebreakerCriterion('int');
    const cols = individualTiebreakerColumns(scoring([customTiebreakerCriterion('gone'), crit]), [
      { id: 'int', name: 'Interceptions', precision: '', enabled: true } as never,
    ]);
    assert.deepEqual(cols.map((c) => [c.criterion, c.short]), [[crit, 'Interceptions±']]);
    assert.equal(individualTiebreakerValue(crit, entry({ customStats: { int: { for: 4, against: 1 } } }), 'Orc'), 3);
  });

  test('roster tier comes from the race', () => {
    const tiers = [{ name: 'Tier 0', races: [] }, { name: 'Tier 1', races: ['Halflings'] }] as never;
    assert.equal(individualTiebreakerValue('roster_tier', entry(), 'Halflings', tiers), 1);
  });
});

describe('squad tiebreaker columns', () => {
  const squad: SquadStandingEntry = {
    squadId: 's1', points: 6, wins: 2, draws: 0, losses: 1, tdFor: 20, tdAgainst: 11, casFor: 9, casAgainst: 4,
    aggFor: 0, aggAgainst: 0, gamesPlayed: 3, memberPoints: 27, opponentScore: 12, opponentScoreCut1: 10,
    opponentScoreCut2: 6, individualLosses: 4,
  };

  test('default order shows TD±, Sorties± (random skipped)', () => {
    const cols = squadTiebreakerColumns({ tiebreakers: ['net_td', 'net_cas', 'random'] });
    assert.deepEqual(cols.map((c) => c.short), ['TD±', 'Sorties±']);
    assert.equal(formatTiebreakerValues(cols.map((c) => squadTiebreakerValue(c.criterion, squad, []))), '9|5');
  });

  test('member points, losses and Buchholz', () => {
    const cols = squadTiebreakerColumns({ tiebreakers: ['head_to_head', 'member_points', 'fewest_individual_losses', 'opponent_score', 'net_td'] });
    assert.equal(formatTiebreakerValues(cols.map((c) => squadTiebreakerValue(c.criterion, squad, []))), '27|4|12');
  });
});
