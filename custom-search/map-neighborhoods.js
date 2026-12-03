const zoom = 12;
const size = 2 ** zoom;
const source = 'https://tiles.openfreemap.org/planet/latest';
const areaClasses = new Set(['borough', 'suburb', 'quarter', 'neighbourhood']);
const utf8 = new TextDecoder();

// Only the wire types used by the Mapbox Vector Tile schema are needed here.
function* fields(bytes) {
  let offset = 0;
  const read = () => {
    let value = 0;
    for (let shift = 0; offset < bytes.length && shift <= 63; shift += 7) {
      const byte = bytes[offset++];
      value += (byte & 127) * 2 ** shift;
      if (byte < 128) return value;
    }
    throw Error('Invalid vector tile');
  };
  while (offset < bytes.length) {
    const tag = read();
    const wire = tag % 8;
    const field = Math.floor(tag / 8);
    if (wire === 0) {
      yield [field, read()];
    } else if (wire === 2) {
      const length = read();
      const next = offset + length;
      if (next > bytes.length) throw Error('Truncated vector tile');
      yield [field, bytes.subarray(offset, next)];
      offset = next;
    } else if (wire === 1 || wire === 5) {
      offset += wire === 1 ? 8 : 4;
    } else {
      throw Error('Unsupported vector tile field');
    }
  }
}

function packed(bytes) {
  const numbers = [];
  let value = 0, shift = 0;
  for (const byte of bytes || []) {
    value += (byte & 127) * 2 ** shift;
    if (byte < 128) {
      numbers.push(value);
      value = 0;
      shift = 0;
    } else {
      shift += 7;
      if (shift > 28) throw Error('Invalid place label');
    }
  }
  if (shift) throw Error('Incomplete place label');
  return numbers;
}

const signed = value => value % 2 ? -(value + 1) / 2 : value / 2;

export function readPlaceLabels(bytes, x, y) {
  const results = [];
  for (const [tag, layer] of fields(bytes)) {
    if (tag !== 3) continue;
    const entries = [...fields(layer)];
    if (utf8.decode(entries.find(([key]) => key === 1)?.[1] || new Uint8Array()) !== 'place') continue;
    const keys = entries.filter(([key]) => key === 3).map(([, key]) => utf8.decode(key));
    const values = entries.filter(([key]) => key === 4).map(([, value]) => {
      const text = [...fields(value)].find(([key]) => key === 1)?.[1];
      return text ? utf8.decode(text) : '';
    });
    const extent = entries.find(([key]) => key === 5)?.[1] || 4096;
    for (const [field, data] of entries) {
      if (field !== 2) continue;
      const feature = new Map(fields(data));
      if (feature.get(3) !== 1) continue;
      const indexes = packed(feature.get(2));
      const props = new Map();
      for (let i = 0; i < indexes.length; i += 2) props.set(keys[indexes[i]], values[indexes[i + 1]]);
      const name = props.get('name:en') || props.get('name_en') || props.get('name');
      if (!name || !areaClasses.has(props.get('class'))) continue;
      const [move, dx, dy] = packed(feature.get(4));
      if (move !== 9 || dx === undefined || dy === undefined) continue;
      const lon = 360 * (x + signed(dx) / extent) / size - 180;
      const tileY = y + signed(dy) / extent;
      const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * tileY / size))) * 180 / Math.PI;
      results.push({lat, lon, tags: {name}});
    }
  }
  return results;
}

export async function getTileAreas(lat, lon) {
  const angle = Math.max(-85.051, Math.min(85.051, lat)) * Math.PI / 180;
  const x = Math.floor(size * (lon + 180) / 360) % size;
  const y = Math.floor(size * (1 - Math.asinh(Math.tan(angle)) / Math.PI) / 2);
  const tiles = [];
  for (let row = Math.max(0, y - 1); row <= Math.min(size - 1, y + 1); row++) {
    for (let column = x - 1; column <= x + 1; column++) {
      const tileX = (column + size) % size;
      tiles.push([tileX, row]);
    }
  }
  const results = await Promise.allSettled(tiles.map(async ([column, row]) => {
    const reply = await fetch(source + '/' + zoom + '/' + column + '/' + row + '.pbf', {
      signal: AbortSignal.timeout(8000),
    });
    if (!reply.ok) throw Error('Place tile unavailable');
    return readPlaceLabels(new Uint8Array(await reply.arrayBuffer()), column, row);
  }));
  const available = results.filter(result => result.status === 'fulfilled');
  if (!available.length) throw Error('Neighborhood map tiles unavailable');
  return available.flatMap(result => result.value);
}
