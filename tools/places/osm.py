"""Adds historic things from OpenStreetMap that someone described: ruins, wrecks, mines and memorials with their inscription.

The answers stay in the folder you name, so a stopped run goes on where it was. The server is often busy, so it takes hours:

    python3 tools/places/osm.py /tmp/places
"""
import collections
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

from pull import INDEX

SERVER = 'https://overpass.private.coffee/api/interpreter'
READ = 80  # letters
ENGLISH = re.compile(r'\b(the|of|and|was|were|is|in|by|this|from|who|here)\b', re.I)


class Busy(Exception):
    pass


def ask(x, y, size):
    keys = ''.join(f'nw.all["{key}"];' for key in ('description', 'inscription', 'description:en', 'inscription:en'))
    query = f'[out:json][timeout:170];nw[historic][name]({y},{x},{y + size},{x + size})->.all;({keys});out tags center;'
    request = urllib.request.Request(SERVER, data=urllib.parse.urlencode({'data': query}).encode(), headers={'User-Agent': 'geo-places-list/1.0'})
    try:
        with urllib.request.urlopen(request, timeout=200) as response:
            answer = json.load(response)
    except urllib.error.HTTPError as error:
        if error.code not in (429, 502, 503, 504):
            raise
        raise Busy(int(error.headers.get('Retry-After') or 15))
    if answer.get('remark'):
        raise ValueError(answer['remark'][:100])  # too much for one question
    return answer['elements']


def row(element):
    tags, spot = element['tags'], element.get('center', element)
    texts = [tags.get(key, '') for key in ('description:en', 'inscription:en', 'description', 'inscription')]
    words = next((re.sub(r'\s+', ' ', text).strip() for text in texts if len(text) >= READ and len(ENGLISH.findall(text)) >= 4), None)
    return words and [f"{element['type']}/{element['id']}", spot['lon'], spot['lat'], tags.get('name:en') or tags['name'], tags['historic'], tags.get('wikidata', ''), tags.get('wikipedia', ''), words, words in (re.sub(r'\s+', ' ', t).strip() for t in (texts[1], texts[3]))]


def main(folder):
    folder = os.path.join(folder, 'osm')
    os.makedirs(folder, exist_ok=True)
    # Squares of five degrees, the ones with the most places first
    many = collections.Counter()
    for x, y, size, count in json.load(open(INDEX))['tiles']:
        if size <= 5:
            many[math.floor(x / 5) * 5, math.floor(y / 5) * 5] += count
        else:
            for a in range(int(x), int(x + size), 5):
                for b in range(int(y), int(y + size), 5):
                    many[a, b] += count / (size / 5) ** 2
    todo = [(x, y, 5) for (x, y), count in reversed(many.most_common()) if count > 100]
    waits = 0
    while todo:
        x, y, size = todo.pop()
        name = os.path.join(folder, f'{x}_{y}_{size}.json')
        if os.path.exists(name):
            continue
        try:
            rows = [found for found in map(row, ask(x, y, size)) if found]
            with open(name + '.part', 'w') as out:
                json.dump(rows, out, ensure_ascii=False)
            os.rename(name + '.part', name)
            print(x, y, size, len(rows), flush=True)
            waits = 0
        except Busy as busy:
            waits += 1
            if waits > 40:
                raise SystemExit('The server stays busy. Start again later')
            todo.insert(0, (x, y, size))
            time.sleep(min(120, busy.args[0] * waits))
        except (ValueError, OSError) as error:
            print('split', x, y, size, error, flush=True)
            if size > 1:
                todo += [(a, b, size / 2) for a in (x, x + size / 2) for b in (y, y + size / 2)]
            time.sleep(5)


if __name__ == '__main__':
    main(sys.argv[1])
