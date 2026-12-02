'use strict';

const $ = id => document.getElementById(id);
const leadKey = 'nexora-world-leads-v1';
const today = () => new Date().toISOString().slice(0, 10);
function load(key) {
  try {
    const value = JSON.parse(localStorage.getItem(key));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function save(key, rows) {
  localStorage.setItem(key, JSON.stringify(rows));
}

function node(type, text) {
  const element = document.createElement(type);
  if (text !== undefined) element.textContent = text;
  return element;
}

function external(label, address) {
  const a = node('a', label);
  a.href = address;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function webLink(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function button(text, click) {
  const b = node('button', text);
  b.type = 'button';
  b.addEventListener('click', click);
  return b;
}

function options(values, selected) {
  return values.map(value => new Option(value, value, false, value === selected));
}

async function get(path, fields) {
  const response = await fetch(path + '?' + new URLSearchParams(fields), { signal: AbortSignal.timeout(90000) });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || 'Request failed.');
  return data;
}

function csv(rows) {
  const safe = value => {
    const text = String(value ?? '');
    return '"' + (/^[\s]*[=+@-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
  };
  return rows.map(row => row.map(safe).join(',')).join('\r\n');
}

function download(name, rows) {
  const url = URL.createObjectURL(new Blob(['\ufeff', csv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = node('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function table(container, headers, rows) {
  const wrap = node('div');
  wrap.className = 'table';
  const t = node('table');
  const head = t.createTHead().insertRow();
  for (const text of headers) head.append(node('th', text));
  const body = t.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const text of row) line.insertCell().textContent = text;
  }
  wrap.append(t);
  container.replaceChildren(wrap);
}
