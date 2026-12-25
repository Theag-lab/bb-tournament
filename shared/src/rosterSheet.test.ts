import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMPTY_INDUCEMENTS, parseGold, parseRosterSheet, raceOf, type PdfTextItem, type RosterSheet } from './rosterSheet';
import { analyseRosterSheet } from './rosterSheetAnalysis';

// Text items of the first page of two real sheets, extracted with pdf.js (backend/src/rosterPdf.ts).
const fixture = (name: string): PdfTextItem[] =>
  JSON.parse(readFileSync(join(__dirname, '..', 'test-fixtures', `roster-${name}.json`), 'utf8'));

describe('parseRosterSheet — bbtc.pl export (English)', () => {
  const sheet = parseRosterSheet(fixture('bbtc'))!;

  test('header: race, coach, sideline, inducements', () => {
    assert.equal(sheet.source, 'bbtc');
    assert.equal(sheet.race, 'Goblins');
    assert.equal(sheet.raceLabel, 'Goblin');
    assert.equal(sheet.league, 'Underworld Challenge');
    assert.equal(sheet.coachName, 'Theag');
    assert.equal(sheet.teamName, null);
    assert.equal(sheet.rerolls, 2);
    assert.equal(sheet.apothecary, false);
    assert.equal(sheet.assistantCoaches, 0);
    assert.equal(sheet.cheerleaders, 0);
    assert.equal(sheet.dedicatedFans, 0);
    assert.equal(sheet.inducements.bribes, 2);
    assert.equal(sheet.inducements.mascot, null);
  });

  test('the 15 players, with skills wrapped over two lines and no Star Player special rule', () => {
    assert.equal(sheet.players.length, 15);
    assert.deepEqual(sheet.players[0], {
      number: 1,
      name: null,
      position: 'Glart Smashrip',
      ma: 5,
      st: 4,
      ag: 4,
      pa: 6,
      av: 9,
      skills: ['Block', 'Claws', 'Grab', 'Juggernaut', 'Loner (4+)', 'Stand Firm'],
      cost: 175000,
    });
    assert.deepEqual(sheet.players[1].skills, [
      'Always Hungry', 'Mighty Blow', 'Projectile Vomit', 'Really Stupid', 'Regeneration', 'Throw Team-mate', 'Block', 'Leader',
    ]);
    assert.equal(sheet.players[4].pa, null); // Fanatic: "-"
    assert.equal(sheet.players[13].position, "'Ooligan");
    assert.deepEqual(sheet.players[13].skills.slice(-2), ['Taunt', 'Quick Foul']);
    assert.equal(sheet.players[14].number, 15);
    // 960k of players + 2 re-rolls (120k) + 2 bribes at the Bribery and Corruption price (100k) = 1180k, as printed.
    assert.equal(sheet.players.reduce((sum, p) => sum + (p.cost ?? 0), 0), 960000);
  });
});

describe('parseRosterSheet — maralpin sheet (French, glyph-split text)', () => {
  const sheet = parseRosterSheet(fixture('maralpin'))!;

  test('header: race, coach, team, boxes with the value under the label', () => {
    assert.equal(sheet.source, 'maralpin');
    assert.equal(sheet.race, 'Night Goblins');
    assert.equal(sheet.raceLabel, 'Gobelins de la Nuit');
    assert.equal(sheet.league, null);
    assert.equal(sheet.coachName, 'test');
    assert.equal(sheet.teamName, 'Test');
    assert.equal(sheet.rerolls, 2);
    assert.equal(sheet.apothecary, true);
    assert.deepEqual(sheet.inducements, { ...EMPTY_INDUCEMENTS, mascot: 1, kegs: 0, bribes: 0, riotousRookies: 0, halflingChef: 0 });
  });

  test('the 14 players, "(8 PSP)" notes and "*" removed', () => {
    assert.equal(sheet.players.length, 14);
    assert.equal(sheet.players[0].position, 'Troll Entraîné');
    assert.deepEqual(sheet.players[0].skills.slice(-2), ['Lancer de Coéquipier', 'Garde']);
    assert.equal(sheet.players[0].cost, 115000);
    assert.equal(sheet.players[9].position, 'Trois-quart Gobelin de la Nuit');
    assert.equal(sheet.players[1].pa, null); // "–"
  });
});

