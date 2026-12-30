"""Makes data/remote.json.gz: little-known places in the parts of the world where data/places.json.gz has few.

They fill the long gaps on routes over places like northern Canada, Greenland and Siberia.
Asks Wikidata for each square of five degrees, and keeps the answers in the folder you name:

    python3 tools/remote/build.py /tmp/remote
"""
import collections
import gzip
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'data')
FEW = 3  # a square of one degree with fewer places than this counts as empty
KEEP = 6  # the most places to add to such a square
BOX = 5

# What is not worth a look from a plane: airports, reserves that are only a number, voting districts, stations, roads...
SKIP = {int(q) for q in '''
1248784 644371 94993988 62447 3143713 502074 695850 155239 2882257 14350 9826 3914 159334 3918 875538 34442 269949 428661
32099 146591 3887 11086064 5681048 5691927 55488 55678 88397339 483110 1076486 917092 1154710 2338524 16917 27686
6596424 17202187 4711861 192611 1154445 18810091 17455753 17457753 3327874 14762205 12357920 5532181 744913 3241045
8065 3839081 7944 12413618 15104814 133346 902814 3089219 168 6617741 295469 736917 3146899 708676 56061 81066200
5926864 130003 211748 123705 2983893 5 4830453 6881511 891723 476028 13406463 4167410 41710 34770 15324 27676428
82794 617807 952274 2566190 1062593 509686 3575773 7930989 174736 27995042 179049 2919841 43229 163740 11032 1616075
'''.split()}
# The ones with the best chance of a story go first
STORY = {int(q): w for q, w in {
    '55818': 3, '74047': 2.6, '852190': 2.6, '178561': 2.4, '1261499': 2, '839954': 2.4, '1785071': 2.2, '8072': 2.2, '34038': 2.2,
    '39715': 2, '749622': 2.2, '820477': 2, '12323': 1.6, '46169': 2, '2977': 1.6, '16970': 1.6, '33506': 1.6, '23413': 2,
    '15243209': 1.6, '1081138': 2.2, '210272': 1.8, '35509': 2, '150784': 1.8, '631305': 1.8, '42523': 1.8, '245016': 1.8,
    '17343829': 1.6, '269528': 1.6, '116175792': 2, '115662966': 1.8, '3957': 1.5, '532': 1.4, '486972': 1.4, '5084': 1.5,
    '17366755': 1.3, '956318': 1.3, '515': 1.5, '23442': 1.3, '35666': 1.2, '473972': 1.1, '2006279': 1.3, '28936794': 1.3,
    '8502': 0.8, '4022': 0.5, '23397': 0.5, '39594': 0.4, '47521': 0.2, '355304': 0.4, '192': 0.4, '191992': 0.5, '194408': 0.5,
}.items()}


def ask(x, y):
    query = f'''SELECT ?i ?c ?n ?t ?h (GROUP_CONCAT(DISTINCT STR(?k); separator=" ") AS ?ks) WHERE {{
      SERVICE wikibase:box {{ ?i wdt:P625 ?c .
        bd:serviceParam wikibase:cornerSouthWest "Point({x} {y})"^^geo:wktLiteral .
        bd:serviceParam wikibase:cornerNorthEast "Point({x + BOX} {y + BOX})"^^geo:wktLiteral . }}
      ?a schema:about ?i ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?t . ?i wikibase:sitelinks ?n .
      OPTIONAL {{ ?i wdt:P31 ?k }} OPTIONAL {{ ?i wdt:P1435 ?h }} }} GROUP BY ?i ?c ?n ?t ?h'''
    request = urllib.request.Request('https://query.wikidata.org/sparql?format=json', data=urllib.parse.urlencode({'query': query}).encode(),
                                     headers={'User-Agent': 'remote-places/1.0'})
    rows = json.load(urllib.request.urlopen(request, timeout=70))['results']['bindings']
    last = lambda row, key: row.get(key, {}).get('value', '').split('/')[-1]
    return [[last(r, 'i'), r['c']['value'], int(r['n']['value']), r['t']['value'],
             [k.split('/')[-1] for k in r.get('ks', {}).get('value', '').split()], last(r, 'h')] for r in rows]


def main(folder):
    os.makedirs(folder, exist_ok=True)
    known = json.load(gzip.open(os.path.join(DATA, 'places.json.gz')))['items']
    have = {row[0] for row in known}
    count = collections.Counter((math.floor(row[1]), math.floor(row[2])) for row in known)
    boxes = [(x, y) for x in range(-180, 180, BOX) for y in range(-85, 90, BOX)
             if sum(count[(x + a, y + b)] < FEW for a in range(BOX) for b in range(BOX)) >= 3]

    def fetch(box):
        name = os.path.join(folder, '%d_%d.json' % box)
        for wait in (3, 10, 30, 0):
            if os.path.exists(name):
                return
            try:
                with open(name + '.part', 'w') as out:
                    json.dump(ask(*box), out)
                os.rename(name + '.part', name)
            except Exception as error:
                print(box, error, flush=True)
                time.sleep(wait)
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(fetch, boxes))

    cells = collections.defaultdict(dict)
    for name in os.listdir(folder):
        if not name.endswith('.json'):
            continue
        for qid, point, links, title, classes, heritage in json.load(open(os.path.join(folder, name))):
            if not point.startswith('Point('):
                continue  # on the Moon or Mars
            lon, lat = map(float, point[6:-1].split())
            q = int(qid[1:])
            cell = (math.floor(lon), math.floor(lat))
            classes = [int(c[1:]) for c in classes if c[1:].isdigit()]
            if count[cell] >= FEW or q in have or not classes or SKIP & set(classes):
                continue
            if title.startswith(('List of', 'SM U-', 'Rural Municipality', 'Division No')) or 'electoral district' in title or title[-1].isdigit():
                continue
            worth = max(STORY.get(c, 0.9) for c in classes) + 0.6 * math.log(max(1, links)) + (0.8 if heritage else 0)
            name_only = title.split(' (')[0]
            cells[cell][q] = (worth, [q, round(lon, 4), round(lat, 4), links, name_only.split(', ')[0], 0 if name_only.split(', ')[0] == title else title, classes, 0])
    items = [row for cell in cells.values() for _, row in sorted(cell.values(), key=lambda e: -e[0])[:KEEP]]
    items.sort(key=lambda row: row[0])
    with gzip.GzipFile(os.path.join(DATA, 'remote.json.gz'), 'wb', mtime=0) as out:
        out.write(json.dumps({'items': items}, ensure_ascii=False, separators=(',', ':')).encode())
    print(len(items), 'places in', len(cells), 'squares')


if __name__ == '__main__':
    main(sys.argv[1])
