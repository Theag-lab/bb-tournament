import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_INDUCEMENTS, type RosterSheet } from './rosterSheet';
import { analyseRosterSheet } from './rosterSheetAnalysis';
import { checkPicbowlRoster, checkPicbowlSquad, picbowlTierOf, starChoicesOf } from './rosterRulesetPicbowl';
import { checkSquadRuleset, checkTeamRoster } from './rosterRulesetCheck';
import { BB2025_ROSTERS } from './rosterData';
import { rosterOf, starPlayerOf } from './rosters';

/** n players of the race's 0-16 position, the given added skills on the first players (one list each). */
function sheet(race: string, n: number, added: string[][] = [], extra: Partial<RosterSheet> = {}, stars: string[] = []): RosterSheet {
  const position = rosterOf(race)!.positions.find((p) => p.max >= 16)!;
  const players = Array.from({ length: n }, (_, i) => ({ position: position.name, skills: [...position.skills, ...(added[i] ?? [])] }));
  return {
    source: 'unknown', race, raceLabel: race, league: null, teamName: null, coachName: null, rerolls: 0, apothecary: false,
    assistantCoaches: 0, cheerleaders: 0, dedicatedFans: 0,
    inducements: { ...EMPTY_INDUCEMENTS },
    players: [...players, ...stars.map((s) => ({ position: s, skills: [] }))].map((p, i) => ({
      number: i + 1, name: null, ma: null, st: null, ag: null, pa: null, av: null, cost: null, ...p,
    })),
    ...extra,
  };
}

const check = (s: RosterSheet) => {
  const analysis = analyseRosterSheet(s);
  const r = checkPicbowlRoster(s, analysis);
  return { ...r, errors: [...analysis.issues, ...r.issues].filter((i) => i.level === 'error').map((i) => i.message) };
};

// Amazon (tier 1): Eagle Warriors 50k, primary General, secondary Agility/Strength.
const amazonSkills = [['Block'], ['Wrestle'], ['Tackle'], ['Kick'], ['Fend'], ['Pro']];

describe('Picbowl 4: one team', () => {
  test('every BB2025 roster has a tier', () => {
    assert.deepEqual(BB2025_ROSTERS.filter((r) => !picbowlTierOf(r.race)).map((r) => r.race), []);
    assert.equal(picbowlTierOf('Night Goblins')?.tier, 3);
  });

  test('tier 1: 6 skills, max 2 Elite and 1 secondary, no stacking', () => {
    const ok = check(sheet('Amazon', 11, amazonSkills));
    assert.deepEqual(ok.errors, []);
    assert.equal(ok.summary.tierName, 'Tiers 1');
    assert.match(ok.summary.lines[0], /Compétences : 6 \/ 6 \(Élite 1 \/ 2, secondaires 0 \/ 1\)/);

    const ko = check(sheet('Amazon', 11, [['Block', 'Wrestle'], ['Guard'], ['Mighty Blow'], ['Sidestep'], ['Tackle'], ['Kick']]));
    assert.ok(ko.errors.some((m) => /2 compétences, pas de cumul hors tiers 5/.test(m)), ko.errors.join('\n'));
    assert.ok(ko.errors.includes('7 compétences ajoutées : 6 maximum en tiers 1.'));
    assert.ok(ko.errors.includes('3 compétences Élite : 2 maximum en tiers 1.'));
    assert.ok(ko.errors.some((m) => m.startsWith('3 compétence(s) secondaire(s) + 1 cumul(s) : 1 maximum en tiers 1')), ko.errors.join('\n'));
    const secondaries = check(sheet('Amazon', 11, [['Block'], ['Guard'], ['Sidestep'], ['Tackle'], ['Kick'], ['Fend']]));
    assert.deepEqual(secondaries.errors, ['2 compétences secondaires : 1 maximum en tiers 1.']); // Guard, Sidestep
  });

  test('tier 5: stacking allowed, each stack takes a secondary slot', () => {
    // Goblin Linemen: secondary General (Block), Passing, Strength.
    const ok = check(sheet('Goblins', 11, [['Sure Feet', 'Sprint'], ['Jump Up', 'Sidestep'], ['Block'], ['Leap'], ['Catch'], ['Sneaky Git'], ['Diving Tackle']]));
    assert.deepEqual(ok.errors, []);
    const ko = check(sheet('Goblins', 11, [['Sure Feet', 'Sprint'], ['Jump Up', 'Sidestep'], ['Block'], ['Tackle'], ['Catch']]));
    assert.ok(ko.errors.includes("2 compétence(s) secondaire(s) + 2 cumul(s) : 3 maximum en tiers 5 (chaque cumul prend la place d'une secondaire)."), ko.errors.join('\n'));
  });

  test('Star Players: one choice per pair, one skill fewer each, mega-stars in tier 5 only', () => {
    assert.equal(starChoicesOf([starPlayerOf('Dribl')!, starPlayerOf('Drull')!]), 1);
    const r = check(sheet('Human', 11, [['Block'], ['Tackle'], ['Wrestle'], ['Kick'], ['Fend'], ['Pro'], ['Dauntless']], {}, ['Griff Oberwald']));
    assert.ok(r.errors.includes('Griff Oberwald est une méga-star, réservée aux équipes de tiers 5.'), r.errors.join('\n'));
    assert.ok(r.errors.includes('7 compétences ajoutées : 6 maximum en tiers 2 (7, moins 1 par Star Player).'), r.errors.join('\n'));
  });

  test('inducements: Picbowl list and prices, the others refused', () => {
    const r = check(sheet('Amazon', 11, amazonSkills, {
      inducements: { ...EMPTY_INDUCEMENTS, mascot: 1, weatherMage: 1, wanderingApothecaries: 2, plagueDoctor: 1, biasedReferee: 1 },
    }));
    assert.ok(r.errors.includes("Coup de pouce non autorisé dans ce ruleset : mascotte d'équipe."), r.errors.join('\n'));
    assert.ok(r.errors.includes('Médecin de la peste : réservé aux équipes Favoris de Nurgle.'));
    assert.equal(r.summary.goldSpent, 11 * 50_000 + 25_000 + 2 * 100_000 + 100_000 + 120_000);
  });
});

