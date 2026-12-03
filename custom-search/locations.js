import { findNeighborhoods } from './places.js';
const collator = new Intl.Collator('en');

export function parseNeighborhoods(elements, included, normalize) {
  const byName = new Map();
  for (const element of elements) {
    const name = (element.tags?.['name:en'] || element.tags?.name || '').trim();
    const { lat, lon } = element.center || element;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const key = normalize(name);
    if (!byName.has(key)) byName.set(key, [name, lat, lon]);
  }
  for (const area of included) byName.set(normalize(area[0]), area);
  return [...byName.values()].sort((a, b) => collator.compare(a[0], b[0]));
}

export function initializeLocationPicker(normalize) {
  const $ = id => document.getElementById(id);
  const country = $('browseCountry'), region = $('browseRegion');
  const city = $('browseCity'), neighborhood = $('neighborhood');
  const filter = $('neighborhoodFilter');
  const status = $('locationStatus'), retry = $('retryLocations'), matches = $('locations');
  const countries = new Intl.DisplayNames(['en'], {type: 'region'});
  const regionNames = new Map(), grouped = new Map(), cache = new Map();
  let cities = [], namedResults = [], neighborhoods = [], activeCity, lookupId = 0;
  let mapSelectionChanged, mapPin;
  const mapOption = 'map-pin';

  function options(select, placeholder, entries = []) {
    select.replaceChildren(new Option(placeholder, ''), ...entries.map(([value, label]) => new Option(label, value)));
    select.disabled = entries.length === 0;
  }

  function coordinates(lat = '', lon = '') {
    $('lat').value = lat;
    $('lon').value = lon;
    $('mapSelection').textContent = '';
  }

  function applyNeighborhood() {
    if (neighborhood.value === mapOption && mapPin) {
      const {lon, lat, name} = mapPin;
      coordinates(lat, lon);
      $('mapSelection').textContent = name ? 'Search location: ' + name + ' (map pin)' : 'Search location: map pin';
      return;
    }
    const area = neighborhoods[neighborhood.value];
    if (area) coordinates(area[1], area[2]);
    else if (activeCity) coordinates(activeCity[4], activeCity[5]);
  }

  function showNeighborhoods(areas) {
    const selected = neighborhoods[neighborhood.value]?.[0];
    neighborhoods = areas;
    filter.disabled = !areas.length;
    listNeighborhoods(areas.findIndex(area => area[0] === selected));
    mapSelectionChanged?.();
  }

  function listNeighborhoods(selected) {
    const keepMapPoint = neighborhood.value === mapOption;
    const query = normalize(filter.value);
    const entries = neighborhoods.map((area, index) => [index, area[0]])
      .filter(([index, name]) => index === selected || normalize(name).includes(query));
    options(neighborhood, 'City center and nearby', entries);
    if (selected >= 0) neighborhood.value = String(selected);
    if (mapPin) {
      neighborhood.add(new Option(mapPin.name ? mapPin.name + ' (map pin)' : 'Map pin', mapOption), 1);
      neighborhood.disabled = false;
      if (keepMapPoint) neighborhood.value = mapOption;
    }
    const count = entries.length - Number(selected >= 0 &&
      !normalize(neighborhoods[selected][0]).includes(query));
    $('neighborhoodFilterStatus').textContent = query && !count ? 'No neighborhood names match.' : '';
  }

  function getMapAreas(row) {
    return findNeighborhoods({lat: row[4], lon: row[5], country: row[2]});
  }

  let includedAreas = {};
  async function chooseCity(row, refresh = false) {
    const request = ++lookupId;
    if (!refresh) {
      activeCity = row;
      mapPin = undefined;
      filter.value = '';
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
  filter.addEventListener('input', () => listNeighborhoods(neighborhood.value === '' ? -1 : Number(neighborhood.value)));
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
  for (const id of ['lat', 'lon']) {
    $(id).addEventListener('input', () => {
      $('mapSelection').textContent = '';
      if (mapPin) {
        const selected = neighborhood.value === '' ? -1 : Number(neighborhood.value);
        mapPin = undefined;
        listNeighborhoods(selected);
      }
    });
  }

  return {
    currentPoint() {
      if (!$('lat').value || !$('lon').value || !$('lat').validity.valid || !$('lon').validity.valid) return null;
      return [Number($('lon').value), Number($('lat').value)];
    },
    mapLocations: () => neighborhoods,
    onMapLocationsChanged(callback) { mapSelectionChanged = callback; },
    chooseMapPoint([lon, lat], name) {
      mapPin = {lon: Number(lon.toFixed(6)), lat: Number(lat.toFixed(6)), name};
      listNeighborhoods(-1);
      neighborhood.value = mapOption;
      applyNeighborhood();
    },
  };
}