describe('analyseRosterSheet', () => {
  test('bbtc.pl: bought skills found, the Star Player recognised', () => {
    const a = analyseRosterSheet(parseRosterSheet(fixture('bbtc'))!, 'Goblins');
    assert.equal(a.race, 'Goblins');
    const bought = a.players.filter((p) => p.boughtSkills.length).map((p) => [p.number, p.boughtSkills.map((b) => `${b.name}:${b.access}`)]);
    assert.deepEqual(bought, [
      [2, ['Block:secondary', 'Leader:secondary']],
      [3, ['Block:secondary']],
      [5, ['Block:secondary']],
      [14, ['Quick Foul:primary']],
    ]);
    assert.equal(a.players[0].position, null);
    assert.deepEqual(a.players[0].starPlayers, ['Glart Smashrip']);
    assert.equal(a.players[0].officialCost, 175000);
    assert.deepEqual(a.issues, []);
  });

  test('maralpin: French names matched, primary/secondary/Elite as on the sheet', () => {
    const a = analyseRosterSheet(parseRosterSheet(fixture('maralpin'))!);
    const bought = a.players.filter((p) => p.boughtSkills.length).map((p) => [p.position, p.boughtSkills.map((b) => `${b.name}:${b.access}${b.elite ? ':elite' : ''}`)]);
    assert.deepEqual(bought, [
      ['Trained Troll', ['Guard:primary:elite']], // "Garde* (8 PSP)"
      ['Cave Squig', ['Block:secondary:elite']], // "Blocage* (12 PSP)"
      ['Cave Squig', ['Wrestle:secondary']], // "Lutte (10 PSP)"
      ['Squig Wrangler', ['Mighty Blow:primary:elite']],
      ['Squig Hopper', ['Block:secondary:elite']],
      ['Squig Hopper', ['Leader:secondary']],
    ]);
    assert.deepEqual(a.issues, []);
  });

  test('a sheet of another race than registered is an error', () => {
    const a = analyseRosterSheet(parseRosterSheet(fixture('maralpin'))!, 'Goblins');
    assert.ok(a.issues.some((i) => i.level === 'error' && /inscrit en Goblins/.test(i.message)));
  });

  const sheetWith = (players: Partial<RosterSheet['players'][number]>[], race: string | null = 'Goblins'): RosterSheet => ({
    source: 'unknown', race, raceLabel: race, league: null, teamName: null, coachName: null, rerolls: null, apothecary: null,
    assistantCoaches: null, cheerleaders: null, dedicatedFans: null,
    inducements: { ...EMPTY_INDUCEMENTS, mascot: null, kegs: null, bribes: null, riotousRookies: null, halflingChef: null },
    players: players.map((p, i) => ({ number: i + 1, name: null, position: '', ma: null, st: null, ag: null, pa: null, av: null, skills: [], cost: null, ...p })),
  });

  test('position over its limit, skill out of reach, edited stats, unknown skill', () => {
    const a = analyseRosterSheet(
      sheetWith([
        { position: 'Doom Diver', skills: ['Dodge', 'Right Stuff', 'Stunty', 'Swoop'] },
        { position: 'Doom Diver', skills: ['Dodge', 'Right Stuff', 'Stunty', 'Swoop', 'Claws', 'Wibble'] },
        { position: 'Goblin Lineman', ma: 7, st: 2, ag: 3, pa: 4, av: 8, skills: ['Dodge', 'Right Stuff', 'Stunty'] },
      ])
    );
    const messages = a.issues.map((i) => i.message);
    assert.ok(messages.includes('Plongeur de la Mort : 2 joueurs pour 1 maximum.'), messages.join('\n'));
    assert.ok(messages.some((m) => /Griffes n'est accessible ni en primaire ni en secondaire/.test(m)));
    assert.ok(a.issues.some((i) => i.level === 'error' && /compétence inconnue « Wibble »/.test(i.message)));
    assert.ok(messages.some((m) => /n°3 .*caractéristiques différentes/.test(m)));
  });

  test('a limit shared by several positions (Chaos Chosen: a single Big Guy)', () => {
    const a = analyseRosterSheet(sheetWith([{ position: 'Minotaur' }, { position: 'Troll' }], 'Chaos Chosen'));
    assert.ok(a.issues.some((i) => /2 joueurs parmi Minotaur, Ogre, Troll pour 1 maximum/.test(i.message)));
  });

  test('the race is guessed from the positions when not printed', () => {
    const a = analyseRosterSheet(sheetWith([{ position: 'Squigalier' }, { position: 'Maître-squig' }], null));
    assert.equal(a.race, 'Night Goblins');
    assert.equal(a.raceGuessed, true);
  });
});

describe('helpers', () => {
  test('parseGold', () => {
    assert.equal(parseGold('175k'), 175000);
    assert.equal(parseGold('115 k'), 115000);
    assert.equal(parseGold('1 135 k'), 1135000);
    assert.equal(parseGold('50000'), 50000);
    assert.equal(parseGold('abc'), null);
  });

  test('raceOf: app, bbtc.pl and French names', () => {
    assert.equal(raceOf('Goblin'), 'Goblins');
    assert.equal(raceOf('Gobelins de la Nuit'), 'Night Goblins');
    assert.equal(raceOf('Élus du Chaos'), 'Chaos Chosen');
    assert.equal(raceOf('Old World Alliance'), 'Old World Alliance');
    assert.equal(raceOf('Coach'), null);
  });
});

test('a skill wrapped onto the next line stays one skill (bbtc.pl, « Thick » / « Skull »)', () => {
  const sheet = parseRosterSheet(fixture('bbtc-wood-elf'))!;
  const treeman = sheet.players.find((p) => p.number === 12)!;
  assert.deepEqual(treeman.skills, ['Loner (4+)', 'Mighty Blow', 'Stand Firm', 'Strong Arm', 'Take Root', 'Thick Skull', 'Throw Team-mate']);
  assert.deepEqual(sheet.players.find((p) => p.number === 11)!.skills, ['Pass', 'Safe Pair of Hands', 'Leader']);
});
