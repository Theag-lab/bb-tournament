import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { TournamentListing, TournamentStatus } from '@bb-tournament/shared';
import { ApiService } from '../../core/api.service';
import { extractErrorMessage } from '../../core/http-error';

interface ListingSection {
  status: TournamentStatus;
  title: string;
  empty: string;
  tournaments: TournamentListing[];
}

/** Public tournaments, the ones their admin left listed: in progress, upcoming, finished. */
@Component({
  selector: 'app-tournament-list',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './tournament-list.component.html',
  styleUrl: './tournament-list.component.scss',
})
export class TournamentListComponent implements OnInit {
  private readonly api = inject(ApiService);

  loading = true;
  error: string | null = null;
  sections: ListingSection[] = [];

  async ngOnInit(): Promise<void> {
    try {
      const listings = await this.api.listPublicTournaments();
      const newestFirst = [...listings].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const of = (status: TournamentStatus) => newestFirst.filter((t) => t.status === status);
      this.sections = [
        { status: 'ongoing', title: 'En cours', empty: 'Aucun tournoi en cours.', tournaments: of('ongoing') },
        { status: 'upcoming', title: 'À venir', empty: 'Aucun tournoi à venir.', tournaments: of('upcoming') },
        { status: 'finished', title: 'Terminés', empty: 'Aucun tournoi terminé.', tournaments: of('finished') },
      ];
    } catch (err) {
      this.error = extractErrorMessage(err);
    } finally {
      this.loading = false;
    }
  }

  formatLabel(t: TournamentListing): string {
    if (t.format === 'team') return 'Par équipe';
    switch (t.mode) {
      case 'ladder':
        return 'Défi libre';
      case 'swiss':
        return 'Rondes suisses';
      case 'pools_knockout':
        return 'Poules puis élimination directe';
    }
  }

  progressLabel(t: TournamentListing): string | null {
    if (t.status !== 'ongoing' || t.currentRound === 0) return null;
    return t.roundCount ? `Ronde ${t.currentRound} / ${t.roundCount}` : `Ronde ${t.currentRound}`;
  }

  trackById(_: number, t: TournamentListing): string {
    return t.id;
  }
}
