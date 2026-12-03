import { findBusinesses, normalize, websiteUrl } from './places.js';

import { initializeLocationPicker } from './locations.js';
import { initializeMapPicker } from './map-picker.js';
import { downloadLeadCsv, leadStages, readShortlist, updateShortlist, watchShortlist, websiteReviews } from './shortlist.js';

const $ = id => document.getElementById(id);
initializeMapPicker(initializeLocationPicker(normalize));
let records = [];
let shortlist = [];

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

function recordDetails(record, reviewStatus) {
  const detail = node('details');
  const actions = node('p');
  actions.className = 'actions';
  const search = 'https://www.google.com/search?' + new URLSearchParams({
    q: [record.name, record.address, 'official website'].filter(Boolean).join(' '),
  });
  const site = websiteUrl(record.website);
  actions.append(link('Research on the web', search), link('Data source', record.source));
  if (site) actions.append(link('Visit listed website', site));
  const sourceStatus = site ? 'Website listed' : 'Website unknown';
  detail.append(node('summary', record.name + ' · ' + (reviewStatus || sourceStatus)),
    node('p', [record.category, record.address, record.km.toFixed(2) + ' km',
      'Operating status: ' + record.status, record.phone, reviewStatus && 'Source: ' + sourceStatus]
      .filter(Boolean).join(' · ')), actions);
  return {detail, actions};
}

function button(label, callback) {
  const control = node('button', label);
  control.type = 'button';
  control.addEventListener('click', callback);
  return control;
}

function field(form, labelText, control) {
  const label = node('label', labelText);
  label.append(control);
  form.append(label);
}

function choice(values, selected) {
  const select = node('select');
  for (const value of values) select.add(new Option(value, value));
  select.value = selected;
  return select;
}

function applyShortlist(id, change, message) {
  try {
    shortlist = updateShortlist(id, change);
  } catch {
    $('savedStatus').textContent = 'The change could not be saved in this browser.';
    return false;
  }
  renderShortlist();
  syncResultButtons();
  $('savedStatus').textContent = message;
  return true;
}

function syncResultButtons() {
  const ids = new Set(shortlist.map(item => item.record.id));
  for (const control of $('results').querySelectorAll('button[data-record-id]')) {
    control.disabled = ids.has(control.dataset.recordId);
    control.textContent = control.disabled ? 'Saved to shortlist' : 'Save to shortlist';
  }
}

function renderResults() {
  const results = $('results');
  results.replaceChildren();
  for (const record of records) {
    const {detail, actions} = recordDetails(record);
    const save = button('Save to shortlist', () => {
      if (applyShortlist(record.id, current => current || {
        record, stage: leadStages[0], websiteReview: websiteReviews[0], notes: '',
      }, record.name + ' saved.')) {
        actions.querySelector('a[href="#saved-leads"]')?.focus();
      }
    });
    save.dataset.recordId = record.id;
    const saved = node('a', 'View shortlist');
    saved.href = '#saved-leads';
    actions.append(save, saved);
    results.append(detail);
  }
  syncResultButtons();
  $('export').disabled = !records.length;
}

function renderShortlist() {
  const container = $('savedRecords');
  const openIds = new Set([...container.querySelectorAll('details[open]')].map(detail => detail.dataset.id));
  container.replaceChildren();
  $('savedCount').textContent = shortlist.length
    ? shortlist.length + (shortlist.length === 1 ? ' saved business' : ' saved businesses')
    : 'Save a business from the search results to start your shortlist.';
  $('exportSaved').disabled = !shortlist.length;
  for (const item of shortlist) {
    const {record} = item;
    const {detail, actions} = recordDetails(record, item.websiteReview);
    const savedWebsite = websiteUrl(item.reviewedWebsite);
    if (savedWebsite) {
      const label = item.websiteReview === 'Website verified' ? 'Open verified website' : 'Open reviewed website';
      actions.append(link(label, savedWebsite));
    }
    detail.dataset.id = record.id;
    detail.open = openIds.has(record.id);
    const editor = node('form');
    editor.className = 'shortlist-editor';
    const stage = choice(leadStages, item.stage);
    const review = choice(websiteReviews, item.websiteReview);
    const reviewedWebsite = node('input');
    reviewedWebsite.type = 'url';
    reviewedWebsite.maxLength = 2048;
    reviewedWebsite.placeholder = 'https://example.com';
    reviewedWebsite.value = item.reviewedWebsite ?? '';
    reviewedWebsite.addEventListener('input', () => reviewedWebsite.setCustomValidity(''));
    const findings = node('textarea');
    findings.maxLength = 1500;
    findings.rows = 3;
    findings.value = item.websiteFindings ?? '';
    findings.placeholder = 'E.g. Contact form unavailable or menu hard to read on mobile';
    const notes = node('textarea');
    notes.maxLength = 1500;
    notes.rows = 3;
    notes.value = item.notes;
    field(editor, 'Follow-up stage', stage);
    field(editor, 'Website review', review);
    field(editor, 'Reviewed website URL', reviewedWebsite);
    field(editor, 'Website findings', findings);
    field(editor, 'Notes', notes);
    const save = node('button', 'Save changes');
    save.type = 'submit';
    const remove = button('Remove from shortlist', () => {
      if (applyShortlist(record.id, () => null, record.name + ' removed.')) $('saved-leads').focus();
    });
    editor.append(save, remove);
    editor.addEventListener('submit', event => {
      event.preventDefault();
      const typedWebsite = reviewedWebsite.value.trim();
      const safeWebsite = typedWebsite ? websiteUrl(typedWebsite) : '';
      if (typedWebsite && !safeWebsite) {
        reviewedWebsite.setCustomValidity('Enter a website URL starting with https:// or http://.');
        reviewedWebsite.reportValidity();
        return;
      }
      if (applyShortlist(record.id, current => current && {
        ...current, stage: stage.value, websiteReview: review.value, notes: notes.value.trim(),
        reviewedWebsite: safeWebsite, websiteFindings: findings.value.trim(),
      }, 'Saved changes for ' + record.name + '.')) $('savedStatus').focus();
    });
    detail.append(editor);
    container.append(detail);
  }
}

function loadShortlist() {
  try {
    shortlist = readShortlist();
    renderShortlist();
    syncResultButtons();
  } catch {
    $('savedStatus').textContent = 'The saved leads could not be loaded in this browser.';
  }
}

loadShortlist();
watchShortlist(loadShortlist);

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

$('export').addEventListener('click', () => downloadLeadCsv('nexora-custom-businesses.csv', records));
$('exportSaved').addEventListener('click', () => downloadLeadCsv('nexora-saved-leads.csv', shortlist, true));

if ('serviceWorker' in navigator) navigator.serviceWorker.register('../sw.js').catch(() => {});
