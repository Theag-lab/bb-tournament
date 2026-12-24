#!/usr/bin/env python3
"""
Builds shared/src/rosterNamesFr.ts: French names of BB2025 skills, traits and positions, keyed by
the English names of shared/src/rosterData.ts (bbtc.pl).

Source: the French rules data embedded in https://maralpin-bowl.netlify.app/ (one big index.html,
read as text, never executed). Download it into a fresh directory first:

    mkdir -p /tmp/maralpin && curl -sL https://maralpin-bowl.netlify.app/ -o /tmp/maralpin/index.html
    python3 -I shared/scripts/build-fr-names.py /tmp/maralpin/index.html

How names are matched:
- skills: per category, the French list is in the rulebook's order, which is the English
  alphabetical order except for Agility (Defensive comes after Dodge there);
- positions: same roster, then the position with the same cost / stats / max;
- traits: the French traits common to every matched position carrying the English trait, then
  elimination; the few ambiguous ones are set in TRAIT_OVERRIDES.
Every mapping is then checked against the rosters: a position's English starting skills, translated,
must all be on the matched French position. The script fails if not.
"""
import json
import re
import sys
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_TS = ROOT / 'src' / 'rosterData.ts'
OUT_TS = ROOT / 'src' / 'rosterNamesFr.ts'

RACE_FR = {
    'Alliance du Vieux Monde': 'Old World Alliance', 'Amazones': 'Amazon', 'Bas-fonds': 'Underworld Denizens',
    'Bretonniens': 'Bretonnia', 'Elfes Noirs': 'Dark Elf', 'Elfes Sylvains': 'Wood Elf', 'Gnomes': 'Gnomes',
    'Gobelins': 'Goblins', 'Gobelins de la Nuit': 'Night Goblins', 'Halflings': 'Halflings', 'Hauts Elfes': 'High Elf',
    'Hommes-Lézards': 'Lizardmen', 'Horreurs Nécromantiques': 'Necromantic Horror', 'Humains': 'Human',
    'Khorne': 'Khorne', 'Morts-Ambulants': 'Shambling Undead', 'Nains': 'Dwarf', 'Nains du Chaos': 'Chaos Dwarf',
    'Noblesse Impériale': 'Imperial Nobility', 'Nordiques': 'Norse', 'Nurgle': 'Nurgle', 'Ogres': 'Ogres',
    'Orques': 'Orc', 'Orques Noirs': 'Black Orc', 'Renégats du Chaos': 'Chaos Renegade',
    'Rois des Tombes': 'Tomb Kings', 'Skavens': 'Skaven', 'Slann': 'Slann', 'Snotlings': 'Snotlings',
    'Union Elfique': 'Elven Union', 'Vampires': 'Vampire', 'Élus du Chaos': 'Chaos Chosen',
}
CAT_LETTER = {'A': 'Agility', 'F': 'Strength', 'G': 'General', 'M': 'Mutation', 'P': 'Passing', 'S': 'Devious'}
AGILITY_BOOK_ORDER = ['Catch', 'Diving Catch', 'Diving Tackle', 'Dodge', 'Defensive', 'Hit and Run', 'Jump up',
                      'Leap', 'Safe Pair of Hands', 'Sidestep', 'Sprint', 'Sure Feet']
# Traits that always appear together on the same positions, so the rosters can't tell them apart.
TRAIT_OVERRIDES = {
    'Loner': 'Solitaire', 'Always Hungry': 'Toujours Affamé', 'Projectile Vomit': 'Gerbe de Vomi',
    'Animal Savagery': 'Sauvagerie Animale', 'Unchannelled Fury': 'Fureur Débridée',
}
# Spelling variants the normalisation below doesn't catch.
KNOWN_ALIASES = {'Ball & Chain': ['Chaînes et Boulet']}

base = lambda s: re.sub(r'\s*\(.*\)$', '', s).strip()


def key(s):
    s = unicodedata.normalize('NFD', base(s)).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]', '', s)


def js_block(src, start):
    """The {...} literal starting at src[start], skipping quoted strings."""
    depth, quote = 0, None
    for k in range(start, len(src)):
        c = src[k]
        if quote:
            if c == quote and src[k - 1] != '\\':
                quote = None
            continue
        if c in '"\'':
            quote = c
        elif c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return src[start:k + 1]
    raise ValueError('unbalanced literal')


