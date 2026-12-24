/**
 * BB2025 rosters and skills, common to every ruleset (data in rosterData.ts, generated from bbtc.pl
 * by shared/scripts/fetch-bbtc-rosters.mjs). This is the base a roster check builds on: how many of
 * each position a team may field and which skill categories each position may learn. Ruleset limits
 * (budgets, SPP, stacks, stars…) live with each ruleset, not here. French names come from
 * rosterNamesFr.ts (shared/scripts/build-fr-names.py).
 */
import { BB2025_ROSTERS, BB2025_SKILLS } from './rosterData';
import { POSITION_NAMES_FR, SKILL_ALIASES_FR, SKILL_NAMES_FR } from './rosterNamesFr';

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

export { BB2025_ROSTERS, BB2025_SKILLS };
