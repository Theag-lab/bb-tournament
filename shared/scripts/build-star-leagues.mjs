#!/usr/bin/env node
// Builds shared/src/starPlayerLeagues.ts: which teams each Star Player plays for ("Joue Pour"),
// read from the Star Players list of the French LRB (Livre de Règles Bonifiées, "Chroniques d'un
// Empire Oublié"): one or more Leagues, "Toutes" (any), "Toutes sauf …", or a special rule such as
// "Favoris de Khorne". bbtc.pl's own star leagues are incomplete, hence this second source.
//
//   node shared/scripts/build-star-leagues.mjs path/to/lrb.pdf 109 114
//
// (first and last page of the "Liste des Star Players"). Reads the PDF with pdf.js from
// node_modules, as text with positions; nothing in the PDF is executed.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const pdfjs = await import(require.resolve('pdfjs-dist/legacy/build/pdf.mjs'));
globalThis.pdfjsWorker = await import(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'));

const DATA_TS = fileURLToPath(new URL('../src/rosterData.ts', import.meta.url));
const OUT = fileURLToPath(new URL('../src/starPlayerLeagues.ts', import.meta.url));

const LEAGUES_FR = {
  'Bagarre des Terres Arides': 'Badlands Brawl',
  'Clash du Chaos': 'Chaos Clash',
  'Ligue des Royaumes Elfiques': 'Elven Kingdom League',
  'Coupe du Dé à Coudre Halfling': 'Halfling Thimble Cup',
  'Coupe Dé à Coudre Halfling': 'Halfling Thimble Cup',
  'Coupe du Dé à Coudre': 'Halfling Thimble Cup',
  'Bagarre des Terres Aride': 'Badlands Brawl',
  'Super-ligue de Lustrie': 'Lustrian Superleague',
  'Classique du Vieux Monde': 'Old World Classic',
  'Spot de Sylvanie': 'Sylvanian Spotlight',
  'Défi des Bas-Fonds': 'Underworld Challenge',
  'Ligue Sylvestre': 'Woodland League',
  'Super-ligue du Bord du Monde': 'Worlds Edge Superleague',
};
const FAVOURS_FR = {
  'Favoris de Khorne': 'Khorne',
  'Favoris de Nurgles': 'Nurgle',
  'Favoris de Nurgle': 'Nurgle',
  'Favoris de Hashut': 'Hashut',
  'Favoris de Slaanesh': 'Slaanesh',
  'Favoris de Tzeentch': 'Tzeentch',
  'Favoris du Chaos Universel': 'Undivided',
};

const key = (s) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const [pdfPath, from, to] = process.argv.slice(2);
if (!pdfPath || !from || !to) {
  console.error('usage: node shared/scripts/build-star-leagues.mjs lrb.pdf <first page> <last page>');
  process.exit(1);
}

const data = readFileSync(DATA_TS, 'utf8');
const stars = JSON.parse(data.match(/BB2025_STAR_PLAYERS: StarPlayerDefinition\[\] = (\[[\s\S]*?\n\]);/)[1]);
const rosters = JSON.parse(data.match(/BB2025_ROSTERS: RosterDefinition\[\] = (\[[\s\S]*?\n\]);/)[1]);

// Column limits (PDF points), from the table header "Nom | Compétences & Traits | Équipes | Coût …".
let teamsX = null;
let costX = null;

function linesOf(items) {
  const lines = [];
  for (const it of items.sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((l) => Math.abs(l.y - it.y) <= 1.5);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(pdfPath)), isEvalSupported: false, verbosity: 0 }).promise;
const entries = [];
for (let n = Number(from); n <= Number(to); n++) {
  const content = await (await doc.getPage(n)).getTextContent();
  const items = content.items
    .filter((i) => i.str && i.str.trim())
    .map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width }));
  const lines = linesOf(items);
  const header = lines.find((l) => l.items.some((i) => i.s.trim() === 'Équipes'));
  if (header) {
    teamsX = header.items.find((i) => i.s.trim() === 'Équipes').x - 4;
    costX = header.items.find((i) => i.s.trim() === 'Coût').x - 4;
  }
  let current = null;
  for (const line of lines) {
    if (line === header) continue;
    const text = line.items.map((i) => i.s).join(' ');
    if (/Livre de Règles Bonifiées|empireoublie/.test(text)) continue; // page footer
    const first = line.items[0];
    const nameItem = first.x < 25 && !/^VO\b/.test(first.s.trim());
    if (nameItem) {
      if (current && !current.done) {
        current.fr += ` ${first.s.trim()}`; // a name wrapped over two lines
      } else {
        // A new star: a name at the left edge of the "Nom" column, after the previous one's rule.
        current = { fr: first.s.trim(), vo: null, voDone: false, teams: [], cost: null, done: false };
        entries.push(current);
      }
    }
    if (!current) continue;
    // "VO : <English name>", in the "Nom" column only.
    const nameColumn = line.items.filter((i) => i.x < 130).map((i) => i.s).join(' ');
    const vo = nameColumn.match(/VO\s*:\s*(.+)$/);
    if (vo) current.vo = vo[1].replace(/\s+/g, ' ').trim();
    // The special rule paragraph (rule name at x≈146, then ":") follows the skills.
    if (line.items.some((i) => i.x > 140 && i.x < 152) && /:/.test(text)) current.done = true;
    // Past that, only lines entirely in the "Équipes"/"Coût" columns still belong to the cell.
    if (current.done && line.items.some((i) => i.x < teamsX)) continue;
    for (const i of line.items) {
      if (i.x >= teamsX && i.x < costX) current.teams.push(i.s.trim());
      if (i.x >= costX && current.cost === null && /^\d+k$/.test(i.s.trim())) current.cost = Number(i.s.trim().slice(0, -1)) * 1000;
    }
  }
}

