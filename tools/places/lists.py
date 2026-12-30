"""Adds places that Wikipedia describes only as a line in a list, such as "Listed buildings in Ripon" or "National
Register of Historic Places listings in Bristol Bay". It fetches just those pages out of the file with all articles.

First put enwiki-latest-pages-articles-multistream-index.txt.bz2 from https://dumps.wikimedia.org/enwiki/latest/ in the folder.

    python3 tools/places/lists.py /tmp/places
"""
import bz2
import hashlib
import html
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from voyage import plain

DUMP = 'https://dumps.wikimedia.org/enwiki/latest/enwiki-latest-pages-articles-multistream.xml.bz2'
AT_ONCE = 2
WANTED = re.compile(r'^(National Register of Historic Places listings in|Listed buildings in|Grade (I|II\*|A|B\+?) listed|Grade I and II\*|Scheduled [Mm]onuments in|List of (National Historic Landmarks|Registered Historic|[Hh]istoric ([Ss]ites|[Pp]laces|Monuments)|heritage|[Mm]onuments|State Protected|lighthouses|castles|shipwrecks|ghost towns|protected|listed|Cultural|.*([Hh]istorical markers|heritage sites|[Hh]istoric(al)? [Ll]andmarks|protected monuments|listed buildings|megalithic|stone circles|hill ?forts|scheduled|[Cc]ultural [Pp]ropert|[Ss]tate [Hh]istoric|waterfalls|caves|ruins|forts|windmills|watermills|covered bridges|[Aa]rchaeological sites|impact|missile|abandoned|Superfund|mines|tumuli|dolmens|battles|roadside attractions|cemeteries|observatories|volcanoes)))')
READ = 75  # letters
ENGLISH = re.compile(r'\b(the|of|and|was|were|is|in|by|this|from|with|has|it|to|a)\b', re.I)


def fetch(folder):
    out = os.path.join(folder, 'lists.jsonl')
    if os.path.exists(out):
        return out
    blocks, starts = {}, []
    for line in bz2.open(os.path.join(folder, 'enwiki-latest-pages-articles-multistream-index.txt.bz2'), 'rt'):
        start, _, title = line.rstrip('\n').split(':', 2)
        start = int(start)
        if not starts or starts[-1] != start:
            starts.append(start)
        if WANTED.match(html.unescape(title)):
            blocks.setdefault(start, set()).add(html.unescape(title))
    ends = dict(zip(starts, starts[1:]))
    jobs = []  # blocks beside each other come in one go
    for start in sorted(blocks.keys() & ends.keys()):
        if jobs and jobs[-1][-1][1] == start and len(jobs[-1]) < 10:
            jobs[-1].append((start, ends[start]))
        else:
            jobs.append([(start, ends[start])])

    def pages(job):
        first, last = job[0][0], job[-1][1]
        request = urllib.request.Request(DUMP, headers={'Range': f'bytes={first}-{last - 1}', 'User-Agent': 'geo-places-list/1.0'})
        for left in range(5, 0, -1):
            try:
                with urllib.request.urlopen(request, timeout=60) as response:
                    data = response.read()
                break
            except OSError:
                if left == 1:
                    raise
        found = []
        for start, end in job:
            for page in bz2.decompress(data[start - first:end - first]).decode('utf-8', 'replace').split('<page>')[1:]:
                title = html.unescape(re.search('<title>(.*?)</title>', page)[1])
                text = re.search(r'<text[^>]*>(.*?)</text>', page, re.S)
                if title in blocks[start] and text:
                    found.append([title, html.unescape(text[1])])
        return found
    with open(out + '.part', 'w') as file, ThreadPoolExecutor(AT_ONCE) as pool:
        for found in pool.map(pages, jobs):
            file.writelines(json.dumps(page, ensure_ascii=False) + '\n' for page in found)
    os.rename(out + '.part', out)
    return out


REF = re.compile(r'<ref[^>]*/>|<ref.*?</ref>|<!--.*?-->', re.S)
TURNS = ((re.compile(r'\{\{\s*(?:convert|cvt)\s*\|([\d.,/+]+)\s*\|\s*(?:(?:to|-|x|by|and)\s*\|\s*([\d.,/]+)\s*\|\s*)?([^|}]+)[^}]*\}\}', re.I), lambda m: f"{m[1]}{'–' + m[2] if m[2] else ''} {m[3]}"),
         (re.compile(r'\{\{\s*(?:circa|c\.)\s*\|([^|}]+)[^}]*\}\}', re.I), r'c. \1'), (re.compile(r'\{\{\s*(?:dts|start date)\s*\|([^|}]+)[^}]*\}\}', re.I), r'\1'),
         (re.compile(r'\{\{\s*(?:sort|sortname|ship|HMS|USS|SS|nowrap|small|center)\s*\|(?:[^|}]*\|)*([^|}]+)\}\}', re.I), r'\1'), (re.compile(r'\{\{\s*(?:frac|fraction)\s*\|(\d+)\|(\d+)\}\}', re.I), r'\1/\2'),
         (re.compile(r'<br\s*/?>', re.I), ' '))


def tidy(text):
    for find, to in TURNS:
        text = find.sub(to, text)
    return plain(text)


