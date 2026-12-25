import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMPTY_INDUCEMENTS, parseRosterSheet, type PdfTextItem, type RosterSheet } from './rosterSheet';
import { analyseRosterSheet } from './rosterSheetAnalysis';
import { checkRosterRuleset, checkSquadRosters, starTaxOf, WC2027_RULESET } from './rosterRulesets';
import { rosterOf, starPlayerOf, starPlayersIn, starPlaysFor, teamLeagueOptions, BB2025_STAR_PLAYERS } from './rosters';
import { STAR_PLAYS_FOR } from './starPlayerLeagues';

const fixture = (name: string): PdfTextItem[] =>
  JSON.parse(readFileSync(join(__dirname, '..', 'test-fixtures', `roster-${name}.json`), 'utf8'));

const linemen = (n: number) => Array.from({ length: n }, () => ({ position: 'Goblin Lineman', ma: 6, st: 2, ag: 3, pa: 4, av: 8, skills: ['Dodge', 'Right Stuff', 'Stunty'], cost: 40000 }));

function sheet(race: string, players: Partial<RosterSheet['players'][number]>[], extra: Partial<RosterSheet> = {}): RosterSheet {
  return {
    source: 'unknown', race, raceLabel: race, league: null, teamName: null, coachName: null, rerolls: 0, apothecary: false,
    assistantCoaches: 0, cheerleaders: 0, dedicatedFans: 0,
    inducements: { ...EMPTY_INDUCEMENTS, mascot: 0, kegs: 0, bribes: 0, riotousRookies: 0, halflingChef: 0 },
    players: players.map((p, i) => ({ number: i + 1, name: null, position: '', ma: null, st: null, ag: null, pa: null, av: null, skills: [], cost: null, ...p })),
    ...extra,
  };
}

const check = (s: RosterSheet) => {
  const analysis = analyseRosterSheet(s);
  const ruleset = checkRosterRuleset(s, analysis, WC2027_RULESET);
  return { analysis, ...ruleset, messages: [...analysis.issues, ...ruleset.issues].map((i) => i.message) };
};

describe('Star Players: data and leagues', () => {
  test('every bbtc.pl Star Player knows who they play for (LRB)', () => {
    assert.deepEqual(BB2025_STAR_PLAYERS.filter((s) => !STAR_PLAYS_FOR[s.name]).map((s) => s.name), []);
  });

  test('French names and pairs', () => {
    assert.equal(starPlayerOf('Gobbo le Noir')?.name, 'The Black Gobbo');
    assert.deepEqual(starPlayersIn('Dribl & Drull (2 vedettes)').map((s) => s.name), ['Dribl', 'Drull']);
    assert.deepEqual(starPlayersIn('Lucien & Valen Swift').map((s) => s.name), ['Lucien Swift', 'Valen Swift']);
  });

  test('a team with two leagues picks one; Norse are Favoured of Khorne only in the Chaos Clash', () => {
    assert.deepEqual(teamLeagueOptions(rosterOf('Goblins')!), [
      { league: 'Badlands Brawl', favour: null },
      { league: 'Underworld Challenge', favour: null },
    ]);
    assert.deepEqual(teamLeagueOptions(rosterOf('Norse')!), [
      { league: 'Chaos Clash', favour: 'Khorne' },
      { league: 'Old World Classic', favour: null },
    ]);
    assert.equal(teamLeagueOptions(rosterOf('Chaos Chosen')!).length, 6); // one god among six
  });

  test('who plays for whom', () => {
    const skitter = starPlayerOf('Skitter Stab-Stab')!;
    const varag = starPlayerOf('Varag Ghoul-Chewer')!;
    const morg = starPlayerOf("Morg 'n' Thorg")!;
    const max = starPlayerOf('Max Spleenripper')!;
    assert.equal(starPlaysFor(skitter, { league: 'Underworld Challenge', favour: null }), true);
    assert.equal(starPlaysFor(skitter, { league: 'Badlands Brawl', favour: null }), false);
    assert.equal(starPlaysFor(varag, { league: 'Badlands Brawl', favour: null }), true);
    assert.equal(starPlaysFor(morg, { league: 'Sylvanian Spotlight', favour: null }), false);
    assert.equal(starPlaysFor(morg, { league: 'Elven Kingdom League', favour: null }), true);
    assert.equal(starPlaysFor(max, { league: 'Chaos Clash', favour: 'Khorne' }), true);
    assert.equal(starPlaysFor(max, { league: 'Old World Classic', favour: null }), false);
  });
});

