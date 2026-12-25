import {
  AdminTournamentView,
  CustomStatLeaderboard,
  DEFAULT_INDIVIDUAL_SCORING,
  DEFAULT_MATCH_SHEET_CONFIG,
  DEFAULT_ROUND_TIMER,
  DEFAULT_SQUAD_SCORING,
  PoolStandingEntry,
  PublicTournament,
  SquadStandingEntry,
  StandingEntry,
  RosterCheckView,
  Tournament,
  computeCustomStatLeaderboards,
  computeSquadStandings,
  computeStandings,
  replacedTeamIds,
  resolveRosterTiers,
  resolveSquadScoring,
  teamPairingOf,
} from '@bb-tournament/shared';
import { analyseRosterSheet } from '@bb-tournament/shared/dist/rosterSheetAnalysis';
import { checkSquadRuleset, checkTeamRoster } from '@bb-tournament/shared/dist/rosterRulesetCheck';
import { buildBracketView, getKnockoutChampion } from './bracket';

/**
 * The rosters read from the teams' PDFs, checked at view time (rules and data may evolve): BB2025
 * rosters, the tournament's ruleset if any, and — with a ruleset, in squad format — the squad rules.
 */
export function rosterChecksOf(t: Tournament): Map<string, RosterCheckView> {
  const ruleset = t.rosterRuleset ?? null;
  const checks = new Map<string, RosterCheckView>();
  for (const team of t.teams) {
    const stored = team.rosterImage?.pdf ? team.rosterSheet : null;
    if (!stored) continue;
    const analysis = stored.sheet ? analyseRosterSheet(stored.sheet, team.race) : null;
    const rulesetCheck = stored.sheet && analysis && ruleset ? checkTeamRoster(ruleset, stored.sheet, analysis) : null;
    checks.set(team.id, {
      ...stored,
      analysis,
      ruleset: rulesetCheck?.summary ?? null,
      issues: [...(analysis?.issues ?? []), ...(rulesetCheck?.issues ?? [])],
    });
  }
  if (ruleset && t.format === 'team') {
    for (const squad of t.squads) {
      const members = t.teams
        .filter((team) => team.squadId === squad.id)
        .map((team) => {
          const check = checks.get(team.id);
          return {
            teamId: team.id,
            label: team.coachName,
            race: check?.analysis?.race ?? team.race,
            starPlayers: check?.analysis?.players.flatMap((p) => p.starPlayers) ?? [],
            goldSpent: check?.ruleset ? check.ruleset.goldSpent : null,
          };
        });
      for (const [teamId, result] of checkSquadRuleset(ruleset, members)) {
        const check = checks.get(teamId);
        if (!check) continue;
        check.issues.push(...result.issues);
        check.ruleset?.lines.push(...result.lines);
      }
    }
  }
  return checks;
}

function squadStandingsOf(t: Tournament): SquadStandingEntry[] {
  if (t.format !== 'team') return [];
  return computeSquadStandings(
    t.squads,
    t.teams,
    t.challenges,
    t.squadScoring ?? DEFAULT_SQUAD_SCORING,
    t.individualScoring ?? DEFAULT_INDIVIDUAL_SCORING,
    t.customStatCategories ?? [],
    t.rosterTiers
  );
}

function customStatLeaderboardsOf(t: Tournament): CustomStatLeaderboard[] {
  const excluded = replacedTeamIds(t.replacements);
  return computeCustomStatLeaderboards(t.teams, t.challenges, t.customStatCategories ?? []).map((board) => ({
    ...board,
    standings: board.standings.filter((s) => !excluded.has(s.teamId)),
  }));
}

/**
 * Individual standings, without replaced coaches and their substitutes (they didn't play every
 * round). Computed over everyone first, so their results still weigh in their opponents'
 * strength of schedule.
 */
