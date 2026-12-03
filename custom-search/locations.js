import { getTileAreas } from './map-neighborhoods.js';

const lookupRadiusKm = 18;
const overpass = 'https://overpass.private.coffee/api/interpreter';
const collator = new Intl.Collator('en');

export function parseNeighborhoods(elements, included, normalize) {
  const byName = new Map();
  for (const element of elements) {
    const name = (element.tags?.['name:en'] || element.tags?.name || '').trim();
    const { lat, lon } = element.center || element;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    byName.set(normalize(name), [name, lat, lon]);
  }
  for (const area of included) byName.set(normalize(area[0]), area);
  return [...byName.values()].sort((a, b) => collator.compare(a[0], b[0]));
}

export function initializeLocationPicker(normalize) {
  const $ = id => document.getElementById(id);
  const country = $('browseCountry'), region = $('browseRegion');
  const city = $('browseCity'), neighborhood = $('neighborhood');
  const status = $('locationStatus'), retry = $('retryLocations'), matches = $('locations');
  const countries = new Intl.DisplayNames(['en'], {type: 'region'});
  const regionNames = new Map(), grouped = new Map(), cache = new Map();
  let cities = [], namedResults = [], neighborhoods = [], activeCity, lookupId = 0;

  function options(select, placeholder, entries = []) {
    select.replaceChildren(new Option(placeholder, ''), ...entries.map(([value, label]) => new Option(label, value)));
    select.disabled = entries.length === 0;
  }

  function coordinates(lat = '', lon = '') {
    $('lat').value = lat;
    $('lon').value = lon;
  }

  function applyNeighborhood() {
    const area = neighborhoods[neighborhood.value];
    if (area) coordinates(area[1], area[2]);
    else if (activeCity) coordinates(activeCity[4], activeCity[5]);
  }

  function showNeighborhoods(areas) {
    const selected = neighborhoods[neighborhood.value]?.[0];
    neighborhoods = areas;
    options(neighborhood, 'City center and nearby', areas.map((area, index) => [index, area[0]]));
    const previous = areas.findIndex(area => area[0] === selected);
    if (previous >= 0) neighborhood.value = String(previous);
  }

  async function getOverpassAreas(row) {
    const [, , , , lat, lon] = row;
    const latitudeOffset = lookupRadiusKm / 111;
    const longitudeOffset = latitudeOffset / Math.cos(lat * Math.PI / 180);
    const bounds = [
      Math.max(-90, lat - latitudeOffset), Math.max(-180, lon - longitudeOffset),
      Math.min(90, lat + latitudeOffset), Math.min(180, lon + longitudeOffset),
    ].map(value => value.toFixed(5)).join(',');
    const query = '[out:json][timeout:12];nwr["place"~"^(borough|suburb|quarter|neighbourhood)$"]["name"](' +
      bounds + ');out center 1000;';
    const reply = await fetch(overpass + '?' + new URLSearchParams({data: query}), {
      signal: AbortSignal.timeout(16000),
    });
    if (!reply.ok) throw Error('Neighborhood lookup returned HTTP ' + reply.status);
    const response = await reply.json();
    if (!Array.isArray(response.elements) || response.remark) throw Error('Incomplete map response');
    return response.elements;
  }

  async function getMapAreas(row) {
    const labels = await getTileAreas(row[4], row[5]).catch(() => []);
    return labels.length ? labels : getOverpassAreas(row);
  }

  let includedAreas = {};
  async function chooseCity(row, refresh = false) {
    const request = ++lookupId;
    if (!refresh) {
      activeCity = row;
      coordinates(row?.[4], row?.[5]);
      showNeighborhoods([]);
    }
    retry.hidden = true;
    status.textContent = '';
    if (!row) return;

    const [name, , countryCode, regionCode, lat, lon] = row;
    const key = [countryCode, regionCode, lat, lon].join('.');
    const included = includedAreas[[countryCode, regionCode, normalize(name)].join('.')] || [];
    if (!refresh) showNeighborhoods(parseNeighborhoods([], included, normalize));
    status.textContent = 'Looking up mapped neighborhoods around ' + name + '…';
    try {
      if (refresh || !cache.has(key)) {
        const pending = getMapAreas(row).catch(error => {
          if (cache.get(key) === pending) cache.delete(key);
          throw error;
        });
        cache.set(key, pending);
      }
      const mapped = await cache.get(key);
      if (request !== lookupId) return;
      const areas = parseNeighborhoods(mapped, included, normalize);
      showNeighborhoods(areas);
      status.textContent = areas.length
        ? 'Choose a neighborhood or use the city center. Business results use your search radius.'
        : 'No mapped neighborhoods were found nearby. You can search around the city center or enter coordinates.';
    } catch {
      if (request !== lookupId) return;
      retry.hidden = false;
      status.textContent = included.length
        ? 'The map lookup is unavailable. The included locations and city-center search are available.'
        : 'The map lookup is unavailable. You can search around the city center or enter coordinates.';
    }
  }

  function listCities() {
    const list = (grouped.get(country.value) || []).filter(row => !region.value || row[3] === region.value);
    list.sort((a, b) => collator.compare(a[0], b[0]));
    options(city, 'Choose a city', list.map(row => [cities.indexOf(row),
      row[0] + (!region.value && row[3] ? ' · ' + regionLabel(row[2], row[3]) : '')]));
  }

  function regionLabel(countryCode, regionCode) {
    return regionNames.get(countryCode + '.' + regionCode) || ('Region ' + regionCode);
  }

  function listRegions() {
    const codes = new Set((grouped.get(country.value) || []).map(row => row[3]).filter(Boolean));
    const entries = [...codes].map(code => [code, regionLabel(country.value, code)]);
    entries.sort((a, b) => collator.compare(a[1], b[1]));
    options(region, 'All regions', entries);
    listCities();
  }

  country.addEventListener('change', () => {
    listRegions();
    matches.value = '';
    chooseCity();
  });
  region.addEventListener('change', () => {
    listCities();
    matches.value = '';
    chooseCity();
  });
  city.addEventListener('change', () => {
    matches.value = '';
    chooseCity(cities[city.value]);
  });
  neighborhood.addEventListener('change', applyNeighborhood);
  retry.addEventListener('click', () => chooseCity(activeCity, true));

  function chooseNamedCity() {
    const row = namedResults[matches.value];
    if (row) {
      country.value = row[2];
      listRegions();
      region.value = row[3] || '';
      listCities();
      city.value = String(cities.indexOf(row));
    }
    chooseCity(row);
  }

  function read(relativePath, readBody) {
    return fetch(relativePath).then(response => {
      if (!response.ok) throw Error('Location data is unavailable.');
      return readBody(response);
    });
  }

  status.textContent = 'Loading the city index…';
  const ready = Promise.all([
    read('cities.json.gz', response => new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).json()),
    read('regions.tsv', response => response.text()).catch(() => ''),
    read('included-locations.json', response => response.json()).catch(() => ({})),
  ]).then(([rows, regions, storedAreas]) => {
    cities = rows;
    includedAreas = storedAreas;
    for (const line of regions.trim().split('\n')) {
      const [code, name] = line.split('\t');
      if (code && name) regionNames.set(code, name);
    }
    for (const row of cities) {
      if (!grouped.has(row[2])) grouped.set(row[2], []);
      grouped.get(row[2]).push(row);
    }
    const entries = [...grouped.keys()].map(code => [code, countries.of(code) || code]);
    entries.sort((a, b) => collator.compare(a[1], b[1]));
    options(country, 'Choose a country', entries);
    status.textContent = '';
    return true;
  }).catch(() => {
    status.textContent = 'The city index is unavailable. You can enter coordinates directly.';
    return false;
  });

  $('cityForm').addEventListener('submit', async event => {
    event.preventDefault();
    const query = normalize($('city').value);
    if (!query || !await ready) return;
    const code = $('country').value.trim().toUpperCase();
    const candidates = [];
    for (const row of grouped.get(code) || (code ? [] : cities)) {
      const primary = normalize(row[0]), alternative = normalize(row[1]);
      if (primary === query || alternative === query) candidates.push({row, rank: 0});
      else if (primary.startsWith(query) || alternative.startsWith(query)) candidates.push({row, rank: 1});
    }
    candidates.sort((a, b) => a.rank - b.rank || b.row[6] - a.row[6]);
    namedResults = candidates.slice(0, 20).map(candidate => candidate.row);
    options(matches, 'Choose a match', namedResults.map((row, index) => [
      index, row[0] + ' · ' + countries.of(row[2]) + (row[3] ? ' · ' + regionLabel(row[2], row[3]) : ''),
    ]));
    if (namedResults.length) {
      matches.value = '0';
      chooseNamedCity();
    } else {
      country.value = '';
      listRegions();
      chooseCity();
      status.textContent = 'No matching town. Try another spelling or enter coordinates.';
    }
  });
  matches.addEventListener('change', chooseNamedCity);
}
