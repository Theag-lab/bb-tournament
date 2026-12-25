import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  RACES,
  ROSTER_IMAGE_ALLOWED_CONTENT_TYPES,
  ROSTER_IMAGE_MAX_SIZE_BYTES,
  ROSTER_PDF_CONTENT_TYPE,
  ROSTER_PDF_MAX_SIZE_BYTES,
  ROSTER_RULESET_LABELS,
  bbtcTeamBuilderUrl,
  bbtcTeamIdOf,
  draftConfrontationOf,
  type DraftConfrontation,
  type PublicTeam,
  type RosterCheckView,
  type PublicTournament,
  type SubmitResultRequest,
} from '@bb-tournament/shared';
import { ApiService, type Auth } from '../../core/api.service';
import { CurrentTournamentService } from '../../core/current-tournament.service';
import { type BackupIdInfo, parseBackupId } from '../../core/backup';
import { extractErrorBody, extractErrorMessage } from '../../core/http-error';
import { rosterImageUrl, rosterPdfUrl } from '../../core/links';
import { renderPdfFirstPage } from '../../core/pdfRoster';
import { forgetTeam, rememberTeam, rememberedTeam } from '../../core/team-session';
import { rosterStatusLabel as labelForRosterStatus } from '../../core/roster-status';
import { uploadToS3 } from '../../core/upload';
import { MatchResultFormComponent } from '../../shared/match-result-form/match-result-form.component';
import { MatchResultSummaryComponent } from '../../shared/match-result-summary/match-result-summary.component';
import { FumbblLinkComponent } from '../../shared/fumbbl-link/fumbbl-link.component';

const POLL_INTERVAL_MS = 60000;

