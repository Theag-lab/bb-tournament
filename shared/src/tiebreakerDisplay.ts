/**
 * Values of the first tiebreakers shown next to the standings ("10|3400|3"), so players can see why
 * two teams level on points are ordered the way they are. Only criteria that yield a number per
 * team are shown: 'head_to_head' (a pairwise comparison) and 'random' are skipped.
 */
import {
  customTiebreakerCategoryId,
  resolveRosterTiers,
  rosterTierOf,
  type CustomStatCategoryConfig,
  type IndividualScoringConfig,
  type RosterTier,
  type SquadScoringConfig,
  type SquadStandingEntry,
  type SquadTiebreakerCriterion,
  type StandingEntry,
  type TiebreakerCriterion,
} from './types';

export const DISPLAYED_TIEBREAKER_COUNT = 3;

export interface TiebreakerColumn<C extends string> {
  criterion: C;
  /** Short header text, e.g. "TD±". */
  short: string;
  /** Full name, for the header tooltip. */
  label: string;
}

const NOT_DISPLAYED = new Set<string>(['head_to_head', 'random']);

const INDIVIDUAL_NAMES: Record<Exclude<TiebreakerCriterion, `custom:${string}`>, [string, string]> = {
  head_to_head: ['', 'Confrontation directe'],
  fewest_td_conceded: ['TD enc.', 'TD encaissés (moins = mieux)'],
  most_td_scored: ['TD', 'TD marqués'],
  opponent_score: ['Buchholz', 'Points adverses (Buchholz)'],
  opponent_score_cut1: ['Buch. C1', 'Points adverses (Buchholz) cut 1'],
  opponent_score_cut2: ['Buch. C2', 'Points adverses (Buchholz) cut 2'],
  net_td: ['TD±', 'Différentiel de TD'],
  net_cas: ['Sorties±', 'Différentiel de sorties'],
  net_agg: ['Agr.±', "Différentiel d'agressions"],
  most_cas_caused: ['Sorties', 'Sorties causées'],
  roster_tier: ['Tier', 'Tier du roster'],
  random: ['', 'Au pif'],
};

const SQUAD_NAMES: Record<SquadTiebreakerCriterion, [string, string]> = {
  head_to_head: ['', 'Confrontation directe'],
  opponent_score: ['Buchholz', 'Points adverses (Buchholz)'],
  opponent_score_cut1: ['Buch. C1', 'Points adverses (Buchholz) cut 1'],
  opponent_score_cut2: ['Buch. C2', 'Points adverses (Buchholz) cut 2'],
  fewest_individual_losses: ['Déf. ind.', 'Défaites individuelles (moins = mieux)'],
  member_points: ['Pts coachs', 'Somme des points des coachs'],
  net_td: ['TD±', 'Différentiel de TD'],
  net_cas: ['Sorties±', 'Différentiel de sorties'],
  net_agg: ['Agr.±', "Différentiel d'agressions"],
  most_td_scored: ['TD', 'TD marqués'],
  fewest_td_conceded: ['TD enc.', 'TD encaissés (moins = mieux)'],
  most_cas_caused: ['Sorties', 'Sorties causées'],
  roster_tier: ['Tiers', 'Somme des tiers des rosters'],
  random: ['', 'Au pif'],
};

/** The individual tiebreakers to show, in order; none in 'raw_points' mode (no tiebreakers there). */
export function individualTiebreakerColumns(
  scoring: IndividualScoringConfig,
  customStatCategories: CustomStatCategoryConfig[] = []
): TiebreakerColumn<TiebreakerCriterion>[] {
  if (scoring.mode !== 'points_tiebreaker') return [];
  const columns: TiebreakerColumn<TiebreakerCriterion>[] = [];
  for (const criterion of scoring.tiebreakers) {
    if (NOT_DISPLAYED.has(criterion)) continue;
    const categoryId = customTiebreakerCategoryId(criterion);
    if (categoryId !== null) {
      const name = customStatCategories.find((c) => c.id === categoryId)?.name;
      if (!name) continue; // category deleted since: not applied either
      columns.push({ criterion, short: `${name}±`, label: `Différentiel ${name}` });
    } else {
      const [short, label] = INDIVIDUAL_NAMES[criterion as keyof typeof INDIVIDUAL_NAMES];
      columns.push({ criterion, short, label });
    }
    if (columns.length === DISPLAYED_TIEBREAKER_COUNT) break;
  }
  return columns;
}