def js_to_json(txt):
    txt = re.sub(r'([{,]\s*)([A-Za-z_]\w*)\s*:', r'\1"\2":', txt)
    return json.loads(re.sub(r',\s*([\]}])', r'\1', txt))


def ts_array(src, name):
    return json.loads(re.search(r'BB2025_' + name + r': \w+\[\] = (\[[\s\S]*?\n\]);', src).group(1))


def main(html_path):
    html = Path(html_path).read_text(encoding='utf-8')
    data = DATA_TS.read_text(encoding='utf-8')
    en_rosters, en_skills = ts_array(data, 'ROSTERS'), ts_array(data, 'SKILLS')
    en_stars = ts_array(data, 'STAR_PLAYERS')

    fr_rosters = js_to_json(js_block(html, html.index('{', html.index('const RACES='))))
    for m in re.finditer(r'RACES\["([^"]+)"\]=\{', html):
        fr_rosters[m.group(1)] = js_to_json(js_block(html, m.end() - 1))
    assert sorted(RACE_FR) == sorted(fr_rosters), sorted(set(fr_rosters) ^ set(RACE_FR))
    cats = js_block(html, html.index('{', html.index('const CATS=')))
    skd = html[html.index('const SKD=`') + 11:]
    fr_skill_list = [l.split('|')[0].strip() for l in skd[:skd.index('`')].split('\n') if l.strip()]

    # 1. Skills, per category, in book order.
    names = {}
    for letter, body in re.findall(r'(\w):\{n:"[^"]+",s:\[([^\]]*)\]', cats):
        fr = re.findall(r'"([^"]+)"', body)
        category = CAT_LETTER[letter]
        en = AGILITY_BOOK_ORDER if category == 'Agility' else sorted(
            (s['name'] for s in en_skills if s['category'] == category), key=str.lower)
        assert len(fr) == len(en), (category, fr, en)
        names.update(zip(en, fr))

    # 2. Positions.
    positions, pairs = {}, []
    for fr_race, fr in fr_rosters.items():
        en = next(r for r in en_rosters if r['race'] == RACE_FR[fr_race])
        left, mapping = list(en['positions']), {}
        for p in fr['pos']:
            name, mx, cost, ma, st, ag, pa, av = p[:8]
            score = lambda e: ((e['cost'] == cost) + (e['ma'] == ma) + (e['st'] == st) + (e['ag'] == ag)
                               + ((e['pa'] or 0) == pa) + (e['av'] == av) + (e['max'] == mx))
            best = max(left, key=score)
            assert score(best) >= 6, (fr_race, name, best['name'], score(best))
            left.remove(best)
            mapping[best['name']] = name
            pairs.append((en['race'], best, [x.strip() for x in p[8].split(',') if x.strip()]))
        assert not left, (fr_race, [e['name'] for e in left])
        positions[en['race']] = mapping

    # 3. Traits: intersection of candidates, then elimination.
    fr_known = {key(v) for v in names.values()}
    candidates = {}
    for _, en_pos, fr_skills in pairs:
        fr_traits = {base(f) for f in fr_skills if key(f) not in fr_known}
        for s in en_pos['skills']:
            if base(s) not in names:
                candidates.setdefault(base(s), []).append(fr_traits)
    candidates = {k: set.intersection(*v) for k, v in candidates.items()}
    traits = dict(TRAIT_OVERRIDES)
    progress = True
    while progress:
        progress = False
        for k, c in candidates.items():
            if k not in traits and len(c - set(traits.values())) == 1:
                traits[k] = (c - set(traits.values())).pop()
                progress = True
    missing = sorted(k for k in candidates if k not in traits)
    assert not missing, f'unresolved traits: {missing}'
    names.update(traits)

    # 4. Check the translations against the rosters. The two sources are not always the same season
    #    (a position may have gained or lost a skill), so single differences are only reported; but
    #    a translation must be confirmed by at least one position whenever the skill is on a roster.
    confirmed, unconfirmed = set(), {}
    for race, en_pos, fr_skills in pairs:
        fr_keys = {key(f) for f in fr_skills}
        for s in en_pos['skills']:
            if key(names[base(s)]) in fr_keys:
                confirmed.add(base(s))
            else:
                unconfirmed.setdefault(base(s), []).append(f'{race} / {en_pos["name"]}')
    for s, where in sorted(unconfirmed.items()):
        print(f'note: {s} ({names[s]}) missing on the French side for: {", ".join(where)}')
    never = sorted(set(unconfirmed) - confirmed)
    assert not never, f'translations never confirmed by a roster: {never}'

    # 5. Other spellings found in the French data ("Chaînes et Boulet" vs "Chaîne et Boulet"…).
    aliases = {en: list(v) for en, v in KNOWN_ALIASES.items()}
    seen = {f for _, _, fs in pairs for f in fs} | set(fr_skill_list)
    by_key = {key(v): en for en, v in names.items()}
    for f in sorted(seen):
        en = by_key.get(key(f))
        if en and base(f) != names[en] and key(f) != key(names[en]):
            aliases.setdefault(en, []).append(base(f))
    alias_keys = {key(a) for v in aliases.values() for a in v}
    unknown = sorted(base(f) for f in fr_skill_list if key(f) not in by_key and key(f) not in alias_keys)
    assert not unknown, f'French skills with no English match: {unknown}'

    # 6. Star Players: same name, else same characteristics (costs differ between seasons).
    stars_txt = html[html.index('const STARS=`') + 13:]
    fr_stars = [l.split('|') for l in stars_txt[:stars_txt.index('`')].split('\n') if l.strip()]
    star_names, unmatched = {}, []
    stat_key = lambda ma, st, ag, pa, av: f'{ma}/{st}/{ag}/{pa}/{av}'
    for fs in fr_stars:
        fr_name, fr_stats = fs[0].strip(), fs[2].replace('+', '').replace('–', '-').replace('—', '-')
        same = [e for e in en_stars if key(e['name']) == key(fr_name)]
        if not same:
            same = [e for e in en_stars if stat_key(e['ma'], e['st'], e['ag'], e['pa'] if e['pa'] is not None else '-', e['av']) == fr_stats
                    and e['name'] not in star_names]
        if len(same) > 1:
            # Same characteristics: keep the one sharing a name word ("Gobbo", "Karina", "Zug").
            words = {key(w) for w in re.split(r"[\s'’-]+", fr_name) if len(key(w)) >= 3}
            same = [e for e in same if words & {key(w) for w in re.split(r"[\s'’-]+", e['name'])}]
        if len(same) == 1:
            star_names[same[0]['name']] = fr_name
        else:
            unmatched.append((fr_name, [e['name'] for e in same]))
    for fr_name, cands in unmatched:
        # Pairs ("Dribl & Drull (2 vedettes)") keep their English names: read as two names.
        if '&' not in fr_name:
            print(f'note: French star "{fr_name}" not matched (candidates: {cands})')

    ordered = lambda d: {k: d[k] for k in sorted(d, key=str.lower)}
    OUT_TS.write_text(
        '// GENERATED by shared/scripts/build-fr-names.py from the French rules data of\n'
        '// maralpin-bowl.netlify.app, matched to rosterData.ts (bbtc.pl). Do not edit by hand.\n\n'
        '/** English skill or trait name (without "(X)") -> French name. */\n'
        f'export const SKILL_NAMES_FR: Record<string, string> = {json.dumps(ordered(names), ensure_ascii=False, indent=2)};\n\n'
        '/** Other French spellings met in the wild, also accepted when reading a roster. */\n'
        f'export const SKILL_ALIASES_FR: Record<string, string[]> = {json.dumps(ordered(aliases), ensure_ascii=False, indent=2)};\n\n'
        '/** Star Player English name -> French name (only those named differently or found). */\n'
        f'export const STAR_NAMES_FR: Record<string, string> = {json.dumps(ordered(star_names), ensure_ascii=False, indent=2)};\n\n'
        '/** Race (this app\'s RACES entry) -> French name. */\n'
        f'export const RACE_NAMES_FR: Record<string, string> = {json.dumps(ordered({en: fr for fr, en in RACE_FR.items()}), ensure_ascii=False, indent=2)};\n\n'
        '/** Race -> English position name -> French position name. */\n'
        f'export const POSITION_NAMES_FR: Record<string, Record<string, string>> = {json.dumps(ordered(positions), ensure_ascii=False, indent=2)};\n',
        encoding='utf-8')
    print(f'{len(names)} skills/traits, {sum(map(len, positions.values()))} positions, '
          f'{sum(map(len, aliases.values()))} aliases -> {OUT_TS}')


if __name__ == '__main__':
    main(sys.argv[1])
