#!/usr/bin/env node
// Regenerates shared/src/rosterData.ts from bbtc.pl (Blood Bowl Team Creator), the BB2025 rosters
// and skill list shared by every ruleset: positions (0-N limits, cost, stats, starting skills,
// primary/secondary skill categories), team re-roll cost, apothecary, each skill's category and
// Elite flag, and the Star Players (cost, stats, Secret Weapon, and which rosters bbtc.pl lets hire
// each — which leagues they play for comes from the LRB, see build-star-leagues.mjs). A Star
// Player can't be given skills, so theirs aren't kept, except Secret Weapon (it caps bribes).
// Ruleset-specific limits (budgets, SPP, stacks, banned stars…) are not here.
//
//   node shared/scripts/fetch-bbtc-rosters.mjs
//
// Plain GET requests on public, static pages (2, then one "Roster details" page per roster, one
// after the other); no dependency.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const ROSTERS_URL = 'https://bbtc.pl/roster/bb2025';
const SKILLS_URL = 'https://bbtc.pl/resources/bb2025/skills';
const OUT = fileURLToPath(new URL('../src/rosterData.ts', import.meta.url));
const LINKS_OUT = fileURLToPath(new URL('../src/bbtcLinks.ts', import.meta.url));

// bbtc.pl roster name -> this app's RACES entry.
const RACE_NAMES = {
  Bretonnian: 'Bretonnia',
  Gnome: 'Gnomes',
  Goblin: 'Goblins',
  Halfling: 'Halflings',
  Ogre: 'Ogres',
  Snotling: 'Snotlings',
};

const WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

const CATEGORY_LETTERS = { G: 'General', A: 'Agility', S: 'Strength', P: 'Passing', M: 'Mutation', D: 'Devious' };

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'bb-tournament roster sync' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

