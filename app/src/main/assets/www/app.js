/* Mapa KMZ — visor de KMZ/KML y coordenadas (Leaflet + JSZip) */
(() => {
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const Bridge = window.AndroidBridge || null;

/* ---------------- almacenamiento ---------------- */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('mk.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('mk.' + k, JSON.stringify(v)); } catch (e) {} }
};
let db = null;
function openDB() {
  return new Promise(res => {
    try {
      const r = indexedDB.open('mapakmz', 3);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const st of ['files', 'points', 'lines', 'structs']) if (!d.objectStoreNames.contains(st)) d.createObjectStore(st, { keyPath: 'id' });
      };
      r.onsuccess = () => { db = r.result; res(db); };
      r.onerror = () => res(null);
    } catch (e) { res(null); }
  });
}
function idb(store, mode, fn) {
  return new Promise(res => {
    if (!db) return res(null);
    try {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      tx.oncomplete = () => res(req ? req.result : null);
      tx.onerror = tx.onabort = () => res(null);
    } catch (e) { res(null); }
  });
}
const dbAll = s => idb(s, 'readonly', st => st.getAll());
const dbPut = (s, v) => idb(s, 'readwrite', st => st.put(v));
const dbDel = (s, id) => idb(s, 'readwrite', st => st.delete(id));

/* ---------------- coordenadas (WGS84 / UTM) ---------------- */
const A = 6378137, F = 1 / 298.257223563, E2 = F * (2 - F), EP2 = E2 / (1 - E2), K0 = 0.9996;
const R2D = 180 / Math.PI, D2R = Math.PI / 180;
const zoneOf = lon => Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1));
const meridian = z => (z - 1) * 6 - 180 + 3;

function toUTM(lat, lon, zone) {
  zone = zone || zoneOf(lon);
  const phi = lat * D2R, dl = (lon - meridian(zone)) * D2R;
  const s = Math.sin(phi), c = Math.cos(phi), t = Math.tan(phi);
  const N = A / Math.sqrt(1 - E2 * s * s), T = t * t, C = EP2 * c * c, a = dl * c;
  const e4 = E2 * E2, e6 = e4 * E2;
  const M = A * ((1 - E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * phi
    - (3 * E2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * phi)
    + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * phi)
    - (35 * e6 / 3072) * Math.sin(6 * phi));
  const e = K0 * N * (a + (1 - T + C) * a ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * a ** 5 / 120) + 500000;
  let n = K0 * (M + N * t * (a * a / 2 + (5 - T + 9 * C + 4 * C * C) * a ** 4 / 24
    + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * a ** 6 / 720));
  const south = lat < 0;
  if (south) n += 10000000;
  return { zone, south, e, n };
}

function fromUTM(zone, south, e, n) {
  const x = e - 500000, y = south ? n - 10000000 : n;
  const e4 = E2 * E2, e6 = e4 * E2;
  const mu = (y / K0) / (A * (1 - E2 / 4 - 3 * e4 / 64 - 5 * e6 / 256));
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu)
    + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu)
    + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1);
  const C1 = EP2 * c * c, T1 = t * t, N1 = A / Math.sqrt(1 - E2 * s * s);
  const R1 = A * (1 - E2) / Math.pow(1 - E2 * s * s, 1.5), D = x / (N1 * K0);
  const lat = p1 - (N1 * t / R1) * (D * D / 2
    - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6 / 720);
  const lon = meridian(zone) * D2R + (D - (1 + 2 * T1 + C1) * D ** 3 / 6
    + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5 / 120) / c;
  return { lat: lat * R2D, lon: lon * R2D };
}

function dms(v, pos, neg) {
  const h = v < 0 ? neg : pos;
  v = Math.abs(v);
  let d = Math.floor(v), m = Math.floor((v - d) * 60), s = Math.round(((v - d) * 60 - m) * 600) / 10;
  if (s >= 60) { s = 0; m++; }
  if (m >= 60) { m = 0; d++; }
  return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}"${h}`;
}
const fixedZone = () => { const z = LS.get('zone', 'auto'); return z === 'auto' ? 0 : +z; };
const utmOf = (lat, lon) => toUTM(lat, lon, fixedZone());
const fmt = {
  dd: (la, lo) => `${la.toFixed(6)}, ${lo.toFixed(6)}`,
  dms: (la, lo) => `${dms(la, 'N', 'S')}  ${dms(lo, 'E', 'W')}`,
  utm: (la, lo) => { const u = utmOf(la, lo); return `${u.zone}${u.south ? 'S' : 'N'}  ${Math.round(u.e)} E  ${Math.round(u.n)} N`; }
};
const FMT_LABEL = { dd: 'GD', dms: 'GMS', utm: 'UTM' };
let curFmt = LS.get('fmt', 'utm');
const fmtNow = (la, lo) => fmt[curFmt](la, lo);

function distance(a, b) {
  const p1 = a.lat * D2R, p2 = b.lat * D2R, dp = p2 - p1, dl = (b.lng - a.lng) * D2R;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}
function bearing(a, b) {
  const p1 = a.lat * D2R, p2 = b.lat * D2R, dl = (b.lng - a.lng) * D2R;
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (Math.atan2(y, x) * R2D + 360) % 360;
}
const fmtDist = m => m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 2 : 1)} km`;

const fmtElev = z => `${Math.abs(z - Math.round(z)) >= 0.05 ? z.toFixed(1) : Math.round(z)} m`;
function coordTable(lat, lon, alt, altSrc) {
  const u = utmOf(lat, lon);
  return `<table>
    <tr><td>UTM ${u.zone}${u.south ? 'S' : 'N'}</td><td>${Math.round(u.e)} E<br>${Math.round(u.n)} N</td></tr>
    <tr><td>Lat, Lon</td><td>${lat.toFixed(6)}, ${lon.toFixed(6)}</td></tr>
    <tr><td>GMS</td><td>${dms(lat, 'N', 'S')}<br>${dms(lon, 'E', 'W')}</td></tr>
    ${alt != null && isFinite(alt) ? `<tr><td>Elevación</td><td><strong>${fmtElev(alt)}</strong> <small>${esc(altSrc || 'GPS')}</small></td></tr>` : ''}
  </table>`;
}

/* ---------------- interfaz básica ---------------- */
let toastTimer = 0;
function toast(msg, action, fn) {
  const t = $('toast');
  t.innerHTML = `<span>${esc(msg)}</span>` + (action ? `<button type="button">${esc(action)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { t.classList.remove('show'); fn(); };
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 3200);
}
function busy(on, txt) { $('busy').hidden = !on; if (txt) $('busyTxt').textContent = txt; }

function copyText(text) {
  if (Bridge && Bridge.copyText) { Bridge.copyText(text); toast('Copiado'); return; }
  try {
    navigator.clipboard.writeText(text).then(() => toast('Copiado'), () => toast(text));
  } catch (e) { toast(text); }
}
function saveText(name, mime, text) {
  if (Bridge && Bridge.saveFile) {
    const r = Bridge.saveFile(name, mime, text);
    toast(r ? 'Guardado en ' + r : 'No se pudo guardar el archivo');
    return;
  }
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    toast('Descargando ' + name + ' (si no se descarga, usa Copiar)');
  } catch (e) { copyText(text); }
}

