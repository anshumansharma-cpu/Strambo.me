"""Makes data/places/: every place with a spot on the map and something to read or to see, in small tiles.

Most have an English Wikipedia article. The scripts beside this one add places from other sources, and each is optional.

A place is labelled by what it is about and never ranked: what to show depends on the person who flies, so that
is decided per flight in app/score.js. First run pull.py with the same folder.

    python3 tools/places/build.py /tmp/places
"""
import collections
import glob
import gzip
import hashlib
import json
import math
import os
import re
import shutil
import sys
import urllib.parse

from pull import ask
from registers import REGISTERS

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
DATA = os.path.join(ROOT, 'data')
FULL = 2500  # a tile with more places than this is cut in four
SHORT = 2000  # bytes of article source. Below this there are only a line or two to read
EMPTY = 8  # but in a square of one degree with fewer places than this, one of half that length is welcome
TOLD_ABROAD = 6000  # bytes. In another language it takes a longer article, as many short ones were written by robots
SAME_KM = 0.3  # a sight from another source with the same name this close to one we have is the same sight

# What a place is about: the kinds in Wikidata, each with everything filed under it. The first that fits names the place.
SUBJECTS = {
    'battlefields': '178561 188055 4895508 1261499 645883',
    'wrecks': '852190 11446 428661 174736 12859788 2811',
    'ghosttowns': '74047 2974842 350895',
    'volcanoes': '8072 55818 83471 177380',
    'castles': '23413 57821 1785071 57831 88291',
    'ruins': '839954 15661340 109607 12516',
    'mosques': '32815',
    'monasteries': '44613 160742 1128397',
    'churches': '16970 108325 56242215',
    'temples': '44539 845945 697295 34627 5393308',
    'graves': '39614 381885 173387 162875 200141',
    'lighthouses': '39715',
    'palaces': '16560 879050 751876 3950 1802963 1343246',
    'mines': '820477 188040',
    'mills': '44494 185187 38720 83405 131734 156362',
    'bridges': '12280 12323 44377 474 18870689 12284 105731',
    'railways': '728937 22667 55488 55678',
    'science': '62832 184356 194188 1254933',
    'historic': '1081138 945507 2096204 18691599 245016 40357 64578911 152081',
    'monuments': '4989906 5003624 179700 860861',
    'museums': '33506 24354 153562',
    'caves': '35509 736917 8514 107679 631305',
    'islands': '23442 185113 39594 37901 40080 34763 45776 1402592 33837 1172599',
    'mountains': '8502 207326 46831 133056 35666 54050 740445',
    'lakes': '23397 131681 5926864 124714',
    'rivers': '4022 355304 34038 150784 39816',
    'parks': '46169 179049 473972 4421 170321 22698 1107656 811534 160091',
    'villages': '532 5084 17343829 498162 1529096',
    'towns': '486972 15284 3957 515 123705 188509 70208 1131296 3812392 1070990 1500350 1115575 2151232',
    'buildings': '41176 811979 15243209 811430 358',
}
# Things with a spot on the map that are not something to see from a plane. They stay out, unless they are a listed
# monument or Wikipedia's editors once told a surprising fact about them
EVERYDAY = '''5341295 2385804 3914 3918 16917 4287745 43229 4830453 34442 79007 62447 1248784 55488 55678 1076486 483110
1656682 171558 744913 40231 192611 7944 27020041 18608583 11032 14350 27686 11315 213441 5 34770 41710 13406463 4167410
3887 32099 146591 26540 12413618 15104814 133346 3241045 15275719'''
# A surprising fact does not make these worth a stop: companies, clubs, contests, elections, crashes, people
NOT_SPOTS = {'Q' + q for q in '''4830453 891723 6881511 43229 476028 163740 46970 11032 14350 1616075 5398426 744913 3002150 18608583 27020041
40231 110288240 276 3199915 132821 473853 21480300 2223653 5 15238777 847017 12973014 17156793 4498974'''.split()}
COMPANIES = {'Q4830453', 'Q891723', 'Q6881511'}  # these at least have an address, so they can still be asked for
AREAS = '56061 6256 5107 165 9430 82794 1620908 3024240'  # whole countries, provinces, districts and oceans
WORLD_HERITAGE = 'Q9259'
METRO = 'Q928830'  # many are listed, but all are underground
# What the name gives away when Wikidata files it as something else, such as a state park
HISTORIC = re.compile(r'\b(Historic(al)? (Site|Park|Landmark)|Massacre|Indian (Industrial|Boarding|Residential) School|Internment Camp)\b', re.I)
LATIN = re.compile(r"[A-Za-z\u00C0-\u024F\u1E00-\u1EFF\d .,'’()/&\"“”–-]+")
SHOWS = re.compile(r'\b(Contest|Championships?|Olympics|Games|Awards?|Cup|Grand Prix|season|election)\b')

