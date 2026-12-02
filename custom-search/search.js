import { findBusinesses, normalize, websiteUrl } from './places.js';

const $ = id => document.getElementById(id);
let cityIndex;
let cities = [];
let records = [];

function node(tag, text) {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  return value;
}

function link(label, href) {
  const a = node('a', label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

async function cityData() {
  if (cityIndex) return cityIndex;
  const reply = await fetch('cities.json.gz');
  if (!reply.ok || !reply.body) throw Error('The location index is unavailable.');
  const decoded = new Response(reply.body.pipeThrough(new DecompressionStream('gzip')));
  cityIndex = await decoded.json();
  return cityIndex;
}

$('cityForm').addEventListener('submit', async event => {
  event.preventDefault();
  const query = normalize($('city').value);
  if (!query) {
    $('status').textContent = 'Enter a city or town name.';
    return;
  }
  const country = $('country').value.toUpperCase();
  const trigger = event.submitter;
  trigger.disabled = true;
  $('status').textContent = 'Finding locations…';
  try {
    const matching = [];
    for (const row of await cityData()) {
      if (country && row[2] !== country) continue;
      const primary = normalize(row[0]), alternative = normalize(row[1]);
      if (primary === query || alternative === query) matching.push({ row, rank: 0 });
      else if (primary.startsWith(query) || alternative.startsWith(query)) matching.push({ row, rank: 1 });
    }
    matching.sort((a, b) => a.rank - b.rank || b.row[6] - a.row[6]);
    cities = matching.slice(0, 20).map(match => match.row);
    $('locations').replaceChildren(...cities.map((city, i) => new Option(
      city[0] + ' · ' + city[2] + (city[3] ? ' · ' + city[3] : ''), i)));
    if (cities.length) {
      selectLocation();
      $('status').textContent = 'Confirm the location and choose a business type.';
    } else {
      $('locations').add(new Option('No matching town', ''));
      $('lat').value = '';
      $('lon').value = '';
      $('status').textContent = 'No matching town. Try coordinates or another spelling.';
    }
  } catch {
    $('status').textContent = 'Location lookup is unavailable. You can enter coordinates directly.';
  } finally {
    trigger.disabled = false;
  }
});

function selectLocation() {
  const city = cities[$('locations').value];
  if (!city) return;
  $('lat').value = city[4];
  $('lon').value = city[5];
}

$('locations').addEventListener('change', selectLocation);

function renderResults() {
  const results = $('results');
  results.replaceChildren();
  for (const record of records) {
    const detail = node('details');
    const actions = node('p');
    const search = 'https://www.google.com/search?' + new URLSearchParams({
      q: [record.name, record.address, 'official website'].filter(Boolean).join(' '),
    });
    const site = websiteUrl(record.website);
    actions.append(link('Research on the web', search), ' · ', link('Data source', record.source));
    if (site) actions.append(' · ', link('Visit listed website', site));
    detail.append(node('summary', record.name + (site ? ' · Website listed' : ' · Website unknown')),
      node('p', [record.category, record.address, record.km.toFixed(2) + ' km',
        'Operating status: ' + record.status, record.phone].filter(Boolean).join(' · ')), actions);
    results.append(detail);
  }
  $('export').disabled = !records.length;
}

$('businessForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!$('lat').value || !$('lon').value) {
    $('status').textContent = 'Choose a location or enter its latitude and longitude.';
    return;
  }
  const trigger = event.submitter;
  trigger.disabled = true;
  $('status').textContent = 'Reading business records from Overture Maps…';
  try {
    const result = await findBusinesses({
      lat: Number($('lat').value), lon: Number($('lon').value), radius: Number($('radius').value),
      name: $('name').value, category: $('category').value, website: $('website').value,
    });
    records = result.records;
    renderResults();
    $('status').textContent = 'Showing ' + records.length + ' of ' + result.total +
      ' matching businesses · Overture release ' + result.release;
  } catch (error) {
    $('status').textContent = 'Custom search did not complete. ' + error.message +
      (records.length ? ' Previous results remain visible.' : '');
  } finally {
    trigger.disabled = false;
  }
});

$('export').addEventListener('click', () => {
  const headers = ['ID', 'Business', 'Category', 'Address', 'Distance km', 'Website status',
    'Website', 'Public phone', 'Operating status', 'Overture release', 'Source'];
  const rows = records.map(record => [
    record.id, record.name, record.category, record.address, record.km.toFixed(2),
    record.website ? 'Listed' : 'Unknown', record.website, record.phone,
    record.status, record.release, record.source,
  ]);
  const csv = [headers, ...rows].map(row => row.map(value => {
    let cell = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(cell)) cell = "'" + cell;
    return '"' + cell.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
  const href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = node('a');
  a.href = href;
  a.download = 'nexora-custom-businesses.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
