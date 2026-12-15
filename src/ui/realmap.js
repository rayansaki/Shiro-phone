// The real map: OpenStreetMap through Leaflet (bundled in lib/leaflet), OpenStreetMap's own tiles
// (darkened with a CSS filter), and its free address search (Nominatim), one search at a time, saved in the chat.
import { esc } from './window.js';
import { ctx, chatMeta, setChatMeta } from '../state.js';
import { geoQueries, placeKey } from '../logic.js';

const LIB = new URL('../../lib/leaflet/', import.meta.url);
const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
// SillyTavern sends no Referer by default (helmet); OpenStreetMap's tile and search policies require one.
// This sends only the site's address (e.g. https://silly.rayah.work/), never the page.
const REFERRER_POLICY = 'strict-origin-when-cross-origin';
const SEARCH = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=';
const GAP_MS = 1100; // Nominatim allows one search per second

const LOAD_TIMEOUT_MS = 15000;
let loading = null;
let mapError = '';
/** The last problem with the map library, kept across redraws until the Map app is opened again. */
export const mapErrorText = () => mapError;

function ensureCss() {
    if (document.getElementById('sph_leaflet_css')) return;
    const css = document.createElement('link');
    css.id = 'sph_leaflet_css';
    css.rel = 'stylesheet';
    css.href = new URL('leaflet.css', LIB).href;
    document.head.appendChild(css);
}

/** Leaflet as a module (lib/leaflet/leaflet-src.esm.js). A failure is remembered, not retried on every redraw. */
function loadLeaflet() {
    if (loading) return loading;
    ensureCss();
    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('The map library took more than 15 seconds to load.')), LOAD_TIMEOUT_MS));
    loading = Promise.race([import(new URL('leaflet-src.esm.js', LIB).href), timeout]);
    return loading;
}

// ---------- address search ----------

const qKey = (q) => placeKey(q);

/** Where a building is: { lat, lon, approx } when found, null when nothing was found, undefined when not searched yet. */
export function locate(b) {
    const geo = chatMeta().geo || {};
    const qs = geoQueries(b);
    if (!qs.length) return null;
    for (let i = 0; i < qs.length; i++) {
        const hit = geo[qKey(qs[i])];
        if (hit === undefined) return undefined;
        if (hit && hit.lat !== undefined) return { lat: hit.lat, lon: hit.lon, approx: i > 0 || qs[i] !== b.address };
    }
    return null;
}

let queue = [];
let busy = false;
let lastCall = 0;
let searchError = '';
export const searchState = () => ({ pending: queue.length + (busy ? 1 : 0), error: searchError });

async function search(q) {
    const url = SEARCH + encodeURIComponent(q);
    const tryFetch = async (u) => {
        const res = await fetch(u, { headers: { Accept: 'application/json', 'Accept-Language': 'en' }, referrerPolicy: REFERRER_POLICY });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    };
    let list;
    try { list = await tryFetch(url); } catch {
        list = await tryFetch(`/proxy/${url}`); // SillyTavern's CORS proxy, when the direct search is blocked
    }
    const hit = Array.isArray(list) ? list[0] : null;
    return hit ? { lat: Number(hit.lat), lon: Number(hit.lon) } : null;
}

/** Searches for buildings not looked up yet, one at a time; `onChange` runs after each. */
export function queueSearches(buildings, onChange) {
    if (searchError) return; // tried and failed: wait until the map is opened again
    const geo = chatMeta().geo || {};
    for (const b of buildings) {
        for (const q of geoQueries(b)) {
            const k = qKey(q);
            if (geo[k] !== undefined) { if (geo[k]) break; continue; }
            if (!queue.some(x => x.k === k)) queue.push({ q, k, chatId: ctx().getCurrentChatId?.() });
            break; // the area is searched only if the address finds nothing
        }
    }
    if (!busy && queue.length) run(onChange);
}

async function run(onChange) {
    busy = true;
    while (queue.length) {
        const job = queue.shift();
        if (job.chatId !== ctx().getCurrentChatId?.()) continue;
        const wait = lastCall + GAP_MS - Date.now();
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
        lastCall = Date.now();
        try {
            const hit = await search(job.q);
            searchError = '';
            if (job.chatId !== ctx().getCurrentChatId?.()) continue;
            setChatMeta({ geo: { ...(chatMeta().geo || {}), [job.k]: hit } });
        } catch (err) {
            searchError = `Couldn't reach the map search (${err.message}). It will try again next time the map opens.`;
            queue = [];
        }
        onChange?.();
    }
    busy = false;
    onChange?.();
}