# What a sight is about when only its name can tell, for sources without kinds
WORDS = {name: re.compile(r'\b(%s)\b' % (words or '(?!)'), re.I) for name, words in ((name, {
    'battlefields': 'battlefield|battle of', 'wrecks': 'shipwreck|wreck|ship|submarine|steamer', 'ghosttowns': 'ghost town', 'volcanoes': 'volcano|crater|geyser',
    'castles': 'castle|fort|fortress|citadel|castillo|château|burg|schloss', 'ruins': 'ruins?|archaeological|ancient|roman|megalith\\w*|dolmen|stone circle|petroglyphs?',
    'mosques': 'mosque|masjid|cami', 'monasteries': 'monastery|abbey|convent|priory', 'churches': 'church|cathedral|chapel|basilica', 'temples': 'temple|shrine|pagoda|stupa|synagogue|mandir|wat',
    'graves': 'tomb|cemetery|mausoleum|grave|graves|burial', 'lighthouses': 'lighthouse', 'palaces': 'palace|manor|mansion|villa|palazzo', 'mines': 'mines?|quarry',
    'mills': 'mill|windmill|watermill|factory|brewery|distillery', 'bridges': 'bridge|dam|aqueduct|viaduct', 'railways': 'railway|railroad|train', 'science': 'observatory|planetarium|space|telescope',
    'historic': 'historic site|prison|jail|camp|massacre|bunker', 'monuments': 'monument|memorial|statue|obelisk', 'museums': 'museum|gallery|theat(?:er|re)|museo|musée', 'caves': 'caves?|cavern|rocks?|arch',
    'islands': 'islands?|isle|beach|cape|bay|point', 'mountains': 'mountain|mount|mt|hill|peak|pass', 'lakes': 'lake|lagoon|reservoir', 'rivers': 'river|falls|waterfall|springs?|canyon|gorge',
    'parks': 'park|gardens?|reserve|forest|zoo|wildlife', 'villages': 'village', 'buildings': 'house|hall|tower|building|library'}.get(name)) for name in SUBJECTS)}

OSM = {'memorial': 'monuments', 'monument': 'monuments', 'ruins': 'ruins', 'archaeological_site': 'ruins', 'wreck': 'wrecks', 'ship': 'wrecks', 'mine': 'mines', 'mine_shaft': 'mines', 'adit': 'mines',
       'battlefield': 'battlefields', 'castle': 'castles', 'fort': 'castles', 'church': 'churches', 'monastery': 'monasteries', 'tomb': 'graves', 'manor': 'palaces', 'aqueduct': 'bridges', 'volcano': 'volcanoes', 'cave_entrance': 'caves', 'arch': 'caves', 'rock': 'caves', 'stone': 'caves', 'hot_spring': 'rivers', 'geyser': 'volcanoes', 'waterfall': 'rivers',
       'lighthouse': 'lighthouses', 'windmill': 'mills', 'watermill': 'mills', 'mineshaft': 'mines', 'observatory': 'science', 'telescope': 'science', 'bunker': 'historic', 'island': 'islands', 'islet': 'islands', 'museum': 'museums', 'building': 'buildings'}


