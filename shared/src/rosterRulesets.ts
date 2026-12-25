/**
 * Tournament roster rulesets, checked on top of rosterSheetAnalysis.ts: budgets, skill purchases
 * (SPP), stacking, Star Players, inducements, and the squad-wide rules: the NAF World Cup 2027,
 * Rules Pack v3.2 (resurrection, skills bought with SPP), plus the helpers other rulesets share
 * (rosterRulesetPicbowl.ts). rosterRulesetCheck.ts picks the ruleset.
 */
import type { RosterSheet } from './rosterSheet';
import type { AnalysedPlayer, RosterSheetAnalysis, RosterSheetIssue } from './rosterSheetAnalysis';
import { rosterOf, skillNameFr, starPlayerNameFr, starPlayerOf, type RosterDefinition } from './rosters';

import type { RosterRulesetId } from './types';

export type { RosterRulesetId };

export interface RulesetTier {
  gold: number;
  spp: number;
  /** How many players may take a second skill. */
  stackPlayers: number;
  starPlayersAllowed: boolean;
  races: string[];
}

export interface RosterRuleset {
  id: RosterRulesetId;
  name: string;
  tiers: RulesetTier[];
  minPlayers: number;
  maxPlayers: number;
  maxSkillsPerPlayer: number;
  maxStarPlayers: number;
  /** SPP cost of a player's 1st and 2nd skill. */
  skillCost: { primary: [number, number]; secondary: [number, number]; eliteExtra: number };
  /** SPP taken off the budget for the Star Players' total cost: first bracket the total fits in. */
  starTax: { upTo: number | null; spp: number }[];
  /** English names, as in rosterData.ts (pairs listed one by one). */
  bannedStarPlayers: string[];
  sideline: {
    apothecary: number;
    assistantCoach: number;
    assistantCoachesMax: number;
    cheerleader: number;
    cheerleadersMax: number;
    dedicatedFan: number;
    dedicatedFansMax: number;
  };
  inducements: {
    mascot: { cost: number; max: number };
    kegs: { cost: number; max: number };
    bribes: { cost: number; costBriberyAndCorruption: number; max: number; maxBriberyAndCorruption: number; maxWithSecretWeaponStar: number };
    riotousRookies: { cost: number; max: number; races: string[] };
    halflingChef: { cost: number; costHalflings: number; max: number };
  };
}

/** Blood Bowl 2025 roster-building sideline costs (neither ruleset changes them). */
export const BB2025_SIDELINE = {
  apothecary: 50_000,
  assistantCoach: 10_000,
  assistantCoachesMax: 6,
  cheerleader: 10_000,
  cheerleadersMax: 6,
  dedicatedFan: 5_000,
  dedicatedFansMax: 3,
};

const tier = (gold: number, spp: number, races: string[]): RulesetTier => ({
  gold,
  spp,
  // Rules Pack key: 44/52 SPP stack on one player and take no Star Player; 60+ on two, and may.
  stackPlayers: spp >= 60 ? 2 : 1,
  starPlayersAllowed: spp >= 60,
  races,
});

export const WC2027_RULESET: RosterRuleset = {
  id: 'wc2027',
  name: 'Coupe du Monde NAF 2027 (Rules Pack v3.2)',
  tiers: [
    tier(1_100_000, 44, ['Amazon', 'Dark Elf', 'High Elf', 'Old World Alliance', 'Wood Elf']),
    tier(1_100_000, 52, ['Human', 'Orc', 'Skaven', 'Shambling Undead', 'Underworld Denizens']),
    tier(1_100_000, 60, ['Nurgle']),
    tier(1_100_000, 66, ['Snotlings']),
    tier(1_140_000, 44, ['Lizardmen']),
    tier(1_140_000, 52, ['Elven Union']),
    tier(1_140_000, 60, ['Bretonnia', 'Night Goblins', 'Tomb Kings']),
    tier(1_140_000, 66, ['Chaos Chosen', 'Imperial Nobility']),
    tier(1_160_000, 52, ['Necromantic Horror', 'Slann']),
    tier(1_160_000, 66, ['Dwarf']),
    tier(1_160_000, 72, ['Chaos Renegade']),
    tier(1_180_000, 60, ['Norse']),
    tier(1_180_000, 66, ['Gnomes']),
    tier(1_180_000, 72, ['Black Orc', 'Goblins', 'Halflings']),
    tier(1_200_000, 52, ['Vampire']),
    tier(1_200_000, 66, ['Chaos Dwarf', 'Khorne']),
    tier(1_200_000, 72, ['Ogres']),
  ],
  minPlayers: 11,
  maxPlayers: 16,
  maxSkillsPerPlayer: 2,
  maxStarPlayers: 2,
  skillCost: { primary: [6, 8], secondary: [10, 12], eliteExtra: 2 },
  starTax: [
    { upTo: 200_000, spp: 18 },
    { upTo: 300_000, spp: 24 },
    { upTo: null, spp: 32 },
  ],
  bannedStarPlayers: [
    'Anqi Panqi', "Boa Kon'ssstriktr", 'Dribl', 'Drull', 'Estelle la Veneaux', 'Glotl Stop', 'Grak', 'Crumbleberry',
    'Griff Oberwald', 'Hakflem Skuttlespike', "H'thark the Unstoppable", 'Ivar Eriksson', 'Jordell Freshbreeze',
    'Maple Highgrove', 'Skitter Stab-Stab', 'Skrorg Snowpelt',
  ],
  // Blood Bowl 2025 roster-building costs (the Rules Pack doesn't change them).
  sideline: BB2025_SIDELINE,
  inducements: {
    mascot: { cost: 25_000, max: 1 },
    kegs: { cost: 50_000, max: 2 },
    bribes: { cost: 100_000, costBriberyAndCorruption: 50_000, max: 3, maxBriberyAndCorruption: 6, maxWithSecretWeaponStar: 2 },
    riotousRookies: { cost: 150_000, max: 1, races: ['Ogres', 'Snotlings'] },
    halflingChef: { cost: 300_000, costHalflings: 100_000, max: 1 },
  },
};

