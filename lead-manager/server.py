"""Serve the Nexora lead manager locally using open data."""
from datetime import date
from functools import lru_cache
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO, TextIOWrapper
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from urllib.request import getproxies, urlopen
from zipfile import ZipFile

import argparse
import json
import math
import os
import re
import tempfile
import unicodedata

from overturemaps import core
from pyarrow import fs

HERE = Path(__file__).resolve().parent
GEONAMES = 'https://download.geonames.org/export/dump/cities500.zip'
OVERTURE = 'https://docs.overturemaps.org/guides/places/'
ONS = 'https://www.ons.gov.uk/explore-local-statistics/indicators/population-by-age-and-sex'

# The pinned Overture client uses Arrow's S3 transport, which does not read
# the OS's HTTPS proxy. Keep anonymous S3 requests on that configured route.
if proxy := getproxies().get('https'):
    options = urlsplit(proxy)

    def arrow_s3(connect_timeout=None, request_timeout=None):
        return fs.S3FileSystem(
            anonymous=True, region='us-west-2', proxy_options=proxy,
            connect_timeout=connect_timeout or 10, request_timeout=request_timeout or 20,
        )

    if options.scheme in {'http', 'https'} and options.hostname:
        core._s3_filesystem = arrow_s3


def norm(value):
    text = unicodedata.normalize('NFKD', value.casefold())
    text = ''.join(c for c in text if not unicodedata.combining(c))
    return re.sub(r"[\W_]+", " ", text).strip()


def category_terms(value):
    words = norm(value).split()
    return ' '.join(word[:-1] if len(word) > 3 and word.endswith('s') and not word.endswith('ss')
                    else word for word in words)


def remote(url):
    with urlopen(url, timeout=25) as response:
        return response.read()


@lru_cache(maxsize=1)
def cities():
    cache = Path(os.environ.get('LOCALAPPDATA') or Path.home() / '.cache') / 'Nexora'
    cache.mkdir(parents=True, exist_ok=True)
    archive = cache / 'cities500.zip'
    try:
        payload = archive.read_bytes()
    except FileNotFoundError:
        payload = remote(GEONAMES)
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as tmp:
            tmp.write(payload)
        os.replace(tmp.name, archive)
    with ZipFile(BytesIO(payload)) as z, TextIOWrapper(z.open('cities500.txt'), encoding='utf-8') as source:
        rows = []
        for line in source:
            row = line.rstrip('\n').split('\t')
            if len(row) != 19:
                continue
            rows.append((norm(row[1]), norm(row[2]), int(row[14]), {
                'id': row[0], 'name': row[1], 'country': row[8], 'region': row[10],
                'lat': float(row[4]), 'lon': float(row[5]),
            }))
        return rows


def locate(query, country):
    key = norm(query)
    matches = []
    if not key:
        return []
    for name, alt, population, record in cities():
        if country and country != record['country']:
            continue
        if name == key or alt == key:
            matches.append((0, -population, record))
        elif name.startswith(key) or alt.startswith(key):
            matches.append((1, -population, record))
    return [r for _, _, r in sorted(matches, key=lambda x: x[:2])[:10]]


@lru_cache(maxsize=2)
def release_for_day(day):
    return core.get_latest_release()


def safe_website(values):
    for value in values or []:
        try:
            url = urlsplit(value)
            if url.scheme in ('http', 'https') and url.hostname and not url.username and not url.password:
                return value
        except ValueError:
            continue
    return ''


@lru_cache(maxsize=2)
def place_window(release, south, west, north, east):
    if west < -180 or east > 180:
        windows = [(max(west, -180), south, min(east, 180), north)]
        windows.append((west+360, south, 180, north) if west < -180 else (-180, south, east-360, north))
    else:
        windows = [(west, south, east, north)]
    payloads = []
    for bbox in windows:
        reader = core.record_batch_reader('place', bbox=bbox, release=release, connect_timeout=12, request_timeout=25)
        if reader is None:
            continue
        for batch in reader:
            columns = ['id', 'names', 'bbox', 'basic_category', 'taxonomy', 'addresses',
                       'websites', 'phones', 'operating_status', 'confidence', 'sources']
            payloads.extend(batch.select(columns).to_pylist())
    return payloads


def distance_km(lat, lon, point_lat, point_lon):
    a, b = math.radians(lat), math.radians(point_lat)
    delta = math.radians(point_lon-lon)
    k = math.sin((b-a)/2)**2 + math.cos(a)*math.cos(b)*math.sin(delta/2)**2
    return 12742 * math.asin(min(1, math.sqrt(k)))


