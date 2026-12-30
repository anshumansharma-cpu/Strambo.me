"""Fetches Ireland's two inventories (CC BY 4.0) for told.py: historic buildings and archaeological monuments.

    python3 tools/places/ireland.py /tmp/places
"""
import json
import os
import sys
import urllib.parse
import urllib.request

SERVER = 'https://services-eu1.arcgis.com/HyjXgkV6KGMSF3jt/arcgis/rest/services/'
LISTS = {
    'buildings.jsonl': ('NIAHBuildingsOpenData/FeatureServer/0', "APPRAISAL IS NOT NULL AND CHAR_LENGTH(APPRAISAL) > 120"),
    'monuments.jsonl': ('SMROpenData/FeatureServer/0', '1=1'),
}


def ask(layer, **more):
    query = urllib.parse.urlencode({'f': 'json', **more})
    request = urllib.request.Request(f'{SERVER}{layer}/query?{query}', headers={'User-Agent': 'geo-places-list/1.0'})
    with urllib.request.urlopen(request, timeout=90) as response:
        answer = json.load(response)
    if 'error' in answer:
        raise SystemExit(answer['error'])
    return answer


def main(folder):
    for name, (layer, where) in LISTS.items():
        start = 0
        with open(os.path.join(folder, name), 'w') as out:
            while True:
                answer = ask(layer, where=where, outFields='*', returnGeometry='false', resultOffset=start, resultRecordCount=2000)
                rows = [feature['attributes'] for feature in answer['features']]
                out.writelines(json.dumps(row, ensure_ascii=False) + '\n' for row in rows)
                start += len(rows)
                if not rows or not answer.get('exceededTransferLimit'):
                    break
        print(name, start, flush=True)


if __name__ == '__main__':
    main(sys.argv[1])
