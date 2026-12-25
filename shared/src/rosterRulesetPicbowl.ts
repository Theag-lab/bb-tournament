/**
 * Picbowl 4: squads of 2 coaches. Each race has a tier (1 = strongest … 5); the squad's two tiers
 * add up to at least 4. Every roster has 1 100 000 gp, and the squad shares a bonus of 20 000 gp
 * per tier point, split between the two teams so that the lower-tier team gets strictly less than
 * the other. Skills are not bought: each tier gives a number of skills (with an Elite and a
 * secondary cap), one fewer per Star Player choice; no stacking except in tier 5, where each
 * stack takes the place of a secondary skill.
 */
import type { RosterSheet } from './rosterSheet';
import type { RosterSheetAnalysis, RosterSheetIssue } from './rosterSheetAnalysis';
import { rosterOf, starPlayerNameFr, starPlayerOf, type RosterDefinition, type StarPlayerDefinition } from './rosters';
import {
  BB2025_SIDELINE,
  forbiddenInducements,
  k,
  label,
  limitedCount,
  playersAndSidelineGold,
  type RulesetCheck,
  type RulesetSummary,
} from './rosterRulesets';

export interface PicbowlTier {
  tier: number;
  races: string[];
  skills: number;
  maxElite: number;
  maxSecondary: number;
  maxStarChoices: number;
  /** A second skill on a player (each one takes the place of a secondary skill). */
  stacking: boolean;
  megaStars: boolean;
}

const picbowlTier = (tier: number, races: string[], skills: number, maxElite: number, maxSecondary: number): PicbowlTier => ({
  tier,
  races,
  skills,
  maxElite,
  maxSecondary,
  maxStarChoices: tier <= 3 ? 1 : 2,
  stacking: tier === 5,
  megaStars: tier === 5,
});

export const PICBOWL4_RULESET = {
  name: "Picbowl 4 (squads de 2, or d'équipe partagé)",
  squadSize: 2,
  minTierSum: 4,
  baseGold: 1_100_000,
  bonusPerTierPoint: 20_000,
  minPlayers: 11,
  maxPlayers: 16,
  tiers: [
    picbowlTier(1, ['Amazon', 'Dark Elf', 'Lizardmen', 'Wood Elf', 'Old World Alliance', 'High Elf'], 6, 2, 1),
    picbowlTier(2, ['Vampire', 'Skaven', 'Orc', 'Underworld Denizens', 'Necromantic Horror', 'Human', 'Shambling Undead'], 7, 3, 1),
    // Night Goblins aren't in the Picbowl list: tier 3 with the Snotlings (organiser, 2026-12-25).
    picbowlTier(3, ['Dwarf', 'Tomb Kings', 'Elven Union', 'Chaos Dwarf', 'Nurgle', 'Norse', 'Snotlings', 'Night Goblins'], 7, 4, 2),
    picbowlTier(4, ['Black Orc', 'Khorne', 'Chaos Chosen', 'Chaos Renegade', 'Slann', 'Imperial Nobility', 'Bretonnia'], 8, 4, 2),
    picbowlTier(5, ['Goblins', 'Halflings', 'Ogres', 'Gnomes'], 9, 5, 3),
  ] as PicbowlTier[],
  /** Rulebook p. 113: tier 5 only. */
  megaStars: ['Griff Oberwald', "H'thark the Unstoppable", "Morg 'n' Thorg", 'Hakflem Skuttlespike', "Ivan 'the Animal' Deathshroud"],
  /** Hired together, one Star Player choice. */
  starPairs: [
    ['Lucien Swift', 'Valen Swift'],
    ['Dribl', 'Drull'],
    ['Grak', 'Crumbleberry'],
  ],
  sideline: BB2025_SIDELINE,
};

export function picbowlTierOf(race: string | null): PicbowlTier | null {
  return race ? PICBOWL4_RULESET.tiers.find((t) => t.races.includes(race)) ?? null : null;
}