def families(classes, folder):
    """{class: the kinds above that it is filed under}. What is filed under what is kept in the folder"""
    file = os.path.join(folder, 'families.json')
    parents = json.load(open(file)) if os.path.exists(file) else {}
    todo = [c for c in classes if c not in parents]
    while todo:  # one level up each time
        for start in range(0, len(todo), 400):
            batch = todo[start:start + 400]
            parents.update({c: [] for c in batch})
            for row in ask('SELECT ?c ?p WHERE { VALUES ?c { %s } ?c wdt:P279 ?p }' % ' '.join('wd:' + c for c in batch)):
                parents[row['c']['value'].split('/')[-1]].append(row['p']['value'].split('/')[-1])
        with open(file, 'w') as out:
            json.dump(parents, out)
        todo = sorted({p for up in parents.values() for p in up if re.fullmatch(r'Q\d+', p)} - parents.keys())
    family = {}
    for c in classes:
        seen, stack = {c}, [c]
        while stack:
            for p in parents.get(stack.pop(), ()):
                if p not in seen:
                    seen.add(p)
                    stack.append(p)
        family[c] = {q[1:] for q in seen}
    return family


def main(folder):
    pulled, lengths = {}, {}
    for name in glob.glob(os.path.join(folder, 'boxes', '*.json')):
        for qid, point, links, title, classes, heritage in json.load(open(name)):
            spot = re.fullmatch(r'Point\((\S+) (\S+)\)', point)  # others are on the Moon or Mars
            if spot and qid not in pulled:
                pulled[qid] = [-180.0 if float(spot[1]) >= 180 else float(spot[1]), min(float(spot[2]), 89.9999), links, title, [c for c in classes if re.fullmatch(r'Q\d+', c)], heritage]
    if os.path.exists(os.path.join(folder, 'lengths.json')):
        lengths = json.load(open(os.path.join(folder, 'lengths.json')))
    facts = {'Q%d' % row[0]: row for row in json.load(gzip.open(os.path.join(DATA, 'facts.json.gz')))['items']}
    for qid, (_, lon, lat, links, classes, heritage, title, _) in facts.items():
        pulled.setdefault(qid, [lon, lat, links, title, ['Q%d' % c for c in classes], [WORLD_HERITAGE] if heritage else []])
    count = collections.Counter(c for place in pulled.values() for c in place[4])
    family = families([c for c, _ in count.most_common()], folder)

    names = list(SUBJECTS)
    kinds = [(i, set(SUBJECTS[name].split())) for i, name in enumerate(names)]
    everyday, areas = set(EVERYDAY.split()), set(AREAS.split())
    # What is left out of a mix can still be asked for, or fill an empty stretch: the quiet ones
    rows, short, quiet, out = [], [], [], collections.Counter()
    for qid, (lon, lat, links, title, classes, heritage) in pulled.items():
        above = {root for c in classes for root in family.get(c, ())}
        about = [i for i, roots in kinds if roots & above]
        if HISTORIC.search(title) and names.index('historic') not in about:
            about.insert(0, names.index('historic'))
        fact = facts[qid][7] if qid in facts else 0
        telling = [names[i] for i in about if names[i] not in ('railways', 'buildings')]
        if re.match(r'(Lists?|Geography|Geology|History|Demographics|Economy|Climate|Composition|Solar eclipse) of ', title) or SHOWS.search(title) or re.match(r'\d{4} ', title):
            out['lists and events'] += 1
        elif not telling and (NOT_SPOTS - COMPANIES) & set(classes):
            out['clubs, contests, elections, crashes'] += 1
        elif not fact and not about and areas & above:
            out['whole regions'] += 1
        else:
            name = re.sub(r'\s*\([^)]*\)$', '', title).split(', ')[0]
            thin = not fact and lengths.get(title, SHORT) < SHORT
            plain = not fact and METRO in classes or not telling and COMPANIES & set(classes) or not fact and not heritage and not telling and everyday & above
            (quiet if plain else short if thin else rows).append([int(qid[1:]), round(lon, 4), round(lat, 4), links, name, 0 if name == title else title, about,
                         int(WORLD_HERITAGE in heritage), fact, lengths.get(title, 0) >> 10])
    squares = collections.Counter((math.floor(row[1]), math.floor(row[2])) for row in rows)
    welcome = [row for row in short if squares[math.floor(row[1]), math.floor(row[2])] < EMPTY and lengths[row[5] or row[4]] >= SHORT / 2]
    rows += welcome
    known = {row[0] for row in welcome}
    everyday_count = len(quiet)
    quiet += [row for row in short if row[0] not in known]
    print(len(pulled), 'pulled,', len(rows), 'kept,', everyday_count, 'everyday and', len(quiet) - everyday_count, 'short ones kept quiet, left out:', dict(out))
    sources = collections.OrderedDict([('wikipedia', len(rows) + len(quiet))])
    others(folder, pulled, rows, quiet, sources, families, kinds)
    print({name: sum(1 for row in rows if i in row[6][:1]) for i, name in enumerate(names)}, 'other', sum(1 for row in rows if not row[6]))

    target = os.path.join(DATA, 'places')
    shutil.rmtree(target, ignore_errors=True)
    listed = {row[0] for row in rows + quiet}
    numbers = os.path.join(folder, 'numbers.json')
    counts = {name: sum(q in listed for q in ids) for name, ids in json.load(open(numbers)).items()} if os.path.exists(numbers) else {}
    sources['wikidata'] = sum(isinstance(q, int) for q in listed)  # it has the spot of nearly every place
    head = {'subjects': names, 'fields': ['qid', 'lon', 'lat', 'sitelinks', 'name', 'title', 'subjects', 'worldHeritage', 'fact', 'kilobytes', 'more'], 'sources': sources, 'registers': {REGISTERS[key]: n for key, n in counts.items() if n}}
    write(target, rows, head)
    write(os.path.join(target, 'quiet'), quiet, head, FULL // 2)


def near(rows):
    """Whether a place with this name is already on the list, close to this spot"""
    cells = collections.defaultdict(list)
    norm = lambda name: re.sub(r'\W+', '', name.lower())
    for row in rows:
        cells[math.floor(row[1] * 100), math.floor(row[2] * 100)].append((norm(row[4]), row[1], row[2]))

    def test(name, lon, lat):
        name, x, y = norm(name), math.floor(lon * 100), math.floor(lat * 100)
        for a in (x - 1, x, x + 1):
            for b in (y - 1, y, y + 1):
                for other, lon2, lat2 in cells.get((a, b), ()):
                    if (other == name or len(other) > 5 and len(name) > 5 and (other in name or name in other)) and math.hypot((lon - lon2) * math.cos(math.radians(lat)), lat - lat2) * 111 < SAME_KM:
                        return True
        return False
    return test


def others(folder, pulled, rows, quiet, sources, families, kinds):
    """Adds the places from the other sources. The last value of their rows says where they are from: 's' the source,
    't' the text to read, 'a' what it is in a few words, 'p' its photo on Wikimedia Commons, 'u' its page"""
    def load(name):
        file = os.path.join(folder, name)
        return json.load(open(file)) if os.path.exists(file) else []

    # From the registers in Wikidata, and the rest of Wikidata: a photo and a line, so they stay quiet
    listed = {}
    for part in ('registers', 'rest'):
        for name in glob.glob(os.path.join(folder, part, '*.json')):
            for row in json.load(open(name)):
                listed.setdefault(row[0], row)
    family = families(sorted({c for row in listed.values() for c in row[5] if re.fullmatch(r'Q\d+', c)}), folder)
    count = 0
    for qid, point, name, says, photo, classes, heritage in listed.values():
        spot = re.fullmatch(r'Point\((\S+) (\S+)\)', point)
        if not spot or qid in pulled or not heritage and (NOT_SPOTS & set(classes) or not says):
            continue
        above = {root for c in classes for root in family.get(c, ())}
        quiet.append([int(qid[1:]), round(float(spot[1]), 4), round(float(spot[2]), 4), 0, name, 0, [i for i, roots in kinds if roots & above], 0, 0, 0,
                      {'s': 'registers' if heritage else 'wikidata', **({'a': says} if says else {}), **photo_of(photo)}])
        count += bool(heritage)
    if count:
        sources['registers'] = count

    # In another Wikipedia, for places that the English one does not have
    abroad = load('languages.json') or {}
    abroad = {q: place for q, place in abroad.items() if len(place) > 5 and q not in pulled}
    family = families(sorted({c for place in abroad.values() for c in place[7] if re.fullmatch(r'Q\d+', c)}), folder)
    everyday, areas = set(EVERYDAY.split()), set(AREAS.split())
    languages = collections.Counter()
    for q, (lang, lon, lat, title, length, name, says, classes, links, heritage) in abroad.items():
        plain = re.sub(r'\s*\([^)]*\)$', '', title)
        name = name or (plain if LATIN.fullmatch(plain) else '')
        above = {root for c in classes for root in family.get(c, ())}
        about = [i for i, roots in kinds if roots & above]
        telling = [i for i in about if list(SUBJECTS)[i] not in ('railways', 'buildings')]
        if not name or not LATIN.match(name) or not telling and NOT_SPOTS & set(classes) or not about and areas & above or re.match(r'\d{4} |Lists? of ', name) or SHOWS.search(name):
            continue
        hushed = METRO in classes or not heritage and not telling and everyday & above or length < TOLD_ABROAD
        (quiet if hushed else rows).append([int(q[1:]), round(lon, 4), round(lat, 4), links, name, 0 if title == name else title, about, int(WORLD_HERITAGE in heritage), 0, length >> 10,
                                            {'l': lang, **({'a': says} if says else {})}])
        languages[lang] += 1
    sources['languages'] = dict(languages)
    pulled = set(pulled) | set(abroad)

    # What Wikipedia says about a place in a list, for places without an article long enough to read
    read, have = {row[5] or row[4] for row in rows}, near(rows)
    lines, hush = [], []
    for key, lon, lat, name, area, words, hushed, page, image, link in load('lists.json'):
        if link in read or have(name, lon, lat):
            continue
        about = [i for i, test in enumerate(WORDS.values()) if test.search(name)] or [list(SUBJECTS).index('buildings')]
        (hush if hushed else lines).append(['L' + key, round(lon, 4), round(lat, 4), 0, name, 0, about, 0, 0, 0, {'s': 'lists', 't': brief(words) if hushed else words, 'u': page, **({'a': area} if area else {}), **photo_of(image)}])
    if lines:
        # The same place with only a photo is no longer needed
        same = near(lines + hush)
        quiet[:] = [row for row in quiet if len(row) < 11 or row[10].get('s') != 'registers' or not same(row[4], row[1], row[2])]
        sources['registers'] = sum(1 for row in quiet if len(row) > 10 and row[10].get('s') == 'registers')
        sources['lists'] = len(lines) + len(hush)
        rows += lines
        quiet += hush

    # Wikivoyage has words of its own, written for visitors
    have, count = near(rows), 0
    for qid, lon, lat, name, page, article, words in load('voyage.json'):
        if article or qid in pulled or have(name, lon, lat):
            continue
        about = [i for i, test in enumerate(WORDS.values()) if test.search(name)]
        if re.fullmatch(r'(the )?(old )?([a-z]+|fire tower|city wall|town hall)\.?', name, re.I) and about:  # which synagogue?
            name = name.rstrip('.') + ', ' + page
        rows.append(['V%d' % count, round(lon, 4), round(lat, 4), 0, name, 0, about, 0, 0, 0, {'s': 'wikivoyage', 't': words, 'u': page}])
        count += 1
    if count:
        sources['wikivoyage'] = count

    # OpenStreetMap has what is written on signs and memorials
    have, count = near(rows), 0
    for page, lon, lat, title, kind, qid, article, words, written, hushed in load('osm.json'):
        if qid in pulled or article or have(title, lon, lat):
            continue
        about = [i for i, (key, test) in enumerate(WORDS.items()) if OSM.get(kind) == key or test.search(title)]
        (quiet if hushed else rows).append(['O' + page.replace('/', ''), round(lon, 4), round(lat, 4), 0, title[:90], 0, about, 0, 0, 0,
                                            {'s': 'openstreetmap', 't': ('Written there: “%s”' % words if written else words)[:500 if hushed else 1500], 'u': page}])
        if qid:
            pulled.add(qid)
        count += 1
    if count:
        sources['openstreetmap'] = count

    for name, source, letter, guess in (('ancient.json', 'pleiades', 'P', 'ruins'), ('plaques.json', 'plaques', 'K', 'monuments'),
                                        ('buildings.json', 'buildings', 'B', 'buildings'), ('monuments.json', 'monuments', 'M', 'ruins')):
        count = told(name, source, letter, rows, quiet, load, guess)
        if count:
            sources[source] = count


def told(name, source, letter, rows, quiet, load, guess=None):
    """Adds the places of told.py, which all have words of their own"""
    have, count = near(rows), 0
    for key, lon, lat, title, area, words, *hushed in load(name):
        if have(title, lon, lat):
            continue
        about = [i for i, (kind, test) in enumerate(WORDS.items()) if test.search(title)] or ([list(SUBJECTS).index(guess)] if guess else [])
        (quiet if hushed and hushed[0] else rows).append([letter + key, round(lon, 4), round(lat, 4), 0, title, 0, about, 0, 0, 0, {'s': source, 't': brief(words) if hushed and hushed[0] else words, 'u': key, **({'a': area} if area else {})}])
        count += 1
    return count


def brief(words, most=500):
    """The first sentences: the quiet places load by the thousand when someone asks for something"""
    if len(words) <= most:
        return words
    cut = words[:most]
    end = cut.rfind('. ')
    return cut[:end + 1] if end > most / 3 else re.sub(r'\s\S*$', '…', cut)


def photo_of(address):
    """{'p': 'ab/Name.jpg'}: a photo on Wikimedia Commons, with the folder it is in there. Nothing for drawings and scans"""
    name = urllib.parse.unquote(address).replace(' ', '_')
    name = name[:1].upper() + name[1:]
    return {'p': hashlib.md5(name.encode()).hexdigest()[:2] + '/' + name} if re.search(r'\.(jpe?g|png)$', name, re.I) else {}


def write(target, rows, head, full=FULL):
    os.makedirs(target)
    tiles = []

    def cut(x, y, size, inside):
        if not inside:
            return
        if len(inside) > full and size > 0.2:
            half = size / 2
            for a in (x, x + half):
                for b in (y, y + half):
                    cut(a, b, half, [r for r in inside if a <= r[1] < a + half and b <= r[2] < b + half])
            return
        inside.sort(key=lambda row: str(row[0]).zfill(12))
        with gzip.GzipFile(os.path.join(target, '%d.json.gz' % len(tiles)), 'wb', mtime=0) as file:
            file.write(json.dumps(inside, ensure_ascii=False, separators=(',', ':')).encode())
        tiles.append([x, y, size, len(inside)])

    for x in range(-180, 180, 20):
        for y in range(-90, 90, 20):
            cut(x, y, 20, [r for r in rows if x <= r[1] < x + 20 and y <= r[2] < y + 20])
    with open(os.path.join(target, 'index.json'), 'w') as file:
        json.dump({**head, 'count': len(rows), 'tiles': tiles}, file, separators=(',', ':'))
    print(len(tiles), 'tiles,', sum(os.path.getsize(p) for p in glob.glob(target + '/*')) >> 10, 'KB')


if __name__ == '__main__':
    main(sys.argv[1])
