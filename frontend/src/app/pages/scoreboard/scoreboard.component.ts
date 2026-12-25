import { CommonModule } from '@angular/common';
import { Component, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  RACES,
  type CustomStatLeaderboard,
  type Pool,
  type PublicTeam,
  type ChallengeStatus,
  type PublicTournament,
  type Squad,
  type SquadStandingEntry,
  type StandingEntry,
  roundSquadOpponents,
  draftPendingCoaches,
  triangleThirdSquad,
  formatTiebreakerValues,
  individualTiebreakerColumns,
  individualTiebreakerValue,
  squadTiebreakerColumns,
  squadTiebreakerValue,
  type SquadTiebreakerCriterion,
  type TiebreakerColumn,
  type TiebreakerCriterion,
} from '@bb-tournament/shared';
import { CurrentTournamentService } from '../../core/current-tournament.service';
import { ApiService } from '../../core/api.service';
import { type BackupIdInfo, parseBackupId } from '../../core/backup';
import { extractErrorBody, extractErrorMessage } from '../../core/http-error';
import { copyToClipboard, participantUrl, rosterImageUrl, rosterPdfUrl } from '../../core/links';
import { forgetTeam, rememberTeam, rememberedTeam, type TeamSession } from '../../core/team-session';
import { exportPdf, pdfFileName, type PdfRow, type PdfTable } from '../../core/pdf-export';
import { renderMarkdown } from '../../core/markdown';
import { rosterStatusLabel } from '../../core/roster-status';
import { BracketGraphComponent } from '../../shared/bracket-graph/bracket-graph.component';
import { FumbblLinkComponent } from '../../shared/fumbbl-link/fumbbl-link.component';

const POLL_INTERVAL_MS = 60000;

interface DerivedLookups {
  tournament: PublicTournament | null;
  teamsById: Map<string, PublicTeam>;
  squadsById: Map<string, Squad>;
  poolsById: Map<string, Pool>;
  squadMemberCounts: Map<string, number>;
  poolMemberCounts: Map<string, number>;
  /** Teams sorted by coach name (accent- and case-insensitive), for the "J'ai déjà une équipe" picker. */
  teamsByCoachName: PublicTeam[];
}

export interface RoundMatchRow {
  challenge: PublicTournament['challenges'][number];
  groupStart: boolean;
  groupIndex: number;
  /**
   * First row of each group: "Table N : Squad A vs Squad B" (team format) or the pool name (pool
   * rounds). Rendered as a red divider.
   */
  groupLabel?: string;
  /** The match's table number, 1-based across the round (team format: its confrontation's number). */
  tableNumber?: number;
  leftTeamId: string;
  rightTeamId: string;
  leftTd: number | null;
  rightTd: number | null;
}

const PDF_STATUS_LABELS: Record<ChallengeStatus, string> = {
  pending: 'En attente',
  accepted: 'À jouer',
  declined: 'Refusé',
  cancelled: 'Annulé',
  awaiting_confirmation: 'À confirmer',
  completed: 'Terminé',
};

