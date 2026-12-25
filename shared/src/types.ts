import type { RosterSheet } from './rosterSheet';
import type { RosterSheetAnalysis, RosterSheetIssue } from './rosterSheetAnalysis';
import type { RulesetSummary } from './rosterRulesets';
import { BBTC_TEAM_SLUGS } from './bbtcLinks';
export type ChallengeStatus =
  | 'pending' // waiting for the challenged team to accept/decline
  | 'accepted' // match agreed, not yet played
  | 'declined'
  | 'cancelled'
  | 'awaiting_confirmation' // one side submitted a result, waiting for the other to confirm
  | 'completed';

/** One side's tally for a single custom stat category (see CustomStatCategoryConfig), keyed by category id. */
export interface CustomStatValue {
  team1: number;
  team2: number;
}

export interface MatchResult {
  playedAt: string; // date the match was actually played, YYYY-MM-DD, entered by whoever fills the sheet
  team1Td: number;
  team2Td: number;
  team1Cas: number;
  team2Cas: number;
  team1Agg: number; // aggressions (blocks that could have caused a casualty) committed by team 1
  team2Agg: number;
  // Admin-defined counters (see CustomStatCategoryConfig), keyed by category id. Only categories
  // enabled at submission time are populated; a category removed later just leaves its old entries
  // unread (computeStandings/leaderboards only ever iterate the tournament's CURRENT category
  // list), so nothing needs backfilling or migrating when categories change.
  customStats: Record<string, CustomStatValue>;
  concededByTeamId: string | null;
  team1Points: number;
  team2Points: number;
  submittedByTeamId: string;
  submittedAt: string;
  confirmedByTeamId: string | null;
  completedAt: string | null;
  finalizedByAdmin?: boolean;
  /** Set when the result was entered automatically from a finished FUMBBL match (see FumbblMatchLink). */
  source?: 'fumbbl';
}

/**
 * FUMBBL tracking of one tournament match, filled in by the FUMBBL cron Lambda: it spots the game
 * live on FUMBBL (both teams carrying the tournament's tag, coaches matching a scheduled match),
 * remembers it here, and once the game has finished enters the result from FUMBBL's match record.
 */
export interface FumbblMatchLink {
  /** FUMBBL's live game id — the spectate id while it's played, and the finished match's replayId. */
  liveGameId: number;
  /** FUMBBL team ids of this match's team1 / team2, used to look the finished match up. */
  team1FumbblTeamId: number;
  team2FumbblTeamId: number;
  state: 'live' | 'finished';
  /** FUMBBL match id once the finished match was found (link to its match page). */
  matchId: number | null;
  detectedAt: string;
  finishedAt: string | null;
}

export interface Challenge {
  id: string;
  team1Id: string; // challenger
  team2Id: string; // challenged
  status: ChallengeStatus;
  round: number | null; // null = free challenge (ladder)
  createdAt: string;
  updatedAt: string;
  result: MatchResult | null;
  fumbbl?: FumbblMatchLink;
}

export interface StoredRosterSheet {
  readAt: string;
  /** Null when the PDF couldn't be read: see `error`. */
  sheet: RosterSheet | null;
  /** In French, ready to show. */
  error: string | null;
}

/** Tournament roster rulesets the automatic check knows (rosterRulesets.ts). */
export type RosterRulesetId = 'wc2027' | 'picbowl4';

export const ROSTER_RULESET_LABELS: Record<RosterRulesetId, string> = {
  wc2027: 'Coupe du Monde NAF 2027 (Rules Pack v3.2)',
  picbowl4: "Picbowl 4 (squads de 2, or d'équipe partagé)",
};

/**
 * Rulesets made for squads of a given size (Picbowl: pairs sharing a gold bonus): only offered in
 * team format, with that squad size.
 */
export const ROSTER_RULESET_SQUAD_SIZE: Partial<Record<RosterRulesetId, number>> = {
  picbowl4: 2,
};

/** bbtc.pl's id for each ruleset it knows, for "build your roster" links (?ruleset=…). */
export const ROSTER_RULESET_BBTC_IDS: Partial<Record<RosterRulesetId, string>> = {
  wc2027: 'WC2027_05',
};

/** bbtc.pl team builder for a race (and ruleset), opened in a new tab from the coach's page. */
export function bbtcTeamBuilderUrl(race: string | null, ruleset: RosterRulesetId | null): string {
  const slug = race ? BBTC_TEAM_SLUGS[race] : undefined;
  const base = `https://bbtc.pl/team/bb2025${slug ? `/${slug}` : ''}`;
  const bbtcRuleset = ruleset ? ROSTER_RULESET_BBTC_IDS[ruleset] : undefined;
  return bbtcRuleset ? `${base}?ruleset=${encodeURIComponent(bbtcRuleset)}` : base;
}

/**
 * The team id of a saved bbtc.pl team link (https://bbtc.pl/team/edit/<32 hex>, or its details /
 * PDF links), or null. The team page and its PDF (https://bbtc.pl/pdf/team/<id>) are public.
 */