/** Star Player choices: a pair (Swift twins, Dribl & Drull, Grak & Crumbleberry) is one. */
export function starChoicesOf(stars: StarPlayerDefinition[]): number {
  const names = new Set(stars.map((s) => s.name));
  let choices = names.size;
  for (const [a, b] of PICBOWL4_RULESET.starPairs) if (names.has(a) && names.has(b)) choices--;
  return choices;
}

const hasRule = (roster: RosterDefinition, text: string): boolean => roster.specialRules.some((r) => r.includes(text));

/** Gold of the inducements Picbowl allows (Blood Bowl 2025 prices), with their limits. */
function inducementsGold(sheet: RosterSheet, roster: RosterDefinition, error: (m: string) => void): number {
  const ind = sheet.inducements;
  const bribery = hasRule(roster, 'Bribery and Corruption');
  const limited = (count: number | null, max: number, what: string) => limitedCount(count, max, what, error);
  const requires = (count: number, ok: boolean, message: string) => {
    if (count > 0 && !ok) error(message);
    return count;
  };
  let gold = 0;
  gold += limited(ind.weatherMage, 1, 'mages météo') * 25_000;
  gold += limited(ind.kegs, 2, 'fûts de Blitz Premium') * 50_000;
  gold += limited(ind.bribes, bribery ? 6 : 3, 'pots-de-vin') * (bribery ? 50_000 : 100_000);
  gold +=
    requires(limited(ind.wanderingApothecaries, 2, 'apothicaires ambulants'), roster.apothecary, `Apothicaire ambulant : les ${roster.race} ne peuvent pas avoir d'apothicaire.`) *
    100_000;
  gold +=
    requires(limited(ind.mortuaryAssistant, 1, 'assistants funéraires'), hasRule(roster, 'Masters of Undeath'), 'Assistant funéraire : réservé aux équipes Maîtres de la Non-vie.') *
    100_000;
  gold +=
    requires(limited(ind.plagueDoctor, 1, 'médecins de la peste'), hasRule(roster, 'Nurgle'), 'Médecin de la peste : réservé aux équipes Favoris de Nurgle.') *
    100_000;
  gold += limited(ind.halflingChef, 1, 'chefs cuistots halflings') * (roster.race === 'Halflings' ? 100_000 : 300_000);
  gold +=
    requires(limited(ind.riotousRookies, 1, 'débutants déchaînés'), hasRule(roster, 'Low Cost Linemen'), 'Débutants déchaînés : réservés aux équipes Trois-quarts à Vil Prix.') *
    150_000;
  gold += limited(ind.biasedReferee, 1, 'arbitres partiaux') * (bribery ? 80_000 : 120_000);
  forbiddenInducements(
    sheet,
    ['weatherMage', 'kegs', 'bribes', 'wanderingApothecaries', 'mortuaryAssistant', 'plagueDoctor', 'halflingChef', 'riotousRookies', 'biasedReferee'],
    error
  );
  return gold;
}