def spot(text):
    """The place in {{coord|54|8|14|N|1|31|25|W|...}} or {{coord|54.137|-1.52|...}}: (lon, lat)"""
    found = re.search(r'\{\{\s*coord\s*\|([^{}]*)\}\}', text, re.I)
    if not found:
        return None
    values = [value.strip() for value in found[1].split('|')]
    numbers, out = [], []
    for value in values:
        if re.fullmatch(r'[-+]?\d+(\.\d+)?', value):
            numbers.append(float(value))
        elif value.upper() in ('N', 'S', 'E', 'W') and numbers and len(numbers) <= 3:
            size = sum(number / 60 ** i for i, number in enumerate(numbers))
            out.append(-size if value.upper() in 'SW' else size)
            numbers = []
        elif '=' not in value and value:
            break
    if not out and len(numbers) >= 2:
        out = numbers[:2]
    return (out[1], out[0]) if len(out) == 2 else None


def template(text):
    """The values of a row that is a template, one on each line or all on one"""
    values, depth, now = [], 0, ''
    for piece in re.split(r'(\{\{|\}\}|\[\[|\]\]|\|)', text):
        depth += {'{{': 1, '[[': 1, '}}': -1, ']]': -1}.get(piece, 0)
        if piece == '|' and depth == 0:
            values.append(now)
            now = ''
        else:
            now += piece
    values.append(now)
    return {key.strip().lower(): value.strip() for key, eq, value in (value.partition('=') for value in values[1:]) if eq}


def templates(text):
    for found in re.finditer(r'\{\{[^{}|\n]*\b[Rr]ow\s*(?=\|)', text):
        depth = 0
        for piece in re.finditer(r'\{\{|\}\}', text[found.start():found.start() + 12000]):
            depth += 1 if piece[0] == '{{' else -1
            if not depth:
                yield template(text[found.start() + 2:found.start() + piece.start()])
                break


def from_template(values):
    get = lambda *keys: next((values[key] for key in keys if values.get(key)), '')
    try:
        at = float(get('lon', 'long', 'longitude')), float(get('lat', 'latitude'))
    except ValueError:
        at = spot(get('coord', 'coordinates', 'location', 'coords'))
    raw = get('name', 'site_name', 'site', 'title', 'item')
    words = tidy(get('description', 'notes', 'note', 'remarks', 'comments'))
    town = tidy(get('city', 'location', 'town', 'parish', 'municipality', 'place'))
    link = get('article') or (re.search(r'\[\[([^\]|]+)', raw) or ['', ''])[1]
    return at, tidy(raw), town, words, get('image'), link


def from_cells(row):
    at = spot(row)
    if not at:
        return None
    cells = [cell for line in re.split(r'\n\s*[|!]', '\n' + row) for cell in re.split(r'\|\||!!', line)]
    cells = [re.sub(r'^\s*(?:scope|style|class|align|valign|width|rowspan|colspan|data-sort-value|bgcolor|id)\s*=[^|\[{]*\|(?!\|)', '', cell).strip() for cell in cells]
    cells = [cell for cell in cells if cell]
    said = [(tidy(cell), cell) for cell in cells]
    words = max((text for text, _ in said), key=len, default='')
    named = re.search(r'\|\s*name\s*=\s*([^|}]+)', row)
    head = next(((text, cell) for text, cell in said if len(text) > 2 and text != words and not re.fullmatch(r'[\d\W]+', text) and not re.search(r'\[\[(?:File|Image):', cell)), ('', ''))
    name = tidy(named[1]) if named else re.split(r' \d+° | \(', head[0])[0]
    image = re.search(r'\[\[(?:File|Image):([^|\]]+)', row)
    link = re.search(r'\[\[(?!File:|Image:)([^\]|]+)', head[1])
    return at, name, '', words, image[1] if image else '', link[1] if link else ''


def main(folder):
    out, seen = [], set()
    for line in open(fetch(folder)):
        title, text = json.loads(line)
        text = REF.sub('', text)
        rows = [from_template(values) for values in templates(text)]
        for table in re.split(r'\n\s*\{\|', text)[1:]:
            rows += filter(None, map(from_cells, re.split(r'\n\s*\|-[^\n]*', table.split('\n|}')[0])))
        for at, name, town, words, image, link in rows:
            if not at or len(words) < READ or len(ENGLISH.findall(words)) < len(words) / 40 or not 2 < len(name) < 90 or not (-180 <= at[0] < 180 and -90 < at[1] < 90) or at == (0, 0):
                continue
            key = hashlib.md5(f'{name} {at[0]:.3f} {at[1]:.3f}'.encode()).hexdigest()[:10]
            if key in seen:
                continue
            seen.add(key)
            about = 'Listed building' if 'isted building' in title else ''
            about = ' in '.join(filter(None, (about, town))) if about else town
            # Lists of listed buildings tell of roofs and windows, so they stay in the background
            out.append([key, *at, name, about, words[:1500], int(title.startswith(('Listed buildings in', 'Grade '))), title, re.sub(r'^(File|Image):', '', image).strip(), link.split('#')[0].strip()])
    with open(os.path.join(folder, 'lists.json'), 'w') as file:
        json.dump(out, file, ensure_ascii=False)
    print(len(out), 'places')


if __name__ == '__main__':
    main(sys.argv[1])