export interface RulesetSummary {
  rulesetName: string;
  /** The team's tier in the ruleset ("Tiers 3", "1 160k / 52 PSP"), null when its race isn't in it. */
  tierName: string | null;
  /** Budgets and counts, in French, ready to show (one line each). */
  lines: string[];
  /** World Cup tier (null for other rulesets). */
  tier: RulesetTier | null;
  goldSpent: number;
  /** SPP spent on skills, Star Player tax excluded. */
  sppSpent: number;
  starTax: number;
  stackPlayersUsed: number;
  /** English names. */
  starPlayers: string[];
}

export interface RulesetCheck {
  summary: RulesetSummary;
  issues: RosterSheetIssue[];
}

export const k = (n: number): string => `${Math.round(n / 1000)}k`;
export const label = (p: AnalysedPlayer): string => (p.number !== null ? `n°${p.number} (${p.printedPosition})` : p.printedPosition);

/** Count of an inducement, with an error past its maximum. */
export function limitedCount(count: number | null, max: number, what: string, error: (m: string) => void): number {
  const n = count ?? 0;
  if (n > max) error(`${n} ${what} : ${max} maximum.`);
  return n;
}

/** Gold of the players (official costs), re-rolls and sideline staff. */
export function playersAndSidelineGold(
  sheet: RosterSheet,
  analysis: RosterSheetAnalysis,
  roster: RosterDefinition,
  sideline: RosterRuleset['sideline'],
  error: (m: string) => void
): number {
  let gold = analysis.players.reduce((sum, p) => sum + (p.officialCost ?? p.cost ?? 0), 0);
  const rerolls = sheet.rerolls ?? 0;
  if (rerolls > roster.maxRerolls) error(`${rerolls} relances : ${roster.maxRerolls} maximum.`);
  gold += rerolls * roster.rerollCost;
  if (sheet.apothecary) {
    if (!roster.apothecary) error(`Les ${roster.race} ne peuvent pas avoir d'apothicaire.`);
    gold += sideline.apothecary;
  }
  gold += limitedCount(sheet.assistantCoaches, sideline.assistantCoachesMax, 'assistants', error) * sideline.assistantCoach;
  gold += limitedCount(sheet.cheerleaders, sideline.cheerleadersMax, 'cheerleaders', error) * sideline.cheerleader;
  gold += limitedCount(sheet.dedicatedFans, sideline.dedicatedFansMax, 'fans dévoués', error) * sideline.dedicatedFan;
  return gold;
}

/** French names of the inducements a sheet can list, for "not allowed" messages. */
export const INDUCEMENT_NAMES_FR: Record<keyof RosterSheet['inducements'], string> = {
  mascot: "mascotte d'équipe",
  kegs: 'fûts de Blitz Premium',
  bribes: 'pots-de-vin',
  riotousRookies: 'débutants déchaînés',
  halflingChef: 'chef cuistot halfling',
  weatherMage: 'mage météo',
  wanderingApothecaries: 'apothicaire ambulant',
  mortuaryAssistant: 'assistant funéraire',
  plagueDoctor: 'médecin de la peste',
  biasedReferee: 'arbitre partial',
  prayersToNuffle: 'prières à Nuffle',
  extraTraining: 'entraînement supplémentaire',
};

