/**
 * BB2025 rosters and skills, common to every ruleset (data in rosterData.ts, generated from bbtc.pl
 * by shared/scripts/fetch-bbtc-rosters.mjs). This is the base a roster check builds on: how many of
 * each position a team may field and which skill categories each position may learn. Ruleset limits
 * (budgets, SPP, stacks, stars…) live with each ruleset, not here. French names come from
 * rosterNamesFr.ts (shared/scripts/build-fr-names.py).
 */
import { BB2025_ROSTERS, BB2025_SKILLS, BB2025_STAR_PLAYERS } from './rosterData';
import { POSITION_NAMES_FR, SKILL_ALIASES_FR, SKILL_NAMES_FR, STAR_NAMES_FR } from './rosterNamesFr';
import { STAR_PLAYS_FOR } from './starPlayerLeagues';

export type SkillCategory = 'General' | 'Agility' | 'Strength' | 'Passing' | 'Mutation' | 'Devious';

export interface SkillDefinition {
  name: string;
  /** 'Trait' for traits, which can never be bought. */
  category: SkillCategory | 'Trait';
  /** Elite skills (Block, Dodge, Guard, Mighty Blow…), which some rulesets make dearer. */
  elite: boolean;
  active: boolean;
}

export interface RosterPosition {
  name: string;
  min: number;
  max: number;
  /** In gold pieces (40000, not 40k). */
  cost: number;
  ma: number;
  st: number;
  /** Target number: 3 for "3+". */
  ag: number;
  pa: number | null;
  av: number;
  keywords: string[];
  /** Starting skills and traits, as printed ("Loner (4+)", "Animosity (all)"). */
  skills: string[];
  primary: SkillCategory[];
  secondary: SkillCategory[];
}

/** A limit shared by several positions, on top of each one's own max ("a single Big Guy among…"). */
export interface PositionGroup {
  max: number;
  positions: string[];
  /** The roster's own wording. */
  note: string;
}

export interface RosterDefinition {
  /** This app's RACES entry. */
  race: string;
  positions: RosterPosition[];
  positionGroups: PositionGroup[];
  maxRerolls: number;
  rerollCost: number;
  apothecary: boolean;
  leagues: string[];
  specialRules: string[];
}

export interface StarPlayerDefinition {
  name: string;
  /** In gold pieces. */
  cost: number;
  ma: number;
  st: number;
  ag: number;
  pa: number | null;
  av: number;
  /** Has Secret Weapon (caps a team's bribes in some rulesets). Other skills aren't kept: a Star
   * Player can't be given skills. */
  secretWeapon: boolean;
  /** Rosters (this app's RACES) bbtc.pl lists them on, whatever the league chosen. */
  races: string[];
}

/** Who a Star Player plays for ("Joue Pour", from the LRB: starPlayerLeagues.ts). */
export interface StarPlayerPlaysFor {
  /** Any team ("Toutes"), but those of `exceptLeagues`. */
  any: boolean;
  exceptLeagues: string[];
  leagues: string[];
  /** Teams with this "Favoured of …" rule (Khorne, Nurgle, Hashut…). */
  favours: string[];
}

/** One way a team can be set up: its home league, and its Chaos god when it has to pick one. */
export interface TeamLeagueOption {
  league: string;
  favour: string | null;
}

export type SkillAccess = 'primary' | 'secondary';

/**
 * Comparison key for names: no case, accents, punctuation or spaces, so "Timmm–Ber !" matches
 * "Timmm-ber!" and "chateigne" typed without its accent still finds Châtaigne.
 */
const nameKey = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const withoutParameter = (s: string): string => s.replace(/\s*\([^)]*\)\s*$/, '').trim();
const parameterOf = (s: string): string => s.match(/\(([^)]*)\)\s*$/)?.[1] ?? '';

/** Name key of a skill (English, French, or a known French variant) -> its English base name. */
const SKILL_BY_KEY = new Map<string, string>();
for (const skill of BB2025_SKILLS) SKILL_BY_KEY.set(nameKey(withoutParameter(skill.name)), withoutParameter(skill.name));
for (const [en, fr] of Object.entries(SKILL_NAMES_FR)) SKILL_BY_KEY.set(nameKey(fr), en);
for (const [en, aliases] of Object.entries(SKILL_ALIASES_FR)) for (const a of aliases) SKILL_BY_KEY.set(nameKey(a), en);

/** The roster for one of this app's races, or null (e.g. 'Skinks', not a BB2025 roster). */
export function rosterOf(race: string): RosterDefinition | null {
  return BB2025_ROSTERS.find((r) => r.race === race) ?? null;
}

/** A position of a roster, by its English or French name (case, accents and punctuation ignored). */
export function positionOf(roster: RosterDefinition, name: string): RosterPosition | null {
  const k = nameKey(name);
  const french = POSITION_NAMES_FR[roster.race] ?? {};
  return roster.positions.find((p) => nameKey(p.name) === k || nameKey(french[p.name] ?? '') === k) ?? null;
}

/**
 * A skill by its English or French name, ignoring case, accents, punctuation and a trailing "*".
 * Parametrised skills are listed per variant ("Loner (4+)"): the same parameter is picked when
 * listed ("Solitaire (4+)" finds Loner (4+)), any variant of the skill otherwise.
 */
export function skillOf(name: string): SkillDefinition | null {
  const cleaned = name.trim().replace(/\*$/, '');
  const en = SKILL_BY_KEY.get(nameKey(withoutParameter(cleaned)));
  if (!en) return null;
  const variants = BB2025_SKILLS.filter((s) => withoutParameter(s.name) === en);
  const parameter = nameKey(parameterOf(cleaned));
  return variants.find((s) => nameKey(parameterOf(s.name)) === parameter) ?? variants[0] ?? null;
}