export function bbtcTeamIdOf(link: string): string | null {
  const m = /^\s*(?:https?:\/\/)?(?:www\.)?bbtc\.pl\/(?:team\/(?:edit|details|view)|pdf\/team)\/([0-9a-f]{32})\/?(?:[?#]\S*)?\s*$/i.exec(link);
  return m ? m[1].toLowerCase() : null;
}

export function bbtcTeamUrl(teamId: string): string {
  return `https://bbtc.pl/team/edit/${teamId}`;
}

export function bbtcTeamPdfUrl(teamId: string): string {
  return `https://bbtc.pl/pdf/team/${teamId}`;
}

export interface UpdateRosterRulesetRequest {
  rosterRuleset: RosterRulesetId | null;
}

/** Admin-only: the roster sheet read from the PDF, matched against the BB2025 rosters. */
export interface RosterCheckView extends StoredRosterSheet {
  analysis: RosterSheetAnalysis | null;
  /** Budgets and counts under the tournament's ruleset, when it has one. */
  ruleset: RulesetSummary | null;
  /** Everything found: roster, ruleset and squad rules. */
  issues: RosterSheetIssue[];
}

export interface RosterImage {
  updatedAt: string;
  /**
   * The coach sent a PDF (e.g. a bbtc.pl export): it is kept next to the image
   * (`roster-images/<tournament>/<team>.pdf`), and the image is its first page, rendered by the
   * browser at upload, for display.
   */
  pdf?: boolean;
  /** The PDF was fetched from this bbtc.pl team link (see bbtcTeamUrl) rather than uploaded. */
  bbtcUrl?: string;
}

// Only meaningful when the tournament's requireRosterValidation is true; otherwise ignored.
export type RosterStatus = 'created' | 'submitted' | 'validated';

export type TournamentMode = 'ladder' | 'swiss' | 'pools_knockout';

export type RoundStatus = 'draft' | 'launched'; // draft = admin-only, pairings can still be swapped

export interface RoundInfo {
  number: number;
  status: RoundStatus;
  /**
   * Pairings the admin explicitly forced while preparing this round (coach vs coach, and in team
   * format squad vs squad) — remembered so that regenerating round 1 at random keeps them. Admin
   * view only: stripped from the public view, like the draft pairings themselves.
   */
  lockedPairs?: [string, string][];
  lockedSquadPairs?: [string, string][];
  /**
   * 'swiss_draft' team pairing: the round's squad confrontations (pairs, or a triangle of three
   * squads), decided at generation — the coach matches of a pair are added as the coaches choose
   * their opponents. Absent in the other modes (confrontations follow from the matches).
   */
  squadGroups?: string[][];
}

/** POST …/rounds/:roundNumber/draft-pick: `teamId` chooses to face `opponentTeamId`. */
export interface DraftPickRequest {
  teamId: string;
  opponentTeamId: string;
}

/** POST …/rounds/:roundNumber/draft-unpick (admin): cancels the draft choice of `teamId`'s match. */
export interface DraftUnpickRequest {
  teamId: string;
}

/**
 * A single admin-controlled countdown, meant for a "current round" clock on the projector/kiosk
 * page — not tied to a specific round number, since only one round is ever being actively played
 * at a time; the admin restarts it (via `start`) each time a new round begins.
 */
export interface RoundTimerState {
  durationSeconds: number;
  startedAt: string | null; // ISO timestamp of the last (re)start; null = not running
}

export const MIN_ROUND_TIMER_SECONDS = 60; // 1 minute
export const MAX_ROUND_TIMER_SECONDS = 6 * 60 * 60; // 6 hours
export const DEFAULT_ROUND_TIMER_SECONDS = 2.5 * 60 * 60; // 2h30, a common round length
export const DEFAULT_ROUND_TIMER: RoundTimerState = {
  durationSeconds: DEFAULT_ROUND_TIMER_SECONDS,
  startedAt: null,
};

export const MIN_ROUND_COUNT = 1;
export const MAX_ROUND_COUNT = 20;

/**
 * 'individual' (default): each Team is ranked on its own, as today. 'team': Teams are grouped
 * into Squads (see below) — squad standings drive round pairing (double-swiss), individual
 * standings are still computed and shown alongside. A 'team' tournament always forces
 * `mode: 'swiss'` server-side (no free challenges) — see backend/src/handlers/tournaments.ts.
 */
export type TournamentFormat = 'individual' | 'team';

/**
 * Team format: how coaches are matched inside a squad confrontation (squads are always paired by
 * Swiss rounds).
 * - 'double_swiss': by individual rank, avoiding rematches (the default, and what tournaments
 *   created before the choice existed use).
 * - 'swiss_draft': once the round is launched, the coaches choose their opponent among the
 *   opposing squad's coaches not yet chosen (from their team page); the last two are paired
 *   automatically. A triangle (odd number of squads) is still paired automatically.
 */
export type TeamPairingMode = 'double_swiss' | 'swiss_draft';

export const TEAM_PAIRING_LABELS: Record<TeamPairingMode, string> = {
  double_swiss: 'Double ronde suisse',
  swiss_draft: 'Ronde suisse avec draft',
};

/** The team pairing mode of a team tournament (absent = 'double_swiss'), null in individual format. */
export function teamPairingOf(t: { format: TournamentFormat; teamPairing?: TeamPairingMode | null }): TeamPairingMode | null {
  return t.format === 'team' ? (t.teamPairing ?? 'double_swiss') : null;
}

export interface Squad {
  id: string;
  name: string;
  createdAt: string;
}

export const MIN_SQUAD_SIZE = 2;
export const MAX_SQUAD_SIZE = 20;

export const MIN_POOL_SIZE = 3;
export const MAX_POOL_SIZE = 20;
export const MIN_QUALIFIERS_PER_POOL = 1;
export const MAX_QUALIFIERS_PER_POOL = MAX_POOL_SIZE - 1;

export interface Pool {
  id: string;
  name: string;
  createdAt: string;
}

/**
 * Squad-level round scoring, independent from the individual W/D/L points (see
 * IndividualScoringConfig in this file). A squad plays exactly one opposing squad per round (its
 * members' matches are that round's "boards", like a chess team match). The round's result is the
 * squad's board record "W-D-L" (boards won / drawn / lost, each board by plain TD comparison):
 * more boards won than lost is a win, as many is a draw, fewer is a loss.
 *
 * Simple system by default (victoire / nul / défaite). With `bonusTiers` on, the organiser lists
 * the exact board records that count as a "grande victoire" (e.g. 5-0-0, 4-1-0, 3-2-0 in squads of
 * 5) or a "petite défaite" (e.g. 2-0-3, 1-2-2); every other win/loss is a plain one. A board-diff
 * threshold can't express this: 3-2-0 and 4-0-1 are both +3.
 */
/**
 * Squad-standings tiebreaker criteria, applied in the order given by `SquadScoringConfig.tiebreakers`
 * when two squads are level on squad points. Separate from the individual TiebreakerCriterion list:
 * `member_points` (sum of the squad members' individual standings points) only makes sense for
 * squads, and `head_to_head` here compares the squads' round results against each other.
 */
export type SquadTiebreakerCriterion =
  | 'head_to_head'
  | 'opponent_score'
  | 'opponent_score_cut1'
  | 'opponent_score_cut2'
  | 'fewest_individual_losses'
  | 'member_points'
  | 'net_td'
  | 'net_cas'
  | 'net_agg'
  | 'most_td_scored'
  | 'fewest_td_conceded'
  | 'most_cas_caused'
  | 'roster_tier'
  | 'random';

export const ALL_SQUAD_TIEBREAKER_CRITERIA: SquadTiebreakerCriterion[] = [
  'head_to_head',
  'opponent_score',
  'opponent_score_cut1',
  'opponent_score_cut2',
  'fewest_individual_losses',
  'member_points',
  'net_td',
  'net_cas',
  'net_agg',
  'most_td_scored',
  'fewest_td_conceded',
  'most_cas_caused',
  'roster_tier',
  'random',
];

export interface SquadScoringConfig {
  pointsWin: number;
  pointsDraw: number;
  pointsLoss: number;
  /** Enables the "grande victoire" / "petite défaite" tiers below. */
  bonusTiers: boolean;
  pointsBigWin: number;
  pointsSmallLoss: number;
  /** Board records ("W-D-L", squad's point of view) worth `pointsBigWin`; each has W > L. */
  bigWinOutcomes: string[];
  /** Board records ("W-D-L", squad's point of view) worth `pointsSmallLoss`; each has W < L. */
  smallLossOutcomes: string[];
  /** Optional in stored data: tournaments created before it existed fall back to the default order. */
  tiebreakers?: SquadTiebreakerCriterion[];
}

export const DEFAULT_SQUAD_SCORING: SquadScoringConfig = {
  pointsWin: 3,
  pointsDraw: 1,
  pointsLoss: 0,
  bonusTiers: false,
  pointsBigWin: 4,
  pointsSmallLoss: 1,
  bigWinOutcomes: [],
  smallLossOutcomes: [],
  // The order that used to be hardcoded in computeSquadStandings, so existing tournaments keep their ranking.
  tiebreakers: ['net_td', 'net_cas', 'random'],
};

/**
 * Squad scoring of a new team tournament: NAF World Cup 2027 (Rules Pack, « Squad Scoring &
 * Tiebreakers »): 5 / 2 / 0; squad points, then opponent score cut 1, coach points (sum of the
 * members' individual points), least individual games lost, net touchdowns, net casualties,
 * random draw. DEFAULT_SQUAD_SCORING stays the fallback of configs stored without tiebreakers.
 */
export const NEW_TOURNAMENT_SQUAD_SCORING: SquadScoringConfig = {
  ...DEFAULT_SQUAD_SCORING,
  pointsWin: 5,
  pointsDraw: 2,
  pointsLoss: 0,
  tiebreakers: ['opponent_score_cut1', 'member_points', 'fewest_individual_losses', 'net_td', 'net_cas', 'random'],
};

/** "W-D-L" key of a squad's board record for one round. */
export function squadOutcomeKey(wins: number, draws: number, losses: number): string {
  return `${wins}-${draws}-${losses}`;
}

/** A squad scoring config with `tiebreakers` always filled in (defaults for configs stored before it existed). */
export function resolveSquadScoring(config: Partial<SquadScoringConfig> | null | undefined): Required<SquadScoringConfig> {
  // Fields are picked one by one so configs stored with the former board-diff system
  // (smallMarginMaxDiff, bigMarginMinDiff, pointsSmallWin) come back as the simple system, keeping
  // their win/draw/loss points and dropping the obsolete fields.
  const c = config ?? {};
  const d = DEFAULT_SQUAD_SCORING;
  return {
    pointsWin: c.pointsWin ?? d.pointsWin,
    pointsDraw: c.pointsDraw ?? d.pointsDraw,
    pointsLoss: c.pointsLoss ?? d.pointsLoss,
    bonusTiers: c.bonusTiers ?? d.bonusTiers,
    pointsBigWin: c.pointsBigWin ?? d.pointsBigWin,
    pointsSmallLoss: c.pointsSmallLoss ?? d.pointsSmallLoss,
    bigWinOutcomes: [...(c.bigWinOutcomes ?? d.bigWinOutcomes)],
    smallLossOutcomes: [...(c.smallLossOutcomes ?? d.smallLossOutcomes)],
    tiebreakers: [...(c.tiebreakers ?? d.tiebreakers!)],
  };
}

/**
 * Individual-standings tiebreaker criteria, only used when `IndividualScoringConfig.mode ===
 * 'points_tiebreaker'`. Applied in the order given by `IndividualScoringConfig.tiebreakers`,
 * each one breaking ties left by the criteria before it.
 */
/**
 * `custom:${categoryId}` refers to one of the tournament's CustomStatCategoryConfig entries
 * (net-diff based, more = ranks first — same convention as net_td/net_cas/net_agg) — not part of
 * `ALL_TIEBREAKER_CRITERIA` since the set of valid ids is per-tournament and dynamic; validated
 * separately (see mergeIndividualScoring) against the tournament's current category list.
 */
export type TiebreakerCriterion =
  | 'head_to_head'
  | 'fewest_td_conceded'
  | 'most_td_scored'
  | 'opponent_score'
  | 'opponent_score_cut1'
  | 'opponent_score_cut2'
  | 'net_td'
  | 'net_cas'
  | 'net_agg'
  | 'most_cas_caused'
  | 'roster_tier'
  | 'random'
  | `custom:${string}`;

export const ALL_TIEBREAKER_CRITERIA: TiebreakerCriterion[] = [
  'head_to_head',
  'fewest_td_conceded',
  'most_td_scored',
  'opponent_score',
  'opponent_score_cut1',
  'opponent_score_cut2',
  'net_td',
  'net_cas',
  'net_agg',
  'most_cas_caused',
  'roster_tier',
  'random',
];

export const CUSTOM_TIEBREAKER_PREFIX = 'custom:';

export function customTiebreakerCriterion(categoryId: string): TiebreakerCriterion {
  return `${CUSTOM_TIEBREAKER_PREFIX}${categoryId}`;
}

export function isCustomTiebreakerCriterion(criterion: TiebreakerCriterion): criterion is `custom:${string}` {
  return criterion.startsWith(CUSTOM_TIEBREAKER_PREFIX);
}

/** Extracts the category id from a `custom:${id}` tiebreaker criterion, or null for a built-in one. */
export function customTiebreakerCategoryId(criterion: TiebreakerCriterion): string | null {
  return isCustomTiebreakerCriterion(criterion) ? criterion.slice(CUSTOM_TIEBREAKER_PREFIX.length) : null;
}

export type IndividualScoringMode = 'points_tiebreaker' | 'raw_points';

/** 'total' = the team's own stat count for the match, 'diff' = that stat's net difference vs the opponent. */
export type RawPointsStatBasis = 'total' | 'diff';

export interface RawPointsComponent {
  basis: RawPointsStatBasis;
  multiplier: number; // points awarded per unit of the chosen stat; 0 disables this component
}

/**
 * Individual-standings scoring config, configurable per tournament. Applies to every tournament
 * regardless of `format` — 'team' format tournaments still compute individual standings alongside
 * squad standings (see SquadScoringConfig for the separate squad-level scoring).
 *
 * - 'points_tiebreaker' (classic): `pointsWin`/`pointsDraw`/`pointsLoss` decide ranking, ties are
 *   broken by `tiebreakers` in order.
 * - 'raw_points': ranking is purely the additive total of pointsWin/pointsDraw plus the TD/CAS/Agg
 *   components (e.g. 400 pts for a win + 3 pts per TD). `tiebreakers` is ignored.
 */
export interface IndividualScoringConfig {
  mode: IndividualScoringMode;
  pointsWin: number;
  pointsDraw: number;
  pointsLoss: number;
  /** Applied to the conceding team instead of pointsLoss (typically negative — a penalty). */
  pointsConcessionPenalty: number;
  tiebreakers: TiebreakerCriterion[];
  td: RawPointsComponent;
  cas: RawPointsComponent;
  agg: RawPointsComponent;
}

export const MIN_SCORING_POINTS = -1000;
export const MAX_SCORING_POINTS = 1000;
export const MIN_SCORING_MULTIPLIER = -100;
export const MAX_SCORING_MULTIPLIER = 100;

/**
 * Display/collection config for one built-in match-sheet field. `precision` is a short
 * admin-written clarification shown next to the field's label on the sheet (e.g. "uniquement les
 * blocages" for Casualties), purely informational — it never affects scoring. `enabled` controls
 * whether the field is shown on the sheet and collected at all; disabling it doesn't erase
 * already-recorded values on past matches, it just stops asking for new ones (they default to 0).
 */
export interface MatchSheetFieldConfig {
  enabled: boolean;
  precision: string;
}

/**
 * Which built-in match-sheet fields are shown/collected, and how they're annotated. TD has no
 * `enabled` toggle — it always decides the match outcome (win/draw/loss, and standings W/D/L),
 * so it can never be turned off, only annotated.
 */
export interface MatchSheetConfig {
  td: { precision: string };
  cas: MatchSheetFieldConfig;
  agg: MatchSheetFieldConfig;
}

export const DEFAULT_MATCH_SHEET_CONFIG: MatchSheetConfig = {
  td: { precision: '' },
  cas: { enabled: true, precision: '' },
  agg: { enabled: true, precision: '' },
};

export const MAX_CUSTOM_STAT_CATEGORIES = 6;
export const CUSTOM_STAT_NAME_MAX_LENGTH = 40;
export const CUSTOM_STAT_PRECISION_MAX_LENGTH = 200;

/**
 * An admin-defined counter added to the match sheet on top of the built-in TD/Cas/Agg — e.g.
 * "Interceptions" with a precision of "seulement les passes décisives". Referenced by id from
 * three places: `MatchResult.customStats` (recorded per-match values), `RawPointsComponent`-style
 * `rawPoints` here (its own contribution to individual points, same mechanism as td/cas/agg, only
 * applied in 'raw_points' scoring mode), and `custom:${id}` tiebreaker criteria — plus it always
 * gets its own standings table (see computeCustomStatLeaderboards) whenever `enabled`.
 */
export interface CustomStatCategoryConfig {
  id: string;
  name: string;
  precision: string;
  enabled: boolean;
  rawPoints: RawPointsComponent;
}

export interface Team {
  id: string;
  password: string;
  name: string;
  coachName: string;
  race: string;
  nafNumber: string | null; // coach's NAF membership number, needed for the NAF XML export
  squadId: string | null; // set when the tournament's format is 'team', otherwise always null
  poolId: string | null; // set when the tournament's mode is 'pools_knockout', otherwise always null
  createdAt: string;
  rosterImage: RosterImage | null;
  /** What was read from the coach's roster PDF (rosterImage.pdf), for the automatic roster check. */
  rosterSheet?: StoredRosterSheet | null;
  rosterStatus: RosterStatus;
  /** Validated by the automatic check (ruleset set, no error), not by the organiser. */
  rosterValidatedAutomatically?: boolean;
  /** Created by the admin as a substitute coach (see Replacement), not registered as a squad member. */
  substitute?: boolean;
}

/**
 * From round `round` on, `inTeamId` plays instead of `outTeamId` (in their squad, in team format):
 * a coach replaced for the rest of the tournament, or only some rounds — a later replacement can
 * bring the original back. Both keep their own results (NAF export, squad results) but leave the
 * individual standings, having not played every round (see replacedTeamIds). For swiss pairing
 * they share one "seat" whose results are combined (see the backend's seatHolders).
 */
export interface Replacement {
  id: string;
  round: number;
  outTeamId: string;
  inTeamId: string;
  createdAt: string;
}

/** Coaches out of the individual standings: anyone replaced, or replacing someone. */
export function replacedTeamIds(replacements: Replacement[] | null | undefined): Set<string> {
  return new Set((replacements ?? []).flatMap((r) => [r.outTeamId, r.inTeamId]));
}

/**
 * Coaches playing round `round`: the registered coaches, then every replacement up to that round
 * applied in order.
 */
export function activeCoaches(
  teams: Pick<Team, 'id' | 'substitute'>[],
  replacements: Replacement[] | null | undefined,
  round: number
): Set<string> {
  const active = new Set(teams.filter((tm) => !tm.substitute).map((tm) => tm.id));
  const ordered = (replacements ?? []).filter((r) => r.round <= round).sort((a, b) => a.round - b.round || a.createdAt.localeCompare(b.createdAt));
  for (const r of ordered) {
    if (!active.has(r.outTeamId)) continue;
    active.delete(r.outTeamId);
    active.add(r.inTeamId);
  }
  return active;
}

/** Members of `squadId` playing round `round` (see activeCoaches). */
export function activeSquadMembers(
  teams: Pick<Team, 'id' | 'squadId' | 'substitute'>[],
  replacements: Replacement[] | null | undefined,
  squadId: string,
  round: number
): Set<string> {
  const inSquad = new Set(teams.filter((tm) => tm.squadId === squadId).map((tm) => tm.id));
  return new Set([...activeCoaches(teams, replacements, round)].filter((id) => inSquad.has(id)));
}

export interface Tournament {
  id: string;
  name: string;
  description: string; // markdown source, editable by the admin
  // Coach name of the person organizing the tournament — required at creation. Doubles as an
  // accountability record (who's creating tournaments on the site) and populates the NAF export's
  // mandatory <organiser> field (previously mis-populated with the tournament name).
  organizerCoachName: string;
  requireRosterValidation: boolean; // when true, coaches submit rosters for admin approval
  /** Ruleset the automatic roster check applies (budgets, SPP, Star Players…); none: base checks only. */
  rosterRuleset?: RosterRulesetId | null;
  // When true (default), a submitted result needs the opposing coach's confirmation before it
  // counts (status goes 'awaiting_confirmation' -> 'completed'). When false, a single coach's
  // submission is immediately final (status jumps straight to 'completed', no second party) — see
  // submitResult in handlers/challenges.ts. Correcting an already-completed match still always
  // requires the admin either way.
  requireResultConfirmation: boolean;
  // Public scoreboard display toggle — off hides team names in favour of coach name (and race,
  // where a stat table already has a race column), useful when team name is just a duplicate of
  // the coach name (e.g. after a bulk CSV import). Admin-only management screens are unaffected.
  showTeamNames: boolean;
  /**
   * Listed on the public tournaments page (/tournaments). Checked by default at creation; absent
   * (= not listed) on tournaments created before the page existed.
   */
  isPublic?: boolean;
  mode: TournamentMode;
  roundCount: number | null; // null for ladder mode and pools_knockout mode, required otherwise
  rounds: RoundInfo[];
  format: TournamentFormat;
  squadSize: number | null; // required when format === 'team', otherwise null
  /** Team format only; absent = 'double_swiss' (see teamPairingOf). */
  teamPairing?: TeamPairingMode;
  squadScoring: SquadScoringConfig | null; // set when format === 'team', otherwise null
  squads: Squad[];
  // Set when mode === 'pools_knockout', otherwise null. A pool-phase round is any round number
  // <= poolRoundCount; rounds after that are the knockout phase — this is derived, not stored per
  // round (see RoundInfo).
  poolSize: number | null; // target pool size used to auto-generate pools
  poolRoundCount: number | null; // number of round-robin rounds played within each pool
  qualifiersPerPool: number | null; // top N per pool advance to the knockout bracket
  pools: Pool[];
  // Ordered qualifier list (bracket seed order) — set once, when the admin launches the knockout
  // phase; null while still in the pool phase. Its mere presence is the "phase transitioned" flag.
  knockoutSeeds: string[] | null;
  individualScoring: IndividualScoringConfig;
  matchSheetConfig: MatchSheetConfig;
  customStatCategories: CustomStatCategoryConfig[];
  /** Roster tiers for the `roster_tier` tiebreaker; absent on tournaments created before it (see resolveRosterTiers). */
  rosterTiers?: RosterTier[] | null;
  roundTimer: RoundTimerState;
  adminToken: string;
  createdAt: string;
  teams: Team[];
  challenges: Challenge[];
  /** Automatic FUMBBL result tracking (see FumbblTrackingConfig); absent on tournaments created before it. */
  fumbbl?: FumbblTrackingConfig | null;
  /** Team format substitutions (see Replacement); absent on tournaments created before it. */
  replacements?: Replacement[];
}

/**
 * Admin opt-in for automatic FUMBBL results: every FUMBBL team taking part must have `tag` in its
 * name (e.g. "[LuteceWC2027] Les Écorcheurs"); the cron Lambda then matches live games to the
 * tournament's scheduled matches by coach name.
 */
export interface FumbblTrackingConfig {
  enabled: boolean;
  tag: string;
}

export const FUMBBL_TAG_MAX_LENGTH = 40;

export function fumbblSpectateUrl(liveGameId: number): string {
  return `https://fumbbl.com/ffblive.jnlp?spectate=${liveGameId}`;
}

export function fumbblMatchUrl(matchId: number): string {
  return `https://fumbbl.com/p/match?id=${matchId}`;
}

export const TOURNAMENT_DESCRIPTION_MAX_LENGTH = 20000;
export const ORGANIZER_COACH_NAME_MAX_LENGTH = 80;

// ---- Public (sanitized) shapes returned to non-owners ----

export interface PublicTeam {
  id: string;
  name: string;
  coachName: string;
  race: string;
  nafNumber: string | null;
  squadId: string | null;
  poolId: string | null;
  createdAt: string;
  rosterImage: RosterImage | null;
  rosterStatus: RosterStatus;
  rosterValidatedAutomatically: boolean;
  /**
   * The automatic check of the roster PDF: in the admin view for every team, in a coach's view for
   * their own team only. Null when no PDF was sent or before it was read.
   */
  rosterCheck: RosterCheckView | null;
  substitute?: boolean;
}

export interface PublicChallenge {
  id: string;
  team1Id: string;
  team2Id: string;
  status: ChallengeStatus;
  round: number | null;
  createdAt: string;
  updatedAt: string;
  result: MatchResult | null;
  fumbbl?: FumbblMatchLink;
}

export interface StandingEntry {
  teamId: string;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  tdFor: number;
  tdAgainst: number;
  casFor: number;
  casAgainst: number;
  aggFor: number;
  aggAgainst: number;
  gamesPlayed: number;
  /** Sum of opponents' final tournament points (Buchholz-style strength-of-schedule tiebreaker). */
  opponentScore: number;
  /** Buchholz "cut 1" / "cut 2": opponentScore without the 1 / 2 lowest opponent scores. */
  opponentScoreCut1: number;
  opponentScoreCut2: number;
  /** Per custom-stat-category totals (see CustomStatCategoryConfig), keyed by category id. */
  customStats: Record<string, { for: number; against: number }>;
}

export interface CustomStatLeaderboardEntry {
  teamId: string;
  total: number; // sum of this team's own "for" value across all completed matches
}

/** One custom stat category's standalone leaderboard — ranked by total scored, most first. */
export interface CustomStatLeaderboard {
  categoryId: string;
  name: string;
  standings: CustomStatLeaderboardEntry[];
}

/** Squad-level equivalent of StandingEntry, only populated for 'team' format tournaments. */
export interface SquadStandingEntry {
  squadId: string;
  points: number; // computed via SquadScoringConfig, not the individual W/D/L points
  // W/D/L by TD comparison per match (independent of the 6-tier squad points above, same idea as
  // the individual W/D/L record).
  wins: number;
  draws: number;
  losses: number;
  tdFor: number;
  tdAgainst: number;
  casFor: number;
  casAgainst: number;
  aggFor: number;
  aggAgainst: number;
  gamesPlayed: number;
  /** Sum of the squad members' individual standings points (the `member_points` tiebreaker). */
  memberPoints: number;
  /** Sum of the final squad points of every squad faced, once per round met (Buchholz-style). */
  opponentScore: number;
  /** Buchholz "cut 1" / "cut 2": opponentScore without the 1 / 2 lowest rounds. */
  opponentScoreCut1: number;
  opponentScoreCut2: number;
  /** Individual matches (boards) lost by the squad's members, by plain TD comparison. */
  individualLosses: number;
}

/** Pool-scoped equivalent of StandingEntry, only populated for 'pools_knockout' mode tournaments. */
export interface PoolStandingEntry {
  poolId: string;
  standings: StandingEntry[];
}

/**
 * One elimination-bracket match, always backed by a real Challenge (used for result entry).
 * `position` is a continuous 0-based index within its round, interleaving byes and matches in
 * bracket-advancement order, so the next round's parent slot is always `floor(position / 2)`.
 */
export interface BracketMatchView {
  challengeId: string;
  position: number;
  team1Id: string;
  team2Id: string;
  winnerTeamId: string | null; // null until the match is completed
  team1Td: number | null; // TD score, null until the match is completed
  team2Td: number | null;
}

/** A team that auto-advances without playing (bracket size padded to the next power of two). */
export interface BracketByeView {
  position: number;
  teamId: string;
}

export interface BracketRoundView {
  roundNumber: number;
  matches: BracketMatchView[];
  byes: BracketByeView[]; // only ever non-empty on the first knockout round
}

export interface PublicTournament {
  id: string;
  name: string;
  description: string;
  organizerCoachName: string;
  requireRosterValidation: boolean;
  /** When set, rosters must be sent as PDF and are checked (and validated) automatically. */
  rosterRuleset: RosterRulesetId | null;
  requireResultConfirmation: boolean;
  showTeamNames: boolean;
  isPublic: boolean;
  mode: TournamentMode;
  roundCount: number | null;
  rounds: RoundInfo[]; // launched rounds only
  format: TournamentFormat;
  squadSize: number | null;
  teamPairing: TeamPairingMode | null;
  squadScoring: SquadScoringConfig | null;
  squads: Squad[];
  poolSize: number | null;
  poolRoundCount: number | null;
  qualifiersPerPool: number | null;
  pools: Pool[];
  individualScoring: IndividualScoringConfig;
  matchSheetConfig: MatchSheetConfig;
  customStatCategories: CustomStatCategoryConfig[];
  rosterTiers: RosterTier[];
  replacements: Replacement[];
  roundTimer: RoundTimerState;
  createdAt: string;
  teams: PublicTeam[];
  challenges: PublicChallenge[];
  standings: StandingEntry[];
  squadStandings: SquadStandingEntry[];
  poolStandings: PoolStandingEntry[];
  customStatLeaderboards: CustomStatLeaderboard[];
  bracket: BracketRoundView[] | null;
  knockoutChampionTeamId: string | null;
}

export interface AdminTeamView extends PublicTeam {
  password: string;
}

export interface AdminTournamentView {
  id: string;
  name: string;
  description: string;
  organizerCoachName: string;
  requireRosterValidation: boolean;
  rosterRuleset: RosterRulesetId | null;
  requireResultConfirmation: boolean;
  showTeamNames: boolean;
  isPublic: boolean;
  mode: TournamentMode;
  roundCount: number | null;
  rounds: RoundInfo[]; // all rounds, including drafts
  format: TournamentFormat;
  squadSize: number | null;
  teamPairing: TeamPairingMode | null;
  squadScoring: SquadScoringConfig | null;
  squads: Squad[];
  poolSize: number | null;
  poolRoundCount: number | null;
  qualifiersPerPool: number | null;
  pools: Pool[];
  individualScoring: IndividualScoringConfig;
  matchSheetConfig: MatchSheetConfig;
  customStatCategories: CustomStatCategoryConfig[];
  rosterTiers: RosterTier[];
  replacements: Replacement[];
  roundTimer: RoundTimerState;
  createdAt: string;
  teams: AdminTeamView[];
  challenges: PublicChallenge[];
  standings: StandingEntry[];
  squadStandings: SquadStandingEntry[];
  poolStandings: PoolStandingEntry[];
  customStatLeaderboards: CustomStatLeaderboard[];
  bracket: BracketRoundView[] | null;
  knockoutChampionTeamId: string | null;
  fumbbl: FumbblTrackingConfig | null;
}

/**
 * One manual backup snapshot (see storage.backupTournament) — `index` is the `N` in
 * `tournaments/<id>-bkp-<N>.json`, `createdAt` the S3 object's last-modified time.
 */
export interface TournamentBackupSummary {
  index: number;
  createdAt: string;
}

export interface ListBackupsResponse {
  backups: TournamentBackupSummary[]; // most recent first
}

export type CreateBackupResponse = TournamentBackupSummary;

export interface UpdateTournamentDescriptionRequest {
  description: string;
}

export interface UpdateTournamentOrganizerRequest {
  organizerCoachName: string;
}

/** Each field is optional: only the ones sent are changed. */
export interface UpdateDisplaySettingsRequest {
  showTeamNames?: boolean;
  isPublic?: boolean;
}

export interface UpdateResultValidationSettingsRequest {
  requireResultConfirmation: boolean;
}

export interface UpdateRoundTimerRequest {
  durationSeconds?: number; // updates the configured duration; doesn't affect an already-running timer's start time
  start?: boolean; // (re)starts the timer now, using durationSeconds if also provided, else the current one
  reset?: boolean; // stops/clears the timer (startedAt -> null); mutually exclusive with `start`
}

export interface CreateTournamentRequest {
  name: string;
  organizerCoachName: string; // required — the organizing coach's name (also used in the NAF export)
  id?: string; // admin-chosen tournament id (becomes the public URL); random UUID if omitted
  requireRosterValidation?: boolean;
  /** Ruleset of the automatic roster check; implies requireRosterValidation. */
  rosterRuleset?: RosterRulesetId | null;
  requireResultConfirmation?: boolean; // defaults to true (double validation) when omitted
  isPublic?: boolean; // listed on the public tournaments page; defaults to true when omitted
  mode?: TournamentMode;
  roundCount?: number; // required when mode !== 'ladder' and mode !== 'pools_knockout'
  format?: TournamentFormat;
  squadSize?: number; // required when format === 'team'
  teamPairing?: TeamPairingMode; // team format only; defaults to 'double_swiss'
  squadScoring?: Partial<SquadScoringConfig>; // overrides on top of DEFAULT_SQUAD_SCORING
  poolSize?: number; // required when mode === 'pools_knockout'
  poolRoundCount?: number; // required when mode === 'pools_knockout'
  qualifiersPerPool?: number; // required when mode === 'pools_knockout'
  individualScoring?: Partial<IndividualScoringConfig>; // overrides on top of DEFAULT_INDIVIDUAL_SCORING
}

export type UpdateIndividualScoringRequest = Partial<IndividualScoringConfig>;

/**
 * Replaces `outTeamId` from the next round on (the draft round if there is one, else the next one
 * to generate): by a new substitute coach, or by `inTeamId`, a coach of the same squad not playing
 * that round (e.g. the original coming back).
 */
export interface CreateReplacementRequest {
  outTeamId: string;
  inTeamId?: string;
  substitute?: { coachName: string; race: string; nafNumber?: string | null };
}

export interface UpdateRosterTiersRequest {
  tiers: RosterTier[];
}

export interface UpdateMatchSheetConfigRequest {
  td?: Partial<MatchSheetConfig['td']>;
  cas?: Partial<MatchSheetFieldConfig>;
  agg?: Partial<MatchSheetFieldConfig>;
}

/** `id` omitted = create a new category; `id` present = edit that existing one. */
export interface CustomStatCategoryInput {
  id?: string;
  name: string;
  precision: string;
  enabled: boolean;
  rawPoints: RawPointsComponent;
}

/**
 * Whole-list replace rather than per-category CRUD endpoints — there are at most
 * MAX_CUSTOM_STAT_CATEGORIES of them, so the admin UI always submits the full edited list
 * (additions, edits, removals and reordering all in one call) rather than juggling separate
 * create/update/delete/reorder requests for a handful of rows.
 */
export interface UpdateCustomStatCategoriesRequest {
  categories: CustomStatCategoryInput[];
}

/**
 * Deliberately narrow charset (lowercase letters, digits, single hyphens between segments) so the
 * id never needs URL-encoding and reads cleanly in a shared link — no uppercase-vs-lowercase
 * ambiguity, no spaces, no unicode.
 */
export const TOURNAMENT_ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const TOURNAMENT_ID_MIN_LENGTH = 3;
export const TOURNAMENT_ID_MAX_LENGTH = 50;

export interface UpdateRosterStatusRequest {
  status: RosterStatus;
}

export interface SwapRoundMatchesRequest {
  teamId1: string;
  teamId2: string;
}

/** Team format: pits two squads against each other, their members paired at random (round 1) or by rank. */
export interface PairRoundSquadsRequest {
  squadId1: string;
  squadId2: string;
}

export interface RerandomizeRoundRequest {
  keepLocks: boolean; // false = also forget every pairing the admin forced
}

export interface CreateTournamentResponse {
  tournamentId: string;
  adminToken: string;
}

export interface CreateTeamRequest {
  // Required for 'individual' tournaments; ignored/auto-generated for 'team' format, where the
  // squad name is the meaningful identity and the coach never enters their own team name.
  name?: string;
  coachName: string;
  race: string;
  password: string;
  nafNumber?: string | null; // optional; coaches can also set/change it later from their team page
  // Exactly one of these two is required when the tournament's format is 'team'; ignored otherwise.
  squadId?: string; // join an existing squad
  newSquadName?: string; // create a new squad and join it
}

export interface CreateSquadRequest {
  name: string;
}

export interface UpdateSquadRequest {
  name: string;
}

export interface AssignTeamSquadRequest {
  squadId: string | null;
}

export type UpdateSquadScoringRequest = Partial<SquadScoringConfig>;

export interface AssignTeamPoolRequest {
  poolId: string | null;
}

export interface UpdatePoolRequest {
  name: string;
}

export const TEAM_PASSWORD_MIN_LENGTH = 4;
export const TEAM_PASSWORD_MAX_LENGTH = 32;

/** NAF membership numbers are plain positive integers, printed on naf.net coach profiles. */
export const NAF_NUMBER_PATTERN = /^[1-9][0-9]{0,6}$/;

export interface CreateTeamResponse {
  teamId: string;
}

/**
 * One parsed CSV row for the admin bulk-import feature (fixed column order, no header row):
 * coach name, race, NAF number for an 'individual' tournament; squad name, coach name, race, NAF
 * number for a 'team' tournament (the squad column only exists there — see team-import.component).
 * `race` is free text as pasted; the server re-resolves it against `RACES` via `matchRace` (see
 * textMatch.ts) rather than trusting it verbatim, even though the admin UI already resolves/lets
 * the admin fix it client-side before submitting. `squadName` is matched case-insensitively against
 * existing squads (joining one if it matches) or creates a new squad otherwise; ignored entirely
 * for 'individual' tournaments.
 */
export interface ImportTeamRow {
  squadName?: string;
  coachName: string;
  race: string;
  nafNumber?: string;
}

export interface ImportTeamsRequest {
  rows: ImportTeamRow[];
}

export interface ImportTeamsResponse {
  teamIds: string[];
}

export const MAX_TEAM_IMPORT_ROWS = 200;

export interface ResolveTeamResponse {
  teamId: string;
  name: string;
  coachName: string;
  race: string;
}

export interface RosterImageUploadUrlRequest {
  contentType: string;
}

export interface RosterImageUploadUrlResponse {
  url: string;
  fields: Record<string, string>;
}

export interface ConfirmRosterImageUploadRequest {
  /** True when a PDF was uploaded along with the image (see RosterImage.pdf). */
  pdf?: boolean;
  /** The PDF came from this bbtc.pl team link (POST …/roster-image/bbtc). */
  bbtcUrl?: string;
}

/** POST …/roster-image/bbtc: fetch the coach's roster PDF from a bbtc.pl team link. */
export interface ImportBbtcRosterRequest {
  url: string;
}

/**
 * The PDF is stored as the team's roster PDF; it comes back so the browser can render its first
 * page (the image), then confirm the upload with `{ pdf: true, bbtcUrl }`.
 */
export interface ImportBbtcRosterResponse {
  pdfBase64: string;
  bbtcUrl: string;
}

export const ROSTER_IMAGE_ALLOWED_CONTENT_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const ROSTER_IMAGE_MAX_SIZE_BYTES = 5 * 1024 * 1024;
export const ROSTER_PDF_CONTENT_TYPE = 'application/pdf';
export const ROSTER_PDF_MAX_SIZE_BYTES = 5 * 1024 * 1024;

export interface CreateChallengeRequest {
  opponentTeamId: string;
}

export type ChallengeAction = 'accept' | 'decline' | 'cancel';

export interface ChallengeActionRequest {
  action: ChallengeAction;
}

export interface SubmitResultRequest {
  playedAt: string;
  team1Td: number;
  team2Td: number;
  team1Cas: number;
  team2Cas: number;
  team1Agg: number;
  team2Agg: number;
  // Keyed by CustomStatCategoryConfig id; missing/omitted categories default to 0-0. Optional
  // since older clients (and the concession path) never send it.
  customStats?: Record<string, CustomStatValue>;
  concededByTeamId: string | null;
}

/**
 * One roster tier for the `roster_tier` tiebreaker. Tiers are ordered: index 0 is "Tier 0" (the
 * strongest rosters), and a higher index means a harder roster to win with — so on a tie, the coach
 * playing the higher tier ranks first (in squads: the squad whose members' tiers add up higher).
 * A race listed in no tier counts as tier 0.
 */
export interface RosterTier {
  races: string[];
}

export const MAX_ROSTER_TIERS = 10;

export const DEFAULT_ROSTER_TIERS: RosterTier[] = [
  { races: ['Amazon', 'Old World Alliance', 'Dark Elf', 'Orc'] },
  { races: ['Wood Elf', 'High Elf', 'Lizardmen', 'Tomb Kings', 'Vampire'] },
  {
    races: [
      'Underworld Denizens',
      'Necromantic Horror',
      'Human',
      'Shambling Undead',
      'Norse',
      'Nurgle',
      'Skaven',
      'Slann',
      'Snotlings',
      'Elven Union',
    ],
  },
  { races: ['Bretonnia', 'Chaos Chosen', 'Khorne', 'Chaos Dwarf', 'Imperial Nobility', 'Chaos Renegade'] },
  { races: ['Goblins', 'Gnomes', 'Halflings', 'Ogres', 'Black Orc', 'Dwarf', 'Skinks'] },
];

/** The tournament's roster tiers, or the defaults for tournaments that never configured them. */
export function resolveRosterTiers(tiers: RosterTier[] | null | undefined): RosterTier[] {
  return (tiers ?? DEFAULT_ROSTER_TIERS).map((tier) => ({ races: [...tier.races] }));
}

/** Tier number (index) of `race` in `tiers`; 0 when the race is in no tier. */
export function rosterTierOf(race: string, tiers: RosterTier[]): number {
  const index = tiers.findIndex((tier) => tier.races.includes(race));
  return index < 0 ? 0 : index;
}

export const RACES = [
  'Amazon',
  'Black Orc',
  'Bretonnia',
  'Chaos Chosen',
  'Chaos Dwarf',
  'Chaos Renegade',
  'Dark Elf',
  'Dwarf',
  'Elven Union',
  'Gnomes',
  'Goblins',
  'Halflings',
  'High Elf',
  'Human',
  'Imperial Nobility',
  'Khorne',
  'Lizardmen',
  'Necromantic Horror',
  'Night Goblins',
  'Norse',
  'Nurgle',
  'Ogres',
  'Old World Alliance',
  'Orc',
  'Shambling Undead',
  'Skaven',
  'Skinks',
  'Slann',
  'Snotlings',
  'Tomb Kings',
  'Underworld Denizens',
  'Vampire',
  'Wood Elf',
] as const;

/**
 * This app's `RACES` don't line up 1:1 with the NAF's own team-name labels (see
 * inspiration/naf-xml-export-spec.md). `null` means there's no confirmed NAF equivalent, so
 * teams of that race are silently left out of the NAF export, same as picking "None" in Tourma.
 *
 * Verified against Tourma's own roster-translation table (`RosterType.java` /
 * `rosters.properties`), not just its stale XSD: `Snotlings` and `Old World Alliance` ARE
 * recognized NAF team names there (Tourma's own properties file misspells the latter as "Old
 * Wolrd Alliance" when exporting — a Tourma typo, not reproduced here). `Gnomes` and `Imperial
 * Nobility` have no trace anywhere in Tourma — confirmed a known Tourma gap (it predates these
 * BB2020 rosters), not evidence NAF lacks them. Mapped to their GW/BB2020 names as-is, since
 * recently-added rosters don't carry the legacy NAF/GW naming mismatches older teams have
 * (e.g. `Chaos`/`Chaos Chosen`, `Bretonnians`/`Bretonnia`).
 */
export const RACE_TO_NAF_TEAM: Record<(typeof RACES)[number], string | null> = {
  Amazon: 'Amazon',
  'Black Orc': 'Black Orc',
  Bretonnia: 'Bretonnian',
  'Chaos Chosen': 'Chaos Chosen',
  'Chaos Dwarf': 'Chaos Dwarf',
  'Chaos Renegade': 'Chaos Renegade',
  'Dark Elf': 'Dark Elf',
  Dwarf: 'Dwarf',
  'Elven Union': 'Elf Union',
  Gnomes: 'Gnome',
  Goblins: 'Goblin',
  Halflings: 'Halfling',
  'High Elf': 'High Elf',
  Human: 'Human',
  'Imperial Nobility': 'Imperial Nobility',
  Khorne: 'Khorne',
  Lizardmen: 'Lizardmen',
  'Necromantic Horror': 'Necromantic Horror',
  'Night Goblins': 'Night Goblins',
  Norse: 'Norse',
  Nurgle: "Nurgle",
  Ogres: 'Ogre',
  'Old World Alliance': 'Old World Alliance',
  Orc: 'Orc',
  'Shambling Undead': 'Shambling Undead',
  Skaven: 'Skaven',
  // Not a NAF roster: the Lizardmen roster without any Saurus, a tournament variant kept apart only
  // so it can sit in its own roster tier. The NAF records it as Lizardmen.
  Skinks: 'Lizardmen',
  Slann: 'Slann',
  Snotlings: 'Snotling',
  'Tomb Kings': 'Tomb Kings',
  'Underworld Denizens': 'Underworld Denizens',
  Vampire: 'Vampire',
  'Wood Elf': 'Wood Elf',
};
