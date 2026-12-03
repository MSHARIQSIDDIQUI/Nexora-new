const mapAssets = 'https://unpkg.com/maplibre-gl@6.20.0/dist/';
const mapStyle = 'https://tiles.openfreemap.org/styles/liberty';
const areaSource = 'nexora-areas';
const areaLayer = 'nexora-area-labels';
const radiusSource = 'nexora-radius';
let library;

function stylesheet() {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = mapAssets + 'maplibre-gl.css';
    const timer = setTimeout(() => fail(), 12000);
    function fail() {
      clearTimeout(timer);
      link.remove();
      reject(Error('The map stylesheet could not load.'));
    }
    link.onload = () => { clearTimeout(timer); resolve(); };
    link.onerror = fail;
    document.head.append(link);
  });
}

function loadMapLibrary() {
  library ??= Promise.all([import(mapAssets + 'maplibre-gl.mjs'), stylesheet()])
    .then(([module]) => module)
    .catch(error => {
      library = undefined;
      throw error;
    });
  return library;
}

const collection = features => ({type: 'FeatureCollection', features});
const feature = (geometry, properties = {}) => ({type: 'Feature', geometry, properties});
const radians = degrees => degrees * Math.PI / 180;
const degrees = angle => angle * 180 / Math.PI;

export function searchCircle([lon, lat], radius) {
  const phi = radians(lat);
  const delta = radius / 6371;
  const ring = Array.from({length: 64}, (_, i) => {
    const angle = 2 * Math.PI * i / 64;
    const y = Math.asin(Math.sin(phi) * Math.cos(delta) + Math.cos(phi) * Math.sin(delta) * Math.cos(angle));
    const dx = Math.atan2(Math.sin(angle) * Math.sin(delta) * Math.cos(phi),
      Math.cos(delta) - Math.sin(phi) * Math.sin(y));
    return [lon + degrees(dx), degrees(y)];
  });
  ring.push(ring[0]);
  return feature({type: 'Polygon', coordinates: [ring]});
}

export function initializeMapPicker(location) {
  const $ = id => document.getElementById(id);
  const dialog = $('locationMapDialog'), trigger = $('openLocationMap');
  const container = $('locationMap'), status = $('mapStatus'), radius = $('mapRadius');
  const centerButton = $('pinMapCenter'), useButton = $('useMapLocation');
  let map, marker, pin, pinName, attempt = 0, deadline;

  function areaFeatures() {
    return collection(location.mapLocations().map(([name, lat, lon, source]) =>
      feature({type: 'Point', coordinates: [lon, lat]}, {name, priority: source ? 0 : 1})));
  }

  function drawRadius() {
    useButton.disabled = !pin || !radius.validity.valid;
    map?.getSource(radiusSource)?.setData(pin && radius.validity.valid
      ? searchCircle(pin, Number(radius.value)) : collection([]));
  }

  function setPin(point, name = '') {
    const {lng, lat} = point.wrap();
    pin = [lng, lat];
    pinName = name;
    marker.setLngLat(pin).addTo(map);
    status.textContent = name ? name + ' selected.' : 'Search pin selected.';
    drawRadius();
  }

  function addLayers() {
    map.addSource(radiusSource, {type: 'geojson', data: collection([])});
    map.addLayer({id: 'nexora-radius-fill', type: 'fill', source: radiusSource,
      paint: {'fill-color': '#6d38dc', 'fill-opacity': .2}});
    map.addLayer({id: 'nexora-radius-line', type: 'line', source: radiusSource,
      paint: {'line-color': '#5128a6', 'line-width': 2}});
    map.addSource(areaSource, {type: 'geojson', data: areaFeatures()});
    map.addLayer({id: areaLayer, type: 'symbol', source: areaSource, minzoom: 11,
      layout: {'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 13,
        'text-max-width': 13, 'text-padding': 5, 'text-ignore-placement': true,
        'symbol-sort-key': ['get', 'priority']},
      paint: {'text-color': '#382265', 'text-halo-width': 2, 'text-halo-color': '#ffffff'}});
    drawRadius();
  }

  trigger.addEventListener('click', async () => {
    const id = ++attempt;
    pin = undefined;
    pinName = '';
    centerButton.disabled = useButton.disabled = true;
    radius.value = $('radius').validity.valid ? $('radius').value : '2';
    status.textContent = 'Loading the map…';
    dialog.showModal();
    deadline = setTimeout(() => {
      if (id === attempt) status.textContent = 'The map is taking longer to load. You can close it and use the location list.';
    }, 12000);
    try {
      const gl = await loadMapLibrary();
      if (id !== attempt || !dialog.open) return;
      const current = location.currentPoint();
      const initial = current ? [current[0], Math.max(-85, Math.min(85, current[1]))] : [0, 18];
      map = new gl.Map({
        container, style: mapStyle, center: initial, zoom: current ? 12 : 1.6,
        maxPitch: 0, dragRotate: false,
        attributionControl: {customAttribution: '<a href="https://docs.overturemaps.org/guides/divisions/" target="_blank" rel="noopener noreferrer">Overture neighborhood labels</a>'},
      });
      marker = new gl.Marker({color: '#6940d2'});
      map.addControl(new gl.NavigationControl({showCompass: false}), 'top-right');
      map.once('load', () => {
        clearTimeout(deadline);
        addLayers();
        centerButton.disabled = false;
        status.textContent = 'Tap the map or use Pin map center.';
      });
      map.on('error', () => {
        if (!map.loaded() && !map.getLayer(areaLayer) && !pin) {
          status.textContent = 'Some map data could not load. You can close the map and use the location list.';
        }
      });
      map.on('click', event => {
        if (centerButton.disabled) return;
        const label = map.queryRenderedFeatures(event.point, {layers: [areaLayer]})[0];
        const point = label ? new gl.LngLat(...label.geometry.coordinates) : event.lngLat;
        setPin(point, label?.properties.name);
      });
    } catch {
      if (id === attempt) {
        clearTimeout(deadline);
        status.textContent = 'The map could not open. Use the location list or try again online.';
      }
    }
  });

  location.onMapLocationsChanged(() => map?.getSource(areaSource)?.setData(areaFeatures()));
  radius.addEventListener('input', drawRadius);
  centerButton.addEventListener('click', () => setPin(map.getCenter()));
  useButton.addEventListener('click', () => {
    if (!pin || !radius.validity.valid) return;
    location.chooseMapPoint(pin, pinName);
    $('radius').value = radius.value;
    dialog.close();
  });
  $('closeLocationMap').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    ++attempt;
    clearTimeout(deadline);
    map?.remove();
    map = marker = undefined;
    trigger.focus();
  });
}