describe('analyseRosterSheet: league and Star Players', () => {
  test('Goblins: Skitter (Underworld) and Varag (Badlands) together is not possible', () => {
    const { analysis, messages } = check(sheet('Goblins', [...linemen(11), { position: 'Skitter Stab-Stab' }, { position: 'Varag Ghoul-Chewer' }]));
    assert.equal(analysis.league, null);
    assert.ok(messages.some((m) => /ne jouent pas dans la même ligue/.test(m)), messages.join('\n'));
  });

  test('Goblins with Skitter only: the league is deduced', () => {
    const { analysis, messages } = check(sheet('Goblins', [...linemen(11), { position: 'Skitter Stab-Stab' }]));
    assert.equal(analysis.league, 'Underworld Challenge');
    assert.ok(!messages.some((m) => /ligue/.test(m)), messages.join('\n'));
  });

  test('the league printed on the sheet is enforced', () => {
    const { messages } = check(sheet('Goblins', [...linemen(11), { position: 'Varag Ghoul-Chewer' }], { league: 'Underworld Challenge' }));
    assert.ok(messages.includes('Varag Mâche-Goule ne joue pas pour les Goblins en Underworld Challenge.'), messages.join('\n'));
  });

  test('a Star Player who plays for none of the team’s leagues', () => {
    const { messages } = check(sheet('Goblins', [...linemen(11), { position: 'Griff Oberwald' }]));
    assert.ok(messages.some((m) => /^Griff Oberwald ne joue pas pour les Goblins\.$/.test(m)), messages.join('\n'));
  });
});

