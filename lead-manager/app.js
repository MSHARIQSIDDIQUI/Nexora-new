'use strict';

const stages = ['New', 'Researching', 'Qualified', 'Contacted', 'Won', 'Closed'];
const verdicts = ['Unchecked', 'Official site verified', 'Website issue verified', 'No official site found'];
let places = [];
let locations = [];
let searchVersion = 0;
let saved = load(leadKey);

function research(lead) {
  return 'https://www.google.com/search?' + new URLSearchParams({
    q: [lead.name, lead.address || lead.location, 'official website'].join(' '),
  });
}

$('locationForm').addEventListener('submit', async event => {
  event.preventDefault();
  const control = event.submitter;
  control.disabled = true;
  $('searchStatus').textContent = 'Finding locations…';
  try {
    const data = await get('api/cities', { q: $('cityQuery').value, country: $('country').value });
    locations = data.locations;
    $('locations').replaceChildren(...locations.map((p, i) =>
      new Option([p.name, p.country, p.region].filter(Boolean).join(' · '), i)));
    if (locations.length) selectLocation();
    else $('locations').add(new Option('No city found. Try map coordinates.', ''));
    $('searchStatus').textContent = locations.length ? 'Select the location, then search for businesses.' : 'No city found.';
  } catch (error) {
    $('searchStatus').textContent = error.message;
  } finally {
    control.disabled = false;
  }
});

function selectLocation() {
  const place = locations[$('locations').value];
  if (!place) return;
  $('lat').value = place.lat;
  $('lon').value = place.lon;
  $('lat').dataset.selected = String(place.lat);
  $('lon').dataset.selected = String(place.lon);
}

$('locations').addEventListener('change', selectLocation);
$('search').addEventListener('submit', async event => {
  event.preventDefault();
  const current = ++searchVersion;
  if (!$('lat').value || !$('lon').value) {
    $('searchStatus').textContent = 'Choose a location or enter latitude and longitude.';
    return;
  }
  const control = event.submitter;
  control.disabled = true;
  $('searchStatus').textContent = 'Searching Overture Maps Places…';
  const location = locations[$('locations').value];
  const selected = $('lat').dataset.selected === $('lat').value && $('lon').dataset.selected === $('lon').value;
  const label = location && selected ? location.name + ', ' + location.country : $('lat').value + ', ' + $('lon').value;
  try {
    const data = await get('api/places', {
      lat: $('lat').value, lon: $('lon').value, radius: $('radius').value,
      category: $('category').value, name: $('businessName').value,
      website: $('website').value, operating: $('operating').value, phone: $('phone').checked ? 'yes' : '',
    });
    if (current !== searchVersion) return;
    places = data.records.map(lead => ({ ...lead, location: label }));
    $('searchStatus').textContent = 'Showing ' + places.length + ' of ' + data.total + ' matching source records · ' + data.release;
    drawResults();
  } catch (error) {
    if (current === searchVersion) $('searchStatus').textContent = error.message +
      (places.length ? ' Previous search results remain visible.' : '');
  } finally {
    control.disabled = false;
  }
});

function drawResults() {
  const rows = $('results');
  rows.replaceChildren();
  $('saveBatch').disabled = !places.some(lead => !saved.some(item => item.id === lead.id));
  for (const lead of places) {
    const a = node('article');
    const actions = node('div');
    actions.className = 'actions';
    const already = saved.some(item => item.id === lead.id);
    const add = button(already ? 'Saved' : 'Save lead', () => savePlaces([lead]));
    add.disabled = already;
    actions.append(add, external('Research online', research(lead)));
    if (webLink(lead.website)) actions.append(external('Listed website', lead.website));
    a.append(node('strong', lead.name), node('p', [lead.category, lead.address, lead.distance + ' km',
      'Operating status: ' + lead.status, lead.phone, 'Source updated: ' + (lead.updated || 'unknown')].filter(Boolean).join(' · ')), actions);
    rows.append(a);
  }
}

