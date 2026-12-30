"""Adds places that have no article in any Wikipedia: listed monuments, from the heritage registers that Wikidata holds,
and with `rest` everything else. Only the ones with a photo: a bare name is nothing to look at or to read.

    python3 tools/places/registers.py /tmp/places
    python3 tools/places/registers.py /tmp/places rest
"""
import json
import os
import queue
import re
import sys
import threading

from pull import AT_ONCE, ask

# The registers: the property in Wikidata that holds the number of a place, and what it is called
REGISTERS = {
    'P649': 'US National Register', 'P1216': 'Historic England', 'P709': 'Historic Environment Scotland',
    'P1459': 'Cadw Wales', 'P380': 'Mérimée France', 'P359': 'Dutch Rijksmonumenten', 'P1764': 'Flanders Heritage',
    'P808': 'Spanish Bienes Culturales', 'P1600': 'Catalan Heritage', 'P1700': 'SIPA Portugal', 'P2186': 'Wiki Loves Monuments Italy',
    'P477': 'Canadian Register', 'P3008': 'Australian Heritage Database', 'P2951': 'Austrian Monuments', 'P381': 'Swiss Kulturgüter',
    'P1769': 'denkXweb Hesse', 'P2424': 'Berlin Monuments', 'P762': 'Czech Monument Catalogue', 'P1260': 'K-samsök Sweden',
    'P758': 'Norwegian Kulturminne', 'P3596': 'Danish Kulturarv', 'P4009': 'RKY Finland', 'P1371': 'Archaeological Survey of India',
}


def box(x, y, size, listed=True):
    rows = ask(f'''SELECT ?i (SAMPLE(?c) AS ?at) (SAMPLE(?l) AS ?name) (SAMPLE(?d) AS ?says) (SAMPLE(?p) AS ?photo) (GROUP_CONCAT(DISTINCT STR(?k); separator=" ") AS ?ks) (GROUP_CONCAT(DISTINCT STR(?h); separator=" ") AS ?hs) WHERE {{
      SERVICE wikibase:box {{ ?i wdt:P625 ?c .
        bd:serviceParam wikibase:cornerSouthWest "Point({x} {y})"^^geo:wktLiteral .
        bd:serviceParam wikibase:cornerNorthEast "Point({x + size} {y + size})"^^geo:wktLiteral . }}
      ?i wikibase:sitelinks 0 ; wdt:P18 ?p . {'?i wdt:P1435 ?h .' if listed else 'FILTER NOT EXISTS { ?i wdt:P1435 ?h }'}
      OPTIONAL {{ ?i wdt:P31 ?k }} OPTIONAL {{ ?i rdfs:label ?e . FILTER(LANG(?e) IN ("en", "mul")) }}
      OPTIONAL {{ ?i rdfs:label ?o . FILTER(LANG(?o) IN ("fr", "de", "nl", "es", "it", "pt", "ca", "sv", "da", "nb", "cs", "pl")) }} BIND(COALESCE(?e, ?o) AS ?l)
      OPTIONAL {{ ?i schema:description ?d . FILTER(LANG(?d) = "en") }} }} GROUP BY ?i''')
    get = lambda row, key: row.get(key, {}).get('value', '')
    ids = lambda row, key: [word.split('/')[-1] for word in get(row, key).split()]
    return [[ids(r, 'i')[0], get(r, 'at'), get(r, 'name'), get(r, 'says'), get(r, 'photo').split('/')[-1], ids(r, 'ks'), ids(r, 'hs')] for r in rows if get(r, 'name')]


def main(folder, rest=False):
    folder = os.path.join(folder, 'rest' if rest else 'registers')
    os.makedirs(folder, exist_ok=True)
    waiting = queue.LifoQueue()

    def work():
        while True:
            x, y, size = waiting.get()
            name = os.path.join(folder, f'{x}_{y}_{size}.json')
            try:
                if os.path.exists(name + '.cut'):
                    raise RuntimeError('cut before')
                if not os.path.exists(name):
                    rows = box(x, y, size, not rest)
                    with open(name + '.part', 'w') as out:
                        json.dump(rows, out)
                    os.rename(name + '.part', name)
            except Exception as error:
                if size < 0.05:
                    print('missed', x, y, size, error, flush=True)
                else:
                    open(name + '.cut', 'w').close()
                    for a in (x, x + size / 2):
                        for b in (y, y + size / 2):
                            waiting.put((a, b, size / 2))
            finally:
                waiting.task_done()

    # Europe holds most of them, so it starts with smaller boxes
    for x in range(-180, 180, 20):
        for y in range(-90, 90, 20):
            size = 2.5 if -20 <= x <= 20 and 30 <= y <= 50 else 10
            for i in range(int(20 / size)):
                for j in range(int(20 / size)):
                    waiting.put((x + i * size, y + j * size, size))
    for _ in range(AT_ONCE):
        threading.Thread(target=work, daemon=True).start()
    waiting.join()
    if rest:
        return
    # Which of all places with a spot on the map each register has
    with open(os.path.join(folder, '..', 'numbers.json'), 'w') as out:
        json.dump({key: numbers(key) for key in REGISTERS}, out)


def numbers(register):
    return [int(row['i']['value'].split('/Q')[-1]) for row in ask('SELECT DISTINCT ?i WHERE { ?i wdt:%s ?r ; wdt:P625 ?c }' % register) if '/Q' in row['i']['value']]


if __name__ == '__main__':
    main(sys.argv[1], 'rest' in sys.argv[2:])
