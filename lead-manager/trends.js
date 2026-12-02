'use strict';

const audienceKey = 'nexora-social-audience-v1';
let demography;
let reports = load(audienceKey);

$('topicForm').addEventListener('submit', event => {
  event.preventDefault();
  const topic = $('trendTopic').value.trim();
  if (!topic) return;
  const params = new URLSearchParams({ q: topic, date: $('trendPeriod').value });
  const country = $('trendCountry').value.toUpperCase();
  if (country) params.set('geo', country);
  external('Explore', 'https://trends.google.com/trends/explore?' + params).click();
});

$('ageForm').addEventListener('submit', async event => {
  event.preventDefault();
  event.submitter.disabled = true;
  $('ageStatus').textContent = 'Finding authorities…';
  try {
    demography = await get('api/age', { q: $('ageQuery').value });
    $('areas').replaceChildren(...demography.areas.map((a, i) => new Option(a.name + ' · ' + a.code, i)));
    if (!demography.areas.length) $('areas').add(new Option('No supported authority found', ''));
    drawAge();
  } catch (error) {
    $('ageStatus').textContent = error.message;
  } finally {
    event.submitter.disabled = false;
  }
});

function drawAge() {
  const area = demography?.areas[$('areas').value];
  $('ageResults').replaceChildren();
  if (!area) {
    $('ageStatus').textContent = 'No matching UK resident age estimates.';
    return;
  }
  $('ageStatus').textContent = area.name + ' · Share of residents by age group';
  const [earlier, recent] = demography.periods;
  const rows = ['0–14', '15–24', '25–34', '35–49', '50–64', '65+'].map((group, i) => [
    group, area.values[earlier][i].toFixed(2) + '%', area.values[recent][i].toFixed(2) + '%',
    (area.values[recent][i] - area.values[earlier][i]).toFixed(2) + ' pp',
  ]);
  table($('ageResults'), ['Age group', earlier, recent, 'Change'], rows);
}

$('areas').addEventListener('change', drawAge);

const reportColumns = ['platform', 'account', 'audience', 'start_date', 'end_date', 'dimension', 'segment', 'value', 'unit'];

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted && c === '"' && text[i+1] === '"') { cell += c; i++; }
    else if (c === '"') quoted = !quoted;
    else if (!quoted && c === ',') { row.push(cell); cell = ''; }
    else if (!quoted && c === '\n') { rows.push([...row, cell]); row = []; cell = ''; }
    else if (quoted || c !== '\r') cell += c;
  }
  if (quoted) throw Error('The CSV contains an unfinished quoted field.');
  if (row.length || cell) rows.push([...row, cell]);
  return rows.filter(r => r.some(Boolean));
}

$('template').addEventListener('click', event => {
  event.preventDefault();
  download('nexora-audience-import-template.csv', [reportColumns]);
});

function drawAudience() {
  if (!reports.length) return;
  const previous = new Map();
  const rows = [...reports].sort((a, b) => a.start_date.localeCompare(b.start_date)).map(r => {
    const key = JSON.stringify([r.platform, r.account, r.audience, r.dimension, r.segment, r.unit]);
    const prior = previous.get(key);
    previous.set(key, r);
    const comparable = prior && prior.end_date < r.start_date &&
      Date.parse(prior.end_date) - Date.parse(prior.start_date) === Date.parse(r.end_date) - Date.parse(r.start_date);
    const change = comparable ? (Number(r.value) - Number(prior.value)).toFixed(r.unit === 'percent' ? 2 : 0) +
      (r.unit === 'percent' ? ' pp' : ' accounts') : '';
    return [r.platform + ' · ' + r.account, r.audience, r.start_date + ' to ' + r.end_date,
      r.dimension, r.segment, r.value + (r.unit === 'percent' ? '%' : ' accounts'), change];
  });
  table($('audience'), ['Account', 'Audience', 'Period', 'Dimension', 'Segment', 'Value', 'Change'], rows);
}

$('audienceFile').addEventListener('change', async event => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 500000) throw Error('The aggregate CSV must be under 500 KB.');
    const [head, ...rows] = parseCsv((await file.text()).replace(/^\uFEFF/, ''));
    if (head?.join(',') !== reportColumns.join(',') || !rows.length || rows.length > 2000) {
      throw Error('Use the Nexora template with 1–2,000 aggregate rows.');
    }
    const next = rows.map(values => {
      if (values.length !== reportColumns.length || values.some(v => !v.trim() || v.length > 100)) {
        throw Error('A row has missing or invalid fields.');
      }
      const r = Object.fromEntries(reportColumns.map((key, i) => [key, values[i].trim()]));
      const dateOk = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) &&
        new Date(value).toISOString().slice(0, 10) === value;
      if (!dateOk(r.start_date) || !dateOk(r.end_date) || r.start_date > r.end_date ||
        !['age', 'city', 'country'].includes(r.dimension) || !['count', 'percent'].includes(r.unit) ||
        !Number.isFinite(Number(r.value)) || Number(r.value) < 0 ||
        (r.unit === 'percent' && Number(r.value) > 100) || (r.unit === 'count' && !Number.isInteger(Number(r.value)))) {
        throw Error('Check dates, dimension, unit, and values in the CSV.');
      }
      return r;
    });
    const reportId = r => JSON.stringify(reportColumns.filter(key => key !== 'value').map(key => r[key]));
    const merged = [...new Map([...reports, ...next].map(r => [reportId(r), r])).values()];
    if (merged.length > 5000) throw Error('This browser workspace supports up to 5,000 social aggregate rows.');
    save(audienceKey, merged);
    reports = merged;
    drawAudience();
    $('audienceStatus').textContent = 'Imported ' + next.length + ' aggregate rows from ' + file.name + '.';
  } catch (error) {
    $('audienceStatus').textContent = error.message;
  } finally {
    event.target.value = '';
  }
});

drawAudience();

function drawLeadTrend() {
  const saved = load(leadKey);
  const groups = new Map();
  for (const lead of saved) {
    const key = (lead.location || 'Unspecified') + ' · ' + (lead.category || 'Unclassified');
    const row = groups.get(key) || [key, 0, 0, 0];
    row[1]++;
    row[2] += (Date.parse(today()) - Date.parse(lead.added)) / 86400000 <= 30 ? 1 : 0;
    row[3] += lead.stage === 'Qualified' ? 1 : 0;
    groups.set(key, row);
  }
  if (groups.size) table($('leadTrend'), ['Location and category', 'Saved', 'Saved in last 30 days', 'Qualified'], [...groups.values()]);
  else $('leadTrend').replaceChildren(node('p', 'Save leads to see activity by location and category.'));
}

drawLeadTrend();