/** One team's sheet against Picbowl 4; the shared gold is checked per squad (checkPicbowlSquad). */
export function checkPicbowlRoster(sheet: RosterSheet, analysis: RosterSheetAnalysis): RulesetCheck {
  const rules = PICBOWL4_RULESET;
  const issues: RosterSheetIssue[] = [];
  const error = (message: string) => issues.push({ level: 'error', message });
  const warning = (message: string) => issues.push({ level: 'warning', message });
  const roster = analysis.race ? rosterOf(analysis.race) : null;
  const tier = picbowlTierOf(analysis.race);
  const summary: RulesetSummary = {
    rulesetName: rules.name,
    tierName: tier ? `Tiers ${tier.tier}` : null,
    lines: [],
    tier: null,
    goldSpent: 0,
    sppSpent: 0,
    starTax: 0,
    stackPlayersUsed: 0,
    starPlayers: analysis.players.flatMap((p) => p.starPlayers),
  };
  if (!roster || !tier) {
    if (analysis.race) error(`Race ${analysis.race} absente du tableau des tiers de ce ruleset.`);
    return { summary, issues };
  }

  // Players.
  const regulars = analysis.players.filter((p) => p.starPlayers.length === 0);
  const stars = summary.starPlayers.map((name) => starPlayerOf(name)).filter((s): s is StarPlayerDefinition => !!s);
  if (regulars.length < rules.minPlayers) {
    error(`${regulars.length} joueurs hors Star Players : ${rules.minPlayers} minimum.`);
  }
  if (regulars.length + stars.length > rules.maxPlayers) {
    error(`${regulars.length + stars.length} joueurs : ${rules.maxPlayers} maximum.`);
  }

  // Star Players: 1 choice in tiers 1-3, 2 in tiers 4-5; mega-stars in tier 5 only.
  const starChoices = starChoicesOf(stars);
  if (starChoices > tier.maxStarChoices) {
    error(`${starChoices} Star Players : ${tier.maxStarChoices} maximum en tiers ${tier.tier} (une paire compte pour un).`);
  }
  for (const star of stars) {
    if (!tier.megaStars && rules.megaStars.includes(star.name)) {
      error(`${starPlayerNameFr(star)} est une méga-star, réservée aux équipes de tiers 5.`);
    }
  }

  // Skills: counted, not bought. One fewer per Star Player choice.
  const allowed = Math.max(0, tier.skills - starChoices);
  let total = 0;
  let elite = 0;
  let secondary = 0;
  for (const p of regulars) {
    if (p.statsDiffer) error(`${label(p)} : caractéristiques modifiées, interdit dans ce ruleset.`);
    const n = p.boughtSkills.length;
    total += n;
    elite += p.boughtSkills.filter((s) => s.elite).length;
    secondary += p.boughtSkills.filter((s) => s.access === 'secondary').length;
    if (n > 1) summary.stackPlayersUsed++;
    if (n > 1 && !tier.stacking) error(`${label(p)} : ${n} compétences, pas de cumul hors tiers 5.`);
    if (n > 2) error(`${label(p)} : ${n} compétences, 2 maximum.`);
  }
  const stacks = regulars.reduce((sum, p) => sum + Math.max(0, p.boughtSkills.length - 1), 0);
  if (total > allowed) {
    error(
      `${total} compétences ajoutées : ${allowed} maximum en tiers ${tier.tier}` +
        (starChoices ? ` (${tier.skills}, moins 1 par Star Player).` : '.')
    );
  } else if (total < allowed) {
    warning(`${allowed - total} compétence(s) non attribuée(s) sur ${allowed}.`);
  }
  if (elite > tier.maxElite) error(`${elite} compétences Élite : ${tier.maxElite} maximum en tiers ${tier.tier}.`);
  if (secondary + stacks > tier.maxSecondary) {
    error(
      stacks
        ? `${secondary} compétence(s) secondaire(s) + ${stacks} cumul(s) : ${tier.maxSecondary} maximum en tiers ${tier.tier} (chaque cumul prend la place d'une secondaire).`
        : `${secondary} compétences secondaires : ${tier.maxSecondary} maximum en tiers ${tier.tier}.`
    );
  }

  // Gold (the squad bonus is checked with the teammate).
  summary.goldSpent = playersAndSidelineGold(sheet, analysis, roster, rules.sideline, error) + inducementsGold(sheet, roster, error);

  summary.lines = [
    `Tiers ${tier.tier} · Compétences : ${total} / ${allowed} (Élite ${elite} / ${tier.maxElite}, secondaires ${secondary}` +
      (stacks ? ` + ${stacks} cumul(s)` : '') +
      ` / ${tier.maxSecondary}) · Star Players : ${starChoices} / ${tier.maxStarChoices}`,
    `Or dépensé : ${k(summary.goldSpent)} (base ${k(rules.baseGold)}, bonus d'équipe utilisé : ${k(Math.max(0, summary.goldSpent - rules.baseGold))})`,
  ];
  return { summary, issues };
}

export interface PicbowlSquadMember {
  teamId: string;
  /** Coach name, for messages. */
  label: string;
  /** Race read on the sheet, else the registered one. */
  race: string | null;
  /** Gold spent per the team's sheet, or null when no sheet was read yet. */
  goldSpent: number | null;
}

export interface SquadRulesetResult {
  issues: RosterSheetIssue[];
  lines: string[];
}

