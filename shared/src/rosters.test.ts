import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { BB2025_ROSTERS, BB2025_SKILLS, positionNameFr, positionOf, rosterOf, skillAccess, skillNameFr, skillOf } from './rosters';
import { POSITION_NAMES_FR, SKILL_NAMES_FR } from './rosterNamesFr';
import { RACES } from './types';

describe('BB2025 roster data', () => {
  test('every race of the app has a roster, except Skinks (not a BB2025 roster)', () => {
    const missing = RACES.filter((race) => !rosterOf(race));
    assert.deepEqual(missing, ['Skinks']);
    assert.equal(BB2025_ROSTERS.length, RACES.length - 1);
  });

  test('every starting skill or trait is a known skill', () => {
    for (const roster of BB2025_ROSTERS) {
      for (const position of roster.positions) {
        for (const skill of position.skills) {
          assert.ok(skillOf(skill), `${roster.race} / ${position.name}: "${skill}"`);
        }
      }
    }
  });

  test('positions have sane limits; only a few (like the Woodland Fox) can learn no skill', () => {
    for (const roster of BB2025_ROSTERS) {
      assert.ok(roster.positions.length > 0, roster.race);
      for (const p of roster.positions) {
        assert.ok(p.min <= p.max && p.max >= 1 && p.max <= 16, `${roster.race} / ${p.name}`);
        assert.ok(p.cost >= 10000 && p.cost % 5000 === 0, `${roster.race} / ${p.name}: ${p.cost}`);
      }
    }
    assert.deepEqual(positionOf(rosterOf('Gnomes')!, 'Woodland Fox')!.primary, []);
  });

  test('position groups only name positions of their own roster', () => {
    const grouped = BB2025_ROSTERS.filter((r) => r.positionGroups.length > 0).map((r) => r.race);
    assert.deepEqual(grouped, ['Chaos Chosen', 'Chaos Renegade', 'Old World Alliance', 'Underworld Denizens']);
    for (const roster of BB2025_ROSTERS) {
      for (const group of roster.positionGroups) {
        assert.ok(group.positions.length > group.max, `${roster.race}: ${group.note}`);
        for (const name of group.positions) assert.ok(positionOf(roster, name), `${roster.race}: ${name}`);
      }
    }
    assert.equal(rosterOf('Chaos Renegade')!.positionGroups[0].max, 3);
  });

  test('the Elite skills are Block, Dodge, Guard and Mighty Blow', () => {
    assert.deepEqual(
      BB2025_SKILLS.filter((s) => s.elite).map((s) => s.name),
      ['Block', 'Dodge', 'Guard', 'Mighty Blow']
    );
  });
});

describe('roster lookups', () => {
  const goblins = rosterOf('Goblins')!;
  const lineman = positionOf(goblins, 'goblin  LINEMAN')!;

  test('the Goblin Lineman, as in the book', () => {
    assert.equal(lineman.name, 'Goblin Lineman');
    assert.equal(lineman.max, 16);
    assert.equal(lineman.cost, 40000);
    assert.deepEqual(lineman.primary, ['Agility', 'Devious']);
    assert.deepEqual(lineman.secondary, ['General', 'Passing', 'Strength']);
    assert.equal(positionOf(goblins, 'Blitzer'), null);
  });

  test('skillOf ignores case and a trailing "*", and falls back across "(X)" variants', () => {
    assert.equal(skillOf('mighty blow')?.name, 'Mighty Blow');
    assert.equal(skillOf('Loner (4+)')?.name, 'Loner (4+)');
    assert.equal(skillOf('Loner (5+)')?.category, 'Trait');
    assert.equal(skillOf('Stunty*')?.category, 'Trait');
    assert.equal(skillOf('Not A Skill'), null);
  });

  test('skillAccess: primary, secondary, or not at all', () => {
    assert.equal(skillAccess(lineman, skillOf('Sidestep')!), 'primary'); // Agility
    assert.equal(skillAccess(lineman, skillOf('Block')!), 'secondary'); // General
    assert.equal(skillAccess(lineman, skillOf('Stunty')!), null); // trait
    const mutation = BB2025_SKILLS.find((s) => s.category === 'Mutation')!;
    assert.equal(skillAccess(lineman, mutation), null);
  });
});

describe('French names', () => {
  test('every skill, trait and position has a French name', () => {
    const bases = new Set(BB2025_SKILLS.map((s) => s.name.replace(/\s*\(.*\)$/, '')));
    assert.deepEqual([...bases].filter((b) => !SKILL_NAMES_FR[b]), []);
    for (const roster of BB2025_ROSTERS) {
      for (const p of roster.positions) assert.ok(POSITION_NAMES_FR[roster.race]?.[p.name], `${roster.race} / ${p.name}`);
    }
  });

  test('no French name is mistaken for another skill', () => {
    for (const [en, fr] of Object.entries(SKILL_NAMES_FR)) {
      assert.equal(skillOf(fr)?.name.replace(/\s*\(.*\)$/, ''), en, `${fr} should be ${en}`);
    }
  });

  test('skills are found by their French name, accents and case ignored', () => {
    assert.equal(skillOf('Châtaigne')?.name, 'Mighty Blow');
    assert.equal(skillOf('chataigne')?.name, 'Mighty Blow');
    assert.equal(skillOf('Esquive')?.name, 'Dodge');
    assert.equal(skillOf('Défenseur')?.name, 'Defensive');
    assert.equal(skillOf('Glissade Contrôlée')?.name, 'Sidestep');
    assert.equal(skillOf('Timmm–Ber !')?.name, 'Timmm-ber!');
    assert.equal(skillOf('Chaînes et Boulet')?.name, 'Ball & Chain'); // known variant
    assert.equal(skillOf('Minus*')?.name, 'Stunty');
  });

  test('a French parametrised trait finds the same English variant', () => {
    assert.equal(skillOf('Solitaire (4+)')?.name, 'Loner (4+)');
    assert.equal(skillOf('Solitaire (3+)')?.name, 'Loner (3+)');
    assert.equal(skillOf('Animosité (all)')?.name, 'Animosity (all)');
  });

  test('French display names keep the parameter', () => {
    assert.equal(skillNameFr('Loner (4+)'), 'Solitaire (4+)');
    assert.equal(skillNameFr(skillOf('Block')!), 'Blocage');
    assert.equal(skillNameFr('Unknown'), 'Unknown');
  });

  test('positions are found by their French name', () => {
    const goblins = rosterOf('Goblins')!;
    assert.equal(positionOf(goblins, 'Trois-quart Gobelin')?.name, 'Goblin Lineman');
    assert.equal(positionOf(goblins, 'troll entraine')?.name, 'Trained Troll');
    assert.equal(positionNameFr(goblins, positionOf(goblins, 'Doom Diver')!), 'Plongeur de la Mort');
  });
});