/* ---------------- mapa ---------------- */
const BASES = {
  sat: { name: 'Satélite (Esri)', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', o: { maxNativeZoom: 18, attribution: 'Imágenes © Esri, Maxar, Earthstar Geographics' } },
  topo: { name: 'Topográfico (OpenTopoMap)', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', o: { maxNativeZoom: 17, subdomains: 'abc', attribution: '© OpenStreetMap, SRTM · estilo © OpenTopoMap (CC-BY-SA)' } },
  etopo: { name: 'Topográfico (Esri)', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}', o: { maxNativeZoom: 18, attribution: '© Esri y colaboradores' } },
  osm: { name: 'Calles (OpenStreetMap)', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', o: { maxNativeZoom: 19, attribution: '© colaboradores de OpenStreetMap' } },
  none: { name: 'Sin mapa base (solo KMZ)', url: null }
};
const view = LS.get('view', [-9.19, -75.02, 5]);
const map = L.map('map', { zoomControl: false, maxZoom: 21, minZoom: 2, worldCopyJump: true, tap: false })
  .setView([view[0], view[1]], view[2]);
map.attributionControl.setPrefix('');
// los popups no deben quedar debajo de la barra de coordenadas ni de los botones
Object.assign(L.Popup.prototype.options, { autoPanPaddingTopLeft: L.point(10, 140), autoPanPaddingBottomRight: L.point(74, 16), maxHeight: Math.max(240, innerHeight - 280) });
L.control.scale({ metric: true, imperial: false }).addTo(map);
map.createPane('kmzImg').style.zIndex = 350;

let baseKey = LS.get('base', 'sat'), baseLayer = null;
function setBase(k) {
  if (!BASES[k]) k = 'sat';
  baseKey = k; LS.set('base', k);
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = null;
  const b = BASES[k];
  if (b.url) baseLayer = L.tileLayer(b.url, Object.assign({ maxZoom: 21, crossOrigin: false }, b.o)).addTo(map);
  renderBases();
}

/* readout del centro */
function updateReadout() {
  const c = map.getCenter();
  $('cfmt').textContent = FMT_LABEL[curFmt] + (curFmt === 'utm' ? '' : '');
  $('cval').textContent = fmtNow(c.lat, c.lng);
  updateGpsLine();
  if (!elevQueued) { elevQueued = true; requestAnimationFrame(updateElevLine); }
}
let elevQueued = false;
function updateElevLine() {
  elevQueued = false;
  const c = map.getCenter(), ev = elevAt(c.lat, c.lng), el = $('elevline');
  el.hidden = !ev;
  if (ev) el.textContent = `Elevación ${ev.exact ? fmtElev(ev.z) : '≈ ' + Math.round(ev.z) + ' m'} · ${elevSrcText(ev)}`;
}
map.on('move', () => { updateReadout(); if (measuring) updateMeasure(); });
map.on('moveend', () => { const c = map.getCenter(); LS.set('view', [+c.lat.toFixed(6), +c.lng.toFixed(6), map.getZoom()]); });
$('coord').onclick = () => {
  const order = ['utm', 'dd', 'dms'];
  curFmt = order[(order.indexOf(curFmt) + 1) % order.length];
  LS.set('fmt', curFmt); $('selFmt').value = curFmt;
  updateReadout(); renderPoints(); if (measuring) updateMeasure();
};
$('copy').onclick = () => { const c = map.getCenter(); copyText(fmtNow(c.lat, c.lng)); };

/* popup al tocar */
map.on('click', e => {
  if (measuring) { addVertex(e.latlng); return; }
  const { lat, lng } = e.latlng, ev = elevAt(lat, lng);
  L.popup({ maxWidth: 300 }).setLatLng(e.latlng).setContent(popupHTML('Punto tocado', '', lat, lng, ev ? ev.z : null, { altSrc: ev ? elevSrcText(ev) : '' })).openOn(map);
});
function popupHTML(title, desc, lat, lon, alt, o = {}) {
  const hasAlt = alt != null && isFinite(alt);
  return `<div class="pp"><b>${esc(title)}</b>${desc ? `<div class="d">${esc(desc)}</div>` : ''}${coordTable(lat, lon, alt, o.altSrc)}${o.extra || ''}
    <div class="btns"><button type="button" class="btn" data-save="${lat},${lon}${hasAlt ? ',' + alt : ''}" data-src="${esc(hasAlt ? (o.altSrc || 'GPS') : '')}" data-name="${esc(/^(Punto tocado|Elemento|Mi ubicación)$/.test(title) ? '' : title)}">Guardar punto</button>
    <button type="button" class="btn ghost" data-copy="${lat},${lon}">Copiar</button></div></div>`;
}
document.addEventListener('click', e => {
  const s = e.target.closest('[data-save]');
  if (s) { const [la, lo, al] = s.dataset.save.split(',').map(Number); addPoint(la, lo, al, s.dataset.name || '', s.dataset.src || ''); map.closePopup(); return; }
  const c = e.target.closest('[data-copy]');
  if (c) { const [la, lo] = c.dataset.copy.split(',').map(Number); copyText(fmtNow(la, lo)); }
});

/* ---------------- capa de imagen con 4 esquinas (rotación / LatLonQuad) ---------------- */
function homography(w, h, p) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = p; // TL, TR, BR, BL
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
  const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const den = dx1 * dy2 - dx2 * dy1;
  const g = den ? (dx3 * dy2 - dx2 * dy3) / den : 0;
  const k = den ? (dx1 * dy3 - dx3 * dy1) / den : 0;
  const a = x1 - x0 + g * x1, b = x3 - x0 + k * x3, d = y1 - y0 + g * y1, e = y3 - y0 + k * y3;
  return [a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1];
}
const QuadOverlay = L.Layer.extend({
  options: { opacity: 1, pane: 'kmzImg' },
  initialize(url, corners, opts) { this._url = url; this._c = corners.map(c => L.latLng(c)); L.setOptions(this, opts); },
  onAdd(map) {
    const img = this._img = L.DomUtil.create('img', 'quad leaflet-zoom-animated');
    img.alt = ''; img.draggable = false; img.decoding = 'async';
    img.style.opacity = this.options.opacity;
    img.onload = () => this._reset();
    img.onerror = () => this.fire('imgerror');
    img.src = this._url;
    this.getPane().appendChild(img);
    map.on('zoomanim', this._anim, this);
    map.on('zoomend viewreset', this._reset, this);
    if (img.complete && img.naturalWidth) this._reset();
  },
  onRemove(map) {
    this._img.remove();
    map.off('zoomanim', this._anim, this);
    map.off('zoomend viewreset', this._reset, this);
  },
  setOpacity(o) { this.options.opacity = o; if (this._img) this._img.style.opacity = o; return this; },
  getBounds() { return L.latLngBounds(this._c); },
  _apply(pts) {
    const img = this._img, w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return;
    const o = pts[0];
    const m = homography(w, h, pts.map(q => [q.x - o.x, q.y - o.y]));
    img.style.width = w + 'px'; img.style.height = h + 'px';
    img.style.transform = `translate3d(${o.x}px,${o.y}px,0) matrix3d(${m.join(',')})`;
  },
  _reset() { if (this._map) this._apply(this._c.map(ll => this._map.latLngToLayerPoint(ll))); },
  _anim(e) { if (this._map) this._apply(this._c.map(ll => this._map._latLngToNewLayerPoint(ll, e.zoom, e.center))); }
});

/* ---------------- lectura KMZ / KML ---------------- */
const kids = (el, n) => Array.from(el.getElementsByTagNameNS('*', n));
const kid = (el, n) => el.getElementsByTagNameNS('*', n)[0] || null;
const txt = (el, n) => { const x = el && kid(el, n); return x ? x.textContent.trim() : ''; };
const num = (el, n, d) => { const v = parseFloat(txt(el, n)); return isFinite(v) ? v : d; };
function coords(str) {
  return String(str || '').trim().split(/\s+/).map(t => t.split(',').map(Number))
    .filter(a => a.length >= 2 && isFinite(a[0]) && isFinite(a[1])).map(a => [a[1], a[0], a[2]]);
}
function normPath(p) { const out = []; for (const s of p.split('/')) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); } return out.join('/'); }
function findInZip(zip, base, href) {
  const h = href.replace(/\\/g, '/');
  let dec = h; try { dec = decodeURIComponent(h); } catch (e) {}
  const tries = [base + dec, dec, base + h, h].map(normPath);
  for (const t of tries) if (zip.files[t] && !zip.files[t].dir) return zip.files[t];
  const names = Object.keys(zip.files).filter(n => !zip.files[n].dir);
  const low = tries.map(t => t.toLowerCase());
  const fn = dec.split('/').pop().toLowerCase();
  const m = names.find(n => low.includes(n.toLowerCase())) || names.find(n => n.split('/').pop().toLowerCase() === fn);
  return m ? zip.files[m] : null;
}
const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' };
function kmlColor(c, fallback) { // aabbggrr
  c = String(c || '').trim().replace('#', '');
  if (!/^[0-9a-f]{8}$/i.test(c)) return fallback;
  return { color: '#' + c.slice(6, 8) + c.slice(4, 6) + c.slice(2, 4), opacity: parseInt(c.slice(0, 2), 16) / 255 };
}
// Atributos del elemento: ExtendedData (Data / SimpleData) y tablas de la descripción (ArcGIS, Global Mapper)
function attrsOf(pm, descHtml) {
  const a = [];
  for (const d of kids(pm, 'Data')) a.push([txt(d, 'displayName') || d.getAttribute('name') || '', txt(d, 'value')]);
  for (const sd of kids(pm, 'SimpleData')) a.push([sd.getAttribute('name') || '', sd.textContent.trim()]);
  if (descHtml && /<t[dh]/i.test(descHtml)) {
    try {
      const doc = new DOMParser().parseFromString(descHtml, 'text/html');
      for (const tr of doc.querySelectorAll('tr')) {
        const c = tr.querySelectorAll('td');
        if (c.length === 2 && !tr.querySelector('th')) { const k = c[0].textContent.trim(), v = c[1].textContent.trim(); if (k && k.length < 40 && v) a.push([k, v]); }
      }
    } catch (e) {}
  }
  return a.filter(([k, v]) => k && v != null && v !== '');
}
const ELEV_KEY = /^(elev|elevation|elevacion|elevm|elev_m|cota|cotam|cota_m|altitud|altitude|altura|alt|z|zm|contour|contorno|curva|nivel|height|msnm|elevacionm|altitudmsnm)$/i;
function elevFromAttrs(a) {
  for (const [k, v] of a) {
    const kk = k.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z_]/gi, '');
    if (!ELEV_KEY.test(kk)) continue;
    const n = parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
    if (isFinite(n)) return { z: n, src: 'atributo ' + k };
  }
  return null;
}
const hasZ = cs => cs.some(p => isFinite(p[2]) && p[2] !== 0);
function elevSrcText(ev) {
  if (ev.exact) return ev.src || 'KMZ';
  if (ev.between) return `entre curvas ${Math.round(Math.min(...ev.between))}–${Math.round(Math.max(...ev.between))} m`;
  return `del elemento más cercano (${Math.round(ev.d)} m)`;
}

function htmlToText(s) {
  if (!s) return '';
  try { return (new DOMParser().parseFromString(s, 'text/html').body.textContent || '').trim(); } catch (e) { return s; }
}

