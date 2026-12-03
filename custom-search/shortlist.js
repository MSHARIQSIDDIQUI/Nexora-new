const storageKey = 'nexora-real-leads-v1';

export const leadStages = ['Shortlisted', 'Reviewing', 'Follow up', 'Closed'];
export const websiteReviews = ['Unchecked', 'Website verified', 'No website found'];

export function readShortlist() {
  const items = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
  if (!Array.isArray(items)) throw Error('Saved leads could not be read.');
  return items;
}

export function updateShortlist(id, change) {
  const items = new Map(readShortlist().map(item => [item.record.id, item]));
  const next = change(items.get(id));
  if (next) items.set(id, next);
  else items.delete(id);
  const list = [...items.values()];
  localStorage.setItem(storageKey, JSON.stringify(list));
  return list;
}

export function downloadLeadCsv(name, records, shortlist = false) {
  const headers = ['ID', 'Business', 'Category', 'Address', 'Distance km', 'Website status',
    'Website', 'Public phone', 'Operating status', 'Overture release', 'Source'];
  if (shortlist) headers.push('Follow-up stage', 'Website review', 'Notes', 'Reviewed website URL', 'Website findings');
  const rows = records.map(item => {
    const record = shortlist ? item.record : item;
    const row = [
      record.id, record.name, record.category, record.address, record.km.toFixed(2),
      record.website ? 'Listed' : 'Unknown', record.website, record.phone,
      record.status, record.release, record.source,
    ];
    if (shortlist) row.push(item.stage, item.websiteReview, item.notes, item.reviewedWebsite, item.websiteFindings);
    return row;
  });
  const csv = [headers, ...rows].map(row => row.map(value => {
    let cell = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(cell)) cell = "'" + cell;
    return '"' + cell.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
  const href = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function watchShortlist(refresh) {
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) refresh();
  });
}