describe('Picbowl 4: the squad', () => {
  // Amazon (tier 1, share 20k) + Goblins (tier 5, share 100k): bonus 120k.
  const amazon = (extra: Partial<RosterSheet>) => checkTeamRoster('picbowl4', sheet('Amazon', 11, amazonSkills, extra), analyseRosterSheet(sheet('Amazon', 11, amazonSkills, extra)));
  // 11 × 50k + 8 re-rolls × 60k + apothecary 50k + 6 assistants = 1 140k: 40k of the bonus.
  const amazon1140 = amazon({ rerolls: 8, apothecary: true, assistantCoaches: 6 });
  const goblins1120 = check(sheet('Goblins', 16, [], { rerolls: 8 })); // 640k + 480k

  const squad = (amazonGold: number | null, goblinsGold: number | null) =>
    checkPicbowlSquad([
      { teamId: 'a', label: 'Alice', race: 'Amazon', goldSpent: amazonGold },
      { teamId: 'g', label: 'Gaby', race: 'Goblins', goldSpent: goblinsGold },
    ]);

  test('shared gold: who takes from whom', () => {
    assert.equal(amazon1140.summary.goldSpent, 1_140_000);
    assert.equal(goblins1120.summary.goldSpent, 1_120_000);
    const r = squad(1_140_000, 1_120_000);
    assert.deepEqual(r.get('a')!.issues, []);
    assert.deepEqual(r.get('a')!.lines, [
      "Or d'équipe : bonus de 120k (tiers 1 + tiers 5) · utilisé : 40k par vous, 20k par Gaby · reste 60k",
      'Vous prenez 20k sur la part de Gaby (votre tiers vous donne 20k).',
    ]);
    assert.equal(r.get('g')!.lines[1], 'Vous laissez 80k de votre part à Alice (votre tiers vous donne 100k).');
  });

  test('the lower tier uses strictly less than half the bonus; total within the bonus', () => {
    const half = squad(1_160_000, 1_100_000);
    assert.ok(half.get('a')!.issues.some((i) => /strictement moins de bonus que Gaby, donc moins de 60k \(vous utilisez 60k\)/.test(i.message)));
    assert.deepEqual(half.get('g')!.issues, []);
    const over = squad(1_150_000, 1_180_000);
    for (const id of ['a', 'g']) assert.ok(over.get(id)!.issues.some((i) => /Or d'équipe dépassé : 130k de bonus utilisés/.test(i.message)));
  });

  test('tier sum of at least 4, teammate missing or not read yet', () => {
    const strong = checkPicbowlSquad([
      { teamId: 'a', label: 'Alice', race: 'Amazon', goldSpent: 1_100_000 },
      { teamId: 'h', label: 'Hugo', race: 'Human', goldSpent: 1_100_000 },
    ]);
    assert.ok(strong.get('a')!.issues.some((i) => i.message === "Tiers 1 + tiers 2 = 3 : la somme des tiers du squad doit être d'au moins 4."));
    const alone = checkPicbowlSquad([{ teamId: 'a', label: 'Alice', race: 'Amazon', goldSpent: 1_100_000 }]);
    assert.equal(alone.get('a')!.issues[0].level, 'error');
    const waiting = squad(1_140_000, null);
    assert.ok(waiting.get('a')!.issues.every((i) => i.level === 'warning'));
    assert.match(waiting.get('a')!.lines[0], /roster de Gaby pas encore lu/);
  });

  test('checkSquadRuleset adds the common squad rules (same race)', () => {
    const r = checkSquadRuleset('picbowl4', [
      { teamId: 'a', label: 'Alice', race: 'Goblins', starPlayers: [], goldSpent: 1_100_000 },
      { teamId: 'b', label: 'Bob', race: 'Goblins', starPlayers: [], goldSpent: 1_100_000 },
    ]);
    assert.ok(r.get('a')!.issues.some((i) => /Même race \(Goblins\) que Bob/.test(i.message)));
  });
});