async function parseKmz(buf, onProgress) {
  const u8 = new Uint8Array(buf);
  let kmlText, zip = null, kmlPath = '';
  if (u8[0] === 0x50 && u8[1] === 0x4B) {
    zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).filter(n => !zip.files[n].dir && /\.kml$/i.test(n));
    if (!names.length) throw new Error('El KMZ no contiene ningún archivo .kml');
    kmlPath = names.find(n => /(^|\/)doc\.kml$/i.test(n)) || names.sort((a, b) => a.split('/').length - b.split('/').length)[0];
    kmlText = await zip.file(kmlPath).async('string');
  } else {
    kmlText = new TextDecoder().decode(u8);
  }
  const xml = new DOMParser().parseFromString(kmlText, 'application/xml');
  if (xml.getElementsByTagName('parsererror').length) throw new Error('El archivo KML no es válido');
  const base = kmlPath.includes('/') ? kmlPath.slice(0, kmlPath.lastIndexOf('/') + 1) : '';

  // estilos
  const styles = {};
  for (const st of kids(xml, 'Style')) {
    const id = st.getAttribute('id'); if (!id) continue;
    const ls = kid(st, 'LineStyle'), ps = kid(st, 'PolyStyle'), is = kid(st, 'IconStyle');
    styles['#' + id] = {
      line: ls ? kmlColor(txt(ls, 'color'), null) : null,
      width: ls ? num(ls, 'width', 2) : 2,
      poly: ps ? kmlColor(txt(ps, 'color'), null) : null,
      fill: ps ? txt(ps, 'fill') !== '0' : true,
      icon: is ? kmlColor(txt(is, 'color'), null) : null
    };
  }
  for (const sm of kids(xml, 'StyleMap')) {
    const id = sm.getAttribute('id'); if (!id) continue;
    const pair = kids(sm, 'Pair').find(p => txt(p, 'key') === 'normal') || kids(sm, 'Pair')[0];
    const url = pair ? txt(pair, 'styleUrl') : '';
    if (url && styles[url.slice(url.indexOf('#'))]) styles['#' + id] = styles[url.slice(url.indexOf('#'))];
  }
  const styleOf = pm => {
    const u = txt(pm, 'styleUrl'); const inline = kid(pm, 'Style');
    let s = u ? styles[u.slice(u.indexOf('#'))] : null;
    if (inline) {
      const ls = kid(inline, 'LineStyle'), ps = kid(inline, 'PolyStyle');
      s = Object.assign({}, s || {}, ls ? { line: kmlColor(txt(ls, 'color'), null), width: num(ls, 'width', 2) } : {}, ps ? { poly: kmlColor(txt(ps, 'color'), null), fill: txt(ps, 'fill') !== '0' } : {});
    }
    return s || {};
  };

  const overlays = [], urls = [], warnings = [];
  const group = L.featureGroup();
  const gos = kids(xml, 'GroundOverlay').sort((a, b) => num(a, 'drawOrder', 0) - num(b, 'drawOrder', 0));
  let i = 0;
  for (const go of gos) {
    i++; if (onProgress) onProgress(`Imagen ${i} de ${gos.length}`);
    const href = txt(kid(go, 'Icon') || go, 'href');
    if (!href) continue;
    let corners = null;
    const quad = kid(go, 'LatLonQuad');
    const box = kid(go, 'LatLonBox');
    if (quad) {
      const q = coords(txt(quad, 'coordinates'));
      if (q.length >= 4) corners = [q[3], q[2], q[1], q[0]].map(p => [p[0], p[1]]); // TL,TR,BR,BL
    } else if (box) {
      const n = num(box, 'north'), s = num(box, 'south'), e = num(box, 'east'), w = num(box, 'west'), rot = num(box, 'rotation', 0);
      if ([n, s, e, w].every(isFinite)) {
        const cx = (e + w) / 2, cy = (n + s) / 2, r = rot * D2R, co = Math.cos(r), si = Math.sin(r);
        corners = [[w, n], [e, n], [e, s], [w, s]].map(([x, y]) => {
          const dx = x - cx, dy = y - cy;
          return [cy + dx * si + dy * co, cx + dx * co - dy * si];
        });
      }
    }
    if (!corners) { warnings.push('Una imagen no tiene posición (LatLonBox)'); continue; }
    let url = null;
    if (/^(https?:|data:)/i.test(href)) url = href;
    else if (zip) {
      const f = findInZip(zip, base, href);
      if (!f) { warnings.push('No se encontró la imagen ' + href); continue; }
      const ext = f.name.split('.').pop().toLowerCase();
      if (/^tiff?$/.test(ext)) { warnings.push('Las imágenes TIFF no se pueden mostrar; usa JPG o PNG'); continue; }
      const blob = await f.async('blob');
      url = URL.createObjectURL(new Blob([blob], { type: MIME[ext] || 'image/jpeg' }));
      urls.push(url);
    } else { warnings.push('El KML apunta a una imagen externa (' + href + '); ábrelo como KMZ'); continue; }
    const ov = new QuadOverlay(url, corners);
    ov.on('imgerror', () => toast('No se pudo dibujar una imagen del KMZ'));
    overlays.push(ov);
  }

  // placemarks
  const pms = kids(xml, 'Placemark');
  const labels = pms.length <= 150;
  const elev = []; // muestras de elevación para interpolar: {lat[], lon[], z[], b:[s,w,n,e], src}
  const pushElev = (cs, zs, src) => {
    const lat = cs.map(p => p[0]), lon = cs.map(p => p[1]);
    elev.push({ lat, lon, z: zs, src, b: [Math.min(...lat), Math.min(...lon), Math.max(...lat), Math.max(...lon)] });
  };
  for (const pm of pms) {
    const name = txt(pm, 'name');
    const rawDesc = txt(pm, 'description');
    const attrs = attrsOf(pm, rawDesc);
    const fromTable = rawDesc && /<t[dh]/i.test(rawDesc) && attrs.length;
    const desc = fromTable ? '' : htmlToText(rawDesc);
    const attrE = elevFromAttrs(attrs);
    const nameE = /^-?\d+([.,]\d+)?\s*(m|msnm|m\.s\.n\.m\.)?$/i.test(name) ? { z: parseFloat(name.replace(',', '.')), src: 'nombre del elemento' } : null;
    // elevación de una geometría: coordenadas 3D (si no son relativas al terreno), o atributo, o nombre numérico
    const geomElev = (g, cs) => {
      const mode = txt(g, 'altitudeMode') || txt(pm, 'altitudeMode');
      if (!/relative/i.test(mode) && hasZ(cs)) return { zs: cs.map(p => isFinite(p[2]) ? p[2] : NaN), src: 'coordenadas del KMZ' };
      const k = attrE || nameE;
      return k ? { zs: cs.map(() => k.z), src: k.src, constant: true } : null;
    };
    const attrHTML = attrs.length ? `<details class="attrs"${attrs.length <= 6 ? ' open' : ''}><summary>Atributos (${attrs.length})</summary><table>${attrs.slice(0, 40).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table></details>` : '';
    const st = styleOf(pm);
    const lineC = st.line || { color: '#ff2d95', opacity: 1 };
    const polyC = st.poly || { color: lineC.color, opacity: 0.25 };
    const lineOpts = { color: lineC.color, opacity: lineC.opacity || 1, weight: Math.max(1.5, st.width || 2) };
    // el popup muestra la coordenada del punto, o del lugar tocado en líneas y polígonos
    const bind = (layer, ll, info) => layer.on('click', e => {
      L.DomEvent.stopPropagation(e);
      const p = ll || e.latlng;
      let z = null, extra = '';
      if (info) {
        const at = info.cs ? nearestOnLine(info.cs, info.zs, p.lat, p.lng) : null;
        z = info.point != null ? info.point : at ? at.z : null;
        extra = info.cs ? elevSummary(info, at) : '';
      }
      if (measuring) { addVertex(L.latLng(p.lat, p.lng), isFinite(z) ? z : null); return; }
      const src = info ? (info.constant ? info.src : info.cs ? info.src + (info.cs.length > 1 ? ', en el punto tocado' : '') : info.src) : '';
      L.popup({ maxWidth: 320 }).setLatLng(p).setContent(popupHTML(name || 'Elemento', desc, p.lat, p.lng, isFinite(z) ? z : null, { altSrc: src, extra: extra + attrHTML })).openOn(map);
    });
    for (const pt of kids(pm, 'Point')) {
      const c = coords(txt(pt, 'coordinates'))[0]; if (!c) continue;
      const ll = L.latLng(c[0], c[1]);
      const ge = geomElev(pt, [c]);
      if (ge) pushElev([c], ge.zs, ge.src);
      const ic = st.icon && st.icon.color !== '#ffffff' ? st.icon.color : '#ffd400';
      const m = L.circleMarker(ll, { radius: 6, color: '#13242e', weight: 2, fillColor: ic, fillOpacity: 1 });
      if (name) m.bindTooltip(name, { permanent: labels, direction: 'right', offset: [8, 0], className: 'lbl' });
      bind(m, ll, ge ? { point: ge.zs[0], src: ge.src } : null); group.addLayer(m);
    }
    for (const ls of kids(pm, 'LineString')) {
      const c = coords(txt(ls, 'coordinates')); if (c.length < 2) continue;
      const ge = geomElev(ls, c);
      if (ge) pushElev(c, ge.zs, ge.src);
      const l = L.polyline(c.map(p => [p[0], p[1]]), lineOpts); bind(l, null, ge ? Object.assign({ cs: c, kind: 'line' }, ge) : null); group.addLayer(l);
    }
    // tracks GPS (gx:Track): <gx:coord>lon lat alt</gx:coord>
    for (const tr of kids(pm, 'Track')) {
      const c = kids(tr, 'coord').map(n => n.textContent.trim().split(/\s+/).map(Number)).filter(a => a.length >= 2 && isFinite(a[0]) && isFinite(a[1])).map(a => [a[1], a[0], a[2]]);
      if (c.length < 2) continue;
      const ge = geomElev(tr, c);
      if (ge) pushElev(c, ge.zs, ge.src);
      const l = L.polyline(c.map(p => [p[0], p[1]]), lineOpts); bind(l, null, ge ? Object.assign({ cs: c, kind: 'line' }, ge) : null); group.addLayer(l);
    }
    for (const pg of kids(pm, 'Polygon')) {
      const outer = kid(pg, 'outerBoundaryIs'); if (!outer) continue;
      const rings = [coords(txt(outer, 'coordinates'))].concat(kids(pg, 'innerBoundaryIs').map(ib => coords(txt(ib, 'coordinates'))))
        .filter(r => r.length >= 3).map(r => r.map(p => [p[0], p[1]]));
      if (!rings.length) continue;
      const allRings = [coords(txt(outer, 'coordinates'))].concat(kids(pg, 'innerBoundaryIs').map(ib => coords(txt(ib, 'coordinates')))).filter(r => r.length >= 3);
      const ge = geomElev(pg, allRings[0]);
      let pinfo = null;
      if (ge) {
        allRings.forEach(r => { const g2 = geomElev(pg, r); if (g2) pushElev(r, g2.zs, g2.src); });
        pinfo = Object.assign({ cs: allRings[0], kind: 'polygon' }, ge);
      }
      const fill = st.fill !== false;
      const l = L.polygon(rings, Object.assign({}, lineOpts, { fill, fillColor: polyC.color, fillOpacity: fill ? (polyC.opacity ?? 0.25) : 0 }));
      bind(l, null, pinfo); group.addLayer(l);
    }
    for (const lr of kids(pm, 'LinearRing')) {
      if (lr.parentNode && /Boundary/i.test(lr.parentNode.localName)) continue;
      const c = coords(txt(lr, 'coordinates')); if (c.length < 3) continue;
      const ge = geomElev(lr, c);
      if (ge) pushElev(c, ge.zs, ge.src);
      const l = L.polygon(c.map(p => [p[0], p[1]]), Object.assign({}, lineOpts, { fillOpacity: 0.15 })); bind(l, null, ge ? Object.assign({ cs: c, kind: 'polygon' }, ge) : null); group.addLayer(l);
    }
  }
  if (!overlays.length && !group.getLayers().length) throw new Error('No se encontraron imágenes ni elementos para mostrar' + (warnings.length ? ': ' + warnings[0] : ''));
  let zMin = Infinity, zMax = -Infinity;
  for (const e of elev) for (const z of e.z) if (isFinite(z)) { if (z < zMin) zMin = z; if (z > zMax) zMax = z; }
  return { overlays, group, urls, warnings, elev, zRange: zMin <= zMax ? [zMin, zMax] : null };
}