def search(query):
    lat, lon, radius = (float(query[k]) for k in ('lat', 'lon', 'radius'))
    if not (-89.5 <= lat <= 89.5 and -180 <= lon <= 180 and 0.1 <= radius <= 15):
        raise ValueError('Use valid coordinates and a radius between 0.1 and 15 km.')
    lat_delta = radius / 110.57
    south, north = lat-lat_delta, lat+lat_delta
    max_lat = max(abs(south), abs(north))
    lon_delta = radius / (111.32 * math.cos(math.radians(max_lat)))
    release = release_for_day(date.today())
    source_rows = place_window(release, math.floor(south*1000)/1000, math.floor((lon-lon_delta)*1000)/1000,
                               math.ceil(north*1000)/1000, math.ceil((lon+lon_delta)*1000)/1000)
    categories = [category_terms(x) for x in query.get('category', '').split(',') if norm(x)]
    term = norm(query.get('name', ''))
    filter_website = query.get('website', '')
    operating = query.get('operating', '')
    require_phone = query.get('phone') == 'yes'
    output = []
    seen = set()
    for item in source_rows:
        name = (item['names'] or {}).get('primary')
        if not name or item['id'] in seen or term not in norm(name):
            continue
        tax = item['taxonomy'] or {}
        category = item['basic_category'] or tax.get('primary') or ''
        types = [x for x in [category, tax.get('primary'), *(tax.get('hierarchy') or []),
                            *(tax.get('alternates') or [])] if isinstance(x, str)]
        if categories and not any(token in category_terms(x) for token in categories for x in types):
            continue
        status = item['operating_status'] or 'unknown'
        if operating and operating != status:
            continue
        bounds = item['bbox'] or {}
        if bounds.get('ymin') is None or bounds.get('xmin') is None:
            continue
        km = distance_km(lat, lon, bounds['ymin'], bounds['xmin'])
        if km > radius:
            continue
        website = safe_website(item['websites'])
        phone = (item['phones'] or [''])[0]
        if ((filter_website == 'listed' and not website) or
                (filter_website == 'unknown' and website) or (require_phone and not phone)):
            continue
        addr = (item['addresses'] or [{}])[0]
        sources = item['sources'] or []
        primary = [s for s in sources if s.get('property') in (None, '')] or sources
        seen.add(item['id'])
        output.append({
            'id': item['id'], 'name': name, 'category': category.replace('_', ' '),
            'address': ', '.join(str(addr[k]) for k in ('freeform', 'locality', 'postcode', 'country') if addr.get(k)),
            'status': status, 'distance': round(km, 2), 'website': website, 'phone': phone,
            'release': release, 'confidence': item['confidence'],
            'source': OVERTURE, 'providers': ', '.join(sorted({s['dataset'] for s in sources if s.get('dataset')})),
            'updated': max((str(s['update_time'])[:10] for s in primary if s.get('update_time')), default=''),
        })
    output.sort(key=lambda item: (item['distance'], item['name']))
    addresses = set()
    records = []
    for item in output:
        key = (norm(item['name']), norm(item['address']))
        if item['address'] and key in addresses:
            continue
        addresses.add(key)
        records.append(item)
    return {'records': records[:100], 'total': len(records), 'release': release}


@lru_cache(maxsize=1)
def age_data():
    return json.loads((HERE / 'age-data.json').read_text(encoding='utf-8'))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(HERE), **kwargs)

    def do_GET(self):
        u = urlsplit(self.path)
        if not u.path.startswith('/api/'):
            if u.path not in {'/', '/index.html', '/app.js', '/style.css', '/shared.js', '/trends.html', '/trends.js'}:
                self.send_error(404)
                return
            return super().do_GET()
        try:
            q = {key: values[0][:200] for key, values in parse_qs(u.query, max_num_fields=20).items()}
            if u.path == '/api/cities':
                body = {'locations': locate(q.get('q', ''), q.get('country', '').upper())}
            elif u.path == '/api/places':
                body = search(q)
            elif u.path == '/api/age':
                data = age_data()
                term = norm(q.get('q', ''))
                areas = [r for r in data['areas'] if term in norm(r['name'])]
                areas.sort(key=lambda r: norm(r['name']) != term)
                body = {'areas': areas[:12],
                        'periods': data['periods'], 'source': ONS}
            else:
                self.send_error(404)
                return
            status = 200
        except (KeyError, ValueError) as error:
            body, status = {'error': str(error)}, 400
        except Exception:
            self.log_error('Open-data request failed.')
            body, status = {'error': 'The data source could not complete this request. Try a smaller radius or retry.'}, 503
        data = json.dumps(body, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8765)
    args = parser.parse_args()
    with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
        print(f'Nexora local beta: http://127.0.0.1:{args.port}', flush=True)
        server.serve_forever()