/** Errors for inducements bought on the sheet that the ruleset doesn't offer. */
export function forbiddenInducements(
  sheet: RosterSheet,
  allowed: readonly (keyof RosterSheet['inducements'])[],
  error: (m: string) => void
): void {
  for (const key of Object.keys(INDUCEMENT_NAMES_FR) as (keyof RosterSheet['inducements'])[]) {
    if (!allowed.includes(key) && (sheet.inducements[key] ?? 0) > 0) {
      error(`Coup de pouce non autorisé dans ce ruleset : ${INDUCEMENT_NAMES_FR[key]}.`);
    }
  }
}

/** SPP cost of a player's bought skills, in the order listed (1st, 2nd…). */
export function skillsSppCost(player: AnalysedPlayer, ruleset: RosterRuleset): number {
  return player.boughtSkills.reduce((sum, skill, i) => {
    const costs = skill.access === 'primary' ? ruleset.skillCost.primary : ruleset.skillCost.secondary;
    return sum + costs[Math.min(i, 1)] + (skill.elite ? ruleset.skillCost.eliteExtra : 0);
  }, 0);
}

export function starTaxOf(totalStarCost: number, ruleset: RosterRuleset): number {
  if (totalStarCost <= 0) return 0;
  return ruleset.starTax.find((b) => b.upTo === null || totalStarCost <= b.upTo)?.spp ?? 0;
}

/** Checks one team's sheet (already analysed) against a ruleset. */
export function checkRosterRuleset(sheet: RosterSheet, analysis: RosterSheetAnalysis, ruleset: RosterRuleset): RulesetCheck {
  const issues: RosterSheetIssue[] = [];
  const error = (message: string) => issues.push({ level: 'error', message });
  const warning = (message: string) => issues.push({ level: 'warning', message });
  const roster: RosterDefinition | null = analysis.race ? rosterOf(analysis.race) : null;
  const teamTier = analysis.race ? ruleset.tiers.find((t) => t.races.includes(analysis.race!)) ?? null : null;
  const summary: RulesetSummary = {
    rulesetName: ruleset.name,
    tierName: teamTier ? `${k(teamTier.gold)} / ${teamTier.spp} PSP` : null,
    lines: [],
    tier: teamTier,
    goldSpent: 0,
    sppSpent: 0,
    starTax: 0,
    stackPlayersUsed: 0,
    starPlayers: analysis.players.flatMap((p) => p.starPlayers),
  };
  if (!roster || !teamTier) {
    if (analysis.race) error(`Race ${analysis.race} absente du tableau des tiers de ce ruleset.`);
    return { summary, issues };
  }

  // Players.
  const regulars = analysis.players.filter((p) => p.starPlayers.length === 0);
  const stars = summary.starPlayers.map((name) => starPlayerOf(name)!).filter(Boolean);
  if (regulars.length < ruleset.minPlayers) {
    error(`${regulars.length} joueurs hors Star Players : ${ruleset.minPlayers} minimum${stars.length ? ' avant de recruter des Star Players' : ''}.`);
  }
  if (regulars.length + stars.length > ruleset.maxPlayers) {
    error(`${regulars.length + stars.length} joueurs : ${ruleset.maxPlayers} maximum.`);
  }

  // Star Players.
  if (stars.length && !teamTier.starPlayersAllowed) error(`Les ${roster.race} ne peuvent pas recruter de Star Players dans ce ruleset.`);
  if (stars.length > ruleset.maxStarPlayers) error(`${stars.length} Star Players : ${ruleset.maxStarPlayers} maximum.`);
  for (const star of stars) {
    if (ruleset.bannedStarPlayers.includes(star.name)) error(`${starPlayerNameFr(star)} est interdit dans ce ruleset.`);
  }
  const starCost = stars.reduce((sum, s) => sum + s.cost, 0);
  summary.starTax = starTaxOf(starCost, ruleset);

  // Skills: at most 2 per player, a second skill only on as many players as the tier allows
  // (one fewer per Star Player).
  for (const p of regulars) {
    if (p.statsDiffer) error(`${label(p)} : caractéristiques modifiées, interdit dans ce ruleset.`);
    if (p.boughtSkills.length > ruleset.maxSkillsPerPlayer) {
      error(`${label(p)} : ${p.boughtSkills.length} compétences achetées, ${ruleset.maxSkillsPerPlayer} maximum.`);
    }
    summary.sppSpent += skillsSppCost(p, ruleset);
  }
  summary.stackPlayersUsed = regulars.filter((p) => p.boughtSkills.length >= 2).length;
  const stackAllowed = Math.max(0, teamTier.stackPlayers - stars.length);
  if (summary.stackPlayersUsed > stackAllowed) {
    error(
      `${summary.stackPlayersUsed} joueur(s) avec 2 compétences : ${stackAllowed} maximum` +
        (stars.length ? ` (${teamTier.stackPlayers}, moins 1 par Star Player).` : '.')
    );
  }
  const sppTotal = summary.sppSpent + summary.starTax;
  if (sppTotal > teamTier.spp) {
    error(`Budget de PSP dépassé : ${sppTotal} utilisés${summary.starTax ? ` (dont ${summary.starTax} de taxe Star Players)` : ''} sur ${teamTier.spp}.`);
  } else if (sppTotal < teamTier.spp) {
    warning(`${teamTier.spp - sppTotal} PSP non dépensés (perdus).`);
  }

  // Gold: players at their official cost, sideline, inducements.
  const ind = ruleset.inducements;
  let gold = playersAndSidelineGold(sheet, analysis, roster, ruleset.sideline, error);
  const limited = (count: number | null, max: number, what: string): number => limitedCount(count, max, what, error);
  forbiddenInducements(sheet, ['mascot', 'kegs', 'bribes', 'riotousRookies', 'halflingChef'], error);

  gold += limited(sheet.inducements.mascot, ind.mascot.max, 'mascottes') * ind.mascot.cost;
  gold += limited(sheet.inducements.kegs, ind.kegs.max, "fûts de Blitzer's Best") * ind.kegs.cost;
  const briberyAndCorruption = roster.specialRules.includes('Bribery and Corruption');
  const secretWeaponStar = stars.find((star) => star.secretWeapon);
  const bribesMax = secretWeaponStar
    ? ind.bribes.maxWithSecretWeaponStar
    : briberyAndCorruption
      ? ind.bribes.maxBriberyAndCorruption
      : ind.bribes.max;
  const bribes = sheet.inducements.bribes ?? 0;
  if (bribes > bribesMax) {
    error(`${bribes} pots-de-vin : ${bribesMax} maximum${secretWeaponStar ? ` (${starPlayerNameFr(secretWeaponStar)} a Arme Secrète)` : ''}.`);
  }
  gold += bribes * (briberyAndCorruption ? ind.bribes.costBriberyAndCorruption : ind.bribes.cost);
  const rookies = limited(sheet.inducements.riotousRookies, ind.riotousRookies.max, 'recrues turbulentes');
  if (rookies > 0 && !ind.riotousRookies.races.includes(roster.race)) error('Recrues turbulentes : réservées aux Ogres et aux Snotlings.');
  gold += rookies * ind.riotousRookies.cost;
  gold += limited(sheet.inducements.halflingChef, ind.halflingChef.max, 'cuisiniers halflings') *
    (roster.race === 'Halflings' ? ind.halflingChef.costHalflings : ind.halflingChef.cost);

  summary.goldSpent = gold;
  if (gold > teamTier.gold) error(`Budget d'or dépassé : ${k(gold)} dépensés sur ${k(teamTier.gold)}.`);
  summary.lines = [
    `Or : ${k(gold)} / ${k(teamTier.gold)} · PSP : ${sppTotal} / ${teamTier.spp}` +
      (summary.starTax ? ` (dont ${summary.starTax} de taxe Star Players)` : '') +
      ` · Joueurs à 2 compétences : ${summary.stackPlayersUsed} / ${stackAllowed}`,
  ];

  return { summary, issues };
}