/* ---------------- elevación ---------------- */
// punto más cercano de una línea al lugar tocado, con su elevación interpolada en el tramo
function nearestOnLine(cs, zs, lat, lon) {
  const kx = Math.cos(lat * D2R) * 111320, ky = 110574;
  let best = { d: Infinity, z: NaN, i: 0, t: 0 };
  if (cs.length === 1) return { d: 0, z: zs[0], i: 0, t: 0 };
  for (let i = 1; i < cs.length; i++) {
    const ax = (cs[i - 1][1] - lon) * kx, ay = (cs[i - 1][0] - lat) * ky, bx = (cs[i][1] - lon) * kx, by = (cs[i][0] - lat) * ky;
    const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
    let t = L2 ? -(ax * vx + ay * vy) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(ax + t * vx, ay + t * vy);
    if (d < best.d) best = { d, z: zs[i - 1] + t * (zs[i] - zs[i - 1]), i, t };
  }
  return best;
}
// elevación en cualquier lugar a partir de los KMZ visibles (curvas, puntos acotados, líneas 3D)
function elevAt(lat, lon) {
  const MAXD = 1500;
  const kx = Math.cos(lat * D2R) * 111320, ky = 110574, dLat = MAXD / ky, dLon = MAXD / kx;
  const found = [];
  for (const f of files) {
    if (f.rec.visible === false || !f.elev) continue;
    for (const ft of f.elev) {
      const b = ft.b;
      if (lat < b[0] - dLat || lat > b[2] + dLat || lon < b[1] - dLon || lon > b[3] + dLon) continue;
      const la = ft.lat, lo = ft.lon, z = ft.z, n = la.length;
      let bd = Infinity, bz = NaN;
      if (n === 1) { bd = Math.hypot((lo[0] - lon) * kx, (la[0] - lat) * ky); bz = z[0]; }
      for (let i = 1; i < n; i++) {
        const ax = (lo[i - 1] - lon) * kx, ay = (la[i - 1] - lat) * ky, bx = (lo[i] - lon) * kx, by = (la[i] - lat) * ky;
        const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy;
        let t = L2 ? -(ax * vx + ay * vy) / L2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(ax + t * vx, ay + t * vy);
        if (d < bd) { bd = d; bz = z[i - 1] + t * (z[i] - z[i - 1]); }
      }
      if (bd <= MAXD && isFinite(bz)) found.push({ d: bd, z: bz, ft });
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => a.d - b.d);
  const a = found[0];
  if (a.d < 2) return { z: a.z, exact: true, d: a.d, src: a.ft.src };
  const b = found.find(x => x.ft !== a.ft && Math.abs(x.z - a.z) > 0.01);
  if (b) return { z: a.z + (b.z - a.z) * a.d / (a.d + b.d), exact: false, d: a.d, between: [a.z, b.z] };
  return a.d <= 50 ? { z: a.z, exact: false, d: a.d } : null;
}
// resumen y perfil de elevación de una línea o polígono
function elevSummary(info, at) {
  const zs = info.zs.filter(isFinite);
  if (!zs.length) return '';
  if (info.constant) return `<div class="ez">${info.kind === 'line' ? 'Curva de nivel' : 'Elevación'} <strong>${fmtElev(zs[0])}</strong></div>`;
  const cs = info.cs, dist = [0];
  let up = 0, down = 0;
  for (let i = 1; i < cs.length; i++) {
    dist.push(dist[i - 1] + vincenty({ lat: cs[i - 1][0], lng: cs[i - 1][1] }, { lat: cs[i][0], lng: cs[i][1] }).d);
    const dz = info.zs[i] - info.zs[i - 1];
    if (isFinite(dz)) { if (dz > 0) up += dz; else down -= dz; }
  }
  const zMin = Math.min(...zs), zMax = Math.max(...zs), total = dist[dist.length - 1];
  let html = `<div class="ez"><span>Mín <strong>${fmtElev(zMin)}</strong></span><span>Máx <strong>${fmtElev(zMax)}</strong></span>`;
  if (info.kind === 'line') html += `<span>Sube <strong>+${Math.round(up)} m</strong></span><span>Baja <strong>−${Math.round(down)} m</strong></span>` + (info.noLen ? '' : `<span>Largo <strong>${fmtDist(total)}</strong></span>`);
  html += '</div>';
  if (info.kind === 'line' && cs.length > 2 && zMax > zMin) {
    const W = 280, H = 90, pad = 4, sx = x => pad + (x / total) * (W - 2 * pad), sy = z => H - 14 - ((z - zMin) / (zMax - zMin)) * (H - 30);
    const pts = cs.map((_, i) => isFinite(info.zs[i]) ? `${sx(dist[i]).toFixed(1)},${sy(info.zs[i]).toFixed(1)}` : null).filter(Boolean);
    let mark = '';
    if (at && at.i > 0) {
      const xd = dist[at.i - 1] + at.t * (dist[at.i] - dist[at.i - 1]);
      mark = `<line x1="${sx(xd)}" x2="${sx(xd)}" y1="4" y2="${H - 14}" stroke="#d6127e" stroke-dasharray="3 3"/><circle cx="${sx(xd)}" cy="${sy(at.z)}" r="4" fill="#d6127e" stroke="#fff" stroke-width="1.5"/>`;
    }
    html += `<svg class="prof" viewBox="0 0 ${W} ${H}" role="img" aria-label="Perfil de elevación">
      <polygon points="${sx(0)},${H - 14} ${pts.join(' ')} ${sx(total)},${H - 14}" fill="#4fc1c6" fill-opacity=".35"/>
      <polyline points="${pts.join(' ')}" fill="none" stroke="#13242e" stroke-width="1.6"/>${mark}
      <text x="${pad}" y="11">${Math.round(zMax)} m</text><text x="${pad}" y="${H - 16}">${Math.round(zMin)} m</text>
      <text x="${pad}" y="${H - 2}">0</text><text x="${W - pad}" y="${H - 2}" text-anchor="end">${fmtDist(total)}</text></svg>`;
  }
  return html;
}

/* ---------------- archivos cargados ---------------- */
const files = []; // {rec, overlays, group, urls, bounds}
function fileBounds(f) {
  const b = L.latLngBounds([]);
  f.overlays.forEach(o => b.extend(o.getBounds()));
  if (f.group.getLayers().length) b.extend(f.group.getBounds());
  return b;
}
function showFile(f) {
  const on = f.rec.visible !== false;
  f.overlays.forEach(o => { o.setOpacity(f.rec.opacity ?? 1); on ? o.addTo(map) : o.remove(); });
  on ? f.group.addTo(map) : f.group.remove();
}
async function addFile(name, buf, fit = true) {
  busy(true, 'Abriendo ' + name + '…');
  try {
    const rec = { id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, data: buf, visible: true, opacity: 1, added: Date.now() };
    const parsed = await parseKmz(buf, t => busy(true, t));
    const f = Object.assign({ rec }, parsed);
    f.bounds = fileBounds(f);
    files.push(f); showFile(f);
    if (fit && f.bounds.isValid()) map.fitBounds(f.bounds, { padding: [30, 30], maxZoom: 18 });
    const saved = await dbPut('files', rec);
    renderFiles();
    const n = f.overlays.length, m = f.group.getLayers().length;
    updateElevLine();
    toast(`${name}: ${n} ${n === 1 ? 'imagen' : 'imágenes'}, ${m} elemento${m === 1 ? '' : 's'}` + (f.zRange ? `, elevación ${Math.round(f.zRange[0])}–${Math.round(f.zRange[1])} m` : '') + (parsed.warnings.length ? ' · ' + parsed.warnings[0] : '') + (saved === null && db ? ' · no se guardó para la próxima vez' : ''));
  } catch (e) {
    toast('No se pudo abrir ' + name + ': ' + (e && e.message ? e.message : e));
  } finally { busy(false); }
}
async function restoreFiles() {
  const recs = (await dbAll('files')) || [];
  recs.sort((a, b) => (a.added || 0) - (b.added || 0));
  for (const rec of recs) {
    try {
      const parsed = await parseKmz(rec.data);
      const f = Object.assign({ rec }, parsed); f.bounds = fileBounds(f);
      files.push(f); showFile(f);
    } catch (e) { /* archivo dañado: se omite */ }
  }
  renderFiles();
}
function removeFile(id) {
  const i = files.findIndex(f => f.rec.id === id); if (i < 0) return;
  const f = files[i];
  f.overlays.forEach(o => o.remove()); f.group.remove();
  files.splice(i, 1); renderFiles();
  dbDel('files', id);
  toast('Se quitó ' + f.rec.name, 'Deshacer', () => {
    files.splice(i, 0, f); showFile(f); dbPut('files', f.rec); renderFiles();
  });
}

function renderBases() {
  $('bases').innerHTML = Object.entries(BASES).map(([k, b]) =>
    `<label class="item"><input type="radio" name="base" value="${k}" ${k === baseKey ? 'checked' : ''}><span class="t">${esc(b.name)}</span><span></span></label>`).join('');
}
$('bases').addEventListener('change', e => { if (e.target.name === 'base') setBase(e.target.value); });

function renderFiles() {
  const el = $('files');
  if (!files.length) { el.innerHTML = '<div class="empty">Aún no hay archivos. Abre un KMZ con una imagen georreferenciada o un KML con puntos y líneas.</div>'; return; }
  el.innerHTML = files.map(f => `
    <div class="item" data-id="${f.rec.id}">
      <input type="checkbox" data-act="vis" ${f.rec.visible !== false ? 'checked' : ''} aria-label="Mostrar ${esc(f.rec.name)}">
      <div><div class="t">${esc(f.rec.name)}</div>
        <div class="s">${f.overlays.length} imagen(es) · ${f.group.getLayers().length} elemento(s)${f.zRange ? ` · elevación ${Math.round(f.zRange[0])}–${Math.round(f.zRange[1])} m` : ''}</div>
        ${f.overlays.length ? `<input type="range" data-act="op" min="0.1" max="1" step="0.05" value="${f.rec.opacity ?? 1}" aria-label="Transparencia">` : ''}
      </div>
      <div class="acts">
        <button type="button" class="ico" data-act="zoom" aria-label="Ver en el mapa"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
        <button type="button" class="ico" data-act="del" aria-label="Quitar"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>
      </div>
    </div>`).join('');
}
$('files').addEventListener('input', e => {
  const it = e.target.closest('.item'); if (!it) return;
  const f = files.find(x => x.rec.id === it.dataset.id); if (!f) return;
  if (e.target.dataset.act === 'op') { f.rec.opacity = +e.target.value; f.overlays.forEach(o => o.setOpacity(f.rec.opacity)); }
});
$('files').addEventListener('change', e => {
  const it = e.target.closest('.item'); if (!it) return;
  const f = files.find(x => x.rec.id === it.dataset.id); if (!f) return;
  if (e.target.dataset.act === 'vis') { f.rec.visible = e.target.checked; showFile(f); }
  dbPut('files', f.rec);
});
$('files').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const id = b.closest('.item').dataset.id, f = files.find(x => x.rec.id === id); if (!f) return;
  if (b.dataset.act === 'zoom') {
    if (f.rec.visible === false) { f.rec.visible = true; showFile(f); renderFiles(); dbPut('files', f.rec); }
    if (f.bounds.isValid()) map.fitBounds(f.bounds, { padding: [30, 30], maxZoom: 18 });
    if (innerWidth < 900) closeSheet();
  }
  if (b.dataset.act === 'del') removeFile(id);
});

async function openPicked(list) {
  for (const file of Array.from(list || [])) {
    try { await addFile(file.name, await file.arrayBuffer()); }
    catch (e) { toast('No se pudo leer ' + file.name); }
  }
  closeSheet();
}
$('file').addEventListener('change', e => { openPicked(e.target.files); e.target.value = ''; });
$('bOpen').onclick = $('bOpen2').onclick = () => $('file').click();

/* archivos que llegan desde Android ("Abrir con…") */
window.flushIncoming = async () => {
  if (!Bridge || !Bridge.takePending) return;
  let list = [];
  try { list = JSON.parse(Bridge.takePending() || '[]'); } catch (e) {}
  for (const it of list) {
    try {
      const r = await fetch(it.url);
      await addFile(it.name || 'archivo.kmz', await r.arrayBuffer());
    } catch (e) { toast('No se pudo abrir el archivo recibido'); }
  }
};
// arrastrar y soltar (computadora)
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); openPicked(e.dataTransfer.files); });

/* ---------------- puntos ---------------- */
let points = [];
const ptLayer = L.layerGroup().addTo(map);
const ptIcon = name => L.divIcon({ className: 'wp', html: `<i></i><span>${esc(name)}</span>`, iconSize: [18, 18], iconAnchor: [9, 9] });
function drawPoints() {
  ptLayer.clearLayers();
  for (const p of points) {
    L.marker([p.lat, p.lon], { icon: ptIcon(p.name), keyboard: false })
      .on('click', e => {
        L.DomEvent.stopPropagation(e);
        if (measuring) return addVertex(L.latLng(p.lat, p.lon), p.alt); // se engancha al punto guardado
        L.popup({ maxWidth: 300 }).setLatLng([p.lat, p.lon]).setContent(popupPoint(p)).openOn(map);
      }).addTo(ptLayer);
  }
}
function popupPoint(p) {
  return `<div class="pp"><b>${esc(p.name)}</b><div class="d">${esc(new Date(p.t).toLocaleString())}</div>${coordTable(p.lat, p.lon, p.alt, p.altSrc)}
    <div class="btns"><button type="button" class="btn ghost" data-copy="${p.lat},${p.lon}">Copiar</button></div></div>`;
}
function nextName() {
  let n = 1; const used = new Set(points.map(p => p.name));
  while (used.has('P' + String(n).padStart(3, '0'))) n++;
  return 'P' + String(n).padStart(3, '0');
}
async function addPoint(lat, lon, alt, name, altSrc) {
  if (alt == null || !isFinite(alt)) { const ev = elevAt(lat, lon); if (ev) { alt = ev.z; altSrc = elevSrcText(ev); } }
  const ok0 = alt != null && isFinite(alt);
  const p = { id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: name || nextName(), lat, lon, alt: ok0 ? alt : null, altSrc: ok0 ? (altSrc || 'GPS') : '', t: Date.now() };
  points.push(p); drawPoints(); renderPoints();
  const ok = await dbPut('points', p);
  toast(`Punto ${p.name} guardado` + (ok === null && db ? ' (solo en esta sesión)' : ''), 'Ver', () => openSheet('points'));
}
function renderPoints() {
  const el = $('ptList');
  if (!points.length) { el.innerHTML = '<div class="empty">Sin puntos. Toca + para guardar el centro del mapa, o toca el mapa y elige Guardar punto.</div>'; return; }
  el.innerHTML = points.slice().reverse().map(p => `
    <div class="item" data-id="${p.id}">
      <button type="button" class="ico" data-act="go" aria-label="Ver ${esc(p.name)}"><svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg></button>
      <div><input class="name" data-act="name" value="${esc(p.name)}" aria-label="Nombre del punto"><div class="s">${esc(fmtNow(p.lat, p.lon))}${p.alt != null ? ' · ' + Math.round(p.alt) + ' m' : ''}</div></div>
      <div class="acts">
        <button type="button" class="ico" data-act="copy" aria-label="Copiar coordenadas"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button>
        <button type="button" class="ico" data-act="del" aria-label="Borrar"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>
      </div>
    </div>`).join('');
}
$('ptList').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const id = b.closest('.item').dataset.id, i = points.findIndex(p => p.id === id), p = points[i]; if (!p) return;
  if (b.dataset.act === 'go') { map.setView([p.lat, p.lon], Math.max(map.getZoom(), 16)); if (innerWidth < 900) closeSheet(); }
  if (b.dataset.act === 'copy') copyText(fmtNow(p.lat, p.lon));
  if (b.dataset.act === 'del') {
    points.splice(i, 1); drawPoints(); renderPoints(); dbDel('points', id);
    toast('Se borró ' + p.name, 'Deshacer', () => { points.splice(i, 0, p); drawPoints(); renderPoints(); dbPut('points', p); });
  }
});
$('ptList').addEventListener('change', e => {
  if (e.target.dataset.act !== 'name') return;
  const p = points.find(x => x.id === e.target.closest('.item').dataset.id); if (!p) return;
  p.name = e.target.value.trim() || p.name; e.target.value = p.name;
  drawPoints(); dbPut('points', p);
});
$('bAdd').onclick = () => { const c = map.getCenter(); if (measuring) addVertex(c); else addPoint(c.lat, c.lng, null); };