@Component({
  selector: 'app-scoreboard',
  standalone: true,
  imports: [CommonModule, FormsModule, BracketGraphComponent, FumbblLinkComponent],
  templateUrl: './scoreboard.component.html',
  styleUrl: './scoreboard.component.scss',
})
export class ScoreboardComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(ApiService);
  private readonly currentTournament = inject(CurrentTournamentService);
  private pollHandle: ReturnType<typeof setInterval> | null = null;

  readonly races = RACES;
  readonly rosterStatusLabel = rosterStatusLabel;

  tournamentId = '';
  backupInfo: BackupIdInfo | null = null;
  tournament: PublicTournament | null = null;
  loading = true;
  error: string | null = null;

  activeTab = 'scores';
  descriptionHtml = '';

  showJoinForm = false;
  joinBusy = false;
  joinError: string | null = null;
  joinName = '';
  joinCoachName = '';
  joinRace = '';
  joinPassword = '';
  joinNafNumber = '';
  /** Set when the NAF has another coach name on file for the entered NAF number (see submitJoin). */
  joinNafMismatch: { nafNumber: string; nafName: string } | null = null;
  joinNafNumberUnknown = false;
  joinSquadChoice: 'existing' | 'new' = 'existing';
  joinSquadId = '';
  joinNewSquadName = '';

  createdTeam: { teamId: string; password: string } | null = null;
  copied = false;
  /** Team remembered by the "bbt_team" cookie (set on the coach's team page), if any. */
  remembered: TeamSession | null = null;

  showFindForm = false;
  findCoachName = '';
  findPassword = '';
  findBusy = false;
  findError: string | null = null;

  selectedTeam: PublicTeam | null = null;

  private derivedCache: DerivedLookups = {
    tournament: null,
    teamsById: new Map(),
    squadsById: new Map(),
    poolsById: new Map(),
    squadMemberCounts: new Map(),
    poolMemberCounts: new Map(),
    teamsByCoachName: [],
  };

  /**
   * O(1) lookups rebuilt once per tournament reference change, instead of `.find()`/`.filter()`
   * scans of the teams/squads arrays on every template evaluation — matters once a tournament has
   * 50 teams and this page polls every 15s (each poll, and every other change-detection pass,
   * would otherwise re-scan the full arrays for every row of every table on the page).
   */
  private get derived(): DerivedLookups {
    if (this.derivedCache.tournament === this.tournament) return this.derivedCache;
    const teamsById = new Map((this.tournament?.teams ?? []).map((t) => [t.id, t]));
    const squadsById = new Map((this.tournament?.squads ?? []).map((s) => [s.id, s]));
    const poolsById = new Map((this.tournament?.pools ?? []).map((p) => [p.id, p]));
    const squadMemberCounts = new Map<string, number>();
    const poolMemberCounts = new Map<string, number>();
    for (const team of this.tournament?.teams ?? []) {
      if (team.squadId) squadMemberCounts.set(team.squadId, (squadMemberCounts.get(team.squadId) ?? 0) + 1);
      if (team.poolId) poolMemberCounts.set(team.poolId, (poolMemberCounts.get(team.poolId) ?? 0) + 1);
    }
    this.derivedCache = {
      tournament: this.tournament,
      teamsById,
      squadsById,
      poolsById,
      squadMemberCounts,
      poolMemberCounts,
      teamsByCoachName: [...(this.tournament?.teams ?? [])].sort((a, b) =>
        a.coachName.localeCompare(b.coachName, 'fr', { sensitivity: 'base' })
      ),
    };
    return this.derivedCache;
  }

  trackById(_index: number, item: { id: string }): string {
    return item.id;
  }

  trackByTeamId(_index: number, entry: { teamId: string }): string {
    return entry.teamId;
  }

  trackBySquadId(_index: number, entry: { squadId: string }): string {
    return entry.squadId;
  }

  trackByRoundMatchRow(_index: number, row: { challenge: { id: string } }): string {
    return row.challenge.id;
  }

  async ngOnInit(): Promise<void> {
    this.tournamentId = this.route.snapshot.paramMap.get('tournamentId')!;
    this.backupInfo = parseBackupId(this.tournamentId);
    this.remembered = rememberedTeam();
    await this.load();
    this.pollHandle = setInterval(() => this.load(true), POLL_INTERVAL_MS);
  }

  ngOnDestroy(): void {
    if (this.pollHandle) clearInterval(this.pollHandle);
  }

  async load(silent = false): Promise<void> {
    if (!silent) this.loading = true;
    try {
      this.tournament = await this.api.getTournament(this.tournamentId);
      this.currentTournament.set(this.tournamentId, this.tournament.name);
      this.descriptionHtml = renderMarkdown(this.tournament.description);
      // Once the knockout bracket exists it's what visitors come for — open on it by default.
      if (!silent && this.tournament.mode === 'pools_knockout' && this.tournament.bracket !== null) {
        this.activeTab = 'bracket';
      }
      this.error = null;
    } catch (err) {
      this.error = extractErrorMessage(err);
    } finally {
      this.loading = false;
    }
  }

  teamName(teamId: string): string {
    return this.derived.teamsById.get(teamId)?.name ?? '—';
  }

  teamCoach(teamId: string): string {
    return this.derived.teamsById.get(teamId)?.coachName ?? '—';
  }

  teamRace(teamId: string): string {
    return this.derived.teamsById.get(teamId)?.race ?? '—';
  }

  teamSquadId(teamId: string): string | null {
    return this.derived.teamsById.get(teamId)?.squadId ?? null;
  }

  teamPoolId(teamId: string): string | null {
    return this.derived.teamsById.get(teamId)?.poolId ?? null;
  }

  get isPoolsKnockout(): boolean {
    return this.tournament?.mode === 'pools_knockout';
  }

  poolName(poolId: string | null): string {
    if (!poolId) return '—';
    return this.derived.poolsById.get(poolId)?.name ?? '—';
  }

  poolMemberCount(poolId: string): number {
    return this.derived.poolMemberCounts.get(poolId) ?? 0;
  }

  get teamsByCoachName(): PublicTeam[] {
    return this.derived.teamsByCoachName;
  }

  poolStandings(poolId: string): StandingEntry[] {
    return this.tournament?.poolStandings.find((p) => p.poolId === poolId)?.standings ?? [];
  }

  /**
   * The first tiebreakers' values ("10|3400|3") shown in the standings, once a match has been played
   * (before that every value is 0 and the column would only be noise).
   */
  get tiebreakerColumns(): TiebreakerColumn<TiebreakerCriterion>[] {
    const t = this.tournament;
    if (!t) return [];
    const played = t.standings.some((s) => s.gamesPlayed > 0) || t.poolStandings.some((p) => p.standings.some((s) => s.gamesPlayed > 0));
    if (!played) return [];
    return individualTiebreakerColumns(t.individualScoring, t.customStatCategories);
  }

  get squadTiebreakerColumns(): TiebreakerColumn<SquadTiebreakerCriterion>[] {
    const t = this.tournament;
    if (!t?.squadScoring || !t.squadStandings.some((s) => s.gamesPlayed > 0)) return [];
    return squadTiebreakerColumns(t.squadScoring);
  }

  /** PDF header: no "?" to click on paper, so the criteria are spelled out. */
  tiebreakerHeader(columns: TiebreakerColumn<string>[]): string {
    return `Départage (${columns.map((c) => c.short).join(' | ')})`;
  }

  /** Which table's tiebreaker explanation is open ('squad', 'individual' or 'pool-<id>'). */
  tbInfoOpen: string | null = null;

  toggleTbInfo(key: string): void {
    this.tbInfoOpen = this.tbInfoOpen === key ? null : key;
  }

  @HostListener('document:click')
  @HostListener('document:keydown.escape')
  closeTbInfo(): void {
    this.tbInfoOpen = null;
  }

  tiebreakerValues(s: StandingEntry, columns = this.tiebreakerColumns): string {
    return formatTiebreakerValues(
      columns.map((c) => individualTiebreakerValue(c.criterion, s, this.teamRace(s.teamId), this.tournament?.rosterTiers))
    );
  }

  squadTiebreakerValues(s: SquadStandingEntry, columns = this.squadTiebreakerColumns): string {
    const races = (this.tournament?.teams ?? []).filter((team) => team.squadId === s.squadId).map((team) => team.race);
    return formatTiebreakerValues(columns.map((c) => squadTiebreakerValue(c.criterion, s, races, this.tournament?.rosterTiers)));
  }

  /** Never in a squad tournament: coaches don't name their own team there, the squad is the identity. */
  get showTeamNames(): boolean {
    if (this.tournament?.format === 'team') return false;
    return this.tournament?.showTeamNames ?? true;
  }

  /** Casualties/Aggressions rankings only make sense to show if the admin actually collects them. */
  get casCollected(): boolean {
    return this.tournament?.matchSheetConfig.cas.enabled ?? true;
  }

  get aggCollected(): boolean {
    return this.tournament?.matchSheetConfig.agg.enabled ?? true;
  }

  /**
   * In a team-format tournament, a coach's own team name adds a third identity on top of
   * coach+squad and isn't the meaningful unit there — the round tables show "coach (race)" over
   * the squad name instead, rather than the individual team name.
   */
  matchPrimaryLabel(teamId: string): string {
    if (!this.isTeamFormat) return this.teamCoach(teamId);
    return `${this.teamCoach(teamId)} (${this.teamRace(teamId)})`;
  }

  /**
   * Squad name for team-format matches (structurally meaningful — that's the squad-vs-squad
   * pairing). Individual-format round tables show the race instead of the team name — more useful
   * context for a matchup than the team's name, and consistent regardless of the showTeamNames
   * display toggle (which only governs identity display elsewhere, e.g. standings).
   */
  matchSecondaryLabel(teamId: string): string {
    if (this.isTeamFormat) return this.squadName(this.teamSquadId(teamId));
    return this.teamRace(teamId);
  }

  pdfBusy = false;

  async exportRoundPdf(roundNumber: number): Promise<void> {
    const rows: PdfRow[] = [];
    for (const row of this.roundMatchGroups(roundNumber)) {
      if (row.groupLabel) rows.push({ group: row.groupLabel });
      const cells = [
        `${this.matchPrimaryLabel(row.leftTeamId)}\n${this.matchSecondaryLabel(row.leftTeamId)}`,
        row.leftTd !== null ? `${row.leftTd} - ${row.rightTd}` : '—',
        `${this.matchPrimaryLabel(row.rightTeamId)}\n${this.matchSecondaryLabel(row.rightTeamId)}`,
        PDF_STATUS_LABELS[row.challenge.status],
      ];
      rows.push(this.isTeamFormat ? cells : [row.tableNumber ?? '', ...cells]);
    }
    const head = ['Coach 1', 'Score', 'Coach 2', 'Statut'];
    await this.runPdfExport(`Ronde ${roundNumber}`, [{ head: this.isTeamFormat ? head : ['Table', ...head], rows }]);
  }

  /** Every standings table of the scores tab, in the same order: squads, then pools or the individual ranking. */
  async exportStandingsPdf(): Promise<void> {
    const t = this.tournament;
    if (!t) return;
    const tables: PdfTable[] = [];
    const tb = this.tiebreakerColumns;
    const squadTb = this.squadTiebreakerColumns;
    if (this.isTeamFormat) {
      tables.push({
        heading: 'Classement par escouade',
        head: ['#', 'Escouade', 'V-N-D', 'Points', ...(squadTb.length ? [this.tiebreakerHeader(squadTb)] : []), 'TD +/-', 'Sorties +/-'],
        rows: t.squadStandings.map((s, i) => [
          i + 1,
          this.squadName(s.squadId),
          `${s.wins}/${s.draws}/${s.losses}`,
          s.points,
          ...(squadTb.length ? [this.squadTiebreakerValues(s, squadTb)] : []),
          `${s.tdFor} / ${s.tdAgainst}`,
          `${s.casFor} / ${s.casAgainst}`,
        ]),
      });
    }
    const individualTable = (heading: string, standings: StandingEntry[]): PdfTable => ({
      heading,
      head: [
        '#',
        'Coach',
        ...(this.showTeamNames ? ['Équipe'] : []),
        ...(this.isTeamFormat ? ['Escouade'] : []),
        'Race',
        'V-N-D',
        'Points',
        ...(tb.length ? [this.tiebreakerHeader(tb)] : []),
        'TD +/-',
        'Sorties +/-',
      ],
      rows: standings.map((s, i) => [
        i + 1,
        this.teamCoach(s.teamId),
        ...(this.showTeamNames ? [this.teamName(s.teamId)] : []),
        ...(this.isTeamFormat ? [this.squadName(this.teamSquadId(s.teamId))] : []),
        this.teamRace(s.teamId),
        `${s.wins}/${s.draws}/${s.losses}`,
        s.points,
        ...(tb.length ? [this.tiebreakerValues(s, tb)] : []),
        `${s.tdFor} / ${s.tdAgainst}`,
        `${s.casFor} / ${s.casAgainst}`,
      ]),
    });
    if (this.isPoolsKnockout) {
      for (const pool of t.pools) tables.push(individualTable(pool.name, this.poolStandings(pool.id)));
    } else {
      tables.push(individualTable(this.isTeamFormat ? 'Classement individuel' : 'Classement', t.standings));
    }
    await this.runPdfExport('Classements', tables);
  }

  private async runPdfExport(title: string, tables: PdfTable[]): Promise<void> {
    const name = this.tournament?.name ?? 'Tournoi';
    this.pdfBusy = true;
    try {
      await exportPdf({ tournamentName: name, title, tables, fileName: pdfFileName(name, title) });
    } finally {
      this.pdfBusy = false;
    }
  }

  get launchedRounds() {
    return this.tournament?.rounds.filter((r) => r.status === 'launched') ?? [];
  }

  /**
   * Races stay hidden from the public until round 1 launches (see rosterDetailsHiddenFromOthers in
   * the backend), so the roster breakdown only shows once a round is launched — or in ladder mode,
   * where races are visible from the start.
   */
  get showRaceStats(): boolean {
    return !!this.tournament && (this.tournament.mode === 'ladder' || this.launchedRounds.length > 0);
  }

  private raceStatsCache: { tournament: PublicTournament | null; rows: { race: string; count: number; widthPct: number }[] } = {
    tournament: null,
    rows: [],
  };

  /**
   * Teams per roster, most played first (ties alphabetical), bar widths relative to the most
   * played. Every roster is listed, unplayed ones at 0 at the bottom.
   */
  get raceStats(): { race: string; count: number; widthPct: number }[] {
    if (this.raceStatsCache.tournament === this.tournament) return this.raceStatsCache.rows;
    const counts = new Map<string, number>(RACES.map((race) => [race, 0]));
    for (const team of this.tournament?.teams ?? []) {
      if (!team.race || team.race === '—') continue;
      counts.set(team.race, (counts.get(team.race) ?? 0) + 1);
    }
    const max = Math.max(1, ...counts.values());
    const rows = Array.from(counts, ([race, count]) => ({ race, count, widthPct: (count / max) * 100 })).sort(
      (a, b) => b.count - a.count || a.race.localeCompare(b.race)
    );
    this.raceStatsCache = { tournament: this.tournament, rows };
    return rows;
  }

  get registrationClosed(): boolean {
    return !!this.tournament && this.tournament.mode !== 'ladder' && this.tournament.rounds.length > 0;
  }

  get roundInPreparation(): boolean {
    return !!this.tournament?.rounds.some((r) => r.status === 'draft');
  }

  freeChallenges(): PublicTournament['challenges'] {
    return this.tournament?.challenges.filter((c) => c.round === null) ?? [];
  }

  /** "TeamName (Coach) vs TeamName (Coach)", or "Coach (Race) vs Coach (Race)" when team names are hidden. */
  freeChallengeLabel(c: PublicTournament['challenges'][number]): string {
    const side = (teamId: string) =>
      this.showTeamNames ? `${this.teamName(teamId)} (${this.teamCoach(teamId)})` : `${this.teamCoach(teamId)} (${this.teamRace(teamId)})`;
    return `${side(c.team1Id)} vs ${side(c.team2Id)}`;
  }

  roundMatches(roundNumber: number): PublicTournament['challenges'] {
    return this.tournament?.challenges.filter((c) => c.round === roundNumber) ?? [];
  }

  private squadPairKey(c: PublicTournament['challenges'][number]): string {
    return [this.teamSquadId(c.team1Id) ?? '', this.teamSquadId(c.team2Id) ?? ''].sort().join('|');
  }

  /**
   * Clusters a round's matches by squad pairing so every member of a given squad-pair confrontation
   * renders stacked together, even if the underlying array isn't already in that order (e.g. after
   * an admin match swap) — this actively regroups rather than just detecting already-adjacent runs,
   * so it can't be defeated by array order. Groups keep the order the round was generated in (squad
   * standings at generation time) and the left side is the squad of the group's first match's team1,
   * so a table number and its sides never move while results come in — ordering by the live squad
   * standings would renumber the tables after every result.
   */
  /** Pool-phase rounds only (round number <= poolRoundCount) — groups matches by pool, in pool order. */
  private poolRoundMatchGroups(matches: PublicTournament['challenges']): RoundMatchRow[] {
    const groupsByPool = new Map<string, PublicTournament['challenges']>();
    for (const challenge of matches) {
      const poolId = this.teamPoolId(challenge.team1Id) ?? '';
      if (!groupsByPool.has(poolId)) groupsByPool.set(poolId, []);
      groupsByPool.get(poolId)!.push(challenge);
    }
    const poolOrder = (this.tournament?.pools ?? []).map((p) => p.id);
    const orderedPoolIds = Array.from(groupsByPool.keys()).sort((a, b) => poolOrder.indexOf(a) - poolOrder.indexOf(b));

    const rows: RoundMatchRow[] = [];
    orderedPoolIds.forEach((poolId, groupIndex) => {
      groupsByPool.get(poolId)!.forEach((challenge, i) => {
        rows.push({
          challenge,
          groupStart: i === 0 && groupIndex > 0,
          groupIndex,
          groupLabel: i === 0 ? this.poolName(poolId) : undefined,
          tableNumber: rows.length + 1,
          leftTeamId: challenge.team1Id,
          rightTeamId: challenge.team2Id,
          leftTd: challenge.result?.team1Td ?? null,
          rightTd: challenge.result?.team2Td ?? null,
        });
      });
    });
    return rows;
  }

  /** " — triangle avec X" when this confrontation is part of the round's triangle (odd number of squads). */
  private triangleSuffix(opponents: Map<string, Set<string>>, squadA: string, squadB: string): string {
    const third = triangleThirdSquad(opponents, squadA, squadB);
    return third ? ` — triangle avec ${this.squadName(third)}` : '';
  }

  roundMatchGroups(roundNumber: number): RoundMatchRow[] {
    const matches = this.roundMatches(roundNumber);
    if (this.isPoolsKnockout && this.tournament?.poolRoundCount !== null && roundNumber <= (this.tournament?.poolRoundCount ?? 0)) {
      return this.poolRoundMatchGroups(matches);
    }
    if (!this.isTeamFormat) {
      return matches.map((challenge, i) => ({
        challenge,
        groupStart: false,
        groupIndex: 0,
        tableNumber: i + 1,
        leftTeamId: challenge.team1Id,
        rightTeamId: challenge.team2Id,
        leftTd: challenge.result?.team1Td ?? null,
        rightTd: challenge.result?.team2Td ?? null,
      }));
    }

    const groupsByKey = new Map<string, PublicTournament['challenges']>();
    for (const key of this.teamRoundKeyOrder(roundNumber, matches)) groupsByKey.set(key, []);
    for (const challenge of matches) {
      const key = this.squadPairKey(challenge);
      if (!groupsByKey.has(key)) groupsByKey.set(key, []);
      groupsByKey.get(key)!.push(challenge);
    }

    const opponents = roundSquadOpponents(matches, (teamId) => this.teamSquadId(teamId));
    // Map iteration follows insertion, i.e. each confrontation's first match in the round's array order.
    const rows: RoundMatchRow[] = [];
    Array.from(groupsByKey.keys()).forEach((key, groupIndex) => {
      const [squadX, squadY] = key.split('|');
      const group = groupsByKey.get(key)!;
      if (group.length === 0) return; // draft confrontation with no choice made yet (see draftPendingTables)
      const anchorSquad = this.teamSquadId(group[0].team1Id) === squadY ? squadY : squadX;
      group.forEach((challenge, i) => {
        const team1IsAnchor = this.teamSquadId(challenge.team1Id) === anchorSquad;
        const otherSquad = anchorSquad === squadX ? squadY : squadX;
        rows.push({
          challenge,
          groupStart: i === 0 && groupIndex > 0,
          groupIndex,
          groupLabel:
            i === 0 ? `Table ${groupIndex + 1} : ${this.squadName(anchorSquad)} vs ${this.squadName(otherSquad)}${this.triangleSuffix(opponents, anchorSquad, otherSquad)}` : undefined,
          // Team format: the table is the squad confrontation's (not shown in a column).
          tableNumber: groupIndex + 1,
          leftTeamId: team1IsAnchor ? challenge.team1Id : challenge.team2Id,
          rightTeamId: team1IsAnchor ? challenge.team2Id : challenge.team1Id,
          leftTd: challenge.result ? (team1IsAnchor ? challenge.result.team1Td : challenge.result.team2Td) : null,
          rightTd: challenge.result ? (team1IsAnchor ? challenge.result.team2Td : challenge.result.team1Td) : null,
        });
      });
    });
    return rows;
  }

  /**
   * Draft round: its confrontations in the order decided at generation (squad pair keys, a
   * triangle's as its matches have them), so a table keeps its number while coaches choose.
   */
  private teamRoundKeyOrder(roundNumber: number, matches: PublicTournament['challenges']): string[] {
    const groups = this.tournament?.rounds.find((r) => r.number === roundNumber)?.squadGroups ?? [];
    const matchKeys = matches.map((c) => this.squadPairKey(c));
    return groups.flatMap((g) =>
      g.length === 2 ? [[...g].sort().join('|')] : [...new Set(matchKeys.filter((k) => k.split('|').every((id) => g.includes(id))))]
    );
  }

  trackByTable = (_: number, p: { table: number }) => p.table;

  /** Draft round: the confrontations where coaches still have to choose their opponent. */
  draftPendingTables(roundNumber: number): { table: number; label: string; pending: number }[] {
    const t = this.tournament;
    if (!t) return [];
    const keys = this.teamRoundKeyOrder(roundNumber, this.roundMatches(roundNumber));
    const pending = new Set(draftPendingCoaches(t, roundNumber));
    return keys.flatMap((key, i) => {
      const [x, y] = key.split('|');
      const left = t.teams.filter((tm) => pending.has(tm.id) && (tm.squadId === x || tm.squadId === y)).length;
      return left ? [{ table: i + 1, label: `${this.squadName(x)} vs ${this.squadName(y)}`, pending: left }] : [];
    });
  }

  /**
   * The remembered coach's match to play (or to confirm): the latest launched round's, else an
   * accepted free challenge — with its table number as the scoreboard shows it.
   */
  get myCurrentMatch(): { challenge: PublicTournament['challenges'][number]; opponentId: string; table: number | null; round: number | null } | null {
    const t = this.tournament;
    const me = this.rememberedTeam?.id;
    if (!t || !me) return null;
    const open = (c: PublicTournament['challenges'][number]) =>
      (c.team1Id === me || c.team2Id === me) && (c.status === 'accepted' || c.status === 'awaiting_confirmation');
    const launched = t.rounds.filter((r) => r.status === 'launched').map((r) => r.number).sort((a, b) => b - a);
    for (const round of launched) {
      const rows = this.roundMatchGroups(round);
      const row = rows.find((r) => open(r.challenge));
      if (!row) continue;
      const c = row.challenge;
      return { challenge: c, opponentId: c.team1Id === me ? c.team2Id : c.team1Id, table: row.tableNumber ?? null, round };
    }
    const free = t.challenges.find((c) => c.round === null && c.status === 'accepted' && open(c));
    return free ? { challenge: free, opponentId: free.team1Id === me ? free.team2Id : free.team1Id, table: null, round: null } : null;
  }

  /** The remembered coach waits for their draft choice in the latest launched round. */
  get myDraftPending(): boolean {
    const t = this.tournament;
    const me = this.rememberedTeam?.id;
    if (!t || !me) return false;
    const last = t.rounds.filter((r) => r.status === 'launched').at(-1);
    return !!last && draftPendingCoaches(t, last.number).includes(me);
  }

  goToMyMatch(challengeId: string): void {
    if (!this.remembered) return;
    this.router.navigate(['/tournaments', this.tournamentId, 'team', this.remembered.teamId, this.remembered.password], {
      queryParams: { match: challengeId },
    });
  }

  roundTabId(roundNumber: number): string {
    return `round-${roundNumber}`;
  }

  get isTeamFormat(): boolean {
    return this.tournament?.format === 'team';
  }

  /** Individual tournaments ask for a team name only when the scoreboard shows team names. */
  get asksTeamName(): boolean {
    return !this.isTeamFormat && !!this.tournament?.showTeamNames;
  }

  squadMemberCount(squadId: string): number {
    return this.derived.squadMemberCounts.get(squadId) ?? 0;
  }

  /** Squads a new coach can join from the registration form — full squads are excluded. */
  availableSquads(): Squad[] {
    const squadSize = this.tournament?.squadSize;
    return (this.tournament?.squads ?? []).filter((s) => squadSize == null || this.squadMemberCount(s.id) < squadSize);
  }

  squadName(squadId: string | null): string {
    if (!squadId) return '—';
    return this.derived.squadsById.get(squadId)?.name ?? '—';
  }

  get canSubmitJoin(): boolean {
    if (!this.joinCoachName.trim() || !this.joinRace.trim() || !this.joinPassword.trim()) return false;
    if (!this.isTeamFormat) return !this.asksTeamName || !!this.joinName.trim();
    return this.joinSquadChoice === 'existing' ? !!this.joinSquadId : !!this.joinNewSquadName.trim();
  }

  async submitJoin(): Promise<void> {
    const name = this.joinName.trim();
    const coachName = this.joinCoachName.trim();
    const race = this.joinRace.trim();
    const password = this.joinPassword.trim();
    if (!this.canSubmitJoin) return;
    const nafNumber = this.joinNafNumber.trim();
    this.joinBusy = true;
    this.joinError = null;
    this.joinNafMismatch = null;
    this.joinNafNumberUnknown = false;
    try {
      const res = await this.api.createTeam(this.tournamentId, {
        name: this.asksTeamName ? name : undefined,
        coachName,
        race,
        password,
        nafNumber: nafNumber || null,
        squadId: this.isTeamFormat && this.joinSquadChoice === 'existing' ? this.joinSquadId : undefined,
        newSquadName: this.isTeamFormat && this.joinSquadChoice === 'new' ? this.joinNewSquadName.trim() : undefined,
      });
      this.createdTeam = { teamId: res.teamId, password };
      rememberTeam(this.tournamentId, this.createdTeam);
      this.remembered = this.createdTeam;
      await this.load(true);
    } catch (err) {
      const { code, details } = extractErrorBody(err);
      if (code === 'naf_name_mismatch' && typeof details['nafName'] === 'string') {
        this.joinNafMismatch = { nafNumber: String(details['nafNumber'] ?? nafNumber), nafName: details['nafName'] };
      } else if (code === 'naf_number_unknown') {
        this.joinNafNumberUnknown = true;
      } else {
        this.joinError = extractErrorMessage(err);
      }
    } finally {
      this.joinBusy = false;
    }
  }

  /** Adopts the coach name the NAF has on file for this NAF number, and submits again. */
  async useJoinNafCoachName(): Promise<void> {
    if (!this.joinNafMismatch) return;
    this.joinCoachName = this.joinNafMismatch.nafName;
    await this.submitJoin();
  }

  /** Dismisses the mismatch and puts the cursor back in the NAF number field so the coach can fix it. */
  fixJoinNafNumber(): void {
    this.joinNafMismatch = null;
    document.getElementById('join-naf-number')?.focus();
  }

  get createdTeamUrl(): string {
    if (!this.createdTeam) return '';
    return participantUrl(this.tournamentId, this.createdTeam.teamId, this.createdTeam.password);
  }

  async copyCreatedTeamLink(): Promise<void> {
    this.copied = await copyToClipboard(this.createdTeamUrl);
  }

  /** The remembered coach's team, only while it still exists in this tournament. */
  get rememberedTeam(): PublicTournament['teams'][number] | null {
    const remembered = this.remembered;
    return remembered ? (this.tournament?.teams.find((t) => t.id === remembered.teamId) ?? null) : null;
  }

  goToRememberedTeam(): void {
    if (!this.remembered) return;
    this.router.navigate(['/tournaments', this.tournamentId, 'team', this.remembered.teamId, this.remembered.password]);
  }

  /** "Ce n'est pas moi" — e.g. a shared device at the venue. */
  forgetRememberedTeam(): void {
    forgetTeam(this.tournamentId);
    this.remembered = null;
  }

  goToMyTeam(): void {
    if (!this.createdTeam) return;
    this.router.navigate([
      '/tournaments',
      this.tournamentId,
      'team',
      this.createdTeam.teamId,
      this.createdTeam.password,
    ]);
  }

  async submitFind(): Promise<void> {
    const coachName = this.findCoachName.trim();
    const password = this.findPassword.trim();
    if (!coachName || !password) return;
    this.findBusy = true;
    this.findError = null;
    try {
      const res = await this.api.findMyTeam(this.tournamentId, coachName, password);
      this.router.navigate(['/tournaments', this.tournamentId, 'team', res.teamId, password]);
    } catch (err) {
      this.findError = extractErrorMessage(err);
    } finally {
      this.findBusy = false;
    }
  }

  openTeam(team: PublicTeam): void {
    this.selectedTeam = team;
  }

  openTeamById(teamId: string): void {
    const team = this.derived.teamsById.get(teamId);
    if (team) this.selectedTeam = team;
  }

  closeTeam(): void {
    this.selectedTeam = null;
    this.lightboxImageUrl = null;
  }

  selectedTeamImageUrl(): string | null {
    const team = this.selectedTeam;
    if (!team?.rosterImage) return null;
    return rosterImageUrl(this.tournamentId, team.id, team.rosterImage.updatedAt);
  }

  selectedTeamPdfUrl(): string | null {
    const team = this.selectedTeam;
    if (!team?.rosterImage?.pdf) return null;
    return rosterPdfUrl(this.tournamentId, team.id, team.rosterImage.updatedAt);
  }

  lightboxImageUrl: string | null = null;

  openImageLightbox(): void {
    this.lightboxImageUrl = this.selectedTeamImageUrl();
  }

  closeImageLightbox(): void {
    this.lightboxImageUrl = null;
  }

  selectedTeamStanding(): StandingEntry | null {
    if (!this.selectedTeam) return null;
    return this.tournament?.standings.find((s) => s.teamId === this.selectedTeam!.id) ?? null;
  }

  selectedTeamChallenges(): PublicTournament['challenges'] {
    if (!this.selectedTeam) return [];
    const id = this.selectedTeam.id;
    return (this.tournament?.challenges.filter((c) => c.team1Id === id || c.team2Id === id) ?? [])
      .slice()
      // Latest round first (R5, R4… R1); free challenges (no round) after, most recently played first.
      .sort(
        (a, b) =>
          (b.round ?? -1) - (a.round ?? -1) ||
          (b.result?.playedAt ?? b.updatedAt).localeCompare(a.result?.playedAt ?? a.updatedAt)
      );
  }

  selectedSquad: Squad | null = null;

  openSquadById(squadId: string | null): void {
    if (!squadId) return;
    const squad = this.derived.squadsById.get(squadId);
    if (squad) this.selectedSquad = squad;
  }

  closeSquad(): void {
    this.selectedSquad = null;
  }

  /** Closes the squad modal and opens the given member's own team modal on top of it. */
  openTeamFromSquad(teamId: string): void {
    this.selectedSquad = null;
    this.openTeamById(teamId);
  }

  selectedSquadStanding(): SquadStandingEntry | null {
    if (!this.selectedSquad) return null;
    return this.tournament?.squadStandings.find((s) => s.squadId === this.selectedSquad!.id) ?? null;
  }

  selectedSquadMembers(): PublicTeam[] {
    if (!this.selectedSquad) return [];
    return (this.tournament?.teams ?? []).filter((t) => t.squadId === this.selectedSquad!.id);
  }

  /**
   * One group per round the selected squad played, last round first — each group's `matches` is
   * every board (one per member who played that round), `teamId` always the squad's own member and
   * `opponentTeamId` the other side, regardless of which one is team1/team2 on the underlying
   * challenge. `opponentSquadIds` is the round's opposing squad, or the two others of a triangle
   * (odd number of squads), for the round's title. Free
   * (non-round) challenges don't apply here (squads only play round-based squad-vs-squad matchups).
   */
  selectedSquadRoundGroups(): {
    roundNumber: number;
    opponentSquadIds: string[];
    matches: { challenge: PublicTournament['challenges'][number]; teamId: string; opponentTeamId: string }[];
  }[] {
    if (!this.selectedSquad) return [];
    const squadId = this.selectedSquad.id;
    const groups = new Map<
      number,
      { roundNumber: number; opponentSquadIds: string[]; matches: { challenge: PublicTournament['challenges'][number]; teamId: string; opponentTeamId: string }[] }
    >();
    for (const c of this.tournament?.challenges ?? []) {
      if (c.round === null) continue;
      const isTeam1 = this.teamSquadId(c.team1Id) === squadId;
      const isTeam2 = this.teamSquadId(c.team2Id) === squadId;
      if (!isTeam1 && !isTeam2) continue;
      const teamId = isTeam1 ? c.team1Id : c.team2Id;
      const opponentTeamId = isTeam1 ? c.team2Id : c.team1Id;
      let group = groups.get(c.round);
      if (!group) {
        group = { roundNumber: c.round, opponentSquadIds: [], matches: [] };
        groups.set(c.round, group);
      }
      const opponentSquadId = this.teamSquadId(opponentTeamId);
      if (opponentSquadId && !group.opponentSquadIds.includes(opponentSquadId)) group.opponentSquadIds.push(opponentSquadId);
      group.matches.push({ challenge: c, teamId, opponentTeamId });
    }
    for (const group of groups.values()) group.matches.sort((a, b) => a.teamId.localeCompare(b.teamId));
    return Array.from(groups.values()).sort((a, b) => b.roundNumber - a.roundNumber);
  }

  opponentSquadsLabel(squadIds: string[]): string {
    const names = squadIds.map((id) => this.squadName(id));
    return names.length > 1 ? `${names.join(' et ')} (triangle)` : names.join('');
  }

  trackByRoundGroup(_index: number, group: { roundNumber: number }): number {
    return group.roundNumber;
  }

  trackBySquadMatchRow(_index: number, row: { challenge: { id: string } }): string {
    return row.challenge.id;
  }

  memberStanding(teamId: string): StandingEntry | null {
    return this.tournament?.standings.find((s) => s.teamId === teamId) ?? null;
  }

  opponentId(c: PublicTournament['challenges'][number], teamId: string): string {
    return c.team1Id === teamId ? c.team2Id : c.team1Id;
  }

  matchScoreLabel(c: PublicTournament['challenges'][number], teamId: string): string {
    if (!c.result) return '—';
    const mine = c.team1Id === teamId ? c.result.team1Td : c.result.team2Td;
    const theirs = c.team1Id === teamId ? c.result.team2Td : c.result.team1Td;
    return `${mine} - ${theirs}`;
  }

  matchOutcome(c: PublicTournament['challenges'][number], teamId: string): 'win' | 'draw' | 'loss' | null {
    if (!c.result) return null;
    const mine = c.team1Id === teamId ? c.result.team1Points : c.result.team2Points;
    const theirs = c.team1Id === teamId ? c.result.team2Points : c.result.team1Points;
    if (mine > theirs) return 'win';
    if (mine < theirs) return 'loss';
    return 'draw';
  }

  matchOutcomeLabel(c: PublicTournament['challenges'][number], teamId: string): string {
    const outcome = this.matchOutcome(c, teamId);
    if (outcome === 'win') return 'Victoire';
    if (outcome === 'loss') return 'Défaite';
    if (outcome === 'draw') return 'Nul';
    return '';
  }

  private ranking(stat: (s: StandingEntry) => number): StandingEntry[] {
    return (this.tournament?.standings ?? [])
      .filter((s) => s.gamesPlayed > 0)
      .slice()
      .sort((a, b) => stat(b) - stat(a));
  }

  bashlordRanking(): StandingEntry[] {
    return this.ranking((s) => s.casFor);
  }

  aggroLordRanking(): StandingEntry[] {
    return this.ranking((s) => s.aggFor);
  }

  topScorerRanking(): StandingEntry[] {
    return this.ranking((s) => s.tdFor);
  }

  private squadRanking(stat: (s: SquadStandingEntry) => number): SquadStandingEntry[] {
    return (this.tournament?.squadStandings ?? [])
      .filter((s) => s.gamesPlayed > 0)
      .slice()
      .sort((a, b) => stat(b) - stat(a));
  }

  squadBashlordRanking(): SquadStandingEntry[] {
    return this.squadRanking((s) => s.casFor);
  }

  squadAggroLordRanking(): SquadStandingEntry[] {
    return this.squadRanking((s) => s.aggFor);
  }

  squadTopScorerRanking(): SquadStandingEntry[] {
    return this.squadRanking((s) => s.tdFor);
  }

  rankMedal(index: number): string {
    return index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : '';
  }

  customStatLeaderboards(): CustomStatLeaderboard[] {
    return this.tournament?.customStatLeaderboards ?? [];
  }

  selectedPool: Pool | null = null;

  openPoolById(poolId: string | null): void {
    if (!poolId) return;
    const pool = this.derived.poolsById.get(poolId);
    if (pool) this.selectedPool = pool;
  }

  closePool(): void {
    this.selectedPool = null;
  }

  /** Closes the pool modal and opens the given member's own team modal on top of it. */
  openTeamFromPool(teamId: string): void {
    this.selectedPool = null;
    this.openTeamById(teamId);
  }

  selectedPoolStandings(): StandingEntry[] {
    if (!this.selectedPool) return [];
    return this.poolStandings(this.selectedPool.id);
  }

  readonly bracketTeamName = (teamId: string) => (this.showTeamNames ? this.teamName(teamId) : this.teamCoach(teamId));
  readonly bracketTeamRace = (teamId: string) => this.teamRace(teamId);
}