/** One team's value for an individual tiebreaker column. `race` is only used by 'roster_tier'. */
export function individualTiebreakerValue(
  criterion: TiebreakerCriterion,
  s: StandingEntry,
  race: string,
  rosterTiers: RosterTier[] | null = null
): number {
  const categoryId = customTiebreakerCategoryId(criterion);
  if (categoryId !== null) {
    const stat = s.customStats[categoryId];
    return (stat?.for ?? 0) - (stat?.against ?? 0);
  }
  switch (criterion) {
    case 'fewest_td_conceded':
      return s.tdAgainst;
    case 'most_td_scored':
      return s.tdFor;
    case 'opponent_score':
      return s.opponentScore;
    case 'opponent_score_cut1':
      return s.opponentScoreCut1;
    case 'opponent_score_cut2':
      return s.opponentScoreCut2;
    case 'net_td':
      return s.tdFor - s.tdAgainst;
    case 'net_cas':
      return s.casFor - s.casAgainst;
    case 'net_agg':
      return s.aggFor - s.aggAgainst;
    case 'most_cas_caused':
      return s.casFor;
    case 'roster_tier':
      return rosterTierOf(race, resolveRosterTiers(rosterTiers));
    default:
      return 0;
  }
}

/** The squad tiebreakers to show, in order. */
export function squadTiebreakerColumns(scoring: Pick<SquadScoringConfig, 'tiebreakers'>): TiebreakerColumn<SquadTiebreakerCriterion>[] {
  const columns: TiebreakerColumn<SquadTiebreakerCriterion>[] = [];
  for (const criterion of scoring.tiebreakers ?? []) {
    if (NOT_DISPLAYED.has(criterion)) continue;
    const [short, label] = SQUAD_NAMES[criterion];
    columns.push({ criterion, short, label });
    if (columns.length === DISPLAYED_TIEBREAKER_COUNT) break;
  }
  return columns;
}

/** One squad's value for a squad tiebreaker column. `memberRaces` is only used by 'roster_tier'. */
export function squadTiebreakerValue(
  criterion: SquadTiebreakerCriterion,
  s: SquadStandingEntry,
  memberRaces: string[],
  rosterTiers: RosterTier[] | null = null
): number {
  switch (criterion) {
    case 'opponent_score':
      return s.opponentScore;
    case 'opponent_score_cut1':
      return s.opponentScoreCut1;
    case 'opponent_score_cut2':
      return s.opponentScoreCut2;
    case 'fewest_individual_losses':
      return s.individualLosses;
    case 'member_points':
      return s.memberPoints;
    case 'net_td':
      return s.tdFor - s.tdAgainst;
    case 'net_cas':
      return s.casFor - s.casAgainst;
    case 'net_agg':
      return s.aggFor - s.aggAgainst;
    case 'most_td_scored':
      return s.tdFor;
    case 'fewest_td_conceded':
      return s.tdAgainst;
    case 'most_cas_caused':
      return s.casFor;
    case 'roster_tier': {
      const tiers = resolveRosterTiers(rosterTiers);
      return memberRaces.reduce((sum, race) => sum + rosterTierOf(race, tiers), 0);
    }
    default:
      return 0;
  }
}

/** "10|3400|3" */
export function formatTiebreakerValues(values: number[]): string {
  return values.join('|');
}