function xmlEsc(s) { return String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c])); }
function stamp() { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}`; }
function kmlOut() {
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Puntos y líneas Mapa KMZ</name>
${lines.map(ln => { const c = safeColor(ln.color).slice(1); return `<Style id="ln_${ln.id}"><LineStyle><color>ff${c.slice(4, 6)}${c.slice(2, 4)}${c.slice(0, 2)}</color><width>3</width></LineStyle></Style>`; }).join('\n')}
<Style id="wp"><IconStyle><color>ff7e12d6</color><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle></Style>
${points.map(p => { const u = utmOf(p.lat, p.lon); return `<Placemark><name>${xmlEsc(p.name)}</name><description>${xmlEsc(`UTM ${u.zone}${u.south ? 'S' : 'N'} E ${Math.round(u.e)} N ${Math.round(u.n)}${p.alt != null ? ' · Alt ' + Math.round(p.alt) + ' m' : ''}`)}</description><styleUrl>#wp</styleUrl><Point><coordinates>${p.lon.toFixed(7)},${p.lat.toFixed(7)}${p.alt != null ? ',' + p.alt.toFixed(1) : ''}</coordinates></Point></Placemark>`; }).join('\n')}
${structs.map(st => `<Placemark><name>${xmlEsc(`${st.name} ${st.dip}/${pad3(st.dd)}`)}</name><description>${xmlEsc(stText(st))}</description><ExtendedData><Data name="Tipo"><value>${xmlEsc(st.type)}</value></Data><Data name="Dip"><value>${st.dip}</value></Data><Data name="DipDirection"><value>${st.dd}</value></Data><Data name="Este"><value>${st.e.toFixed(2)}</value></Data><Data name="Norte"><value>${st.n.toFixed(2)}</value></Data><Data name="Zona"><value>${st.zone}${st.south ? 'S' : 'N'}</value></Data></ExtendedData><Point><coordinates>${st.lon.toFixed(7)},${st.lat.toFixed(7)}${st.z != null ? ',' + (+st.z).toFixed(1) : ''}</coordinates></Point></Placemark>`).join('\n')}
${lines.map(ln => { const sg = lineSegs(ln), total = sg.reduce((t, x) => t + x.d, 0); return `<Placemark><name>${xmlEsc(ln.name)}</name><description>${xmlEsc(`Largo ${fmtLen(total)} · tramos: ${sg.map(x => fmtLen(x.d)).join(' + ')}`)}</description><styleUrl>#ln_${ln.id}</styleUrl><LineString><tessellate>1</tessellate><coordinates>${ln.pts.map(p => `${p[1].toFixed(7)},${p[0].toFixed(7)}${p[2] != null ? ',' + (+p[2]).toFixed(1) : ''}`).join(' ')}</coordinates></LineString></Placemark>`; }).join('\n')}
</Document></kml>`;
}
function csvOut() {
  const rows = [['tipo', 'nombre', 'vertice', 'latitud', 'longitud', 'zona_utm', 'este', 'norte', 'elevacion_m', 'fuente_elevacion', 'dist_tramo_m', 'dist_acum_m', 'rumbo_tramo', 'fecha']];
  for (const p of points) {
    const u = utmOf(p.lat, p.lon);
    rows.push(['punto', p.name, '', p.lat.toFixed(7), p.lon.toFixed(7), u.zone + (u.south ? 'S' : 'N'), u.e.toFixed(1), u.n.toFixed(1), p.alt != null ? p.alt.toFixed(1) : '', p.alt != null ? (p.altSrc || 'GPS') : '', '', '', '', new Date(p.t).toISOString()]);
  }
  for (const ln of lines) {
    const sg = lineSegs(ln); let acc = 0;
    ln.pts.forEach((q, i) => {
      const u = utmOf(q[0], q[1]); if (i) acc += sg[i - 1].d;
      rows.push(['linea', ln.name, String(i + 1), q[0].toFixed(7), q[1].toFixed(7), u.zone + (u.south ? 'S' : 'N'), u.e.toFixed(1), u.n.toFixed(1), q[2] != null ? (+q[2]).toFixed(1) : '', q[2] != null ? 'KMZ' : '', i ? sg[i - 1].d.toFixed(2) : '', acc.toFixed(2), i ? sg[i - 1].az.toFixed(1) : '', new Date(ln.t).toISOString()]);
    });
  }
  return rows.map(r => r.map(v => /[",;\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
}
const hasData = () => points.length || lines.length || structs.length;
$('expKml').onclick = () => hasData() ? saveText(`mapakmz_${stamp()}.kml`, 'application/vnd.google-earth.kml+xml', kmlOut()) : toast('No hay puntos ni líneas');
$('expCsv').onclick = () => hasData() ? saveText(`mapakmz_${stamp()}.csv`, 'text/csv', csvOut()) : toast('No hay puntos ni líneas');
$('cpCsv').onclick = () => hasData() ? copyText(csvOut()) : toast('No hay puntos ni líneas');

/* ---------------- GPS ---------------- */
let gpsState = 0, watchId = null, fix = null, gpsMarker = null, gpsCircle = null;
function setGpsState(s) {
  gpsState = s;
  $('bGps').classList.toggle('on', s === 1);
  $('bGps').classList.toggle('follow', s === 2);
  if (s === 0) {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null; fix = null;
    if (gpsMarker) { gpsMarker.remove(); gpsCircle.remove(); gpsMarker = gpsCircle = null; }
  }
  updateGpsLine();
}
function startGps() {
  if (!('geolocation' in navigator)) { toast('Este dispositivo no tiene GPS disponible'); return; }
  setGpsState(2);
  if (watchId != null) { if (fix) map.setView([fix.lat, fix.lon], Math.max(map.getZoom(), 16)); return; }
  toast('Buscando señal GPS…');
  let first = true;
  watchId = navigator.geolocation.watchPosition(p => {
    const c = p.coords;
    fix = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, alt: c.altitude, t: p.timestamp };
    const ll = [fix.lat, fix.lon];
    if (!gpsMarker) {
      gpsCircle = L.circle(ll, { radius: fix.acc, color: '#1d7cf2', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
      gpsMarker = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#1d7cf2', fillOpacity: 1 })
        .bindPopup(() => popupHTML('Mi ubicación', `Precisión ±${Math.round(fix.acc)} m`, fix.lat, fix.lon, fix.alt, { altSrc: 'GPS' }), { maxWidth: 300 }).addTo(map);
    } else { gpsMarker.setLatLng(ll); gpsCircle.setLatLng(ll).setRadius(fix.acc); }
    if (gpsState === 2) map.setView(ll, first ? Math.max(map.getZoom(), 16) : map.getZoom(), { animate: !first });
    first = false;
    updateGpsLine();
  }, err => {
    const msg = err.code === 1 ? 'Permiso de ubicación denegado. Actívalo en Ajustes del teléfono.' : err.code === 3 ? 'El GPS tarda en responder; sal a cielo abierto.' : 'Ubicación no disponible. Activa el GPS del teléfono.';
    toast(msg);
    if (err.code === 1 || !fix) setGpsState(0);
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 30000 });
}
$('bGps').onclick = () => { if (gpsState === 2) setGpsState(0); else startGps(); };
map.on('dragstart', () => { if (gpsState === 2) setGpsState(1); });
function updateGpsLine() {
  const el = $('gpsline');
  if (!fix || gpsState === 0) { el.hidden = true; return; }
  const c = map.getCenter(), me = L.latLng(fix.lat, fix.lon), d = distance(me, c);
  el.hidden = false;
  el.textContent = `GPS ±${Math.round(fix.acc)} m` + (fix.alt != null ? ` · ${Math.round(fix.alt)} m alt.` : '') +
    (d > 3 ? ` · centro a ${fmtDist(d)}, rumbo ${Math.round(bearing(me, c))}°` : '');
}


/* ---------------- regla: distancia y coordenada final ---------------- */
// Distancia y azimut sobre el elipsoide WGS84 (Vincenty, precisión milimétrica)
function vincenty(p1, p2) {
  const a = A, f = F, b = a * (1 - f);
  const L1 = (p2.lng - p1.lng) * D2R;
  const U1 = Math.atan((1 - f) * Math.tan(p1.lat * D2R)), U2 = Math.atan((1 - f) * Math.tan(p2.lat * D2R));
  const sU1 = Math.sin(U1), cU1 = Math.cos(U1), sU2 = Math.sin(U2), cU2 = Math.cos(U2);
  let lam = L1, it = 0, sS, cS, sig, sA, c2A, c2Sm, lamP;
  do {
    const sL = Math.sin(lam), cL = Math.cos(lam);
    sS = Math.sqrt((cU2 * sL) ** 2 + (cU1 * sU2 - sU1 * cU2 * cL) ** 2);
    if (sS === 0) return { d: 0, az: 0 };
    cS = sU1 * sU2 + cU1 * cU2 * cL;
    sig = Math.atan2(sS, cS);
    sA = cU1 * cU2 * sL / sS;
    c2A = 1 - sA * sA;
    c2Sm = c2A ? cS - 2 * sU1 * sU2 / c2A : 0;
    const C = f / 16 * c2A * (4 + f * (4 - 3 * c2A));
    lamP = lam;
    lam = L1 + (1 - C) * f * sA * (sig + C * sS * (c2Sm + C * cS * (-1 + 2 * c2Sm * c2Sm)));
  } while (Math.abs(lam - lamP) > 1e-12 && ++it < 200);
  if (it >= 200) return { d: distance(p1, p2), az: bearing(p1, p2) };
  const u2 = c2A * (a * a - b * b) / (b * b);
  const Ak = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
  const Bk = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
  const dS = Bk * sS * (c2Sm + Bk / 4 * (cS * (-1 + 2 * c2Sm * c2Sm) - Bk / 6 * c2Sm * (-3 + 4 * sS * sS) * (-3 + 4 * c2Sm * c2Sm)));
  const d = b * Ak * (sig - dS);
  const az = (Math.atan2(cU2 * Math.sin(lam), cU1 * sU2 - sU1 * cU2 * Math.cos(lam)) * R2D + 360) % 360;
  return { d, az };
}
const fmtLen = m => m < 1000 ? `${m.toFixed(m < 100 ? 1 : 0)} m` : `${(m / 1000).toFixed(3)} km`;

let measuring = false, mPts = [], mZ = [], mMode = 'measure', editId = null;
const COLORS = ['#d6127e', '#1d7cf2', '#f08c00', '#14a05a', '#7b3fe4'];
const safeColor = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : COLORS[0];
let dColor = safeColor(LS.get('dcolor', COLORS[0]));
const mLayer = L.layerGroup();
const mLine = L.polyline([], { color: '#d6127e', weight: 4, interactive: false });
const mLive = L.polyline([], { color: '#d6127e', weight: 2, dashArray: '6 6', interactive: false });

// mode 'measure' = regla temporal; mode 'draw' = polilínea que se guarda. line = línea a editar o borrador a recuperar
function startMeasure(mode = 'measure', line = null) {
  if (measuring) stopMeasure(true);
  mMode = mode; editId = line && line.id ? line.id : null;
  measuring = true; map.closePopup(); closeSheet();
  mLayer.addTo(map); mLine.addTo(map); mLive.addTo(map);
  const draw = mode === 'draw';
  $('measure').hidden = false;
  $('measure').classList.toggle('draw', draw);
  $('measure').setAttribute('aria-label', draw ? 'Dibujar polilínea' : 'Regla');
  $('bRuler').classList.toggle('on', !draw); $('bDraw').classList.toggle('on', draw);
  $('mTitle').textContent = draw ? (editId ? 'Editando línea' : 'Nueva línea') : 'Distancia total';
  $('bAdd').setAttribute('aria-label', 'Agregar vértice en la cruz');
  if (draw) {
    if (line) { dColor = safeColor(line.color); mPts = line.pts.map(p => L.latLng(p[0], p[1])); mZ = line.pts.map(p => p[2] ?? null); }
    $('dName').value = line ? line.name : nextLineName();
    renderColors();
    if (editId) drawLines(); // la línea original se oculta mientras se edita
  }
  const col = draw ? dColor : COLORS[0];
  mLine.setStyle({ color: col }); mLive.setStyle({ color: col });
  drawMeasure();
}
// saved = true cuando se guardó o se cambia de modo sin descartar
function stopMeasure(saved) {
  const draft = (!saved && mMode === 'draw' && mPts.length >= 2)
    ? { id: editId, name: $('dName').value.trim(), color: dColor, pts: mPts.map((p, i) => [p.lat, p.lng, mZ[i]]) } : null;
  const wasEditing = editId;
  measuring = false; mPts = []; mZ = []; editId = null; mMode = 'measure';
  mLayer.clearLayers(); mLayer.remove(); mLine.setLatLngs([]).remove(); mLive.setLatLngs([]).remove();
  $('measure').hidden = true; $('measure').classList.remove('draw');
  $('bRuler').classList.remove('on'); $('bDraw').classList.remove('on');
  $('bAdd').setAttribute('aria-label', 'Guardar punto en el centro');
  if (wasEditing) drawLines();
  if (draft) toast(draft.id ? 'Cambios descartados' : 'Dibujo descartado', 'Deshacer', () => startMeasure('draw', draft));
}
function zAt(ll, z) {
  if (z != null && isFinite(z)) return z;
  const ev = elevAt(ll.lat, ll.lng);
  return ev ? ev.z : null;
}
function addVertex(ll, z) { mPts.push(L.latLng(ll.lat, ll.lng)); mZ.push(zAt(ll, z)); drawMeasure(); }
// desnivel y pendiente entre el inicio y el final, si ambos tienen elevación de los KMZ
function slopeInfo(total) {
  const z0 = mZ[0], z1 = mZ[mZ.length - 1];
  if (mPts.length < 2 || z0 == null || z1 == null || !total) return null;
  const dz = z1 - z0;
  return { dz, pct: dz / total * 100, deg: Math.atan2(dz, total) * R2D, z0, z1 };
}
function segs() {
  const out = [];
  for (let i = 1; i < mPts.length; i++) out.push(vincenty(mPts[i - 1], mPts[i]));
  return out;
}
function drawMeasure() {
  mLayer.clearLayers();
  mLine.setLatLngs(mPts);
  const sg = segs();
  mPts.forEach((p, i) => {
    const end = i === mPts.length - 1 && i > 0;
    L.marker(p, { icon: L.divIcon({ className: '', html: `<div class="mv${end ? ' end' : ''}"></div>`, iconSize: end ? [16, 16] : [12, 12] }), interactive: false, keyboard: false }).addTo(mLayer);
    if (i > 0 && mPts.length > 2) {
      const mid = L.latLng((mPts[i - 1].lat + p.lat) / 2, (mPts[i - 1].lng + p.lng) / 2);
      L.tooltip({ permanent: true, direction: 'center', className: 'seglbl', interactive: false }).setLatLng(mid).setContent(fmtLen(sg[i - 1].d)).addTo(mLayer);
    }
  });
  updateMeasure();
}
function updateMeasure() {
  const sg = segs(), total = sg.reduce((t, x) => t + x.d, 0);
  const c = map.getCenter(), last = mPts[mPts.length - 1];
  mLive.setLatLngs(last ? [last, c] : []);
  $('mTotal').textContent = fmtLen(total);
  let info;
  if (!mPts.length) info = 'Toca el mapa o usa + para marcar el inicio.';
  else {
    const live = vincenty(last, c), ls = sg[sg.length - 1];
    info = (ls ? `Último tramo ${fmtLen(ls.d)} · rumbo ${ls.az.toFixed(1)}°` : 'Inicio marcado')
      + (live.d > 0.5 ? `\nHasta la cruz: +${fmtLen(live.d)} (rumbo ${live.az.toFixed(1)}°)` : '');
    const sl = slopeInfo(total);
    if (sl) info += `\nDesnivel ${sl.dz >= 0 ? '+' : '−'}${Math.abs(Math.round(sl.dz))} m · pendiente ${sl.pct.toFixed(1)} % (${sl.deg.toFixed(1)}°)`;
  }
  $('mInfo').textContent = info;
  const showEnd = mPts.length >= 2;
  $('mEnd').hidden = !showEnd;
  if (showEnd) { const ze = mZ[mZ.length - 1]; $('mEndTxt').textContent = fmtNow(last.lat, last.lng) + (ze != null ? `  ·  ≈ ${fmtElev(ze)}` : ''); }
  $('mUndo').disabled = !mPts.length;
  $('mSave').disabled = !showEnd;
  $('dSave').disabled = !showEnd;
}
function measureText() {
  const sg = segs(), total = sg.reduce((t, x) => t + x.d, 0), a = mPts[0], z = mPts[mPts.length - 1];
  const u = p => { const r = utmOf(p.lat, p.lng); return `UTM ${r.zone}${r.south ? 'S' : 'N'} ${Math.round(r.e)} E ${Math.round(r.n)} N (${p.lat.toFixed(6)}, ${p.lng.toFixed(6)})`; };
  const za = mZ[0], zz = mZ[mZ.length - 1], sl = slopeInfo(total);
  return `Distancia horizontal: ${fmtLen(total)}\nInicio: ${u(a)}${za != null ? ' · elev. ' + fmtElev(za) : ''}\nFinal: ${u(z)}${zz != null ? ' · elev. ' + fmtElev(zz) : ''}`
    + (sg.length === 1 ? `\nRumbo: ${sg[0].az.toFixed(1)}°` : `\nTramos: ${sg.map(x => fmtLen(x.d)).join(' + ')}`)
    + (sl ? `\nDesnivel: ${sl.dz >= 0 ? '+' : '-'}${Math.abs(Math.round(sl.dz))} m · pendiente ${sl.pct.toFixed(1)} %` : '');
}
$('bRuler').onclick = () => measuring && mMode === 'measure' ? stopMeasure() : startMeasure('measure');
$('bDraw').onclick = () => measuring && mMode === 'draw' ? stopMeasure() : startMeasure('draw');
$('mClose').onclick = () => stopMeasure();
$('dCancel').onclick = () => stopMeasure();
$('mUndo').onclick = () => { mPts.pop(); mZ.pop(); drawMeasure(); };
$('mClear').onclick = () => { mPts = []; mZ = []; drawMeasure(); };
$('mGps').onclick = () => {
  if (!fix) { toast('Primero activa el GPS y espera la señal'); startGps(); return; }
  const g = L.latLng(fix.lat, fix.lon);
  mPts.unshift(g); mZ.unshift(zAt(g)); drawMeasure();
  toast('Inicio en tu posición GPS (±' + Math.round(fix.acc) + ' m)');
};
$('mSave').onclick = () => {
  const z = mPts[mPts.length - 1]; if (!z) return;
  const ze = mZ[mZ.length - 1];
  addPoint(z.lat, z.lng, ze, 'Fin ' + fmtLen(segs().reduce((t, x) => t + x.d, 0)), ze != null ? 'KMZ' : '');
};
$('mCopy').onclick = () => copyText(measureText());

/* ---------------- polilíneas guardadas ---------------- */
let lines = [];
const lnLayer = L.layerGroup().addTo(map), lnSegLayer = L.layerGroup();
function nextLineName() {
  let n = 1; const used = new Set(lines.map(l => l.name));
  while (used.has('L' + String(n).padStart(3, '0'))) n++;
  return 'L' + String(n).padStart(3, '0');
}
function renderColors() {
  $('dColors').innerHTML = COLORS.map(c => `<button type="button" role="radio" aria-checked="${c === dColor}" aria-label="Color ${c}" data-c="${c}" style="background:${c}"></button>`).join('');
}
$('dColors').addEventListener('click', e => {
  const b = e.target.closest('[data-c]'); if (!b) return;
  dColor = safeColor(b.dataset.c); LS.set('dcolor', dColor); renderColors();
  mLine.setStyle({ color: dColor }); mLive.setStyle({ color: dColor });
});
function lineSegs(ln) {
  const out = [];
  for (let i = 1; i < ln.pts.length; i++) out.push(vincenty({ lat: ln.pts[i - 1][0], lng: ln.pts[i - 1][1] }, { lat: ln.pts[i][0], lng: ln.pts[i][1] }));
  return out;
}
const lineLen = ln => lineSegs(ln).reduce((t, x) => t + x.d, 0);
function drawLines() {
  lnLayer.clearLayers(); lnSegLayer.clearLayers();
  for (const ln of lines) {
    if (ln.id === editId) continue;
    const col = safeColor(ln.color), lls = ln.pts.map(p => [p[0], p[1]]), sg = lineSegs(ln), total = sg.reduce((t, x) => t + x.d, 0);
    L.polyline(lls, { color: '#ffffff', weight: 7, opacity: 0.7, interactive: false }).addTo(lnLayer);
    L.polyline(lls, { color: col, weight: 4, opacity: 1 }).on('click', e => {
      L.DomEvent.stopPropagation(e);
      if (measuring) return addVertex(e.latlng);
      L.popup({ maxWidth: 320 }).setLatLng(e.latlng).setContent(linePopup(ln)).openOn(map);
    }).addTo(lnLayer);
    lls.forEach(p => L.circleMarker(p, { radius: 3.5, color: col, weight: 2, fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(lnLayer));
    L.tooltip({ permanent: true, direction: 'right', offset: [8, 0], className: 'lnname', interactive: false })
      .setLatLng(lls[lls.length - 1]).setContent(`<span class="swatch" style="background:${col}"></span>${esc(ln.name)} · ${fmtLen(total)}`).addTo(lnLayer);
    if (sg.length > 1) sg.forEach((x, i) => {
      L.tooltip({ permanent: true, direction: 'center', className: 'seglbl', interactive: false })
        .setLatLng([(lls[i][0] + lls[i + 1][0]) / 2, (lls[i][1] + lls[i + 1][1]) / 2]).setContent(fmtLen(x.d)).addTo(lnSegLayer);
    });
  }
  toggleSegLabels();
}
// las distancias de cada tramo se muestran desde zoom 14 para no llenar el mapa
function toggleSegLabels() {
  const on = map.getZoom() >= 14;
  if (on && !map.hasLayer(lnSegLayer)) lnSegLayer.addTo(map);
  if (!on && map.hasLayer(lnSegLayer)) lnSegLayer.remove();
}
map.on('zoomend', toggleSegLabels);
function linePopup(ln) {
  const sg = lineSegs(ln), total = sg.reduce((t, x) => t + x.d, 0), a = ln.pts[0], z = ln.pts[ln.pts.length - 1];
  const zs = ln.pts.map(p => p[2] == null ? NaN : p[2]);
  const nz = zs.filter(isFinite).length;
  const dz = isFinite(zs[0]) && isFinite(zs[zs.length - 1]) ? zs[zs.length - 1] - zs[0] : null;
  return `<div class="pp"><b><span class="swatch" style="background:${safeColor(ln.color)}"></span>${esc(ln.name)}</b>
    <div class="ez"><span>Largo <strong>${fmtLen(total)}</strong></span><span>Tramos <strong>${sg.length}</strong></span>${dz != null ? `<span>Desnivel <strong>${dz >= 0 ? '+' : '−'}${Math.abs(Math.round(dz))} m</strong> (${(dz / total * 100).toFixed(1)} %)</span>` : ''}</div>
    <table><tr><td>Inicio</td><td>${esc(fmtNow(a[0], a[1]))}${isFinite(zs[0]) ? ' · ' + fmtElev(zs[0]) : ''}</td></tr>
    <tr><td>Final</td><td>${esc(fmtNow(z[0], z[1]))}${isFinite(zs[zs.length - 1]) ? ' · ' + fmtElev(zs[zs.length - 1]) : ''}</td></tr></table>
    ${sg.length > 1 ? `<div class="segtab"><table>${sg.map((x, i) => `<tr><td>Tramo ${i + 1}</td><td>${fmtLen(x.d)} · rumbo ${x.az.toFixed(1)}°</td></tr>`).join('')}</table></div>` : `<div class="ez"><span>Rumbo <strong>${sg[0].az.toFixed(1)}°</strong></span></div>`}
    ${nz >= 2 ? elevSummary({ cs: ln.pts, zs, kind: 'line', noLen: true }, null) : ''}
    <div class="btns"><button type="button" class="btn" data-ln="edit" data-id="${ln.id}">Editar</button><button type="button" class="btn ghost" data-ln="copy" data-id="${ln.id}">Copiar</button><button type="button" class="btn ghost" data-ln="del" data-id="${ln.id}">Borrar</button></div></div>`;
}
function lineText(ln) {
  const sg = lineSegs(ln), total = sg.reduce((t, x) => t + x.d, 0);
  const u = p => { const r = utmOf(p[0], p[1]); return `UTM ${r.zone}${r.south ? 'S' : 'N'} ${Math.round(r.e)} E ${Math.round(r.n)} N${p[2] != null ? ' · elev. ' + fmtElev(p[2]) : ''}`; };
  return `${ln.name}\nLargo horizontal: ${fmtLen(total)} (${sg.length} tramo${sg.length === 1 ? '' : 's'})\n`
    + ln.pts.map((p, i) => `V${i + 1}: ${u(p)}` + (i ? ` · tramo ${fmtLen(sg[i - 1].d)}, rumbo ${sg[i - 1].az.toFixed(1)}°` : '')).join('\n');
}
function lineAction(act, id) {
  const i = lines.findIndex(l => l.id === id), ln = lines[i]; if (!ln) return;
  map.closePopup();
  if (act === 'edit') startMeasure('draw', ln);
  if (act === 'copy') copyText(lineText(ln));
  if (act === 'go') { map.fitBounds(L.latLngBounds(ln.pts.map(p => [p[0], p[1]])), { padding: [40, 40], maxZoom: 18 }); if (innerWidth < 900) closeSheet(); }
  if (act === 'del') {
    lines.splice(i, 1); drawLines(); renderLines(); dbDel('lines', id);
    toast('Se borró la línea ' + ln.name, 'Deshacer', () => { lines.splice(i, 0, ln); drawLines(); renderLines(); dbPut('lines', ln); });
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-ln]'); if (b) lineAction(b.dataset.ln, b.dataset.id);
});
$('dSave').onclick = async () => {
  if (mPts.length < 2) return toast('Marca al menos dos puntos');
  const old = editId ? lines.find(l => l.id === editId) : null;
  const ln = {
    id: editId || 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name: $('dName').value.trim() || nextLineName(), color: dColor,
    pts: mPts.map((p, i) => [p.lat, p.lng, mZ[i] ?? null]), t: old ? old.t : Date.now()
  };
  if (old) Object.assign(old, ln); else lines.push(ln);
  stopMeasure(true); drawLines(); renderLines();
  const ok = await dbPut('lines', ln);
  toast(`Línea ${ln.name} guardada · ${fmtLen(lineLen(ln))}` + (ok === null && db ? ' (solo en esta sesión)' : ''), 'Ver', () => openSheet('points'));
};
function renderLines() {
  const el = $('lnList');
  if (!lines.length) { el.innerHTML = '<div class="empty">Sin líneas. Usa el botón de polilínea (arriba de la regla), marca los vértices y toca Guardar línea.</div>'; return; }
  el.innerHTML = lines.slice().reverse().map(ln => {
    const sg = lineSegs(ln);
    return `<div class="item" data-id="${ln.id}">
      <button type="button" class="ico" data-ln="go" data-id="${ln.id}" aria-label="Ver ${esc(ln.name)}"><svg viewBox="0 0 24 24" style="color:${safeColor(ln.color)}"><path d="M4 19 9 9l6 5 5-9"/></svg></button>
      <div><input class="name" data-act="lname" value="${esc(ln.name)}" aria-label="Nombre de la línea"><div class="s">${fmtLen(sg.reduce((t, x) => t + x.d, 0))} · ${sg.length} tramo${sg.length === 1 ? '' : 's'}</div></div>
      <div class="acts">
        <button type="button" class="ico" data-ln="edit" data-id="${ln.id}" aria-label="Editar"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg></button>
        <button type="button" class="ico" data-ln="copy" data-id="${ln.id}" aria-label="Copiar"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button>
        <button type="button" class="ico" data-ln="del" data-id="${ln.id}" aria-label="Borrar"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>
      </div></div>`;
  }).join('');
}
$('lnList').addEventListener('change', e => {
  if (e.target.dataset.act !== 'lname') return;
  const ln = lines.find(x => x.id === e.target.closest('.item').dataset.id); if (!ln) return;
  ln.name = e.target.value.trim() || ln.name; e.target.value = ln.name;
  drawLines(); dbPut('lines', ln);
});


/* ---------------- estructuras: dip / dip direction ---------------- */
let structs = [], sSouth = true, projShown = null;
const stLayer = L.layerGroup().addTo(map), projLayer = L.layerGroup().addTo(map);
const ST_COLORS = { 'Estratificación': '#13242e', 'Foliación': '#14a05a', 'Falla': '#e0242a', 'Diaclasa': '#1d7cf2', 'Veta': '#f08c00', 'Contacto': '#7b3fe4', 'Otro': '#5b6b74' };
const norm360 = a => ((a % 360) + 360) % 360;
const strikeOf = dd => norm360(dd - 90); // rumbo con la regla de la mano derecha
const dir8 = az => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(norm360(az) / 45) % 8];
function quadStrike(az) {
  let a = norm360(az); if (a >= 180) a -= 180;
  return a <= 90 ? `N${Math.round(a)}°E` : `N${Math.round(180 - a)}°W`;
}
const pad3 = a => String(Math.round(norm360(a)) % 360).padStart(3, '0');
function stSvg(st, size) {
  const c = ST_COLORS[st.type] || '#13242e', vert = st.dip >= 89;
  const tick = vert ? 'M24 24V13M24 24V35' : 'M24 24V13';
  const fault = st.type === 'Falla' && !vert ? `<path d="M24 11l-3.5 5h7z" fill="${c}"/>` : '';
  return `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true"><g transform="rotate(${st.dd} 24 24)">
    <path d="M6 24H42${tick}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round"/>
    <path d="M6 24H42${tick}" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round"/>${fault}</g></svg>`;
}
function stIcon(st) {
  const tx = 24 + Math.sin(st.dd * D2R) * 21, ty = 24 - Math.cos(st.dd * D2R) * 21;
  return L.divIcon({ className: '', iconSize: [48, 48], iconAnchor: [24, 24],
    html: `<div class="st">${stSvg(st, 48)}<span style="left:${tx.toFixed(1)}px;top:${ty.toFixed(1)}px">${Math.round(st.dip)}</span></div>` });
}
function stText(st) {
  return `${st.name} · ${st.type}\nDip ${st.dip}° / Dip direction ${pad3(st.dd)}°\nRumbo ${pad3(strikeOf(st.dd))}° (${quadStrike(strikeOf(st.dd))}), buza ${st.dip}° al ${dir8(st.dd)}\n`
    + `UTM ${st.zone}${st.south ? 'S' : 'N'} E ${st.e.toFixed(1)} N ${st.n.toFixed(1)}${st.z != null ? ' · Elev ' + fmtElev(st.z) : ''}` + (st.note ? `\nNota: ${st.note}` : '');
}
function stPopup(st) {
  return `<div class="pp"><b>${esc(st.name)} · ${esc(st.type)}</b>
    <table><tr><td>Dip / Dip dir.</td><td><strong>${st.dip}° / ${pad3(st.dd)}°</strong></td></tr>
    <tr><td>Rumbo</td><td>${pad3(strikeOf(st.dd))}° (${quadStrike(strikeOf(st.dd))}) · buza al ${dir8(st.dd)}</td></tr>
    <tr><td>Este</td><td><strong>${st.e.toFixed(1)}</strong></td></tr><tr><td>Norte</td><td><strong>${st.n.toFixed(1)}</strong></td></tr>
    <tr><td>Zona</td><td>${st.zone}${st.south ? 'S' : 'N'} (WGS84)</td></tr>
    ${st.z != null ? `<tr><td>Elevación</td><td>${fmtElev(st.z)}</td></tr>` : ''}
    <tr><td>Lat, Lon</td><td>${st.lat.toFixed(6)}, ${st.lon.toFixed(6)}</td></tr>
    ${st.note ? `<tr><td>Nota</td><td>${esc(st.note)}</td></tr>` : ''}</table>
    <div class="btns"><button type="button" class="btn" data-st="proj" data-id="${st.id}">Proyectar</button><button type="button" class="btn ghost" data-st="copy" data-id="${st.id}">Copiar</button><button type="button" class="btn ghost" data-st="del" data-id="${st.id}">Borrar</button></div></div>`;
}
function drawStructs() {
  stLayer.clearLayers();
  for (const st of structs) {
    L.marker([st.lat, st.lon], { icon: stIcon(st), keyboard: false }).on('click', e => {
      L.DomEvent.stopPropagation(e);
      if (measuring) return addVertex(L.latLng(st.lat, st.lon), st.z);
      L.popup({ maxWidth: 320 }).setLatLng([st.lat, st.lon]).setContent(stPopup(st)).openOn(map);
    }).addTo(stLayer);
  }
}
function renderStructs() {
  const el = $('sList');
  if (!structs.length) { el.innerHTML = '<div class="empty">Sin estructuras. Escribe el dip y el dip direction, ubica el punto y toca Colocar estructura.</div>'; return; }
  el.innerHTML = structs.slice().reverse().map(st => `<div class="item" data-id="${st.id}">
      <button type="button" class="ico" data-st="go" data-id="${st.id}" aria-label="Ver ${esc(st.name)}"><span class="stsym">${stSvg(st, 34)}</span></button>
      <div><div class="t">${esc(st.name)} · ${esc(st.type)} · ${st.dip}/${pad3(st.dd)}</div><div class="s">E ${st.e.toFixed(1)} · N ${st.n.toFixed(1)}${st.z != null ? ' · ' + fmtElev(st.z) : ''}</div></div>
      <div class="acts">
        <button type="button" class="ico" data-st="copy" data-id="${st.id}" aria-label="Copiar"><svg viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg></button>
        <button type="button" class="ico" data-st="del" data-id="${st.id}" aria-label="Borrar"><svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>
      </div></div>`).join('');
}
function nextStructName() {
  let n = 1; const used = new Set(structs.map(x => x.name));
  while (used.has('E' + String(n).padStart(3, '0'))) n++;
  return 'E' + String(n).padStart(3, '0');
}
function setZoneOption(z) {
  const sel = $('sZone');
  if (![...sel.options].some(o => +o.value === z)) sel.add(new Option(String(z), String(z)));
  sel.value = String(z);
}
function fillLocation(lat, lon, z) {
  const u = toUTM(lat, lon, fixedZone());
  sSouth = u.south; setZoneOption(u.zone);
  $('sE').value = u.e.toFixed(1); $('sN').value = u.n.toFixed(1);
  if (z == null) { const ev = elevAt(lat, lon); z = ev ? ev.z : null; }
  $('sZ').value = z != null && isFinite(z) ? (+z).toFixed(1) : '';
  updateStructForm();
}
function readStruct(quiet) {
  const dip = pnum($('sDip').value), dd0 = pnum($('sDd').value);
  const e = pnum($('sE').value), n = pnum($('sN').value), zone = +$('sZone').value, zr = $('sZ').value.trim();
  const fail = m => { if (!quiet) toast(m); return null; };
  if (!isFinite(dip) || dip < 0 || dip > 90) return fail('El dip debe estar entre 0° y 90°');
  if (!isFinite(dd0) || dd0 < 0 || dd0 > 360) return fail('El dip direction debe estar entre 0° y 360°');
  if (!isFinite(e) || !isFinite(n) || e < 100000 || e > 900000 || n < 0 || n > 10000000) return fail('Revisa el Este y el Norte (en metros UTM)');
  const z = zr === '' ? null : pnum(zr);
  if (zr !== '' && !isFinite(z)) return fail('La elevación no es un número');
  const ll = fromUTM(zone, sSouth, e, n);
  return { dip, dd: norm360(dd0), e, n, zone, south: sSouth, z, lat: ll.lat, lon: ll.lon };
}
// posición del plano a una profundidad, sobre la línea de máxima pendiente
function projection(f) {
  if (!f) return null;
  const dTxt = $('pDepth').value.trim(), eTxt = $('pElev').value.trim();
  let d = null;
  if (dTxt !== '') d = pnum(dTxt);
  else if (eTxt !== '' && f.z != null) d = f.z - pnum(eTxt);
  if (d == null || !isFinite(d)) return { msg: eTxt !== '' && f.z == null ? 'Para usar una cota objetivo, escribe la elevación del afloramiento.' : '' };
  if (d < 0) return { msg: 'La cota objetivo está por encima del afloramiento; escribe una cota menor.' };
  if (f.dip === 0) return { msg: 'Con dip 0° el plano es horizontal: no baja, así que no tiene posición a otra profundidad.' };
  const h = f.dip >= 90 ? 0 : d / Math.tan(f.dip * D2R);
  const e2 = f.e + h * Math.sin(f.dd * D2R), n2 = f.n + h * Math.cos(f.dd * D2R);
  const ll = fromUTM(f.zone, f.south, e2, n2);
  return { d, h, slant: d / Math.sin(f.dip * D2R), e2, n2, z2: f.z != null ? f.z - d : null, lat: ll.lat, lon: ll.lon, f };
}
function updateStructForm() {
  const dip = pnum($('sDip').value), dd = pnum($('sDd').value);
  $('sStrike').innerHTML = isFinite(dip) && isFinite(dd) && dip >= 0 && dip <= 90
    ? `Rumbo <b>${pad3(strikeOf(dd))}°</b> (regla de la mano derecha) · <b>${quadStrike(strikeOf(dd))}</b>, buza <b>${dip}°</b> al <b>${dir8(dd)}</b>`
    : 'Escribe el dip y el dip direction.';
  const pr = projection(readStruct(true));
  if (!pr) { $('pRes').textContent = 'Completa dip, dip direction, Este y Norte arriba.'; return pr; }
  if (pr.msg !== undefined) { $('pRes').textContent = pr.msg || 'Escribe una profundidad vertical o una cota objetivo.'; return null; }
  $('pRes').innerHTML = `A <b>${pr.d.toFixed(1)} m</b> de profundidad, el plano está a <b>${pr.h.toFixed(1)} m</b> en horizontal hacia ${pad3(pr.f.dd)}° (${pr.slant.toFixed(1)} m sobre el plano).<br>
    <span class="big">E ${pr.e2.toFixed(1)} · N ${pr.n2.toFixed(1)}</span>${pr.z2 != null ? `<br>Cota ${pr.z2.toFixed(1)} m` : ''}`;
  return pr;
}
['sDip', 'sDd', 'sE', 'sN', 'sZ', 'pDepth', 'pElev'].forEach(id => $(id).addEventListener('input', () => {
  if (id === 'pDepth' && $('pDepth').value) $('pElev').value = '';
  if (id === 'pElev' && $('pElev').value) $('pDepth').value = '';
  updateStructForm();
}));
$('sZone').onchange = updateStructForm;
['sForm', 'pForm'].forEach(id => $(id).addEventListener('submit', e => e.preventDefault()));
$('sUseCross').onclick = () => { const c = map.getCenter(); fillLocation(c.lat, c.lng); toast('Ubicación tomada de la cruz'); };
$('sUseGps').onclick = () => {
  if (!fix) { toast('Activa el GPS y espera la señal'); startGps(); return; }
  fillLocation(fix.lat, fix.lon); toast('Ubicación del GPS (±' + Math.round(fix.acc) + ' m)');
};
$('sSave').onclick = async () => {
  const f = readStruct(false); if (!f) return;
  const st = Object.assign({ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: $('sName').value.trim() || nextStructName(), type: $('sType').value, note: $('sNote').value.trim(), t: Date.now() }, f);
  structs.push(st); drawStructs(); renderStructs();
  const ok = await dbPut('structs', st);
  $('sName').value = ''; $('sName').placeholder = nextStructName(); $('sNote').value = '';
  if (!map.getBounds().contains([st.lat, st.lon])) map.setView([st.lat, st.lon], Math.max(map.getZoom(), 15));
  toast(`${st.name} colocada · ${st.dip}/${pad3(st.dd)} · E ${st.e.toFixed(1)} N ${st.n.toFixed(1)}` + (ok === null && db ? ' (solo en esta sesión)' : ''));
};
function showProjection(pr) {
  projLayer.clearLayers();
  const a = [pr.f.lat, pr.f.lon], b = [pr.lat, pr.lon];
  L.polyline([a, b], { color: '#13242e', weight: 3, dashArray: '8 6', interactive: false }).addTo(projLayer);
  L.circleMarker(b, { radius: 7, color: '#fff', weight: 2, fillColor: '#e0242a', fillOpacity: 1 }).bindPopup(
    `<div class="pp"><b>Plano a ${pr.d.toFixed(1)} m de profundidad</b><table><tr><td>Este</td><td><strong>${pr.e2.toFixed(1)}</strong></td></tr><tr><td>Norte</td><td><strong>${pr.n2.toFixed(1)}</strong></td></tr>${pr.z2 != null ? `<tr><td>Cota</td><td>${pr.z2.toFixed(1)} m</td></tr>` : ''}<tr><td>Desplaz. horiz.</td><td>${pr.h.toFixed(1)} m hacia ${pad3(pr.f.dd)}°</td></tr></table></div>`, { maxWidth: 300 }).addTo(projLayer);
  L.tooltip({ permanent: true, direction: 'right', offset: [8, 0], className: 'lnname', interactive: false }).setLatLng(b).setContent(`−${Math.round(pr.d)} m · E ${pr.e2.toFixed(0)} N ${pr.n2.toFixed(0)}`).addTo(projLayer);
  if (pr.h > 0.5) map.fitBounds(L.latLngBounds([a, b]), { padding: [80, 80], maxZoom: 18 }); else map.setView(b, Math.max(map.getZoom(), 16));
}
$('pShow').onclick = () => { const pr = updateStructForm(); if (!pr) return toast('Completa los datos y la profundidad'); showProjection(pr); if (innerWidth < 900) closeSheet(); };
$('pSavePt').onclick = () => { const pr = updateStructForm(); if (!pr) return toast('Completa los datos y la profundidad'); addPoint(pr.lat, pr.lon, pr.z2, `${$('sName').value.trim() || 'Plano'} −${Math.round(pr.d)} m`, 'proyección del plano'); };
function loadStructInForm(st) {
  $('sType').value = st.type; $('sName').value = st.name; $('sDip').value = st.dip; $('sDd').value = st.dd;
  sSouth = st.south; setZoneOption(st.zone); $('sE').value = st.e.toFixed(1); $('sN').value = st.n.toFixed(1);
  $('sZ').value = st.z != null ? (+st.z).toFixed(1) : ''; $('sNote').value = st.note || '';
  updateStructForm();
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-st]'); if (!b) return;
  const i = structs.findIndex(x => x.id === b.dataset.id), st = structs[i]; if (!st) return;
  const act = b.dataset.st;
  if (act === 'go') { map.setView([st.lat, st.lon], Math.max(map.getZoom(), 16)); if (innerWidth < 900) closeSheet(); }
  if (act === 'copy') copyText(stText(st));
  if (act === 'proj') { map.closePopup(); loadStructInForm(st); openSheet('struct'); setTimeout(() => $('pDepth').focus(), 50); }
  if (act === 'del') {
    map.closePopup();
    structs.splice(i, 1); drawStructs(); renderStructs(); dbDel('structs', st.id);
    toast('Se borró ' + st.name, 'Deshacer', () => { structs.splice(i, 0, st); drawStructs(); renderStructs(); dbPut('structs', st); });
  }
});
function structCsv() {
  const rows = [['nombre', 'tipo', 'este', 'norte', 'zona_utm', 'elevacion_m', 'dip', 'dip_direction', 'rumbo_rhr', 'rumbo_cuadrante', 'latitud', 'longitud', 'nota', 'fecha']];
  for (const st of structs) rows.push([st.name, st.type, st.e.toFixed(2), st.n.toFixed(2), st.zone + (st.south ? 'S' : 'N'), st.z != null ? (+st.z).toFixed(2) : '', String(st.dip), String(st.dd), pad3(strikeOf(st.dd)), quadStrike(strikeOf(st.dd)), st.lat.toFixed(7), st.lon.toFixed(7), st.note || '', new Date(st.t).toISOString()]);
  return rows.map(r => r.map(v => /[",;\n]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
}
$('sCsv').onclick = () => structs.length ? saveText(`estructuras_${stamp()}.csv`, 'text/csv', structCsv()) : toast('No hay estructuras');
$('sCpCsv').onclick = () => structs.length ? copyText(structCsv()) : toast('No hay estructuras');

/* ---------------- Ir a coordenada ---------------- */
let gMode = 'utm', gMarker = null;
document.querySelector('.seg').addEventListener('click', e => {
  const b = e.target.closest('button[data-g]'); if (!b) return;
  gMode = b.dataset.g;
  document.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
  $('fUtm').hidden = gMode !== 'utm'; $('fDd').hidden = gMode !== 'dd';
});
const pnum = v => parseFloat(String(v).trim().replace(/\s/g, '').replace(',', '.'));
function readGoto() {
  if (gMode === 'utm') {
    const z = +$('gZone').value, e = pnum($('gE').value), n = pnum($('gN').value);
    if (!isFinite(e) || !isFinite(n)) return toast('Escribe Este y Norte en metros'), null;
    if (e < 100000 || e > 900000 || n < 0 || n > 10000000) return toast('Valores UTM fuera de rango (Este 100 000–900 000, Norte 0–10 000 000)'), null;
    return fromUTM(z, $('gHem').value === 'S', e, n);
  }
  const la = pnum($('gLat').value), lo = pnum($('gLon').value);
  if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return toast('Latitud o longitud no válida'), null;
  return { lat: la, lon: lo };
}
function goTo(save) {
  const p = readGoto(); if (!p) return;
  map.setView([p.lat, p.lon], Math.max(map.getZoom(), 16));
  if (gMarker) gMarker.remove();
  gMarker = L.circleMarker([p.lat, p.lon], { radius: 10, color: '#d6127e', weight: 3, fillOpacity: 0 }).addTo(map);
  if (save) addPoint(p.lat, p.lon, null);
  LS.set('goto', { z: $('gZone').value, h: $('gHem').value });
  if (innerWidth < 900) closeSheet();
}
$('gGo').onclick = () => goTo(false);
$('gSave').onclick = () => goTo(true);
['fUtm', 'fDd'].forEach(id => $(id).addEventListener('submit', e => { e.preventDefault(); goTo(false); }));

/* ---------------- hoja inferior ---------------- */
let openPanel = null;
function openSheet(name) {
  if (openPanel === name) return closeSheet();
  if (name === 'struct') {
    if (!$('sE').value) { const c = map.getCenter(); fillLocation(c.lat, c.lng); }
    if (!$('sName').value) $('sName').placeholder = nextStructName();
  }
  openPanel = name;
  $('sheet').hidden = false;
  document.querySelectorAll('.panel').forEach(p => {
    const on = p.dataset.name === name; p.hidden = !on;
    if (on) $('sheetTitle').textContent = p.dataset.title;
  });
  document.querySelectorAll('#bar [data-panel]').forEach(b => b.classList.toggle('on', b.dataset.panel === name));
}
function closeSheet() {
  openPanel = null; $('sheet').hidden = true;
  document.querySelectorAll('#bar [data-panel]').forEach(b => b.classList.remove('on'));
}
document.querySelectorAll('#bar [data-panel]').forEach(b => b.onclick = () => openSheet(b.dataset.panel));
$('sheetClose').onclick = closeSheet;
window.onAndroidBack = () => {
  if (openPanel) { closeSheet(); return true; }
  if (measuring) { stopMeasure(); return true; }
  if (map._popup && map.hasLayer(map._popup)) { map.closePopup(); return true; }
  return false;
};
addEventListener('keydown', e => { if (e.key === 'Escape') window.onAndroidBack(); });

/* ajustes */
$('selFmt').value = curFmt;
$('selFmt').onchange = e => { curFmt = e.target.value; LS.set('fmt', curFmt); updateReadout(); renderPoints(); if (measuring) updateMeasure(); };
$('selZone').value = String(LS.get('zone', 'auto'));
$('selZone').onchange = e => { LS.set('zone', e.target.value); updateReadout(); renderPoints(); if (measuring) updateMeasure(); };
const gz = LS.get('goto', null);
if (gz) { $('gZone').value = gz.z; $('gHem').value = gz.h; }

/* ---------------- inicio ---------------- */
setBase(baseKey);
renderFiles(); renderPoints(); renderLines(); renderStructs(); updateReadout();
(async () => {
  await openDB();
  points = ((await dbAll('points')) || []).sort((a, b) => a.t - b.t);
  lines = ((await dbAll('lines')) || []).filter(l => Array.isArray(l.pts) && l.pts.length >= 2).sort((a, b) => a.t - b.t);
  drawLines(); renderLines();
  structs = ((await dbAll('structs')) || []).sort((a, b) => a.t - b.t);
  drawStructs(); renderStructs();
  drawPoints(); renderPoints();
  await restoreFiles();
  window.flushIncoming();
})();

// para pruebas
window.__mk = { structs: () => structs, lines: () => lines, lineLen, elevAt, mZ: () => mZ, vincenty, mPts: () => mPts, toUTM, fromUTM, homography, parseKmz, addFile, map, files, points: () => points };
})();