function individualStandingsOf(t: Tournament): StandingEntry[] {
  const excluded = replacedTeamIds(t.replacements);
  return computeStandings(t.teams, t.challenges, t.individualScoring ?? DEFAULT_INDIVIDUAL_SCORING, t.customStatCategories ?? [], t.rosterTiers).filter(
    (s) => !excluded.has(s.teamId)
  );
}

/** Pool-scoped standings, only populated for 'pools_knockout' mode tournaments. */
function poolStandingsOf(t: Tournament): PoolStandingEntry[] {
  if (t.mode !== 'pools_knockout') return [];
  const config = t.individualScoring ?? DEFAULT_INDIVIDUAL_SCORING;
  const customStatCategories = t.customStatCategories ?? [];
  return t.pools.map((pool) => ({
    poolId: pool.id,
    standings: computeStandings(
      t.teams.filter((tm) => tm.poolId === pool.id),
      t.challenges,
      config,
      customStatCategories,
      t.rosterTiers
    ),
  }));
}

/**
 * Roster *image and race* stay hidden from other participants until round 1 launches, in
 * round-based modes — this is the actual "scouting" concern (seeing an opponent's exact roster
 * build or race/matchup before pairings are locked in). Team name/coach are NOT hidden: knowing
 * who's in the tournament isn't a fairness issue the way seeing their race or roster sheet is.
 */
function rosterDetailsHiddenFromOthers(t: Tournament): boolean {
  if (t.mode === 'ladder') return false;
  const round1 = t.rounds.find((r) => r.number === 1);
  return !round1 || round1.status !== 'launched';
}

export function toPublicTournament(t: Tournament, viewerTeamId: string | null = null): PublicTournament {
  const hideRosterDetails = rosterDetailsHiddenFromOthers(t);
  // A coach sees the automatic check of their own roster only.
  const viewerRosterCheck = viewerTeamId ? rosterChecksOf(t).get(viewerTeamId) ?? null : null;
  const launchedRounds = new Set(t.rounds.filter((r) => r.status === 'launched').map((r) => r.number));
  const bracket = buildBracketView(t);

  return {
    id: t.id,
    name: t.name,
    description: t.description,
    organizerCoachName: t.organizerCoachName || t.name,
    requireRosterValidation: t.requireRosterValidation,
    rosterRuleset: t.rosterRuleset ?? null,
    requireResultConfirmation: t.requireResultConfirmation ?? true,
    showTeamNames: t.showTeamNames ?? true,
    isPublic: t.isPublic ?? false,
    mode: t.mode,
    roundCount: t.roundCount,
    // Round metadata (number + draft/launched status) never leaks pairing details, so it's
    // always shown — this lets the frontend know e.g. registration is closed while a draft
    // round is still being prepared, without exposing who's actually paired with whom yet.
    // A launched draft round also shows its squad confrontations (coaches choose their opponents).
    rounds: t.rounds.map((r) =>
      r.status === 'launched' && r.squadGroups ? { number: r.number, status: r.status, squadGroups: r.squadGroups } : { number: r.number, status: r.status }
    ),
    format: t.format,
    squadSize: t.squadSize,
    teamPairing: teamPairingOf(t),
    squadScoring: t.squadScoring ? resolveSquadScoring(t.squadScoring) : null,
    squads: t.squads,
    poolSize: t.poolSize,
    poolRoundCount: t.poolRoundCount,
    qualifiersPerPool: t.qualifiersPerPool,
    pools: t.pools,
    individualScoring: t.individualScoring ?? DEFAULT_INDIVIDUAL_SCORING,
    matchSheetConfig: t.matchSheetConfig ?? DEFAULT_MATCH_SHEET_CONFIG,
    customStatCategories: t.customStatCategories ?? [],
    rosterTiers: resolveRosterTiers(t.rosterTiers),
    replacements: t.replacements ?? [],
    roundTimer: t.roundTimer ?? DEFAULT_ROUND_TIMER,
    createdAt: t.createdAt,
    teams: t.teams.map((team) => {
      const hideDetails = hideRosterDetails && team.id !== viewerTeamId;
      return {
        id: team.id,
        name: team.name,
        coachName: team.coachName,
        race: hideDetails ? '—' : team.race,
        nafNumber: team.nafNumber,
        squadId: team.squadId,
        poolId: team.poolId,
        createdAt: team.createdAt,
        rosterImage: hideDetails ? null : team.rosterImage,
        rosterStatus: team.rosterStatus,
        rosterValidatedAutomatically: team.rosterValidatedAutomatically ?? false,
        rosterCheck: team.id === viewerTeamId ? viewerRosterCheck : null,
        substitute: team.substitute ?? false,
      };
    }),
    challenges: t.challenges
      .filter((c) => c.round === null || launchedRounds.has(c.round))
      .map((c) => ({
        id: c.id,
        team1Id: c.team1Id,
        team2Id: c.team2Id,
        status: c.status,
        round: c.round,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        result: c.result,
        fumbbl: c.fumbbl,
      })),
    standings: individualStandingsOf(t),
    squadStandings: squadStandingsOf(t),
    poolStandings: poolStandingsOf(t),
    customStatLeaderboards: customStatLeaderboardsOf(t),
    bracket,
    knockoutChampionTeamId: getKnockoutChampion(bracket),
  };
}