export interface SquadMemberRoster {
  teamId: string;
  /** How to name the team in messages (coach name). */
  label: string;
  race: string | null;
  /** English names. */
  starPlayers: string[];
}

/**
 * Squad-wide rules: every member a different race, and a Star Player hired by one member only.
 * Returns the issues per team id.
 */
export function checkSquadRosters(members: SquadMemberRoster[]): Map<string, RosterSheetIssue[]> {
  const issues = new Map<string, RosterSheetIssue[]>();
  const add = (teamId: string, message: string) => issues.set(teamId, [...(issues.get(teamId) ?? []), { level: 'error', message }]);
  for (const m of members) {
    for (const other of members) {
      if (other.teamId === m.teamId) continue;
      if (m.race && m.race === other.race) add(m.teamId, `Même race (${m.race}) que ${other.label} dans le squad.`);
      for (const name of m.starPlayers) {
        if (other.starPlayers.includes(name)) {
          const star = starPlayerOf(name);
          add(m.teamId, `${star ? starPlayerNameFr(star) : name} est aussi recruté par ${other.label} dans le squad.`);
        }
      }
    }
  }
  return issues;
}

/** For display: a bought skill's cost in SPP. */
export function describeSkillCosts(player: AnalysedPlayer, ruleset: RosterRuleset): string[] {
  return player.boughtSkills.map((skill, i) => {
    const costs = skill.access === 'primary' ? ruleset.skillCost.primary : ruleset.skillCost.secondary;
    return `${skillNameFr(skill.name)} (${costs[Math.min(i, 1)] + (skill.elite ? ruleset.skillCost.eliteExtra : 0)} PSP)`;
  });
}
