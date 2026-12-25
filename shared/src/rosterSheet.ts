/**
 * Reads a team roster out of the text of a roster sheet PDF (bbtc.pl export, maralpin-bowl sheet,
 * in English or French). Input: the positioned text items of the first page, as pdf.js returns
 * them (extraction lives in the backend); output: a plain description of the sheet, still in the
 * sheet's own words. Matching it to the BB2025 rosters is rosterSheetAnalysis.ts's job.
 *
 * Generic by design: no layout is hard-coded beyond the labels (EN/FR) of the table header and of
 * the sideline/inducement boxes, so another generator with a similar table should mostly work.
 */
import { RACES } from './types';
import { RACE_NAMES_FR } from './rosterNamesFr';
import { leagueOf, skillOf } from './rosters';

/** One text item: [text, x, y (from the bottom), width, height], in PDF points. */
export type PdfTextItem = [string, number, number, number, number];

export interface RosterSheetPlayer {
  number: number | null;
  /** Player name, when the sheet has a name column (maralpin). */
  name: string | null;
  /** Position as printed ("Goblin Lineman", "Trois-quart Gobelin", or a Star Player's name). */
  position: string;
  ma: number | null;
  st: number | null;
  /** Target numbers: 3 for "3+". Null when printed as "-". */
  ag: number | null;
  pa: number | null;
  av: number | null;
  /** Skills and traits as printed, without "*" marks nor "(8 PSP)" notes. */
  skills: string[];
  /** In gold pieces. */
  cost: number | null;
}

export interface RosterSheet {
  source: 'bbtc' | 'maralpin' | 'unknown';
  /** This app's RACES entry, when recognised. */
  race: string | null;
  /** Race as printed on the sheet. */
  raceLabel: string | null;
  /** Home league, when printed (bbtc.pl lists it under "Leagues & special rules"); English name. */
  league: string | null;
  teamName: string | null;
  coachName: string | null;
  rerolls: number | null;
  apothecary: boolean | null;
  assistantCoaches: number | null;
  cheerleaders: number | null;
  dedicatedFans: number | null;
  inducements: {
    mascot: number | null;
    kegs: number | null;
    bribes: number | null;
    riotousRookies: number | null;
    halflingChef: number | null;
    weatherMage: number | null;
    wanderingApothecaries: number | null;
    mortuaryAssistant: number | null;
    plagueDoctor: number | null;
    /** « Dodgy League Rep » on bbtc.pl. */
    biasedReferee: number | null;
    prayersToNuffle: number | null;
    extraTraining: number | null;
  };
  players: RosterSheetPlayer[];
}

// ---------------------------------------------------------------------------------------------
// Words and lines

interface Word {
  text: string;
  x: number;
  right: number;
  y: number;
  h: number;
}

interface Line {
  y: number;
  words: Word[];
}

const LINE_TOLERANCE = 1.5;

/** Groups items into lines (top to bottom), and glyph fragments into words. */
function toLines(items: PdfTextItem[]): Line[] {
  const sorted = items.filter(([s]) => s.trim()).sort((a, b) => b[2] - a[2] || a[1] - b[1]);
  const lines: { y: number; items: PdfTextItem[] }[] = [];
  for (const item of sorted) {
    const line = lines.find((l) => Math.abs(l.y - item[2]) <= LINE_TOLERANCE);
    if (line) line.items.push(item);
    else lines.push({ y: item[2], items: [item] });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((l) => {
      const words: Word[] = [];
      for (const [s, x, y, w, h] of l.items.sort((a, b) => a[1] - b[1])) {
        const last = words[words.length - 1];
        const gap = last ? x - last.right : Infinity;
        // A fragment touching the previous one continues its word; items that already contain
        // spaces (most generators) are split on them.
        if (last && gap < Math.max(0.8, 0.15 * h) && !/^\s/.test(s) && !/\s$/.test(last.text)) {
          last.text += s;
          last.right = Math.max(last.right, x + w);
        } else {
          words.push({ text: s, x, right: x + w, y, h });
        }
      }
      for (const w of words) w.text = w.text.replace(/\s+/g, ' ').trim();
      return { y: l.y, words: words.filter((w) => w.text) };
    });
}

const lineText = (words: Word[]): string => words.map((w) => w.text).join(' ').replace(/\s+([,.)])/g, '$1');

/** Case/accent/punctuation-insensitive key, as in rosters.ts. */
const key = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

// ---------------------------------------------------------------------------------------------
// Table

type Column = 'number' | 'name' | 'position' | 'ma' | 'st' | 'ag' | 'pa' | 'av' | 'skills' | 'cost';