/** Forgets the map view and queued searches (another chat opened). */
export function resetRealMap() {
    queue = [];
    lastFit = '';
    searchError = '';
    if (mapError) { mapError = ''; loading = null; }
}

/** Lets a failed search be tried again (the Map app was opened). */
export function retrySearches() {
    searchError = '';
    if (mapError) { mapError = ''; loading = null; }
}

// ---------- the map itself ----------

let L = null;
let mapEl = null;
let map = null;
let layer = null;
let lastFit = '';

function pinHtml(letter, who) {
    return `<div class="sph-avatar sph-av-${who} sph-leaf-avatar">${esc(letter)}</div>`;
}

/**
 * Puts the map into `holder` (the same map element is moved back in on every redraw, so tiles aren't
 * reloaded) and draws the buildings and both people. A failure is kept in mapErrorText() and
 * `onChange` is called so the Map screen can show it.
 * buildings: [{ key, name, address, area }]; people: { user, char } each { key, letter } or null.
 */
export async function mountRealMap(holder, data, onChange) {
    if (mapError) return;
    try {
        await draw(holder, data);
    } catch (err) {
        mapError = `The map couldn't start: ${err?.message || err}`;
        console.warn('[Phone] Real map failed', err);
        onChange?.();
    }
}

async function draw(holder, { buildings, people, here }) {
    L = await loadLeaflet();
    if (!holder.isConnected) return;
    if (!mapEl) {
        mapEl = document.createElement('div');
        mapEl.className = 'sph-realmap-inner';
        holder.replaceChildren(mapEl); // in the page first, so Leaflet measures a real size
        map = L.map(mapEl, { zoomControl: true, attributionControl: true, worldCopyJump: true }).setView([54.5, -3], 5);
        L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION, referrerPolicy: REFERRER_POLICY, className: 'sph-dark-tiles' }).addTo(map);
        layer = L.layerGroup().addTo(map);
        new ResizeObserver(() => map.invalidateSize()).observe(mapEl);
    } else {
        holder.replaceChildren(mapEl);
    }
    map.invalidateSize();
    layer.clearLayers();

    const located = new Map();
    for (const b of buildings) {
        const loc = locate(b);
        if (!loc) continue;
        located.set(b.key, loc);
        const isHere = here.has(b.key);
        if (loc.approx) {
            L.circle([loc.lat, loc.lon], { radius: 250, color: '#A3A9B5', weight: 1, dashArray: '4 4', fillOpacity: 0.05 }).addTo(layer);
        }
        L.circleMarker([loc.lat, loc.lon], { radius: isHere ? 6 : 4, color: '#0F1115', weight: 2, fillColor: isHere ? '#F2F3F5' : '#A3A9B5', fillOpacity: 1 })
            .bindTooltip(`${esc(b.name)}${loc.approx ? ' (area)' : ''}`, { permanent: isHere, direction: 'bottom', offset: [0, 6], className: 'sph-leaf-tip' })
            .addTo(layer);
    }
    const same = people.user && people.char && people.user.key === people.char.key;
    for (const who of ['user', 'char']) {
        const p = people[who];
        const loc = p && located.get(p.key);
        if (!loc) continue;
        const dx = same ? (who === 'user' ? 17 : -17) : 0;
        L.marker([loc.lat, loc.lon], {
            interactive: false,
            zIndexOffset: 1000,
            icon: L.divIcon({ className: 'sph-leaf-pin', html: pinHtml(p.letter, who), iconSize: [30, 30], iconAnchor: [15 + dx, 44] }),
        }).addTo(layer);
    }

    const fitKey = [...located.keys()].sort().join('|');
    if (fitKey && fitKey !== lastFit) {
        lastFit = fitKey;
        const pts = [...located.values()].map(l => [l.lat, l.lon]);
        if (pts.length === 1) map.setView(pts[0], 15);
        else map.fitBounds(pts, { padding: [36, 36], maxZoom: 16 });
    }
}
