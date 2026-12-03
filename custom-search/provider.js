import { parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';

const catalog = 'https://stac.overturemaps.org';
const assets = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com';
const source = 'https://docs.overturemaps.org/guides/places/';
const columns = ['id', 'names', 'bbox', 'basic_category', 'taxonomy', 'addresses', 'websites', 'phones', 'operating_status'];
let indexRequest;
const metadataCache = new Map();
const fetchQueue = [];
let activeFetches = 0;

function overNetwork(read) {
  return new Promise((resolve, reject) => {
    const run = () => {
      activeFetches++;
      read().then(resolve, reject).finally(() => {
        activeFetches--;
        fetchQueue.shift()?.();
      });
    };
    if (activeFetches < 4) run();
    else fetchQueue.push(run);
  });
}

export function normalize(value) {
  return value.normalize('NFKD').toLowerCase().replace(/\p{Mark}/gu, '')
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();
}

function categoryPhrase(value) {
  return normalize(value).split(' ').map(word => {
    if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
    if (word.length >= 4 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
    return word;
  }).join(' ');
}

export function websiteUrl(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Ignore malformed addresses from the source.
  }
  return '';
}

async function response(url, options = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(25000) });
    if (res.ok) return res;
    await res.body?.cancel();
    if (![429, 500, 502, 503, 504].includes(res.status) || attempt === 2) {
      throw Error('Overture data returned HTTP ' + res.status + '.');
    }
    await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
  }
}

async function stacIndex() {
  indexRequest ??= (async () => {
    const release = (await (await response(catalog + '/catalog.json')).json()).latest;
    if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(release)) throw Error('No compatible Overture release found.');
    const file = await (await response(catalog + '/' + release + '/collections.parquet')).arrayBuffer();
    const rows = await parquetReadObjects({ file, columns: ['collection', 'assets', 'bbox'], compressors });
    return { release, files: rows.filter(row => row.bbox) };
  })().catch(error => {
    indexRequest = undefined;
    throw error;
  });
  return indexRequest;
}

function rangeFile(asset, release, collection) {
  const size = Number(asset['file:size']);
  const url = new URL(asset.href);
  const path = collection === 'place' ? 'places/type=place' : 'divisions/type=division';
  const prefix = '/release/' + release + '/theme=' + path + '/';
  if (url.origin !== assets || !url.pathname.startsWith(prefix) ||
      !/^part-[\w.-]+\.parquet$/.test(url.pathname.slice(prefix.length)) ||
      !Number.isSafeInteger(size) || size < 8) throw Error('Unexpected location in the Overture index.');
  return {
    byteLength: size,
    slice(start, end) {
      if (start === end) return Promise.resolve(new ArrayBuffer(0));
      return overNetwork(async () => {
        const reply = await response(url, { headers: { Range: 'bytes=' + start + '-' + (end - 1) } });
        if (reply.status !== 206 || reply.headers.get('Content-Range') !== 'bytes ' + start + '-' + (end - 1) + '/' + size) {
          await reply.body?.cancel();
          throw Error('The data host did not return the requested file segment.');
        }
        const chunk = await reply.arrayBuffer();
        if (chunk.byteLength !== end - start) throw Error('The data host returned an incomplete file segment.');
        return chunk;
      });
    },
  };
}

async function metadata(file, key) {
  if (!metadataCache.has(key)) {
    if (metadataCache.size >= 4) metadataCache.delete(metadataCache.keys().next().value);
    metadataCache.set(key, parquetMetadataAsync(file).catch(error => {
      metadataCache.delete(key);
      throw error;
    }));
  }
  return metadataCache.get(key);
}

function intersects(a, b) {
  return a.xmin <= b.xmax && a.xmax >= b.xmin && a.ymin <= b.ymax && a.ymax >= b.ymin;
}

function groupBounds(group) {
  const values = {};
  for (const column of group.columns) {
    const info = column.meta_data;
    if (info?.path_in_schema[0] !== 'bbox') continue;
    const key = info.path_in_schema[1];
    values[key] = key.endsWith('min') ? info.statistics?.min_value : info.statistics?.max_value;
  }
  return ['xmin', 'xmax', 'ymin', 'ymax'].every(key => Number.isFinite(values[key])) ? values : null;
}

function windows(lat, lon, radius) {
  const vertical = radius / 110.57;
  const horizontal = radius / (111.32 * Math.cos((Math.abs(lat) + vertical) * Math.PI / 180));
  const xmin = lon - horizontal, xmax = lon + horizontal;
  const ymin = lat - vertical, ymax = lat + vertical;
  if (xmin < -180) return [{ xmin: -180, xmax, ymin, ymax }, { xmin: xmin + 360, xmax: 180, ymin, ymax }];
  if (xmax > 180) return [{ xmin, xmax: 180, ymin, ymax }, { xmin: -180, xmax: xmax - 360, ymin, ymax }];
  return [{ xmin, xmax, ymin, ymax }];
}

