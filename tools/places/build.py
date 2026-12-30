"""Makes data/places/: every place with a spot on the map and an English Wikipedia article, in small tiles.

A place is labelled by what it is about and never ranked: what to show depends on the person who flies, so that
is decided per flight in app/score.js. First run pull.py with the same folder.

    python3 tools/places/build.py /tmp/places
"""
import collections
import glob
import gzip
import json
import math
import os
import re
import shutil
import sys

from pull import ask

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
DATA = os.path.join(ROOT, 'data')
FULL = 4000  # a tile with more places than this is cut in four
SHORT = 2000  # bytes of article source. Below this there are only a line or two to read
EMPTY = 8  # but in a square of one degree with fewer places than this, one of half that length is welcome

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
AREAS = '56061 6256 5107 165 9430 82794 1620908 3024240'  # whole countries, provinces, districts and oceans
WORLD_HERITAGE = 'Q9259'
METRO = 'Q928830'  # many are listed, but all are underground
# What the name gives away when Wikidata files it as something else, such as a state park
HISTORIC = re.compile(r'\b(Historic(al)? (Site|Park|Landmark)|Massacre|Indian (Industrial|Boarding|Residential) School|Internment Camp)\b', re.I)
SHOWS = re.compile(r'\b(Contest|Championships?|Olympics|Games|Awards?|Cup|Grand Prix|season|election)\b')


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
    rows, short, out = [], [], collections.Counter()
    for qid, (lon, lat, links, title, classes, heritage) in pulled.items():
        above = {root for c in classes for root in family.get(c, ())}
        about = [i for i, roots in kinds if roots & above]
        if HISTORIC.search(title) and names.index('historic') not in about:
            about.insert(0, names.index('historic'))
        fact = facts[qid][7] if qid in facts else 0
        telling = [names[i] for i in about if names[i] not in ('railways', 'buildings')]
        if re.match(r'(Lists?|Geography|Geology|History|Demographics|Economy|Climate|Composition|Solar eclipse) of ', title) or SHOWS.search(title) or re.match(r'\d{4} ', title):
            out['lists and events'] += 1
        elif not fact and METRO in classes or not telling and NOT_SPOTS & set(classes) or not fact and not heritage and not telling and everyday & above:
            out['schools, stations, roads, companies'] += 1
        elif not fact and not about and areas & above:
            out['whole regions'] += 1
        else:
            name = re.sub(r'\s*\([^)]*\)$', '', title).split(', ')[0]
            thin = not fact and lengths.get(title, SHORT) < SHORT
            (short if thin else rows).append([int(qid[1:]), round(lon, 4), round(lat, 4), links, name, 0 if name == title else title, about,
                         int(WORLD_HERITAGE in heritage), fact, lengths.get(title, 0) >> 10])
    squares = collections.Counter((math.floor(row[1]), math.floor(row[2])) for row in rows)
    welcome = [row for row in short if squares[math.floor(row[1]), math.floor(row[2])] < EMPTY and lengths[row[5] or row[4]] >= SHORT / 2]
    rows += welcome
    out['too short to read'] = len(short) - len(welcome)
    print(len(pulled), 'pulled,', len(rows), 'kept, left out:', dict(out))
    print({name: sum(1 for row in rows if i in row[6][:1]) for i, name in enumerate(names)}, 'other', sum(1 for row in rows if not row[6]))

    target = os.path.join(DATA, 'places')
    shutil.rmtree(target, ignore_errors=True)
    os.makedirs(target)
    tiles = []

    def cut(x, y, size, inside):
        if not inside:
            return
        if len(inside) > FULL and size > 0.2:
            half = size / 2
            for a in (x, x + half):
                for b in (y, y + half):
                    cut(a, b, half, [r for r in inside if a <= r[1] < a + half and b <= r[2] < b + half])
            return
        inside.sort(key=lambda row: row[0])
        with gzip.GzipFile(os.path.join(target, '%d.json.gz' % len(tiles)), 'wb', mtime=0) as file:
            file.write(json.dumps(inside, ensure_ascii=False, separators=(',', ':')).encode())
        tiles.append([x, y, size, len(inside)])

    for x in range(-180, 180, 20):
        for y in range(-90, 90, 20):
            cut(x, y, 20, [r for r in rows if x <= r[1] < x + 20 and y <= r[2] < y + 20])
    with open(os.path.join(target, 'index.json'), 'w') as file:
        json.dump({'source': 'Wikidata, CC0', 'subjects': names, 'fields': ['qid', 'lon', 'lat', 'sitelinks', 'name', 'title', 'subjects', 'worldHeritage', 'fact', 'kilobytes'],
                   'count': len(rows), 'tiles': tiles}, file, separators=(',', ':'))
    print(len(tiles), 'tiles,', sum(os.path.getsize(p) for p in glob.glob(target + '/*')) >> 10, 'KB')


if __name__ == '__main__':
    main(sys.argv[1])