function decode(s) {
  return s
    .replace(/&#0*39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function categories(letters) {
  if (letters === "-") return []; // no category at all (e.g. some secondary columns)
  return [...letters].map((l) => {
    const c = CATEGORY_LETTERS[l];
    if (!c) throw new Error(`Unknown skill category letter "${l}" in "${letters}"`);
    return c;
  });
}

function parseSkills(html) {
  const skills = [];
  for (const [, title] of html.matchAll(/<span class="ms-3">([^<]+)<\/span>/g)) {
    const m = decode(title).match(/^(.+?)\*? \(([^)]+)\) - (\w+)$/);
    if (!m) throw new Error(`Unparsed skill title: ${title}`);
    const [, name, flags, category] = m;
    skills.push({ name, category, elite: /\bELITE\b/.test(flags), active: /\bACTIVE\b/.test(flags) });
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

function parseRosters(html) {
  // Popover bodies hold skill rules text (with quotes, tags…): drop them before parsing.
  html = html.replace(/data-bs-content="[^"]*"/g, '');
  const sections = html.split('<div class="accordion-item">').slice(1);
  const rosters = [];
  for (const section of sections) {
    const bbtcName = decode(section.match(/<span class="ms-3">([^<]+)<\/span>/)[1]);
    const race = RACE_NAMES[bbtcName] ?? bbtcName;
    detailUrls.set(race, section.match(/href="(https:\/\/bbtc\.pl\/roster\/bb2025\/[a-z0-9-]+)">Roster details/)[1]);
    const positions = [];
    const positionGroups = [];
    let group = null;
    const rows = section.split('<tbody')[1].split('</tbody>')[0].split('<tr>').slice(1);
    for (const row of rows) {
      // "A Chaos Chosen team may include a single Big Guy, chosen from among the following:" — a
      // limit shared by every position listed after it, on top of each one's own 0-N.
      const groupNote = row.match(/<td colspan="\d+">([^<]+)<\/td>/);
      if (groupNote) {
        const note = decode(groupNote[1]);
        const count = note.match(/may include (a single|up to (\w+))/);
        const max = count?.[1] === 'a single' ? 1 : WORD_NUMBERS[count?.[2]];
        if (!max) throw new Error(`${bbtcName}: unparsed group limit "${note}"`);
        group = { max, positions: [], note };
        positionGroups.push(group);
        continue;
      }
      const name = decode(row.match(/<div>([^<]+)<\/div>/)[1]);
      const [, min, max, keywords] = row.match(/<small class="text-muted">(\d+)-(\d+) \| ([^<]*)<\/small>/);
      const cells = [...row.matchAll(/<td class="text-center">([^<]*)<\/td>/g)].map((c) => decode(c[1]));
      const [cost, ma, st, ag, pa, av, primary, secondary] = cells;
      const skillCell = row.match(/<td class="bb-skill-col">([\s\S]*?)<\/td>/)[1];
      const skills = [...skillCell.matchAll(/>([^<>]+)<\/span>/g)].map((s) => decode(s[1]).replace(/\*$/, ''));
      positions.push({
        name,
        min: Number(min),
        max: Number(max),
        cost: Number(cost.replace(/k$/, '')) * 1000,
        ma: Number(ma),
        st: Number(st),
        ag: stat(ag),
        pa: pa === '-' ? null : stat(pa),
        av: stat(av),
        keywords: keywords.split(',').map((k) => decode(k)),
        skills,
        primary: categories(primary),
        secondary: categories(secondary ?? ''),
      });
      group?.positions.push(name);
    }
    const [, maxRerolls, rerollCost] = section.match(/0-(\d+) team re-rolls: <\/span>(\d+)k/);
    const apothecary = section.match(/Apothecary: <\/span>(\w+)/)[1] === 'YES';
    const leagues = section.match(/Leagues: <\/span>([^|<]*)/)?.[1];
    const specialRules = section.match(/Special Rules: <\/span>([^<]*)/)?.[1];
    rosters.push({
      race,
      positions,
      positionGroups,
      maxRerolls: Number(maxRerolls),
      rerollCost: Number(rerollCost) * 1000,
      apothecary,
      leagues: list(leagues),
      specialRules: list(specialRules),
    });
  }
  return rosters.sort((a, b) => a.race.localeCompare(b.race));
}

const detailUrls = new Map(); // race -> its "Roster details" page, which lists its Star Players

/** The Star Players table of a "Roster details" page. */
function parseStarPlayers(html) {
  html = html.replace(/data-bs-content="[^"]*"/g, '');
  const start = html.indexOf('<!-- Star players -->');
  if (start < 0) return [];
  const table = html.slice(start, html.indexOf('</table>', start));
  const rows = table.split('<tbody')[1].split('<tr>').slice(1);
  return rows.map((row) => {
    const name = decode(row.match(/<div>([^<]+)<\/div>/)[1]);
    const [cost, ma, st, ag, pa, av] = [...row.matchAll(/<td class="text-center">([^<]*)<\/td>/g)].map((c) => decode(c[1]));
    const cells = [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((c) => c[1]);
    const skillCell = decode(cells[cells.length - 1].replace(/&nbsp;/g, ' ').replace(/<[^>]+>/g, ''));
    const [skillText] = skillCell.split(/Special rule:/i);
    return {
      name,
      cost: Number(cost.replace(/k$/, '')) * 1000,
      ma: Number(ma),
      st: Number(st),
      ag: stat(ag),
      pa: pa === '-' ? null : stat(pa),
      av: stat(av),
      secretWeapon: /Secret Weapon/i.test(skillText),
    };
  });
}

function stat(s) {
  const n = Number(s.replace(/\+$/, ''));
  if (!Number.isInteger(n)) throw new Error(`Unparsed stat "${s}"`);
  return n;
}

/** "a, b (c, d), e" -> ["a", "b (c, d)", "e"]: commas inside parentheses don't split. */
function list(s) {
  return s ? s.split(/,(?![^()]*\))/).map(decode).filter((x) => x && x !== '-') : [];
}

const [rostersHtml, skillsHtml] = await Promise.all([get(ROSTERS_URL), get(SKILLS_URL)]);
const rosters = parseRosters(rostersHtml);
const skills = parseSkills(skillsHtml);

const starsByName = new Map();
for (const roster of rosters) {
  const html = await get(detailUrls.get(roster.race));
  for (const star of parseStarPlayers(html)) {
    const known = starsByName.get(star.name);
    if (known) {
      if (known.cost !== star.cost) console.warn(`warn: ${star.name}: cost ${known.cost} vs ${star.cost}`);
      known.races.push(roster.race);
    } else {
      starsByName.set(star.name, { ...star, races: [roster.race] });
    }
  }
}
const starPlayers = [...starsByName.values()].sort((a, b) => a.name.localeCompare(b.name));

// Every starting skill should resolve to a known skill (ignoring "(X)" parameters like "Loner (4+)").
const known = new Set(skills.map((s) => s.name));
for (const r of rosters) {
  for (const p of r.positions) {
    for (const s of p.skills) {
      if (!known.has(s) && !known.has(s.replace(/ \(.*\)$/, ''))) console.warn(`warn: ${r.race} / ${p.name}: unknown skill "${s}"`);
    }
  }
}

const ts = `// GENERATED by shared/scripts/fetch-bbtc-rosters.mjs from bbtc.pl on ${new Date().toISOString().slice(0, 10)}.
// Do not edit by hand: re-run the script.
import type { RosterDefinition, SkillDefinition, StarPlayerDefinition } from './rosters';

export const BB2025_ROSTERS: RosterDefinition[] = ${JSON.stringify(rosters, null, 2)};

export const BB2025_SKILLS: SkillDefinition[] = ${JSON.stringify(skills, null, 2)};

export const BB2025_STAR_PLAYERS: StarPlayerDefinition[] = ${JSON.stringify(starPlayers, null, 2)};
`;
await writeFile(OUT, ts);

// Small enough for the frontend: bbtc.pl team builder slugs, for "build your roster" links.
const slugs = Object.fromEntries([...detailUrls].sort(([a], [b]) => a.localeCompare(b)).map(([race, url]) => [race, url.split('/').pop()]));
await writeFile(
  LINKS_OUT,
  `// GENERATED by shared/scripts/fetch-bbtc-rosters.mjs from bbtc.pl. Do not edit by hand.

/** Race (this app's RACES entry) -> bbtc.pl team builder slug (https://bbtc.pl/team/bb2025/<slug>). */
export const BBTC_TEAM_SLUGS: Record<string, string> = ${JSON.stringify(slugs, null, 2)};
`
);
console.log(
  `${rosters.length} rosters, ${rosters.reduce((n, r) => n + r.positions.length, 0)} positions, ${skills.length} skills, ` +
    `${starPlayers.length} star players -> ${OUT}`
);
