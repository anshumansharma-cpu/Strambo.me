"""Asks Wikidata for every item with coordinates and an English Wikipedia article, box by box.

The answers stay in the folder you name, so a stopped run goes on where it was. It takes about an hour:

    python3 tools/places/pull.py /tmp/places
"""
import gzip
import json
import os
import queue
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

INDEX = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'data', 'places', 'index.json')
AT_ONCE = 4  # Wikidata allows five


def ask(query, tries=6):
    request = urllib.request.Request('https://query.wikidata.org/sparql?format=json', data=urllib.parse.urlencode({'query': query}).encode(),
                                     headers={'User-Agent': 'geo-places-list/1.0', 'Accept-Encoding': 'gzip'})
    for left in range(tries, 0, -1):
        try:
            with urllib.request.urlopen(request, timeout=75) as response:
                data = response.read()
                return json.loads(gzip.decompress(data) if response.headers.get('Content-Encoding') == 'gzip' else data)['results']['bindings']
        except urllib.error.HTTPError as error:
            if error.code not in (429, 502, 503) or left == 1:
                raise
            time.sleep(int(error.headers.get('Retry-After') or 30) + 1)
        except urllib.error.URLError as error:  # no connection at all, which says nothing about the question
            if left == 1 or isinstance(error.reason, TimeoutError):
                raise
            time.sleep(20)


def box(x, y, size):
    rows = ask(f'''SELECT ?i ?c ?n ?t (GROUP_CONCAT(DISTINCT STR(?h); separator=" ") AS ?hs) (GROUP_CONCAT(DISTINCT STR(?k); separator=" ") AS ?ks) WHERE {{
      SERVICE wikibase:box {{ ?i wdt:P625 ?c .
        bd:serviceParam wikibase:cornerSouthWest "Point({x} {y})"^^geo:wktLiteral .
        bd:serviceParam wikibase:cornerNorthEast "Point({x + size} {y + size})"^^geo:wktLiteral . }}
      ?a schema:about ?i ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?t . ?i wikibase:sitelinks ?n .
      OPTIONAL {{ ?i wdt:P31 ?k }} OPTIONAL {{ ?i wdt:P1435 ?h }} }} GROUP BY ?i ?c ?n ?t''')
    ids = lambda row, key: [word.split('/')[-1] for word in row.get(key, {}).get('value', '').split()]
    return [[ids(r, 'i')[0], r['c']['value'], int(r['n']['value']), r['t']['value'], ids(r, 'ks'), ids(r, 'hs')] for r in rows]


def main(folder):
    folder = os.path.join(folder, 'boxes')
    os.makedirs(folder, exist_ok=True)
    tiles = json.load(open(INDEX))['tiles'] if os.path.exists(INDEX) else []
    waiting = queue.LifoQueue()

    def add(x, y, size):
        # Where the last list needed small tiles, start with small boxes
        if any(s < size and x <= a < x + size and y <= b < y + size for a, b, s, _ in tiles):
            quarter(x, y, size)
        else:
            waiting.put((x, y, size))

    def quarter(x, y, size):
        for a in (x, x + size / 2):
            for b in (y, y + size / 2):
                add(a, b, size / 2)

    def work():
        while True:
            x, y, size = waiting.get()
            name = os.path.join(folder, f'{x}_{y}_{size}.json')
            try:
                if os.path.exists(name + '.cut'):
                    quarter(x, y, size)
                elif not os.path.exists(name):
                    rows = box(x, y, size)
                    with open(name + '.part', 'w') as out:
                        json.dump(rows, out)
                    os.rename(name + '.part', name)
            except Exception as error:  # mostly too many places for one minute, so ask for less at a time
                if size < 0.05:
                    print('missed', x, y, size, error, flush=True)
                else:
                    open(name + '.cut', 'w').close()
                    quarter(x, y, size)
            finally:
                waiting.task_done()

    for x in range(-180, 180, 20):
        for y in range(-90, 90, 20):
            add(x, y, 20)
    for _ in range(AT_ONCE):
        threading.Thread(target=work, daemon=True).start()
    waiting.join()


if __name__ == '__main__':
    main(sys.argv[1])
