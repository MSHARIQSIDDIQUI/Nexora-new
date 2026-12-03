(() => {
  'use strict';

  const limit = 100;
  const areas = {
    506: { name: 'Camden', apiId: 93 },
    507: { name: 'Croydon', apiId: 94 },
    508: { name: 'City of London Corporation', apiId: 95 },
    533: { name: 'Westminster', apiId: 120 },
  };
  const fsaAttribution = 'Food Standards Agency, Food Hygiene Rating Scheme';
  const fsaLicence = 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';
  const osmAttribution = '© OpenStreetMap contributors, via Geofabrik';
  const osmLicence = 'https://www.openstreetmap.org/copyright';
  const $ = id => document.getElementById(id);
  const area = $('discoveryArea');
  const query = $('businessQuery');
  const search = $('liveSearch');
  const useSnapshot = $('useSnapshot');
  const fileInput = $('fsaFile');
  const batchButton = $('lookupBatch');
  const exportButton = $('liveExport');
  const status = $('liveStatus');
  const lookupStatus = $('lookupStatus');
  const count = $('liveCount');
  const results = $('liveResults');
  let batch;
  let loadingArea = false;
  let checkingBatch = false;
  let version = 0;
  let websiteIndex;
  const checked = new Map();

  const xmlUrl = code => 'https://ratings.food.gov.uk/api/open-data-files/FHRS' + code + 'en-GB.xml';
  const recordUrl = id => 'https://ratings.food.gov.uk/business/' + id;
  const storageKey = code => 'nexora-fsa-area-' + code;
  const normalize = value => value.normalize('NFKD').toLowerCase()
    .replace(/\p{Mark}/gu, '').replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim();

  function selectRecords(records, code) {
    const matches = new Map();
    for (const row of records) {
      if (!row || row.LocalAuthorityName !== areas[code].name || String(row.BusinessTypeID) !== '1') continue;
      const id = Number(row.FHRSID);
      const name = typeof row.BusinessName === 'string' ? row.BusinessName.trim() : '';
      if (!Number.isSafeInteger(id) || id <= 0 || !name || matches.has(id)) continue;
      const address = ['AddressLine1', 'AddressLine2', 'AddressLine3', 'AddressLine4', 'PostCode']
        .map(field => row[field])
        .filter(value => typeof value === 'string' && value.trim())
        .map(value => value.trim())
        .join(', ');
      const geocode = row.Geocode || row.geocode || {};
      const latitude = Number(geocode.Latitude ?? geocode.latitude);
      const longitude = Number(geocode.Longitude ?? geocode.longitude);
      const located = Number.isFinite(latitude) && Number.isFinite(longitude) &&
        Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && (latitude || longitude);
      matches.set(id, { id, name, address, lat: located ? latitude : null, lon: located ? longitude : null });
    }
    if (!matches.size) throw new Error('No restaurant, café or canteen records found for the selected area');
    return [...matches.values()];
  }

  function xmlBatch(text, code) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.doctype || doc.querySelector('parsererror') || doc.documentElement?.localName !== 'FHRSEstablishment') {
      throw new Error('Choose an original FSA XML extract');
    }
    const extractDate = doc.querySelector('Header > ExtractDate')?.textContent.trim() ?? '';
    const entries = doc.querySelectorAll('EstablishmentCollection > EstablishmentDetail');
    if (doc.querySelector('Header > ReturnCode')?.textContent.trim() !== 'Success' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(extractDate) ||
        entries.length !== Number(doc.querySelector('Header > ItemCount')?.textContent)) {
      throw new Error('The FSA extract header is incomplete or does not match the file');
    }
    if (!entries.length || Array.from(entries).some(entry =>
      entry.querySelector('LocalAuthorityCode')?.textContent.trim() !== code)) {
      throw new Error('This XML belongs to a different area');
    }
    function* records() {
      for (const entry of entries) {
        const row = Object.fromEntries(Array.from(entry.children, field => [field.localName, field.textContent.trim()]));
        row.Geocode = {
          Latitude: entry.querySelector('Geocode > Latitude')?.textContent,
          Longitude: entry.querySelector('Geocode > Longitude')?.textContent,
        };
        yield row;
      }
    }
    return { rows: selectRecords(records(), code), method: 'xml', extractDate, source: xmlUrl(code) };
  }

  async function readJson(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  async function included(code) {
    const data = await readJson('./data/fsa-' + code + '.json');
    if (data.authority !== areas[code].name || !data.records?.length) throw new Error('FSA snapshot unavailable');
    return { rows: data.records.map(([id, name, address, lat, lon]) => ({ id, name, address, lat, lon })),
      method: 'snapshot', extractDate: data.extractDate, source: data.source };
  }

  function saved(code) {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey(code)));
      if (stored?.rows?.length && ['xml', 'api'].includes(stored.method)) return stored;

      if (code === '533') {
        const previous = JSON.parse(localStorage.getItem('nexora-live-fsa-v022'));
        if (previous?.rows?.length && previous.method === 'xml') {
          return { ...previous, source: xmlUrl(code), legacy: true };
        }
      }
    } catch {
      // Discovery can read the included snapshots when local storage is unavailable.
    }
    return null;
  }

  async function chooseArea() {
    const code = area.value;
    const current = ++version;
    const past = saved(code);
    batch = null;
    checked.clear();
    checkingBatch = false;
    lookupStatus.textContent = '';
    $('fsaDownload').href = xmlUrl(code);
    loadingArea = true;
    draw();
    status.textContent = 'Loading ' + areas[code].name + '…';
    try {
      const next = past && !past.legacy ? past : await included(code);
      if (version !== current) return;
      batch = next;
      status.textContent = describe(next);
    } catch (error) {
      if (version !== current) return;
      batch = past;
      status.textContent = past ? describe(past) : 'Could not load this area. ' + error.message;
    } finally {
      if (version === current) {
        loadingArea = false;
        draw();
      }
    }
  }

  function describe(value) {
    if (value.method === 'snapshot') return 'Included FSA snapshot · ' + value.extractDate;
    if (value.method === 'xml') return 'Imported ' + value.filename + ' · FSA extract ' + value.extractDate;
    return 'Live FSA API · Retrieved ' + value.retrieved.slice(0, 10) + ' (UTC)';
  }

  async function update(read, pending, save) {
    const current = ++version;
    const code = area.value;
    loadingArea = true;
    checkingBatch = false;
    lookupStatus.textContent = '';
    status.textContent = pending;
    draw();
    try {
      const next = { ...await read(code), retrieved: new Date().toISOString() };
      if (version !== current) return;
      batch = next;
      checked.clear();
      status.textContent = describe(next);
      try {
        if (save) localStorage.setItem(storageKey(code), JSON.stringify(next));
        else {
          localStorage.removeItem(storageKey(code));
          if (code === '533') localStorage.removeItem('nexora-live-fsa-v022');
        }
      } catch {
        status.textContent += ' · Available for this session';
      }
    } catch (error) {
      if (version !== current) return;
      status.textContent = error.message + (batch ? ' · Showing previous records. ' + describe(batch) : '');
    } finally {
      if (version === current) {
        loadingArea = false;
        draw();
      }
    }
  }

  function visible() {
    const phrase = normalize(query.value);
    const terms = phrase.split(' ').filter(Boolean);
    const matches = (batch?.rows ?? []).filter(record => {
      if (!terms.length) return true;
      const text = normalize(record.name + ' ' + record.address);
      const compact = text.replaceAll(' ', '');
      return terms.every(term => text.includes(term) || (term.length > 3 && compact.includes(term))) ||
        compact.includes(terms.join(''));
    });
    if (phrase) {
      const exact = record => Number(normalize(record.name) === phrase);
      matches.sort((a, b) => exact(b) - exact(a));
    }
    return { total: matches.length, rows: matches.slice(0, limit) };
  }

  async function getWebsiteIndex() {
    websiteIndex ??= readJson('./data/osm-london-websites.json').then(data => {
      if (!data.records?.length) throw new Error('No OpenStreetMap website data available');
      const byName = new Map();
      const byId = new Map();
      for (const [id, name, lat, lon, url, fhrs] of data.records) {
        const key = normalize(name);
        if (!key || !/^(node|way)\/\d+$/.test(id) || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        try {
          const link = new URL(url);
          if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password) continue;
          if (!byName.has(key)) byName.set(key, []);
          const place = { id, lat, lon, link, fhrs };
          byName.get(key).push(place);
          if (Number.isSafeInteger(fhrs) && fhrs > 0) {
            if (!byId.has(fhrs)) byId.set(fhrs, []);
            byId.get(fhrs).push(place);
          }
        } catch {
          // Ignore malformed website tags.
        }
      }
      return { byName, byId, date: data.extractDate };
    }).catch(error => {
      websiteIndex = null;
      throw error;
    });
    return websiteIndex;
  }

  function findWebsite(record, index) {
    const result = { label: 'No map-listed match', date: index.date };
    const linked = index.byId.get(record.id);
    if (!linked && (!Number.isFinite(record.lat) || !Number.isFinite(record.lon))) {
      return { ...result, label: 'Location unavailable for matching' };
    }
    const radiusMatches = () => (index.byName.get(normalize(record.name)) ?? [])
      .filter(place => !place.fhrs)
      .map(place => ({
      ...place,
      distance: Math.hypot((place.lat - record.lat) * 111_320,
        (place.lon - record.lon) * 111_320 * Math.cos(record.lat * Math.PI / 180)),
    })).filter(place => place.distance <= 75).sort((a, b) => a.distance - b.distance);
    const candidates = linked ?? radiusMatches();
    if (!candidates.length) return result;
    const [closest] = candidates;
    const domain = link => link.hostname.replace(/^www\./, '');
    if (candidates.some(place => domain(place.link) !== domain(closest.link))) {
      return { ...result, label: 'Conflicting matches — review manually' };
    }
    return {
      label: 'Map-listed website', date: index.date, website: closest.link.href,
      source: 'https://www.openstreetmap.org/' + closest.id,
      basis: linked ? 'Shared FSA establishment ID' : 'Matching name within 75 metres',
    };
  }

  async function lookup(rows, recordId = null) {
    const current = version;
    checkingBatch = true;
    batchButton.disabled = true;
    lookupStatus.textContent = 'Checking ' + rows.length + ' against OpenStreetMap…';
    try {
      const index = await getWebsiteIndex();
      if (version !== current) return;
      for (const record of rows) checked.set(record.id, findWebsite(record, index));
      const found = rows.filter(record => checked.get(record.id)?.website).length;
      lookupStatus.textContent = found + ' map-listed website' + (found === 1 ? '' : 's') +
        ' among ' + rows.length + ' checked · OpenStreetMap extract ' + index.date;
    } catch (error) {
      if (version !== current) return;
      lookupStatus.textContent = 'Website lookup unavailable. ' + error.message;
    } finally {
      if (version === current) {
        checkingBatch = false;
        draw(recordId);
      }
    }
  }

  function newLink(label, href) {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function webSearch(terms) {
    return 'https://www.google.com/search?' + new URLSearchParams({ q: terms + ' London official website' });
  }

  function draw(openId = null) {
    const { total, rows } = visible();
    results.replaceChildren();
    count.textContent = batch ? 'Showing ' + rows.length + ' of ' + total + ' matching FSA records' : '';
    batchButton.disabled = !rows.length || checkingBatch || loadingArea;
    exportButton.disabled = !rows.length || loadingArea;
    search.disabled = loadingArea;
    useSnapshot.disabled = loadingArea;
    fileInput.disabled = loadingArea;

    if (batch && !rows.length && query.value.trim()) {
      results.append(newLink('Search the web for this business', webSearch(query.value + ' ' + areas[area.value].name)));
    }
    for (const record of rows) {
      const details = document.createElement('details');
      const name = document.createElement('summary');
      const info = document.createElement('p');
      const links = document.createElement('p');
      const check = document.createElement('button');
      const match = checked.get(record.id);
      name.textContent = record.name + (match?.website ? ' · Website listed' : '');
      info.textContent = [record.address || 'Address unavailable', match?.label ?? 'Website unchecked'].join(' · ');
      check.type = 'button';
      check.textContent = 'Look up website';
      check.disabled = loadingArea;
      check.addEventListener('click', () => {
        if (!checkingBatch) lookup([record], record.id);
      });
      links.append(newLink('FSA record', recordUrl(record.id)), ' · ',
        newLink('Research on the web', webSearch(record.name + ' ' + record.address)));
      if (match?.website) {
        info.textContent += ' · ' + match.basis;
        links.append(' · ', newLink('Visit website', match.website), ' · ',
          newLink('OpenStreetMap source', match.source));
      }
      if (match?.website) {
        const analyze = document.createElement('button');
        analyze.type = 'button';
        analyze.textContent = 'Analyze Website (PC)';
        analyze.addEventListener('click', () => {
          try {
            const site = new URL(match.website);
            if (site.protocol !== 'https:' || site.username || site.password || site.hash) throw new Error('A valid HTTPS website is required.');
            const target = new URL('http://127.0.0.1:4173/');
            target.search = new URLSearchParams({lead_name: record.name, lead_website: site.href}).toString();
            target.hash = 'seo-studio';
            window.open(target.href, '_blank', 'noopener,noreferrer');
          } catch (error) { alert(error.message); }
        });
        links.append(' ', analyze);
        const note = document.createElement('small');
        note.textContent = ' Requires Nexora Core running on this PC. Verify the website match before auditing.';
        links.append(note);
      }
      details.open = openId === record.id;
      details.append(name, info, check, links);
      results.append(details);
    }
  }

  area.addEventListener('change', chooseArea);
  query.addEventListener('input', () => draw());
  batchButton.addEventListener('click', () => lookup(visible().rows));
  useSnapshot.addEventListener('click', () => update(included, 'Loading the included FSA snapshot…', false));

  search.addEventListener('click', () => update(async code => {
    const params = new URLSearchParams({
      localAuthorityId: areas[code].apiId, businessTypeId: 1, pageNumber: 1, pageSize: limit,
    });
    const endpoint = 'https://api.ratings.food.gov.uk/Establishments?' + params;
    const response = await fetch(endpoint, {
      headers: { 'x-api-version': '2', Accept: 'application/json' },
      signal: AbortSignal.timeout(15000), cache: 'no-store',
    });
    if (response.status === 429) throw new Error('FSA API rate limited. Use the included snapshot or import XML');
    if (!response.ok) throw new Error('Live FSA retrieval failed (HTTP ' + response.status + ')');
    const data = await response.json();
    if (!Array.isArray(data?.establishments)) throw new Error('Unexpected FSA response');
    return { rows: selectRecords(data.establishments, code), method: 'api', extractDate: '', source: endpoint };
  }, 'Requesting records from the FSA…', true));

  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    fileInput.value = '';
    update(async code => {
      if (file.size > 50 * 1024 * 1024) throw new Error('XML file exceeds 50 MB');
      return { ...xmlBatch(await file.text(), code), filename: file.name };
    }, 'Reading ' + file.name + '…', true);
  });

  exportButton.addEventListener('click', () => {
    if (!batch) return;
    const headers = ['FHRS ID', 'Business', 'Address', 'Location', 'Website status', 'Website', 'Website source', 'Website match basis',
      'Website extract date', 'Website attribution', 'Website licence', 'FSA record URL', 'FSA dataset URL',
      'FSA method', 'FSA extract date', 'FSA retrieved UTC', 'FSA attribution', 'FSA licence'];
    const methods = { api: 'FSA live API', xml: 'FSA XML import', snapshot: 'Included FSA snapshot' };
    const rows = visible().rows.map(record => {
      const match = checked.get(record.id);
      return [record.id, record.name, record.address, areas[area.value].name + ', London, UK',
        match?.label ?? 'Website unchecked', match?.website ?? '', match?.source ?? '', match?.basis ?? '',
        match?.date ?? '', match?.date ? osmAttribution : '', match?.date ? osmLicence : '',
        recordUrl(record.id), batch.source, methods[batch.method], batch.extractDate,
        batch.retrieved ?? '', fsaAttribution, fsaLicence];
    });
    download('nexora-london-businesses.csv', csv([headers, ...rows]), 'text/csv');
  });

  chooseArea();
})();