@Component({
  selector: 'app-team-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatchResultFormComponent, MatchResultSummaryComponent, FumbblLinkComponent],
  templateUrl: './team-dashboard.component.html',
  styleUrl: './team-dashboard.component.scss',
})
export class TeamDashboardComponent implements OnInit, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ApiService);
  private readonly currentTournament = inject(CurrentTournamentService);
  private pollHandle: ReturnType<typeof setInterval> | null = null;

  readonly races = RACES;

  tournamentId = '';
  teamId = '';
  password = '';
  backupInfo: BackupIdInfo | null = null;

  tournament: PublicTournament | null = null;
  loading = true;
  loadError: string | null = null;

  actionError: string | null = null;
  actionBusy = false;

  editName = '';
  editCoachName = '';
  editRace = '';
  editNafNumber = '';
  /** Set when the NAF has another coach name on file for the entered NAF number (see saveProfile). */
  nafMismatch: { nafNumber: string; nafName: string } | null = null;
  nafNumberUnknown = false;
  editPassword = '';
  savingProfile = false;

  challengeOpponentId = '';

  editingResultChallengeId: string | null = null;

  rosterUploadBusy = false;
  rosterUploadError: string | null = null;
  bbtcLink = '';

  rosterStatusBusy = false;
  rosterStatusError: string | null = null;

  private get auth(): Auth {
    return { teamId: this.teamId, password: this.password };
  }

  async ngOnInit(): Promise<void> {
    this.tournamentId = this.route.snapshot.paramMap.get('tournamentId')!;
    this.teamId = this.route.snapshot.paramMap.get('teamId')!;
    this.password = this.route.snapshot.paramMap.get('password')!;
    this.backupInfo = parseBackupId(this.tournamentId);

    try {
      await this.api.verifyTeamAccess(this.tournamentId, this.teamId, this.password);
      rememberTeam(this.tournamentId, { teamId: this.teamId, password: this.password });
    } catch (err) {
      // A stale remembered link (password changed since) shouldn't keep offering "Gérer mon équipe".
      if (rememberedTeam()?.teamId === this.teamId) forgetTeam(this.tournamentId);
      this.loadError = extractErrorMessage(err);
      this.loading = false;
      return;
    }

    await this.load();
    this.openLinkedMatch();
    this.pollHandle = setInterval(() => this.load(true), POLL_INTERVAL_MS);
  }

  /** « Saisir la feuille de match » from the scoreboard (?match=<id>): open that match's sheet. */
  private openLinkedMatch(): void {
    const id = this.route.snapshot.queryParamMap.get('match');
    const match = id ? this.myChallenges.find((c) => c.id === id) : undefined;
    if (!match) return;
    if (match.status === 'accepted') this.editingResultChallengeId = match.id;
    setTimeout(() => document.getElementById(`match-${match.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  // ---- Draft (team format, 'swiss_draft'): choosing an opponent in the launched round ----------

  draftDialogOpen = false;
  /** Rounds whose dialog the coach closed: not reopened automatically. */
  private draftDialogDismissed = new Set<number>();
  draftPickFor = '';
  draftOpponent = '';
  draftBusy = false;
  draftError: string | null = null;

  /** My squad's confrontation in the latest launched draft round, while coaches still choose. */
  get draft(): { round: number; confrontation: DraftConfrontation } | null {
    const t = this.tournament;
    const squadId = this.myTeam?.squadId;
    if (!t || !squadId || t.teamPairing !== 'swiss_draft') return null;
    const round = t.rounds.filter((r) => r.status === 'launched').at(-1);
    if (!round) return null;
    const confrontation = draftConfrontationOf(t, round.number, squadId);
    if (!confrontation || confrontation.unpaired.length === 0 || confrontation.opponentUnpaired.length === 0) return null;
    return { round: round.number, confrontation };
  }

  /** My squad's matches already decided in the draft round. */
  draftMatches(round: number): PublicTournament['challenges'] {
    const squadId = this.myTeam?.squadId;
    return (this.tournament?.challenges ?? []).filter(
      (c) => c.round === round && [c.team1Id, c.team2Id].some((id) => this.tournament?.teams.find((tm) => tm.id === id)?.squadId === squadId)
    );
  }

  openDraftDialog(): void {
    const d = this.draft;
    if (!d) return;
    this.draftPickFor = d.confrontation.unpaired.includes(this.teamId) ? this.teamId : d.confrontation.unpaired[0];
    this.draftOpponent = '';
    this.draftError = null;
    this.draftDialogOpen = true;
  }

  closeDraftDialog(): void {
    const d = this.draft;
    if (d) this.draftDialogDismissed.add(d.round);
    this.draftDialogOpen = false;
  }

  /** Opens the dialog by itself when it's my turn to choose (once per round). */
  private maybeOpenDraftDialog(): void {
    const d = this.draft;
    if (!d) {
      this.draftDialogOpen = false;
      return;
    }
    if (!this.draftDialogOpen && d.confrontation.unpaired.includes(this.teamId) && !this.draftDialogDismissed.has(d.round)) {
      this.openDraftDialog();
    }
    // Someone else just took the chosen opponent (or my coach got paired): pick again.
    if (this.draftOpponent && !d.confrontation.opponentUnpaired.includes(this.draftOpponent)) this.draftOpponent = '';
    if (!d.confrontation.unpaired.includes(this.draftPickFor)) this.draftPickFor = d.confrontation.unpaired[0];
  }

  async confirmDraftPick(): Promise<void> {
    const d = this.draft;
    if (!d || !this.draftPickFor || !this.draftOpponent) return;
    this.draftBusy = true;
    this.draftError = null;
    try {
      this.tournament = await this.api.draftPick(this.tournamentId, d.round, this.auth, {
        teamId: this.draftPickFor,
        opponentTeamId: this.draftOpponent,
      });
      this.draftDialogOpen = false;
      this.draftOpponent = '';
    } catch (err) {
      this.draftError = extractErrorMessage(err);
      await this.load(true);
    } finally {
      this.draftBusy = false;
    }
  }

  ngOnDestroy(): void {
    if (this.pollHandle) clearInterval(this.pollHandle);
  }

  async load(silent = false): Promise<void> {
    if (!silent) this.loading = true;
    try {
      this.tournament = await this.api.getTournament(this.tournamentId, {
        teamId: this.teamId,
        password: this.password,
      });
      this.currentTournament.set(this.tournamentId, this.tournament.name);
      this.loadError = null;
      this.maybeOpenDraftDialog();
      const myTeam = this.myTeam;
      if (myTeam && !silent) {
        this.editName = myTeam.name;
        this.editCoachName = myTeam.coachName;
        this.editRace = myTeam.race;
        this.editNafNumber = myTeam.nafNumber ?? '';
        this.editPassword = this.password;
      }
    } catch (err) {
      this.loadError = extractErrorMessage(err);
    } finally {
      this.loading = false;
    }
  }

  get myTeam(): PublicTeam | null {
    return this.tournament?.teams.find((t) => t.id === this.teamId) ?? null;
  }

  get isTeamFormat(): boolean {
    return this.tournament?.format === 'team';
  }

  /** Individual tournaments ask for a team name only when the scoreboard shows team names. */
  get asksTeamName(): boolean {
    return !this.isTeamFormat && !!this.tournament?.showTeamNames;
  }

  get isPoolsKnockout(): boolean {
    return this.tournament?.mode === 'pools_knockout';
  }

  get myPoolId(): string | null {
    return this.myTeam?.poolId ?? null;
  }

  get myPoolName(): string {
    const poolId = this.myPoolId;
    if (!poolId) return '—';
    return this.tournament?.pools.find((p) => p.id === poolId)?.name ?? '—';
  }

  get myPoolStandings(): PublicTournament['poolStandings'][number]['standings'] {
    const poolId = this.myPoolId;
    if (!poolId) return [];
    return this.tournament?.poolStandings.find((p) => p.poolId === poolId)?.standings ?? [];
  }

  /**
   * Plain-text bracket status for the team dashboard — the full graph is left to the public
   * scoreboard's "Tableau final" tab; this just tells the coach where they stand at a glance.
   */
  get myBracketStatusLabel(): string | null {
    const bracket = this.tournament?.bracket;
    if (!this.isPoolsKnockout || !bracket || bracket.length === 0) return null;
    let foundAnywhere = false;
    for (const round of bracket) {
      if (round.byes.some((b) => b.teamId === this.teamId)) {
        foundAnywhere = true;
        continue;
      }
      const match = round.matches.find((m) => m.team1Id === this.teamId || m.team2Id === this.teamId);
      if (!match) continue;
      foundAnywhere = true;
      if (match.winnerTeamId === null) return `En lice — match en cours à la ronde ${round.roundNumber}`;
      if (match.winnerTeamId !== this.teamId) return `Éliminé(e) à la ronde ${round.roundNumber}`;
    }
    if (!foundAnywhere) return 'Non qualifié(e) pour la phase finale';
    if (this.tournament?.knockoutChampionTeamId === this.teamId) return '🏆 Vainqueur du tournoi !';
    return 'Toujours en lice — en attente de la prochaine ronde du tableau';
  }

  get otherTeams(): PublicTeam[] {
    return this.tournament?.teams.filter((t) => t.id !== this.teamId) ?? [];
  }

  /** Latest round first; free challenges (no round) after, newest first. */
  get myChallenges(): PublicTournament['challenges'] {
    return (this.tournament?.challenges.filter((c) => c.team1Id === this.teamId || c.team2Id === this.teamId) ?? []).sort(
      (a, b) => (b.round ?? -1) - (a.round ?? -1) || b.createdAt.localeCompare(a.createdAt)
    );
  }

  /** Free challenges (défier) are only available in ladder mode. */
  get canChallenge(): boolean {
    return this.tournament?.mode === 'ladder';
  }

  /**
   * Keeps each challenge's DOM (and its open match-sheet form) alive across the 60s poll: without
   * it, ngFor sees brand-new objects and recreates the form, resetting every typed field to 0.
   */
  trackById(_index: number, item: { id: string }): string {
    return item.id;
  }

  matchLabel(c: PublicTournament['challenges'][number]): string {
    return c.round === null ? 'Défi libre' : `Ronde ${c.round}`;
  }

  /** In a squad tournament the coach has no team name of their own: the coach name stands in. */
  squadName(squadId: string): string {
    return this.tournament?.squads.find((s) => s.id === squadId)?.name ?? '—';
  }

  teamRaceOf(teamId: string): string {
    return this.tournament?.teams.find((t) => t.id === teamId)?.race ?? '—';
  }

  coachList(teamIds: string[]): string {
    return teamIds.map((id) => this.teamCoach(id)).join(', ');
  }

  teamName(teamId: string): string {
    const team = this.tournament?.teams.find((t) => t.id === teamId);
    if (!team) return '—';
    return this.isTeamFormat ? team.coachName : team.name;
  }

  teamCoach(teamId: string): string {
    return this.tournament?.teams.find((t) => t.id === teamId)?.coachName ?? '—';
  }

  /** Match-sheet field label: coach first, like the match header, so each field is unambiguous. */
  resultFormLabel(teamId: string): string {
    if (this.isTeamFormat) return `${this.teamCoach(teamId)} (${this.tournament?.teams.find((t) => t.id === teamId)?.race ?? '—'})`;
    return `${this.teamCoach(teamId)} (${this.teamName(teamId)})`;
  }

  opponentId(c: PublicTournament['challenges'][number]): string {
    return c.team1Id === this.teamId ? c.team2Id : c.team1Id;
  }

  isChallenger(c: PublicTournament['challenges'][number]): boolean {
    return c.team1Id === this.teamId;
  }

  iSubmittedLast(c: PublicTournament['challenges'][number]): boolean {
    return c.result?.submittedByTeamId === this.teamId;
  }

  myRosterImageUrl(): string | null {
    const team = this.myTeam;
    if (!team?.rosterImage) return null;
    return rosterImageUrl(this.tournamentId, team.id, team.rosterImage.updatedAt);
  }

  get bbtcUrl(): string {
    return bbtcTeamBuilderUrl(this.myTeam?.race ?? null, this.tournament?.rosterRuleset ?? null);
  }

  get rosterRulesetLabel(): string {
    const id = this.tournament?.rosterRuleset;
    return id ? ROSTER_RULESET_LABELS[id] : '';
  }

  rosterErrorCount(check: RosterCheckView): number {
    return check.issues.filter((i) => i.level === 'error').length;
  }

  gold(n: number): string {
    return `${Math.round(n / 1000)}k`;
  }

  myRosterPdfUrl(): string | null {
    const team = this.myTeam;
    if (!team?.rosterImage?.pdf) return null;
    return rosterPdfUrl(this.tournamentId, team.id, team.rosterImage.updatedAt);
  }

  get rosterImageLocked(): boolean {
    return !!this.tournament?.requireRosterValidation && this.myTeam?.rosterStatus === 'validated';
  }

  rosterStatusLabel(): string {
    return labelForRosterStatus(this.myTeam?.rosterStatus);
  }

  async submitRosterForValidation(): Promise<void> {
    this.rosterStatusBusy = true;
    this.rosterStatusError = null;
    try {
      this.tournament = await this.api.updateRosterStatus(this.tournamentId, this.teamId, this.auth, 'submitted');
    } catch (err) {
      this.rosterStatusError = extractErrorMessage(err);
    } finally {
      this.rosterStatusBusy = false;
    }
  }

  async saveProfile(): Promise<void> {
    const name = this.editName.trim();
    const coachName = this.editCoachName.trim();
    const race = this.editRace.trim();
    const nafNumber = this.editNafNumber.trim();
    const password = this.editPassword.trim();
    if (!coachName || !race || !password) return;
    if (this.asksTeamName && !name) return;
    this.savingProfile = true;
    this.actionError = null;
    this.nafMismatch = null;
    this.nafNumberUnknown = false;
    try {
      this.tournament = await this.api.updateTeam(this.tournamentId, this.teamId, this.auth, {
        name: this.asksTeamName ? name : undefined,
        coachName,
        // Omitted (not just unchanged) once the roster is validated — the backend rejects any
        // race field at all past that point, even if it matches the current value.
        race: this.rosterImageLocked ? undefined : race,
        nafNumber: nafNumber || null,
        password,
      });
      this.password = password;
      rememberTeam(this.tournamentId, { teamId: this.teamId, password });
    } catch (err) {
      const { code, details } = extractErrorBody(err);
      if (code === 'naf_name_mismatch' && typeof details['nafName'] === 'string') {
        this.nafMismatch = { nafNumber: String(details['nafNumber'] ?? nafNumber), nafName: details['nafName'] };
      } else if (code === 'naf_number_unknown') {
        this.nafNumberUnknown = true;
      } else {
        this.actionError = extractErrorMessage(err);
      }
    } finally {
      this.savingProfile = false;
    }
  }

  /** Adopts the coach name the NAF has on file for this NAF number, and saves again. */
  async useNafCoachName(): Promise<void> {
    if (!this.nafMismatch) return;
    this.editCoachName = this.nafMismatch.nafName;
    await this.saveProfile();
  }

  /** Dismisses the mismatch and puts the cursor back in the NAF number field so the coach can fix it. */
  fixNafNumber(): void {
    this.nafMismatch = null;
    document.getElementById('edit-naf-number')?.focus();
  }

  async sendChallenge(): Promise<void> {
    if (!this.challengeOpponentId) return;
    this.actionBusy = true;
    this.actionError = null;
    try {
      this.tournament = await this.api.createChallenge(this.tournamentId, this.auth, {
        opponentTeamId: this.challengeOpponentId,
      });
      this.challengeOpponentId = '';
    } catch (err) {
      this.actionError = extractErrorMessage(err);
    } finally {
      this.actionBusy = false;
    }
  }

  async respond(challengeId: string, action: 'accept' | 'decline' | 'cancel'): Promise<void> {
    this.actionBusy = true;
    this.actionError = null;
    try {
      this.tournament = await this.api.actionChallenge(this.tournamentId, challengeId, this.auth, action);
    } catch (err) {
      this.actionError = extractErrorMessage(err);
    } finally {
      this.actionBusy = false;
    }
  }

  toggleResultForm(challengeId: string): void {
    this.editingResultChallengeId = this.editingResultChallengeId === challengeId ? null : challengeId;
  }

  async submitResult(challengeId: string, body: SubmitResultRequest): Promise<void> {
    this.actionBusy = true;
    this.actionError = null;
    try {
      this.tournament = await this.api.submitResult(this.tournamentId, challengeId, this.auth, body);
      this.editingResultChallengeId = null;
    } catch (err) {
      this.actionError = extractErrorMessage(err);
    } finally {
      this.actionBusy = false;
    }
  }

  async confirmResult(challengeId: string): Promise<void> {
    this.actionBusy = true;
    this.actionError = null;
    try {
      this.tournament = await this.api.confirmResult(this.tournamentId, challengeId, this.auth);
    } catch (err) {
      this.actionError = extractErrorMessage(err);
    } finally {
      this.actionBusy = false;
    }
  }

  async onRosterFileSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (this.rosterImageLocked) return;

    this.rosterUploadError = null;
    const isPdf = file.type === ROSTER_PDF_CONTENT_TYPE || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf && !(ROSTER_IMAGE_ALLOWED_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      this.rosterUploadError = 'Formats acceptés : PDF, JPEG, PNG, WebP.';
      return;
    }
    if (!isPdf && this.tournament?.rosterRuleset) {
      this.rosterUploadError = 'Ce tournoi demande le roster en PDF (export bbtc.pl), pas une capture d’écran.';
      return;
    }
    const maxBytes = isPdf ? ROSTER_PDF_MAX_SIZE_BYTES : ROSTER_IMAGE_MAX_SIZE_BYTES;
    if (file.size > maxBytes) {
      this.rosterUploadError = `Fichier trop lourd (max ${Math.round(maxBytes / 1024 / 1024)} Mo).`;
      return;
    }

    this.rosterUploadBusy = true;
    try {
      if (isPdf) {
        await this.sendRosterPdf(file);
      } else {
        await this.uploadRosterFile(file, file.type);
        this.tournament = await this.api.confirmRosterImageUpload(this.tournamentId, this.teamId, this.auth, false);
      }
    } catch (err) {
      this.rosterUploadError = extractErrorMessage(err);
    } finally {
      this.rosterUploadBusy = false;
    }
  }

  /** The coach pastes the link of their saved bbtc.pl team: the server fetches its PDF. */
  async importBbtcLink(): Promise<void> {
    const link = this.bbtcLink.trim();
    if (!link || this.rosterImageLocked) return;
    this.rosterUploadError = null;
    if (!bbtcTeamIdOf(link)) {
      this.rosterUploadError = 'Lien bbtc.pl non reconnu : copiez le lien de votre équipe enregistrée (https://bbtc.pl/team/edit/…).';
      return;
    }
    this.rosterUploadBusy = true;
    try {
      const { pdfBase64, bbtcUrl } = await this.api.importBbtcRoster(this.tournamentId, this.teamId, this.auth, link);
      const bytes = Uint8Array.from(atob(pdfBase64), (ch) => ch.charCodeAt(0));
      await this.sendRosterPdf(new Blob([bytes], { type: ROSTER_PDF_CONTENT_TYPE }), bbtcUrl);
      this.bbtcLink = '';
    } catch (err) {
      this.rosterUploadError = extractErrorMessage(err);
    } finally {
      this.rosterUploadBusy = false;
    }
  }

  /**
   * Renders the PDF's first page (the image shown on the site), uploads both and confirms. A PDF
   * from a bbtc.pl link is already stored by the server: only the image is uploaded.
   */
  private async sendRosterPdf(pdf: Blob, bbtcUrl?: string): Promise<void> {
    let image: Blob;
    try {
      image = await renderPdfFirstPage(pdf);
    } catch {
      this.rosterUploadError = "Ce PDF n'a pas pu être lu. Essayez de l'exporter à nouveau, ou envoyez une capture d'écran.";
      return;
    }
    if (image.size > ROSTER_IMAGE_MAX_SIZE_BYTES) {
      this.rosterUploadError = 'La première page de ce PDF donne une image trop lourde. Envoyez une capture d\'écran.';
      return;
    }
    if (!bbtcUrl) await this.uploadRosterFile(pdf, ROSTER_PDF_CONTENT_TYPE);
    await this.uploadRosterFile(image, image.type || 'image/png');
    this.tournament = await this.api.confirmRosterImageUpload(this.tournamentId, this.teamId, this.auth, true, bbtcUrl);
  }

  private async uploadRosterFile(file: Blob, contentType: string): Promise<void> {
    const { url, fields } = await this.api.getRosterImageUploadUrl(this.tournamentId, this.teamId, this.auth, contentType);
    await uploadToS3(url, fields, file);
  }
}
