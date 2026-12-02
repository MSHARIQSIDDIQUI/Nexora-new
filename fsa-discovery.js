(() => {
  'use strict';

  const limit = 100;
  const storageKey = 'nexora-live-fsa-v022';
  const endpoints = {
    api: 'https://api.ratings.food.gov.uk/Establishments?localAuthorityId=120&businessTypeId=1&pageNumber=1&pageSize=100',
    xml: 'https://ratings.food.gov.uk/api/open-data-files/FHRS533en-GB.xml',
  };
  const attribution = 'Food Standards Agency, Food Hygiene Rating Scheme';
  const licence = 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';
  const websiteStatus = 'Unknown — business website not supplied by FSA';
  const search = document.getElementById('liveSearch');
  const fileInput = document.getElementById('fsaFile');
  const exportButton = document.getElementById('liveExport');
  const status = document.getElementById('liveStatus');
  const count = document.getElementById('liveCount');
  const results = document.getElementById('liveResults');
  let batch;

  function selectRecords(records) {
    const matches = new Map();
    for (const row of records) {
      if (!row || row.LocalAuthorityName !== 'Westminster' || String(row.BusinessTypeID) !== '1') continue;
      const id = Number(row.FHRSID);
      const name = typeof row.BusinessName === 'string' ? row.BusinessName.trim() : '';
      if (!Number.isSafeInteger(id) || id <= 0 || !name || matches.has(id)) continue;

      const address = ['AddressLine1', 'AddressLine2', 'AddressLine3', 'AddressLine4', 'PostCode']
        .map(field => row[field])
        .filter(value => typeof value === 'string' && value.trim())
        .map(value => value.trim())
        .join(', ');
      matches.set(id, { id, name, address });
      if (matches.size === limit) break;
    }
    if (!matches.size) throw new Error('No Westminster restaurant, café or canteen records found');
    return [...matches.values()];
  }

  function xmlBatch(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.doctype || doc.querySelector('parsererror') || doc.documentElement?.localName !== 'FHRSEstablishment') {
      throw new Error('Choose the original Westminster XML from the Food Standards Agency');
    }
    const extractDate = doc.querySelector('Header > ExtractDate')?.textContent.trim() ?? '';
    const returnCode = doc.querySelector('Header > ReturnCode')?.textContent.trim();
    const entries = doc.querySelectorAll('EstablishmentCollection > EstablishmentDetail');
    if (returnCode !== 'Success' || !/^\d{4}-\d{2}-\d{2}$/.test(extractDate) ||
        entries.length !== Number(doc.querySelector('Header > ItemCount')?.textContent)) {
      throw new Error('The FSA extract header is incomplete or does not match the file');
    }
    function* records() {
      for (const entry of entries) {
        yield Object.fromEntries(Array.from(entry.children, field => [field.localName, field.textContent.trim()]));
      }
    }
    return { rows: selectRecords(records()), method: 'xml', extractDate };
  }

  function sourcePage(id) {
    return 'https://ratings.food.gov.uk/business/' + id;
  }

  function draw() {
    const rows = batch?.rows ?? [];
    results.replaceChildren();
    count.textContent = rows.length + ' real FSA records';
    exportButton.disabled = !rows.length;

    for (const record of rows) {
      const details = document.createElement('details');
      const name = document.createElement('summary');
      const info = document.createElement('p');
      const link = document.createElement('a');
      name.textContent = record.name;
      info.textContent = [record.address || 'Address unavailable', websiteStatus].join(' · ');
      link.href = sourcePage(record.id);
      link.textContent = 'View FSA record';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const research = document.createElement('a');
      const query = [record.name, record.address, 'Westminster London official website'].join(' ');
      research.href = 'https://www.google.com/search?' + new URLSearchParams({ q: query });
      research.textContent = 'Research website';
      research.target = '_blank';
      research.rel = 'noopener noreferrer';
      details.append(name, info, link, document.createTextNode(' · '), research);
      results.append(details);
    }
  }

  function describe(value) {
    const date = value.retrieved.slice(0, 10);
    return value.method === 'xml'
      ? 'Imported ' + value.filename + ' · FSA extract dated ' + value.extractDate + ' · Imported ' + date + ' (UTC).'
      : 'FSA live API · Retrieved ' + date + ' (UTC).';
  }

  async function load(read, pending, failure) {
    search.disabled = true;
    fileInput.disabled = true;
    status.textContent = pending;
    try {
      const next = { ...await read(), retrieved: new Date().toISOString() };
      batch = next;
      draw();
      status.textContent = describe(batch);
      try {
        localStorage.setItem(storageKey, JSON.stringify(batch));
      } catch {
        status.textContent += ' Results are available for this session.';
      }
    } catch (error) {
      status.textContent = failure(error) + (batch ? ' Showing previous results. ' + describe(batch) : '');
    } finally {
      search.disabled = false;
      fileInput.disabled = false;
    }
  }

  search.addEventListener('click', () => load(async () => {
    const response = await fetch(endpoints.api, {
      headers: { 'x-api-version': '2', Accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
      cache: 'no-store',
    });
    if (response.status === 429) throw new Error('FSA rate limit, HTTP 429');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const data = await response.json();
    if (!Array.isArray(data?.establishments)) throw new Error('Unexpected FSA response');
    return { rows: selectRecords(data.establishments), method: 'api', extractDate: '' };
  }, 'Requesting Westminster records from the FSA…', error =>
    'Live FSA retrieval failed (' + error.message + '). Download and import the Westminster XML above.'));

  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    load(async () => {
      if (file.size > 50 * 1024 * 1024) throw new Error('XML file exceeds 50 MB');
      return { ...xmlBatch(await file.text()), filename: file.name };
    }, 'Reading ' + file.name + '…', error => 'Could not import ' + file.name + ': ' + error.message + '.')
      .finally(() => { fileInput.value = ''; });
  });

  exportButton.addEventListener('click', () => {
    if (!batch) return;
    const headers = ['FHRS ID', 'Business', 'Address', 'Location', 'Website status', 'FSA record URL',
      'Retrieval method', 'Dataset URL', 'Extract date', 'Retrieved UTC', 'Attribution', 'Licence'];
    const rows = batch.rows.map(record => [
      record.id, record.name, record.address, 'Westminster, London, UK', websiteStatus,
      sourcePage(record.id), batch.method === 'xml' ? 'FSA XML import' : 'FSA live API',
      endpoints[batch.method], batch.extractDate, batch.retrieved, attribution, licence,
    ]);
    download('nexora-london-fsa.csv', csv([headers, ...rows]), 'text/csv');
  });

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved?.rows) && ['xml', 'api'].includes(saved.method) &&
        typeof saved.retrieved === 'string' && saved.rows.length > 0 && saved.rows.length <= limit &&
        (saved.method === 'api' || (typeof saved.filename === 'string' && typeof saved.extractDate === 'string')) &&
        saved.rows.every(row => Number.isSafeInteger(row?.id) && row.id > 0 &&
          typeof row.name === 'string' && typeof row.address === 'string')) {
      batch = saved;
      status.textContent = describe(batch);
    }
  } catch {
    // Discovery remains available if site storage is blocked or damaged.
  }
  draw();
})();