const HEADER_LABELS: Record<Column, string[]> = {
  number: ['#', 'n°', 'no', 'n'],
  name: ['nom', 'name'],
  position: ['position', 'poste'],
  ma: ['ma', 'm'],
  st: ['st', 'f'],
  ag: ['ag'],
  pa: ['pa', 'cp'],
  av: ['av', 'ar'],
  skills: ['skills', 'competences', 'skillstraits'],
  cost: ['cost', 'cout'],
};

interface HeaderColumn {
  column: Column;
  x: number;
}

/** The table header: the line naming at least a position, a skills and a cost column. */
function findHeader(lines: Line[]): { index: number; columns: HeaderColumn[] } | null {
  for (let index = 0; index < lines.length; index++) {
    const columns: HeaderColumn[] = [];
    for (const word of lines[index].words) {
      const k = word.text === '#' ? '#' : key(word.text);
      const column = (Object.keys(HEADER_LABELS) as Column[]).find(
        (c) => !columns.some((h) => h.column === c) && HEADER_LABELS[c].includes(k)
      );
      if (column) columns.push({ column, x: word.x });
    }
    const has = (c: Column) => columns.some((h) => h.column === c);
    if (has('position') && has('skills') && has('cost')) return { index, columns: columns.sort((a, b) => a.x - b.x) };
  }
  return null;
}

/** Column of a word: the last header starting left of it (small slack for right-aligned cells). */
function columnOf(word: Word, columns: HeaderColumn[]): Column | null {
  let found: Column | null = null;
  for (const c of columns) if (c.x <= word.x + 6) found = c.column;
  return found;
}

const numberCell = (s: string): number | null => {
  const m = s.match(/^(\d+)\+?$/);
  return m ? Number(m[1]) : null;
};

/** "175k", "115 k", "1 135 k", "60000" -> gold pieces. */
export function parseGold(s: string): number | null {
  const m = s.replace(/\s/g, '').match(/^(\d+(?:[.,]\d+)?)(k|kpo|kgp)?$/i);
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return m[2] ? Math.round(n * 1000) : n;
}

/**
 * The lines of a skills cell as one list. A line ending (or the next starting) with a comma just
 * continues the list; otherwise the line break is either between two skills (one per line, no
 * comma) or inside a wrapped skill ("…, Thick" / "Skull, Throw Team-mate"): it separates two
 * skills only when both halves are skills on their own.
 */
function joinSkillLines(lines: string[]): string {
  const clean = (s: string) => s.replace(/\(\s*\d+\s*(PSP|SPP)\s*\)/gi, '').replace(/\*/g, '').trim();
  let text = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!text || /,\s*$/.test(text) || line.startsWith(',')) {
      text = text ? `${text} ${line}` : line;
      continue;
    }
    const tail = clean(text.slice(text.lastIndexOf(',') + 1));
    const head = clean(line.split(',')[0]);
    text = skillOf(tail) && skillOf(head) ? `${text}, ${line}` : `${text} ${line}`;
  }
  return text;
}

/**
 * "Loner (4+)*", "Garde* (8 PSP)" -> clean skill names. A Star Player's special rule
 * ("Special skill: Frenzied Rush", bbtc.pl) is not a skill: dropped.
 */