/**
 * The squad rules: 2 coaches, tiers adding up to 4 or more, and the shared gold bonus — total used
 * within the bonus, and the lower-tier team using strictly less than the other (possible exactly
 * when it uses less than half of the bonus). Each team is told how much of the bonus it uses, and
 * whether it takes some of its teammate's share or leaves some of its own (share = its tier ×
 * 20 000 gp).
 */
export function checkPicbowlSquad(members: PicbowlSquadMember[]): Map<string, SquadRulesetResult> {
  const rules = PICBOWL4_RULESET;
  const results = new Map<string, SquadRulesetResult>(members.map((m) => [m.teamId, { issues: [], lines: [] }]));
  const error = (teamId: string, message: string) => results.get(teamId)!.issues.push({ level: 'error', message });
  const warning = (teamId: string, message: string) => results.get(teamId)!.issues.push({ level: 'warning', message });

  if (members.length !== rules.squadSize) {
    for (const m of members) {
      error(
        m.teamId,
        members.length < rules.squadSize
          ? "Coéquipier pas encore inscrit : l'or d'équipe ne peut pas être vérifié."
          : `Le squad compte ${members.length} coachs : ce ruleset se joue à ${rules.squadSize}.`
      );
    }
    return results;
  }

  const [a, b] = members;
  const tierA = picbowlTierOf(a.race);
  const tierB = picbowlTierOf(b.race);
  if (!tierA || !tierB) return results; // Unknown race: already an error on that team.

  const tierSum = tierA.tier + tierB.tier;
  if (tierSum < rules.minTierSum) {
    for (const m of members) {
      error(m.teamId, `Tiers ${tierA.tier} + tiers ${tierB.tier} = ${tierSum} : la somme des tiers du squad doit être d'au moins ${rules.minTierSum}.`);
    }
  }

  const bonus = tierSum * rules.bonusPerTierPoint;
  const used = (m: PicbowlSquadMember) => Math.max(0, (m.goldSpent ?? 0) - rules.baseGold);
  const totalUsed = used(a) + used(b);
  for (const [me, mate, myTier, mateTier] of [
    [a, b, tierA, tierB],
    [b, a, tierB, tierA],
  ] as const) {
    const lines = results.get(me.teamId)!.lines;
    const share = myTier.tier * rules.bonusPerTierPoint;
    const mine = used(me);
    lines.push(
      `Or d'équipe : bonus de ${k(bonus)} (tiers ${myTier.tier} + tiers ${mateTier.tier}) · utilisé : ${k(mine)} par vous, ` +
        (mate.goldSpent === null ? `roster de ${mate.label} pas encore lu` : `${k(used(mate))} par ${mate.label}`) +
        (totalUsed <= bonus ? ` · reste ${k(bonus - totalUsed)}` : '')
    );
    lines.push(
      mine > share
        ? `Vous prenez ${k(mine - share)} sur la part de ${mate.label} (votre tiers vous donne ${k(share)}).`
        : mine < share
          ? `Vous laissez ${k(share - mine)} de votre part à ${mate.label} (votre tiers vous donne ${k(share)}).`
          : `Vous utilisez exactement la part de votre tiers (${k(share)}).`
    );
    if (mate.goldSpent === null) warning(me.teamId, `Roster de ${mate.label} pas encore lu : son or n'est pas encore compté dans le bonus d'équipe.`);
    if (totalUsed > bonus) {
      error(me.teamId, `Or d'équipe dépassé : ${k(totalUsed)} de bonus utilisés (vous ${k(mine)}, ${mate.label} ${k(used(mate))}) sur ${k(bonus)}.`);
    }
    // The lower tier gets strictly less of the bonus than the higher one: under half of it.
    if (myTier.tier < mateTier.tier && mine * 2 >= bonus) {
      error(
        me.teamId,
        `Votre tiers (${myTier.tier}) est plus petit que celui de ${mate.label} (${mateTier.tier}) : vous devez utiliser strictement moins de bonus que ${mate.label}, donc moins de ${k(bonus / 2)} (vous utilisez ${k(mine)}).`
      );
    }
  }
  return results;
}