export function toAdminTournamentView(t: Tournament): AdminTournamentView {
  const rosterChecks = rosterChecksOf(t);
  const bracket = buildBracketView(t);
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    organizerCoachName: t.organizerCoachName || t.name,
    requireRosterValidation: t.requireRosterValidation,
    rosterRuleset: t.rosterRuleset ?? null,
    requireResultConfirmation: t.requireResultConfirmation ?? true,
    showTeamNames: t.showTeamNames ?? true,
    isPublic: t.isPublic ?? false,
    mode: t.mode,
    roundCount: t.roundCount,
    rounds: t.rounds,
    format: t.format,
    squadSize: t.squadSize,
    teamPairing: teamPairingOf(t),
    squadScoring: t.squadScoring ? resolveSquadScoring(t.squadScoring) : null,
    squads: t.squads,
    poolSize: t.poolSize,
    poolRoundCount: t.poolRoundCount,
    qualifiersPerPool: t.qualifiersPerPool,
    pools: t.pools,
    individualScoring: t.individualScoring ?? DEFAULT_INDIVIDUAL_SCORING,
    matchSheetConfig: t.matchSheetConfig ?? DEFAULT_MATCH_SHEET_CONFIG,
    customStatCategories: t.customStatCategories ?? [],
    rosterTiers: resolveRosterTiers(t.rosterTiers),
    replacements: t.replacements ?? [],
    roundTimer: t.roundTimer ?? DEFAULT_ROUND_TIMER,
    fumbbl: t.fumbbl ?? null,
    createdAt: t.createdAt,
    teams: t.teams.map((team) => ({
      id: team.id,
      name: team.name,
      coachName: team.coachName,
      race: team.race,
      nafNumber: team.nafNumber,
      squadId: team.squadId,
      poolId: team.poolId,
      createdAt: team.createdAt,
      rosterImage: team.rosterImage,
      rosterStatus: team.rosterStatus,
      rosterValidatedAutomatically: team.rosterValidatedAutomatically ?? false,
      substitute: team.substitute ?? false,
      password: team.password,
      rosterCheck: rosterChecks.get(team.id) ?? null,
    })),
    challenges: t.challenges.map((c) => ({
      id: c.id,
      team1Id: c.team1Id,
      team2Id: c.team2Id,
      status: c.status,
      round: c.round,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      result: c.result,
      fumbbl: c.fumbbl,
    })),
    standings: individualStandingsOf(t),
    squadStandings: squadStandingsOf(t),
    poolStandings: poolStandingsOf(t),
    customStatLeaderboards: customStatLeaderboardsOf(t),
    bracket,
    knockoutChampionTeamId: getKnockoutChampion(bracket),
  };
}
