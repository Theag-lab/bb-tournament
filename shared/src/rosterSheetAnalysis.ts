/**
 * Matches a parsed roster sheet (rosterSheet.ts) against the BB2025 rosters (rosters.ts): which
 * position each player is, which skills were bought on top of the starting ones (and whether the
 * position may take them), and the checks common to every ruleset (position limits, unknown
 * names, edited stats). Ruleset limits — budget, SPP, stacks, star players — come on top.
 */
import type { RosterSheet } from './rosterSheet';
import {
  BB2025_ROSTERS,
  positionNameFr,
  positionOf,
  rosterOf,
  skillAccess,
  skillNameFr,
  skillOf,
  starPlayerNameFr,
  starPlayerOf,
  starPlayersIn,
  starPlaysFor,
  teamLeagueOptions,
  type StarPlayerDefinition,
  type RosterDefinition,
  type RosterPosition,
  type SkillAccess,
} from './rosters';

export interface BoughtSkill {
  /** English name, as in rosterData.ts. */
  name: string;
  nameFr: string;
  /** Null: the position may not learn it (or it's a trait). */
  access: SkillAccess | null;
  elite: boolean;
}

export interface AnalysedPlayer {
  number: number | null;
  /** As printed. */
  printedPosition: string;
  /** English position name, or null when not a position of the roster. */
  position: string | null;
  positionFr: string | null;
  /** Star Player(s) on this line (English names; two for a pair like Dribl & Drull). */
  starPlayers: string[];
  starPlayersFr: string[];
  boughtSkills: BoughtSkill[];
  /** Printed names that are no known skill. */
  unknownSkills: string[];
  /** Starting skills of the position missing from the sheet (English names). */
  missingSkills: string[];
  /** MA/ST/AG/PA/AV printed differently from the roster (a characteristic improvement?). */
  statsDiffer: boolean;
  /** As printed. */
  cost: number | null;
  /** The position's or Star Player(s)' cost in the rules, when known. */
  officialCost: number | null;
}

export interface RosterSheetIssue {
  level: 'error' | 'warning';
  /** In French, ready to show. */
  message: string;
}

export interface RosterSheetAnalysis {
  /** The race the sheet was matched against (printed, or guessed from the positions). */
  race: string | null;
  raceGuessed: boolean;
  /** Home league: printed on the sheet, or the only one its Star Players allow (else null). */
  league: string | null;
  leagueFromSheet: boolean;
  players: AnalysedPlayer[];
  issues: RosterSheetIssue[];
}

const stripParameter = (s: string): string => s.replace(/\s*\([^)]*\)\s*$/, '');

/** The roster most positions of the sheet belong to, when the race wasn't printed or recognised. */
function guessRoster(sheet: RosterSheet): RosterDefinition | null {
  let best: { roster: RosterDefinition; hits: number } | null = null;
  for (const roster of BB2025_ROSTERS) {
    const hits = sheet.players.filter((p) => positionOf(roster, p.position)).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { roster, hits };
  }
  return best?.roster ?? null;
}

function analysePlayer(roster: RosterDefinition, player: RosterSheet['players'][number]): AnalysedPlayer {
  const position: RosterPosition | null = positionOf(roster, player.position);
  const stars = position ? [] : starPlayersIn(player.position);
  const result: AnalysedPlayer = {
    number: player.number,
    printedPosition: player.position,
    position: position?.name ?? null,
    positionFr: position ? positionNameFr(roster, position) : null,
    starPlayers: stars.map((s) => s.name),
    starPlayersFr: stars.map(starPlayerNameFr),
    boughtSkills: [],
    unknownSkills: [],
    missingSkills: [],
    statsDiffer: false,
    cost: player.cost,
    officialCost: position ? position.cost : stars.length ? stars.reduce((sum, s) => sum + s.cost, 0) : null,
  };
  const known = player.skills.map((printed) => ({ printed, skill: skillOf(printed) }));
  // A Star Player's skills are theirs as printed (no bought skills): nothing more to compare.
  if (stars.length) return result;
  result.unknownSkills = known.filter((k) => !k.skill).map((k) => k.printed);
  if (!position) return result; // a misspelt position: nothing to compare with

  const starting = new Set(position.skills.map((s) => stripParameter(skillOf(s)?.name ?? s)));
  const onSheet = new Set<string>();
  for (const { skill } of known) {
    if (!skill) continue;
    const base = stripParameter(skill.name);
    onSheet.add(base);
    if (starting.has(base)) continue;
    if (result.boughtSkills.some((b) => b.name === base)) continue;
    result.boughtSkills.push({ name: base, nameFr: skillNameFr(base), access: skillAccess(position, skill), elite: skill.elite });
  }
  result.missingSkills = [...starting].filter((s) => !onSheet.has(s));
  const printed = [player.ma, player.st, player.ag, player.pa, player.av];
  const expected = [position.ma, position.st, position.ag, position.pa, position.av];
  // A null printed stat is "-" (no PA) or unreadable: only compare what was read.
  result.statsDiffer = printed.some((v, i) => v !== null && v !== expected[i]) || (player.pa === null && position.pa !== null && player.ma !== null);
  return result;
}

/**
 * A team plays in one league (its pick when its roster lists several), which decides the Star
 * Players it may hire: each must play for that league (or the team's "Favoured of" god).
 */