/** "Classique du Vieux Monde Super-ligue du Bord du Monde" -> known names, in order. */
function playsForOf(text) {
  const k = key(text);
  const result = { any: false, exceptLeagues: [], leagues: [], favours: [] };
  if (k.startsWith('toutes')) {
    result.any = true;
    const except = text.match(/sauf\s+(.+)$/i);
    if (except) result.exceptLeagues = namesIn(except[1], LEAGUES_FR);
    return result;
  }
  result.leagues = namesIn(text, LEAGUES_FR);
  result.favours = namesIn(text, FAVOURS_FR);
  return result;
}

function namesIn(text, table) {
  let k = key(text);
  const found = [];
  // Longest names first so "Coupe du Dé à Coudre Halfling" wins over shorter overlaps.
  for (const [fr, en] of Object.entries(table).sort((a, b) => b[0].length - a[0].length)) {
    const fk = key(fr);
    if (k.includes(fk)) {
      if (!found.includes(en)) found.push(en);
      k = k.replace(fk, '|');
    }
  }
  return found;
}

const result = {};
const problems = [];
for (const e of entries) {
  const teamsText = e.teams.join(' ').replace(/\s+/g, ' ').trim();
  const playsFor = playsForOf(teamsText);
  if (!playsFor.any && !playsFor.leagues.length && !playsFor.favours.length) {
    problems.push(`${e.fr}: unreadable "Équipes" cell "${teamsText}"`);
    continue;
  }
  // Pairs ("Grak & Crumbleberry") stand for two Star Players.
  const split = (n) => n.split(/\s+(?:&|et|and)\s+/i).map((x) => x.replace(/[’']$/, '').trim());
  const names = split(e.vo ?? e.fr);
  const pair = /&/.test(e.fr);
  // A pair whose "VO" line got cut ("VO : Crumbleberry"): its French halves help ("Grak", "Dribl’").
  if (pair) for (const n of split(e.fr)) if (!names.includes(n)) names.push(n);
  for (const name of names) {
    const k = key(name);
    let star = stars.find((s) => key(s.name) === k);
    // Typos and translations in the LRB ("Akhorne the Squirell"): same cost and a shared name word.
    if (!star) {
      const STOP = new Set(['the', 'von', 'les', 'des', 'and']);
      const wordsOf = (n) => n.split(/[\s'’«»–-]+/).map(key).filter((w) => w.length >= 3 && !STOP.has(w));
      const words = wordsOf(name);
      const candidates = stars.filter((s) => wordsOf(s.name).some((w) => words.includes(w)));
      star = candidates.length === 1 ? candidates[0] : candidates.find((s) => s.cost === e.cost || s.cost * 2 === e.cost);
    }
    if (!star) {
      if (!pair) problems.push(`${name} (${e.fr}): no bbtc.pl Star Player`);
      continue;
    }
    if (pair && result[star.name] === playsFor) continue;
    if (result[star.name]) problems.push(`${star.name}: matched twice (${e.fr})`);
    result[star.name] = playsFor;
  }
}

// Cross-check with bbtc.pl, which lists on each roster the Star Players it may hire.
const favoursOf = (roster) => {
  const rule = roster.specialRules.find((r) => r.startsWith('Favoured of'));
  if (!rule) return [];
  return rule.replace(/^Favoured of\s*/, '').replace(/[()]/g, '').split(',').map((s) => s.trim());
};
for (const star of stars) {
  const p = result[star.name];
  if (!p) {
    problems.push(`${star.name}: not found in the LRB list`);
    continue;
  }
  for (const roster of rosters) {
    const eligible =
      roster.leagues.some((l) => (p.any ? !p.exceptLeagues.includes(l) : p.leagues.includes(l))) ||
      favoursOf(roster).some((f) => p.favours.includes(f));
    if (eligible !== star.races.includes(roster.race)) {
      console.log(`note: ${star.name} / ${roster.race}: LRB says ${eligible ? 'yes' : 'no'}, bbtc.pl ${eligible ? 'no' : 'yes'}`);
    }
  }
}
for (const p of problems) console.warn(`warn: ${p}`);

if (process.env.DEBUG) for (const e of entries) console.log(`${e.fr} | VO ${e.vo} | ${e.cost} | ${e.teams.join(' ')}`);
const ordered = Object.fromEntries(Object.keys(result).sort((a, b) => a.localeCompare(b)).map((k) => [k, result[k]]));
writeFileSync(
  OUT,
  `// GENERATED by shared/scripts/build-star-leagues.mjs from the French LRB's Star Players list
// ("Joue Pour"). Do not edit by hand.
import type { StarPlayerPlaysFor } from './rosters';

export const STAR_PLAYS_FOR: Record<string, StarPlayerPlaysFor> = ${JSON.stringify(ordered, null, 2)};
`
);
console.log(`${Object.keys(result).length} Star Players -> ${OUT}`);