/** French name of a skill, keeping its parameter ("Loner (4+)" -> "Solitaire (4+)"). */
export function skillNameFr(skill: SkillDefinition | string): string {
  const name = typeof skill === 'string' ? skill : skill.name;
  const fr = SKILL_NAMES_FR[withoutParameter(name)];
  if (!fr) return name;
  const parameter = parameterOf(name);
  return parameter ? `${fr} (${parameter})` : fr;
}

/** French name of a position, or its English name when there is none. */
export function positionNameFr(roster: RosterDefinition, position: RosterPosition): string {
  return POSITION_NAMES_FR[roster.race]?.[position.name] ?? position.name;
}

/**
 * Whether a position may learn a skill, and as a primary or secondary pick. Null when it can't:
 * a trait, an unknown skill, or a category outside both of the position's lists.
 */
export function skillAccess(position: RosterPosition, skill: SkillDefinition): SkillAccess | null {
  if (skill.category === 'Trait') return null;
  if (position.primary.includes(skill.category)) return 'primary';
  if (position.secondary.includes(skill.category)) return 'secondary';
  return null;
}

/** A Star Player by English or French name (case, accents and punctuation ignored). */
export function starPlayerOf(name: string): StarPlayerDefinition | null {
  const k = nameKey(name.replace(/\(\s*\d+\s*(vedettes|stars?)\s*\)/i, ''));
  if (!k) return null;
  return BB2025_STAR_PLAYERS.find((s) => nameKey(s.name) === k || nameKey(STAR_NAMES_FR[s.name] ?? '') === k) ?? null;
}

/**
 * The Star Player(s) a printed name stands for: one, or two for a pair hired together printed on
 * one line ("Dribl & Drull (2 vedettes)", "Grak and Crumbleberry"). Empty when not a Star Player.
 */
export function starPlayersIn(name: string): StarPlayerDefinition[] {
  const one = starPlayerOf(name);
  if (one) return [one];
  const parts = name.replace(/\(\s*\d+\s*(vedettes|stars?)\s*\)/i, '').split(/\s+(?:&|and|et)\s+/i);
  if (parts.length !== 2) return [];
  // "Lucien & Valen Swift": the family name is only printed once.
  const last = parts[1].trim().split(/\s+/).slice(1).join(' ');
  const first = starPlayerOf(parts[0]) ?? (last ? starPlayerOf(`${parts[0]} ${last}`) : null);
  const second = starPlayerOf(parts[1]);
  return first && second ? [first, second] : [];
}

/** French name of a Star Player, or their English name. */
export function starPlayerNameFr(star: StarPlayerDefinition): string {
  return STAR_NAMES_FR[star.name] ?? star.name;
}

/** League names as French sheets print them (LRB), -> bbtc.pl's English names. */
export const LEAGUE_NAMES_FR: Record<string, string> = {
  'Bagarre des Terres Arides': 'Badlands Brawl',
  'Clash du Chaos': 'Chaos Clash',
  'Ligue des Royaumes Elfiques': 'Elven Kingdom League',
  'Coupe du Dé à Coudre Halfling': 'Halfling Thimble Cup',
  'Super-ligue de Lustrie': 'Lustrian Superleague',
  'Classique du Vieux Monde': 'Old World Classic',
  'Spot de Sylvanie': 'Sylvanian Spotlight',
  'Défi des Bas-Fonds': 'Underworld Challenge',
  'Ligue Sylvestre': 'Woodland League',
  'Super-ligue du Bord du Monde': 'Worlds Edge Superleague',
};

/** English name of a league printed in English or French, or null. */
export function leagueOf(name: string): string | null {
  const k = nameKey(name);
  const all = [...new Set(BB2025_ROSTERS.flatMap((r) => r.leagues))];
  return all.find((l) => nameKey(l) === k) ?? Object.entries(LEAGUE_NAMES_FR).find(([fr]) => nameKey(fr) === k)?.[1] ?? null;
}

// Favours only gained in one of the team's leagues (LRB: "Si Clash du Chaos, alors Favoris de Khorne").
const LEAGUE_BOUND_FAVOURS: Record<string, string> = { Norse: 'Chaos Clash' };

/** The league/favour set-ups a roster may pick from (one league; one god when offered several). */
export function teamLeagueOptions(roster: RosterDefinition): TeamLeagueOption[] {
  const rule = roster.specialRules.find((r) => r.startsWith('Favoured of'));
  const favours = rule ? rule.replace(/^Favoured of\s*/, '').replace(/[()]/g, '').split(',').map((f) => f.trim()) : [];
  return roster.leagues.flatMap((league): TeamLeagueOption[] => {
    const bound = LEAGUE_BOUND_FAVOURS[roster.race];
    const available = bound && bound !== league ? [] : favours;
    return available.length ? available.map((favour) => ({ league, favour })) : [{ league, favour: null }];
  });
}

export function starPlayerPlaysFor(star: StarPlayerDefinition): StarPlayerPlaysFor | null {
  return STAR_PLAYS_FOR[star.name] ?? null;
}

/** Whether a Star Player may play for a team set up this way. */
export function starPlaysFor(star: StarPlayerDefinition, option: TeamLeagueOption): boolean {
  const p = STAR_PLAYS_FOR[star.name];
  if (!p) return false;
  if (p.any) return !p.exceptLeagues.includes(option.league);
  return p.leagues.includes(option.league) || (option.favour !== null && p.favours.includes(option.favour));
}

export { BB2025_ROSTERS, BB2025_SKILLS, BB2025_STAR_PLAYERS };
