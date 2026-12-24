import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_INDIVIDUAL_SCORING,
  DEFAULT_MATCH_SHEET_CONFIG,
  DEFAULT_ROUND_TIMER,
  type PdfTextItem,
  type Team,
  type Tournament,
} from '@bb-tournament/shared';
import { parseRosterSheet } from '@bb-tournament/shared/dist/rosterSheet';
import { applyAutomaticValidation } from './rosterImage';
import { toAdminTournamentView, toPublicTournament } from './sanitize';

// Text of a real bbtc.pl export (Goblins, Glart Smashrip, 1180k / 72 SPP), see shared/test-fixtures.
const bbtcItems: PdfTextItem[] = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'shared', 'test-fixtures', 'roster-bbtc.json'), 'utf8')
);

function team(id: string, overrides: Partial<Team> = {}): Team {
  return {
    id,
    password: 'password123',
    name: id,
    coachName: `Coach ${id}`,
    race: 'Goblins',
    nafNumber: null,
    squadId: null,
    poolId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    rosterImage: { updatedAt: '2026-01-02T00:00:00.000Z', pdf: true },
    rosterSheet: { readAt: '2026-01-02T00:00:00.000Z', sheet: parseRosterSheet(bbtcItems), error: null },
    rosterStatus: 'created',
    ...overrides,
  };
}

function tournament(overrides: Partial<Tournament> = {}): Tournament {
  return {
    id: 't1', name: 'WC', description: '', organizerCoachName: 'Orga',
    requireRosterValidation: true, rosterRuleset: 'wc2027', requireResultConfirmation: true, showTeamNames: true,
    mode: 'ladder', roundCount: null, rounds: [], format: 'individual', squadSize: null, squadScoring: null, squads: [],
    poolSize: null, poolRoundCount: null, qualifiersPerPool: null, pools: [], knockoutSeeds: null,
    individualScoring: DEFAULT_INDIVIDUAL_SCORING, matchSheetConfig: DEFAULT_MATCH_SHEET_CONFIG, customStatCategories: [],
    roundTimer: DEFAULT_ROUND_TIMER, adminToken: 'admin-token', createdAt: '2026-01-01T00:00:00.000Z',
    teams: [], challenges: [],
    ...overrides,
  };
}

describe('automatic roster validation', () => {
  test('a clean roster under a ruleset is validated automatically', () => {
    const t = tournament({ teams: [team('a')] });
    applyAutomaticValidation(t, t.teams[0]);
    assert.equal(t.teams[0].rosterStatus, 'validated');
    assert.equal(t.teams[0].rosterValidatedAutomatically, true);
  });

  test('errors send the roster back to the coach (registered as another race here)', () => {
    const t = tournament({ teams: [team('a', { race: 'Skaven', rosterStatus: 'submitted' })] });
    applyAutomaticValidation(t, t.teams[0]);
    assert.equal(t.teams[0].rosterStatus, 'created');
    assert.equal(t.teams[0].rosterValidatedAutomatically, false);
  });

  test('a sheet that could not be read is never validated', () => {
    const t = tournament({ teams: [team('a', { rosterSheet: { readAt: 'x', sheet: null, error: 'illisible' } })] });
    applyAutomaticValidation(t, t.teams[0]);
    assert.equal(t.teams[0].rosterStatus, 'created');
  });

  test('without a ruleset nothing changes; an organiser-validated roster is left alone', () => {
    const none = tournament({ rosterRuleset: null, teams: [team('a')] });
    applyAutomaticValidation(none, none.teams[0]);
    assert.equal(none.teams[0].rosterStatus, 'created');
    const validated = tournament({ teams: [team('a', { race: 'Skaven', rosterStatus: 'validated' })] });
    applyAutomaticValidation(validated, validated.teams[0]);
    assert.equal(validated.teams[0].rosterStatus, 'validated');
  });
});

describe('who sees the roster check', () => {
  const t = tournament({ teams: [team('a'), team('b')] });

  test('a coach sees their own check only; the public none', () => {
    const asA = toPublicTournament(t, 'a');
    assert.ok(asA.teams.find((x) => x.id === 'a')?.rosterCheck?.ruleset);
    assert.equal(asA.teams.find((x) => x.id === 'b')?.rosterCheck, null);
    assert.ok(toPublicTournament(t).teams.every((x) => x.rosterCheck === null));
    assert.equal(asA.rosterRuleset, 'wc2027');
  });

  test('the admin sees every check, with the WC budgets', () => {
    const admin = toAdminTournamentView(t);
    const check = admin.teams[0].rosterCheck!;
    assert.equal(check.ruleset?.goldSpent, 1_180_000);
    assert.equal(check.ruleset!.sppSpent + check.ruleset!.starTax, 72);
    assert.deepEqual(check.issues, []);
  });

  test('squad format: the same race twice in a squad is an error for both', () => {
    const squadT = tournament({
      format: 'team',
      squads: [{ id: 's1', name: 'Squad', createdAt: 'x' } as Tournament['squads'][number]],
      teams: [team('a', { squadId: 's1' }), team('b', { squadId: 's1' })],
    });
    const admin = toAdminTournamentView(squadT);
    for (const tm of admin.teams) {
      assert.ok(tm.rosterCheck!.issues.some((i) => /Même race \(Goblins\)/.test(i.message)), JSON.stringify(tm.rosterCheck!.issues));
      assert.ok(tm.rosterCheck!.issues.some((i) => /Glart Smashrip est aussi recruté/.test(i.message)));
    }
  });
});