function distance(lat, lon, y, x) {
  const r = angle => angle * Math.PI / 180;
  const k = Math.sin(r(y - lat) / 2) ** 2 + Math.cos(r(lat)) * Math.cos(r(y)) * Math.sin(r(x - lon) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(k)));
}

async function* geographicRows(files, release, boxes, collection, selectedColumns) {
  for (const blob of files.filter(row => row.collection === collection && boxes.some(box => intersects(row.bbox, box)))) {
    const asset = blob.assets?.aws;
    if (!asset) throw Error('The Overture release is missing a ' + collection + ' data file.');
    const file = rangeFile(asset, release, collection);
    const info = await metadata(file, asset.href);
    let offset = 0;
    for (const group of info.row_groups) {
      const rowStart = offset;
      offset += Number(group.num_rows);
      const bounds = groupBounds(group);
      if (bounds && !boxes.some(box => intersects(bounds, box))) continue;
      if (!bounds) throw Error('This Overture release has no compatible regional file index.');
      yield await parquetReadObjects({ file, metadata: info, compressors, columns: selectedColumns, rowStart, rowEnd: offset });
    }
  }
}

export async function findNeighborhoods({ lat, lon, country }) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 89 || Math.abs(lon) > 180) {
    throw Error('Use valid city coordinates.');
  }
  const radius = 18;
  const { release, files } = await stacIndex();
  if (!files.some(row => row.collection === 'division')) throw Error('The division index is unavailable.');
  const boxes = windows(lat, lon, radius);
  const types = new Set(['macrohood', 'neighborhood', 'microhood']);
  const matches = [];
  for await (const rows of geographicRows(files, release, boxes, 'division', ['bbox', 'names', 'subtype', 'country'])) {
    for (const row of rows) {
      if (!types.has(row.subtype) || row.country !== country || !row.names?.primary || !row.bbox) continue;
      const {ymin, xmin} = row.bbox;
      const km = distance(lat, lon, ymin, xmin);
      if (Number.isFinite(km) && km <= radius) matches.push({lat:ymin, lon:xmin, tags:{name:row.names.primary}, km});
    }
  }
  return matches.sort((a, b) => a.km - b.km);
}

export async function findBusinesses({ lat, lon, radius, name, category, website }) {
  if (Math.abs(lat) > 89 || Math.abs(lon) > 180 || radius < 0.1 || radius > 10 ||
      ![lat, lon, radius].every(Number.isFinite)) throw Error('Use valid coordinates and a radius from 0.1 to 10 km.');
  const { release, files } = await stacIndex();
  const boxes = windows(lat, lon, radius);
  const term = normalize(name);
  const categories = category.split(',').map(categoryPhrase).filter(Boolean);
  const matches = [];
  for await (const rows of geographicRows(files, release, boxes, 'place', columns)) {
    for (const row of rows) {
      if (!row.id || !row.names?.primary || !row.bbox || !boxes.some(box => intersects(row.bbox, box))) continue;
      if (term && !normalize(row.names.primary).includes(term)) continue;
      const type = row.basic_category || row.taxonomy?.primary || '';
      const tags = [type, row.taxonomy?.primary, ...(row.taxonomy?.hierarchy || []), ...(row.taxonomy?.alternates || [])]
        .filter(tag => typeof tag === 'string').map(categoryPhrase);
      if (categories.length && !categories.some(label => tags.some(tag => tag.includes(label)))) continue;
      const km = distance(lat, lon, row.bbox.ymin, row.bbox.xmin);
      if (km > radius) continue;
      const url = (row.websites || []).map(websiteUrl).find(Boolean) || '';
      if ((website === 'listed' && !url) || (website === 'unknown' && url)) continue;
      const address = row.addresses?.[0];
      matches.push({
        id: row.id, name: row.names.primary, category: type.replaceAll('_', ' '),
        address: address ? [address.freeform, address.locality, address.postcode, address.country].filter(Boolean).join(', ') : '',
        km, website: url, phone: row.phones?.[0] || '', status: row.operating_status || 'unknown',
        source, release,
      });
    }
  }
  matches.sort((a, b) => a.km - b.km || a.name.localeCompare(b.name));
  const ids = new Set();
  const addresses = new Set();
  const unique = matches.filter(row => {
    const key = normalize(row.name) + '|' + normalize(row.address);
    if (ids.has(row.id) || (row.address && addresses.has(key))) return false;
    ids.add(row.id);
    addresses.add(key);
    return true;
  });
  return { release, total: unique.length, records: unique.slice(0, 100) };
}