function splitSkills(text: string): string[] {
  return text
    .replace(/(Special skill|Règle spéciale|Regle speciale)\s*:.*$/i, '')
    .split(',')
    .map((s) =>
      s
        .replace(/\(\s*\d+\s*(PSP|SPP)\s*\)/gi, '')
        .replace(/\*/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter(Boolean);
}

function parsePlayers(lines: Line[], header: { index: number; columns: HeaderColumn[] }): RosterSheetPlayer[] {
  const body = lines.slice(header.index + 1);
  // Row anchors: lines with a number in the first column.
  const anchors = body
    .map((line, i) => ({ i, line, n: line.words.find((w) => columnOf(w, header.columns) === 'number') }))
    .filter((a) => a.n && /^\d{1,2}$/.test(a.n.text));
  if (anchors.length === 0) return [];
  const spacing =
    anchors.length > 1 ? (anchors[0].line.y - anchors[anchors.length - 1].line.y) / (anchors.length - 1) : 14;
  const headerY = lines[header.index].y;

  return anchors.map((anchor, k) => {
    // A row spans half-way to its neighbours (wrapped skills, a position printed a bit higher…).
    const top = k === 0 ? headerY - 1 : (anchors[k - 1].line.y + anchor.line.y) / 2;
    const bottom = k === anchors.length - 1 ? anchor.line.y - spacing / 2 : (anchor.line.y + anchors[k + 1].line.y) / 2;
    const cells = new Map<Column, Word[][]>();
    for (const line of body) {
      if (line.y >= top || line.y < bottom) continue;
      // Lines below the table (keywords, notes…) start in the number column with text.
      if (k === anchors.length - 1 && line !== anchor.line && line.words.some((w) => columnOf(w, header.columns) === 'number')) continue;
      const byColumn = new Map<Column, Word[]>();
      for (const w of line.words) {
        const c = columnOf(w, header.columns);
        if (c) byColumn.set(c, [...(byColumn.get(c) ?? []), w]);
      }
      for (const [c, words] of byColumn) cells.set(c, [...(cells.get(c) ?? []), words]);
    }
    const text = (c: Column) => (cells.get(c) ?? []).map(lineText).join(' ').replace(/\s+/g, ' ').trim();
    const stat = (c: Column) => numberCell(text(c));
    return {
      number: numberCell(text('number')),
      name: text('name') || null,
      position: text('position'),
      ma: stat('ma'),
      st: stat('st'),
      ag: stat('ag'),
      pa: stat('pa'),
      av: stat('av'),
      skills: splitSkills(joinSkillLines((cells.get('skills') ?? []).map(lineText))),
      cost: parseGold(text('cost')),
    };
  });
}

/** No inducement read (base for test sheets). */
export const EMPTY_INDUCEMENTS: RosterSheet['inducements'] = {
  mascot: null,
  kegs: null,
  bribes: null,
  riotousRookies: null,
  halflingChef: null,
  weatherMage: null,
  wanderingApothecaries: null,
  mortuaryAssistant: null,
  plagueDoctor: null,
  biasedReferee: null,
  prayersToNuffle: null,
  extraTraining: null,
};

// ---------------------------------------------------------------------------------------------
// Sideline, inducements, header

interface Located {
  line: Line;
  words: Word[];
}

/**
 * The words of a label, searched line by line; case, accents, punctuation and spacing ignored, so
 * "COACH NAME" matches whether the PDF has it as one item or as two words.
 */
function findLabel(lines: Line[], labels: string[]): Located | null {
  for (const label of labels) {
    const target = key(label);
    for (const line of lines) {
      for (let i = 0; i < line.words.length; i++) {
        let acc = '';
        for (let j = i; j < line.words.length && acc.length < target.length; j++) {
          acc += key(line.words[j].text);
          if (acc === target) return { line, words: line.words.slice(i, j + 1) };
        }
      }
    }
  }
  return null;
}

/** Value printed right after a label on the same line ("Re-rolls 2"). */
function valueRight(lines: Line[], labels: string[]): string | null {
  const found = findLabel(lines, labels);
  if (!found) return null;
  const end = found.words[found.words.length - 1].right;
  const next = found.line.words.find((w) => w.x >= end && w.x - end < 130);
  return next?.text ?? null;
}

/** Value printed under a label (maralpin boxes: "RELANCES" over "2 × 70 k"). */
function valueBelow(lines: Line[], labels: string[], maxDistance = 22): string | null {
  const found = findLabel(lines, labels);
  if (!found) return null;
  const x = found.words[0].x;
  for (const line of lines) {
    const dy = found.line.y - line.y;
    if (dy <= LINE_TOLERANCE || dy > maxDistance) continue;
    const words = line.words.filter((w) => Math.abs(w.x - x) < 8 || (w.x > x && w.x - x < 60));
    if (words.length) {
      // Only the words of that box: stop at a wide gap (next box).
      const box: Word[] = [words[0]];
      for (const w of words.slice(1)) {
        if (w.x - box[box.length - 1].right > 20) break;
        box.push(w);
      }
      return lineText(box);
    }
  }
  return null;
}

/** A label's value, right of it (bbtc.pl) or under it (maralpin), whichever parses. */
function value<T>(lines: Line[], labels: string[], parse: (s: string | null) => T | null): T | null {
  return parse(valueRight(lines, labels)) ?? parse(valueBelow(lines, labels));
}

const count = (s: string | null): number | null => {
  const m = s?.match(/^(\d+)/);
  return m ? Number(m[1]) : null;
};

const yesNo = (s: string | null): boolean | null => {
  if (!s) return null;
  const k = key(s);
  if (['yes', 'oui', '1', 'y'].includes(k)) return true;
  if (['no', 'non', '0', 'n'].includes(k)) return false;
  return null;
};

// bbtc.pl roster names that differ from this app's RACES entries.
const RACE_ALIASES: Record<string, string> = {
  bretonnian: 'Bretonnia',
  gnome: 'Gnomes',
  goblin: 'Goblins',
  halfling: 'Halflings',
  ogre: 'Ogres',
  snotling: 'Snotlings',
  vampires: 'Vampire',
};

/** This app's race for a printed race name (English, bbtc.pl or French), or null. */
export function raceOf(label: string): string | null {
  const k = key(label);
  if (!k) return null;
  return (
    RACES.find((r) => key(r) === k) ??
    RACE_ALIASES[k] ??
    Object.entries(RACE_NAMES_FR).find(([, fr]) => key(fr) === k)?.[0] ??
    null
  );
}

/** The first race name above the table: "Goblin", "Gobelins de la Nuit · Coach test"… */
function findRace(lines: Line[], headerIndex: number): { race: string | null; label: string | null } {
  for (const line of lines.slice(0, headerIndex)) {
    const words = line.words.flatMap((w) => w.text.split(/\s+/));
    for (let i = 0; i < words.length; i++) {
      // Longest name first: "Gobelins de la Nuit" before "Gobelins".
      for (let n = Math.min(4, words.length - i); n >= 1; n--) {
        const label = words.slice(i, i + n).join(' ');
        const race = raceOf(label);
        if (race) return { race, label };
      }
    }
  }
  return { race: null, label: null };
}

/** The first league name above the table (EN or FR, possibly behind a bullet). */
function findLeague(lines: Line[], headerIndex: number): string | null {
  for (const line of lines.slice(0, headerIndex)) {
    const words = line.words.flatMap((w) => w.text.replace(/[•·]/g, ' ').split(/\s+/)).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      for (let n = Math.min(6, words.length - i); n >= 2; n--) {
        const league = leagueOf(words.slice(i, i + n).join(' '));
        if (league) return league;
      }
    }
  }
  return null;
}

function findCoachAndTeam(lines: Line[], headerIndex: number): { coachName: string | null; teamName: string | null } {
  const above = lines.slice(0, headerIndex);
  // bbtc.pl: "COACH NAME" / "TEAM NAME" boxes, the value just below.
  const coach = valueBelow(above, ['coach name', 'nom du coach'], 20);
  const team = valueBelow(above, ['team name', "nom de l'equipe", "nom de l'équipe"], 20);
  if (coach || team) return { coachName: coach && !/team name/i.test(coach) ? coach : null, teamName: team };
  // maralpin: team name on the first line, "<race> · Coach <name>" on the second.
  for (const line of above) {
    const m = lineText(line.words).match(/·\s*Coach\s+(.+)$/i);
    if (m) {
      const index = above.indexOf(line);
      return { coachName: m[1].trim() || null, teamName: index > 0 ? lineText(above[index - 1].words) : null };
    }
  }
  return { coachName: null, teamName: null };
}

// ---------------------------------------------------------------------------------------------

/** Parses the text of a roster sheet's first page. Returns null when no roster table is found. */
export function parseRosterSheet(items: PdfTextItem[]): RosterSheet | null {
  const lines = toLines(items);
  const header = findHeader(lines);
  if (!header) return null;
  const all = lineText(lines.flatMap((l) => l.words)).toLowerCase();
  const source = all.includes('maralpin') ? 'maralpin' : all.includes('coach name') && all.includes('sideline') ? 'bbtc' : 'unknown';
  const top = lines.slice(0, header.index);
  const { race, label } = findRace(lines, header.index);
  return {
    source,
    race,
    raceLabel: label,
    league: findLeague(lines, header.index),
    ...findCoachAndTeam(lines, header.index),
    rerolls: value(top, ['re-rolls', 'team re-rolls', 'relances'], count),
    apothecary: value(top, ['apothecary', 'apothicaire'], yesNo),
    assistantCoaches: value(top, ['assistant coaches', 'assistants'], count),
    cheerleaders: value(top, ['cheerleaders', 'pom-pom girls'], count),
    dedicatedFans: value(top, ['dedicated fans', 'fans dévoués'], count),
    inducements: {
      mascot: value(top, ['team mascot', 'mascotte'], count),
      kegs: value(top, ["blitzer's best kegs", 'kegs', 'fûts'], count),
      bribes: value(top, ['bribes', 'pots-de-vin'], count),
      riotousRookies: value(top, ['riotous rookies', 'recrues turbulentes'], count),
      halflingChef: value(top, ['halfling master chef', 'chef cuistot halfling', 'cuistot halfling', 'cuisinier halfling'], count),
      weatherMage: value(top, ['weather mage', 'mage météo'], count),
      wanderingApothecaries: value(top, ['wandering apothecaries', 'wandering apothecary', 'apothicaires ambulants', 'apothicaire ambulant'], count),
      mortuaryAssistant: value(top, ['mortuary assistant', 'assistant funéraire'], count),
      plagueDoctor: value(top, ['plague doctor', 'médecin de la peste'], count),
      biasedReferee: value(top, ['dodgy league rep', 'biased referee', 'arbitre partial'], count),
      prayersToNuffle: value(top, ['prayers to nuffle', 'prières à nuffle'], count),
      extraTraining: value(top, ['extra team training', 'entraînement supplémentaire'], count),
    },
    players: parsePlayers(lines, header),
  };
}
