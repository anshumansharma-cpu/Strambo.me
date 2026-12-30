"""Adds historic things from OpenStreetMap that someone described: ruins, wrecks, mines and memorials with their inscription.

It reads the map of the whole world (96 GB) as it comes in and keeps only what it needs. It has to go over it in
parts, needs osmium-tool, and takes about an hour. The middle of what is drawn as an outline comes from a search
server afterwards.

    python3 tools/places/osm.py /tmp/places [date of the map, such as 261214]
"""
import glob
import json
import os
import re
import struct
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

PLANET = 'https://osm-planet-us-west-2.s3.us-west-2.amazonaws.com/planet/pbf/20%s/planet-%s.osm.pbf'
SERVER = 'https://overpass.private.coffee/api/interpreter'
PARTS = 4
PIECE = 10 ** 9
KEEP = '''nw/historic nw/inscription nw/inscription:en nw/tourism=attraction,artwork,viewpoint,museum nw/natural=volcano,cave_entrance,arch,geyser,hot_spring,rock,stone nw/waterway=waterfall
nw/ruins nw/man_made=lighthouse,windmill,watermill,mineshaft,adit,telescope,observatory nw/military=bunker nw/place=island,islet,locality'''.split()
READ = 100  # letters
ENGLISH = re.compile(r'\b(the|of|and|was|were|is|in|by|this|from|who|here|which|with)\b', re.I)
FALLEN = re.compile(r'glory of god|fell in|gave their lives|laid down|in memory of|in loving|killed in action|who died|roll of honou?r|names? live|stolperstein|here lived', re.I)
TRADE = re.compile(r'https?:|www\.|opening hours|book (now|your)|we offer|our (guests|menu|staff)|€|\+\d{6}', re.I)
Agent = {'User-Agent': 'geo-places-list/1.0'}


def part(folder, url, head, number, start, end):
    """The things to keep from one part of the file"""
    out = os.path.join(folder, f'part{number}.osm.pbf')
    if os.path.exists(out):
        return
    filter = subprocess.Popen(['osmium', 'tags-filter', '--no-progress', '-R', '-F', 'pbf', '-', *KEEP, '-f', 'pbf', '-o', out + '.part', '--overwrite'], stdin=subprocess.PIPE)
    filter.stdin.write(head)
    while start < end:
        stop = min(end, start + PIECE)
        piece = os.path.join(folder, f'piece{number}')
        subprocess.run(['curl', '-sf', '--retry', '5', '-A', Agent['User-Agent'], '-r', f'{start}-{stop - 1}', '-o', piece, url], check=True)
        with open(piece, 'rb') as file:
            while block := file.read(1 << 22):
                filter.stdin.write(block)
        os.remove(piece)
        start = stop
    filter.stdin.close()
    if filter.wait():
        raise SystemExit('osmium stopped')
    os.rename(out + '.part', out)


def planet(folder, date):
    url = PLANET % (date[:2] if len(date) == 6 else date, date)

    def get(start, end):
        with urllib.request.urlopen(urllib.request.Request(url, headers={**Agent, 'Range': f'bytes={start}-{end - 1}'}), timeout=60) as response:
            return response.read(), int(response.headers['Content-Range'].split('/')[1])
    data, size = get(0, 200000)
    length = struct.unpack('>I', data[:4])[0]
    at, body, shift = data.rindex(b'\x18', 4, 4 + length) + 1, 0, 0
    while True:
        body |= (data[at] & 127) << shift
        shift += 7
        at += 1
        if data[at - 1] < 128:
            break
    head = data[:4 + length + body]
    cuts = [len(head)]
    for i in range(1, PARTS):  # a part starts where a block starts
        near = size * i // PARTS
        data, _ = get(near, near + 40_000_000)
        cuts.append(near + data.index(b'\x0a\x07OSMData') - 4)
    cuts.append(size)
    with ThreadPoolExecutor(PARTS) as pool:
        list(pool.map(lambda i: part(folder, url, head, i, cuts[i], cuts[i + 1]), range(PARTS)))


def row(tags):
    """[name, kind, Wikidata, Wikipedia, words, whether they are written there, whether it stays in the background]"""
    texts = [re.sub(r'\s+', ' ', tags.get(key, '').replace('|', ' ')).strip() for key in ('description:en', 'inscription:en', 'description', 'inscription')]
    words = next((i for i, text in enumerate(texts) if len(text) >= READ and len(ENGLISH.findall(text)) >= len(text) / 50 and not TRADE.search(text)), None)
    name = tags.get('name:en') or tags.get('name')
    if words is None or not name or tags.get('historic') == 'memorial' and tags.get('memorial') in ('stolperstein', 'bench', 'ghost_bike'):
        return None
    kind = next((tags[key] for key in ('historic', 'natural', 'waterway', 'man_made', 'military', 'place', 'tourism') if tags.get(key, 'yes') != 'yes'), '')
    return [name, kind, tags.get('wikidata', ''), tags.get('wikipedia', ''), texts[words], words in (1, 3), int(bool(FALLEN.search(texts[words])) or kind in ('artwork', 'war_memorial'))]


def middles(ids):
    """Where the outlines are: {id: (lon, lat)}"""
    query = f"[out:json][timeout:120];way(id:{','.join(ids)});out ids center;"
    for wait in range(1, 12):
        try:
            with urllib.request.urlopen(urllib.request.Request(SERVER, data=urllib.parse.urlencode({'data': query}).encode(), headers=Agent), timeout=150) as response:
                return {str(way['id']): (way['center']['lon'], way['center']['lat']) for way in json.load(response)['elements'] if 'center' in way}
        except (OSError, ValueError):
            time.sleep(10 * wait)
    print('missed', len(ids), flush=True)
    return {}


def main(folder, date='261214'):
    work = os.path.join(folder, 'planet')
    os.makedirs(work, exist_ok=True)
    planet(work, date)
    found, ways = [], {}
    for file in sorted(glob.glob(os.path.join(work, 'part*.osm.pbf'))):
        lines = subprocess.Popen(['osmium', 'cat', '--no-progress', file, '-f', 'opl'], stdout=subprocess.PIPE, text=True)
        text = lambda raw: re.sub(r'%([0-9a-f]+)%', lambda m: chr(int(m[1], 16)), raw)
        for line in lines.stdout:
            if 'description' not in line and 'inscription' not in line:
                continue
            values = {value[0]: value[1:] for value in line.rstrip('\n').split(' ')[1:] if value}
            tags = dict(tuple(text(half) for half in pair.partition('=')[::2]) for pair in values.get('T', '').split(',') if pair)
            told = row(tags)
            if not told:
                continue
            key = line.split(' ', 1)[0]
            if key[0] == 'n':
                found.append(['node/' + key[1:], float(values['x']), float(values['y']), *told])
            else:
                ways[key[1:]] = told
    print(len(found), 'points,', len(ways), 'outlines', flush=True)
    ids = sorted(ways)
    for start in range(0, len(ids), 1000):
        for key, spot in middles(ids[start:start + 1000]).items():
            found.append(['way/' + key, *spot, *ways[key]])
    with open(os.path.join(folder, 'osm.json'), 'w') as out:
        json.dump(found, out, ensure_ascii=False)
    print(len(found), 'places')


if __name__ == '__main__':
    main(*sys.argv[1:])