describe('WC 2027 ruleset', () => {
  test('bbtc.pl sample: 1180k/1180k, 54 + 18 (star tax) = 72/72 SPP, nothing wrong', () => {
    const s = parseRosterSheet(fixture('bbtc'))!;
    const r = check(s);
    assert.equal(r.summary.goldSpent, 1_180_000);
    assert.equal(r.summary.sppSpent, 54);
    assert.equal(r.summary.starTax, 18);
    assert.equal(r.summary.tier?.spp, 72);
    assert.deepEqual(r.messages, []);
  });

  test('maralpin sample: 1135k/1140k, 60/60 SPP', () => {
    const r = check(parseRosterSheet(fixture('maralpin'))!);
    assert.equal(r.summary.goldSpent, 1_135_000);
    assert.equal(r.summary.sppSpent, 60);
    assert.deepEqual(r.messages, []);
  });

  test('star tax brackets', () => {
    assert.equal(starTaxOf(0, WC2027_RULESET), 0);
    assert.equal(starTaxOf(200_000, WC2027_RULESET), 18);
    assert.equal(starTaxOf(250_000, WC2027_RULESET), 24);
    assert.equal(starTaxOf(340_000, WC2027_RULESET), 32);
  });

  test('banned Star Player, too few players, stars not allowed in the tier', () => {
    const goblins = check(sheet('Goblins', [...linemen(10), { position: 'Skitter Stab-Stab' }]));
    assert.ok(goblins.messages.includes('Skitter Stab-Stab est interdit dans ce ruleset.'), goblins.messages.join('\n'));
    assert.ok(goblins.messages.some((m) => /10 joueurs hors Star Players : 11 minimum avant de recruter/.test(m)));
    const humans = check(sheet('Human', [...Array.from({ length: 11 }, () => ({ position: 'Human Lineman' })), { position: 'Griff Oberwald' }]));
    assert.ok(humans.messages.some((m) => /Les Human ne peuvent pas recruter de Star Players/.test(m)), humans.messages.join('\n'));
  });

  test('SPP over budget, too many stacked players, too many skills', () => {
    const lineman = (skills: string[]) => ({ position: 'Goblin Lineman', skills: ['Dodge', 'Right Stuff', 'Stunty', ...skills] });
    const r = check(
      sheet('Goblins', [
        ...linemen(6),
        lineman(['Sidestep', 'Diving Tackle']), // Agility = primary: 6 + 8
        lineman(['Block', 'Wrestle']), // General = secondary: (10 + 2 Elite) + 12
        lineman(['Block', 'Wrestle']),
        lineman(['Block', 'Wrestle']),
        lineman(['Sure Feet', 'Jump up', 'Leap']), // 3 skills: 6 + 8 + 8
      ])
    );
    assert.equal(r.summary.sppSpent, 14 + 3 * 24 + 22);
    assert.ok(r.messages.some((m) => /3 compétences achetées, 2 maximum/.test(m)), r.messages.join('\n'));
    assert.ok(r.messages.some((m) => /5 joueur\(s\) avec 2 compétences : 2 maximum/.test(m)));
    assert.ok(r.messages.includes('Budget de PSP dépassé : 108 utilisés sur 72.'));
  });

  test('bribes: Bribery and Corruption price and limit, capped at 2 with a Secret Weapon star', () => {
    const withBomber = check(sheet('Goblins', [...linemen(11), { position: 'Bomber Dribblesnot' }], { inducements: { ...EMPTY_INDUCEMENTS, mascot: 0, kegs: 0, bribes: 3, riotousRookies: 0, halflingChef: 0 } }));
    assert.ok(withBomber.messages.some((m) => /3 pots-de-vin : 2 maximum \(Boomer|3 pots-de-vin : 2 maximum/.test(m)), withBomber.messages.join('\n'));
    const plain = check(sheet('Goblins', linemen(11), { inducements: { ...EMPTY_INDUCEMENTS, mascot: 0, kegs: 0, bribes: 6, riotousRookies: 0, halflingChef: 0 } }));
    assert.equal(plain.summary.goldSpent, 11 * 40_000 + 6 * 50_000);
    assert.ok(!plain.messages.some((m) => /pots-de-vin/.test(m)));
  });

  test('Halfling Master Chef: 100k for Halflings, 300k for the others', () => {
    const chef = { ...EMPTY_INDUCEMENTS, mascot: 0, kegs: 0, bribes: 0, riotousRookies: 0, halflingChef: 1 };
    const goblins = check(sheet('Goblins', linemen(11), { inducements: chef }));
    assert.equal(goblins.summary.goldSpent, 11 * 40_000 + 300_000);
    const halflings = check(sheet('Halflings', Array.from({ length: 11 }, () => ({ position: 'Halfling Hopeful' })), { inducements: chef }));
    const hopeful = rosterOf('Halflings')!.positions.find((p) => p.name === 'Halfling Hopeful')!.cost;
    assert.equal(halflings.summary.goldSpent, 11 * hopeful + 100_000);
  });

  test('riotous rookies only for Ogres and Snotlings; gold over budget', () => {
    const r = check(sheet('Goblins', linemen(16), { rerolls: 8, inducements: { ...EMPTY_INDUCEMENTS, mascot: 0, kegs: 0, bribes: 0, riotousRookies: 1, halflingChef: 0 } }));
    assert.ok(r.messages.includes('Recrues turbulentes : réservées aux Ogres et aux Snotlings.'), r.messages.join('\n'));
    assert.ok(r.messages.some((m) => /Budget d'or dépassé/.test(m)));
  });
});

describe('squad rules', () => {
  test('no race nor Star Player twice in a squad', () => {
    const issues = checkSquadRosters([
      { teamId: 'a', label: 'Alice', race: 'Goblins', starPlayers: ['Glart Smashrip'] },
      { teamId: 'b', label: 'Bob', race: 'Goblins', starPlayers: [] },
      { teamId: 'c', label: 'Carl', race: 'Skaven', starPlayers: ['Glart Smashrip'] },
    ]);
    assert.deepEqual(issues.get('a')?.map((i) => i.message), [
      'Même race (Goblins) que Bob dans le squad.',
      'Glart Smashrip est aussi recruté par Carl dans le squad.',
    ]);
    assert.deepEqual(issues.get('b')?.map((i) => i.message), ['Même race (Goblins) que Alice dans le squad.']);
    assert.deepEqual(issues.get('c')?.map((i) => i.message), ['Glart Smashrip est aussi recruté par Alice dans le squad.']);
  });
});