function savePlaces(leads) {
  try {
    const existing = new Set(saved.map(item => item.id));
    const additions = leads.filter(lead => !existing.has(lead.id))
      .map(lead => ({ ...lead, added: today(), stage: 'New', verdict: 'Unchecked' }));
    const next = [...additions, ...saved];
    save(leadKey, next);
    saved = next;
    $('pipelineStatus').textContent = 'Saved ' + additions.length + ' new lead(s).';
    drawPipeline();
    drawResults();
  } catch {
    $('searchStatus').textContent = 'Unable to persist these leads in this browser.';
  }
}

$('saveBatch').addEventListener('click', () => savePlaces(places));

function field(label, input) {
  const el = node('label', label);
  input.setAttribute('aria-label', label);
  el.append(input);
  return el;
}

function input(type, value) {
  const el = node('input');
  el.type = type;
  el.value = value || '';
  return el;
}

function drawPipeline() {
  const container = $('saved');
  container.replaceChildren();
  const stage = $('stageFilter').value;
  const term = $('savedQuery').value.trim().toLowerCase();
  const show = saved.filter(r => (!stage || r.stage === stage) &&
    [r.name, r.category, r.address].join(' ').toLowerCase().includes(term));
  $('export').disabled = !saved.length;
  for (const lead of show) {
    const detail = node('details');
    detail.append(node('summary', lead.name + ' · ' + lead.stage));
    const curStage = node('select');
    curStage.append(...options(stages, lead.stage));
    const verdict = node('select');
    verdict.append(...options(verdicts, lead.verdict || verdicts[0]));
    const opened = input('date', lead.opened);
    opened.max = today();
    const openingSource = input('url', lead.openingSource);
    const follow = input('date', lead.follow);
    const evidence = input('url', lead.evidence);
    const notes = node('textarea');
    notes.value = lead.notes || '';
    const saveLead = button('Save changes', () => {
      try {
        if (!opened.checkValidity() || (evidence.value && !webLink(evidence.value))) {
          throw Error('Check the opening date and use an HTTP(S) evidence URL.');
        }
        if (verdict.value !== verdicts[0] && !webLink(evidence.value)) {
          throw Error('Add a public evidence URL for a verification result.');
        }
        if (opened.value && !webLink(openingSource.value)) throw Error('Add evidence for the opening date.');
        const next = saved.map(r => r.id === lead.id ? { ...r, stage: curStage.value, verdict: verdict.value,
          opened: opened.value, openingSource: opened.value ? openingSource.value.trim() : '',
          follow: follow.value, evidence: evidence.value.trim(),
          notes: notes.value, checked: verdict.value === verdicts[0] ? '' : today() } : r);
        save(leadKey, next);
        saved = next;
        $('pipelineStatus').textContent = 'Updated ' + lead.name + '.';
        drawPipeline();
      } catch (error) {
        $('pipelineStatus').textContent = error.message;
      }
    });
    detail.append(node('p', [lead.address || lead.location, 'Saved ' + lead.added,
      'Source updated ' + (lead.updated || 'unknown')].join(' · ')), external('Research online', research(lead)),
    field('Stage', curStage), field('Website verification', verdict), field('Business opened', opened),
    field('Opening date source URL', openingSource), field('Follow-up date', follow),
    field('Website verification source URL', evidence),
    field('Opportunity notes', notes), saveLead);
    container.append(detail);
  }
  if (!show.length) container.append(node('p', 'No matching saved leads.'));

}

$('stageFilter').append(...options(stages));
$('stageFilter').addEventListener('change', drawPipeline);
$('savedQuery').addEventListener('input', drawPipeline);
$('export').addEventListener('click', () => {
  const keys = ['id', 'name', 'category', 'address', 'location', 'status', 'website', 'phone', 'stage',
    'verdict', 'notes', 'evidence', 'checked', 'follow', 'added', 'opened', 'openingSource', 'updated', 'release', 'providers', 'source'];
  download('nexora-leads.csv', [keys, ...saved.map(r => keys.map(k => r[k] || ''))]);
});

drawPipeline();