function checkLeague(
  roster: RosterDefinition,
  printedLeague: string | null,
  players: AnalysedPlayer[],
  issues: RosterSheetIssue[]
): { league: string | null; leagueFromSheet: boolean } {
  let options = teamLeagueOptions(roster);
  if (printedLeague) {
    if (!roster.leagues.includes(printedLeague)) {
      issues.push({ level: 'error', message: `Ligue ${printedLeague} non disponible pour les ${roster.race} (${roster.leagues.join(', ')}).` });
    } else {
      options = options.filter((o) => o.league === printedLeague);
    }
  }
  const stars = players.flatMap((p) => p.starPlayers).map((n) => starPlayerOf(n)).filter((s): s is StarPlayerDefinition => !!s);
  const where = printedLeague && roster.leagues.includes(printedLeague) ? ` en ${printedLeague}` : '';
  const playable = stars.filter((star) => {
    const ok = options.some((o) => starPlaysFor(star, o));
    if (!ok) issues.push({ level: 'error', message: `${starPlayerNameFr(star)} ne joue pas pour les ${roster.race}${where}.` });
    return ok;
  });
  const fitting = options.filter((o) => playable.every((star) => starPlaysFor(star, o)));
  if (playable.length > 1 && fitting.length === 0) {
    issues.push({
      level: 'error',
      message:
        `${playable.map(starPlayerNameFr).join(' et ')} ne jouent pas dans la même ligue : ` +
        `une équipe ${roster.race} choisit une seule ligue (${roster.leagues.join(' ou ')}).`,
    });
  }
  const leagues = [...new Set(fitting.map((o) => o.league))];
  if (printedLeague && roster.leagues.includes(printedLeague)) return { league: printedLeague, leagueFromSheet: true };
  return { league: leagues.length === 1 ? leagues[0] : null, leagueFromSheet: false };
}

const label = (p: AnalysedPlayer): string => (p.number !== null ? `n°${p.number} (${p.printedPosition})` : p.printedPosition);

/**
 * Analyses a parsed sheet. `teamRace` is the race the coach registered with, if any: a sheet of
 * another race is flagged.
 */
export function analyseRosterSheet(sheet: RosterSheet, teamRace: string | null = null): RosterSheetAnalysis {
  const issues: RosterSheetIssue[] = [];
  let roster = sheet.race ? rosterOf(sheet.race) : null;
  const raceGuessed = !roster;
  if (!roster) roster = guessRoster(sheet);
  if (!roster) {
    issues.push({ level: 'error', message: "Race de l'équipe non reconnue : impossible de vérifier le roster." });
    return { race: null, raceGuessed, league: null, leagueFromSheet: false, players: [], issues };
  }
  if (teamRace && teamRace !== roster.race) {
    issues.push({ level: 'error', message: `La feuille est un roster ${roster.race}, mais le coach est inscrit en ${teamRace}.` });
  }
  if (sheet.players.length === 0) {
    issues.push({ level: 'error', message: "Aucun joueur n'a pu être lu sur la feuille." });
  }

  const players = sheet.players.map((p) => analysePlayer(roster!, p));
  for (const p of players) {
    // Unknown names can't be checked: never let them through an automatic validation.
    if (!p.position && p.starPlayers.length === 0) {
      issues.push({ level: 'error', message: `${label(p)} : position inconnue pour ce roster.` });
    }
    if (p.cost !== null && p.officialCost !== null && p.cost !== p.officialCost) {
      issues.push({ level: 'warning', message: `${label(p)} : coût imprimé ${p.cost / 1000}k, ${p.officialCost / 1000}k selon les règles.` });
    }
    for (const s of p.unknownSkills) issues.push({ level: 'error', message: `${label(p)} : compétence inconnue « ${s} ».` });
    for (const b of p.boughtSkills) {
      if (b.access === null) {
        issues.push({ level: 'error', message: `${label(p)} : ${skillNameFr(b.name)} n'est accessible ni en primaire ni en secondaire.` });
      }
    }
    if (p.missingSkills.length) {
      issues.push({ level: 'warning', message: `${label(p)} : compétence(s) de départ absente(s) : ${p.missingSkills.map(skillNameFr).join(', ')}.` });
    }
    if (p.statsDiffer) issues.push({ level: 'warning', message: `${label(p)} : caractéristiques différentes du roster officiel.` });
  }

  // Position limits, then limits shared by several positions ("a single Big Guy among…").
  const counts = new Map<string, number>();
  for (const p of players) if (p.position) counts.set(p.position, (counts.get(p.position) ?? 0) + 1);
  for (const position of roster.positions) {
    const n = counts.get(position.name) ?? 0;
    if (n > position.max) {
      issues.push({ level: 'error', message: `${positionNameFr(roster, position)} : ${n} joueurs pour ${position.max} maximum.` });
    }
  }
  for (const group of roster.positionGroups) {
    const n = group.positions.reduce((sum, name) => sum + (counts.get(name) ?? 0), 0);
    if (n > group.max) issues.push({ level: 'error', message: `${n} joueurs parmi ${group.positions.join(', ')} pour ${group.max} maximum.` });
  }

  const { league, leagueFromSheet } = checkLeague(roster, sheet.league, players, issues);
  return { race: roster.race, raceGuessed, league, leagueFromSheet, players, issues };
}
