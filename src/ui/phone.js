// The phone window: a home screen and seven apps, drawn from the chat each time something changes.
import { FloatingWindow, esc } from './window.js';
import {
    collectTexts, collectPlaces, collectTimeline, groupBy, unreadIndexes, isStoryMessage, placeKey, autoPosition, calendarKey,
    buildingsFrom, resolvePlace, clockOf, shortDate, longDate, dateParts,
} from '../logic.js';
import { ctx, names, settings, isSoloChat, currentCharacter, chatMeta, setChatMeta, patchRead, EXTRA } from '../state.js';
import { sync, stopSync, getStatus, isRunning, calendarSource, storyNow, needsSync } from '../sync.js';
import { loadNotes, loadGallery, collectShots } from '../sources.js';
import { ICONS, BATTERY } from './icons.js';
import { wallpaper, setWallpaperFromUrl, setWallpaperFromFile, removeWallpaper, setDim } from '../wallpaper.js';
import { mountRealMap, queueSearches, locate, searchState, resetRealMap, retrySearches, mapErrorText } from './realmap.js';

const APPS = [
    { id: 'messages', name: 'Messages' },
    { id: 'gallery', name: 'Gallery' },
    { id: 'map', name: 'Map' },
    { id: 'calendar', name: 'Calendar' },
    { id: 'timeline', name: 'Timeline' },
    { id: 'notes', name: 'Notes' },
    { id: 'shots', name: 'Screenshots' },
    { id: 'settings', name: 'Settings' },
];
const DOCK = ['messages', 'gallery', 'map', 'calendar'];
const GRID = ['timeline', 'notes', 'shots', 'settings'];
const BATTERY_PERCENT = 80; // a prop

let win = null;
let screen = 'home';
let viewer = null;           // { kind: 'photo'|'shot', ... } shown over the current app
let selectedText = null;     // id of the text whose options are open
let showHidden = false;
let adding = false;
let cache = { chatId: null, notes: null, gallery: null };
let renderTimer = null;
let lastDrawn = null;        // the screen drawn last, to keep its scroll position on redraws

export const phone = () => win;

export function createPhone() {
    win = new FloatingWindow({
        id: 'phone', title: 'Phone', width: 380, height: 720, minWidth: 300, minHeight: 460, align: 'right',
        onOpen: () => { render(); maybeSyncOnOpen(); },
    });
    win.el.classList.add('sph-phone-window');
    win.extra.innerHTML = '<button type="button" class="sph-win-btn sph-refresh fa-solid fa-rotate" title="Refresh" aria-label="Refresh"></button>';
    win.extra.querySelector('.sph-refresh').addEventListener('click', () => refresh());
    win.body.addEventListener('click', onClick);
    win.body.addEventListener('submit', onSubmit);
    win.body.addEventListener('pointerdown', onMapPointerDown);
    win.body.addEventListener('input', (e) => {
        if (e.target.dataset?.input !== 'dim') return;
        const v = Number(e.target.value);
        win.body.querySelectorAll('.sph-wall-preview .sph-wall-dim').forEach(d => { d.style.opacity = v / 100; });
        const label = win.body.querySelector('.sph-dim-value');
        if (label) label.textContent = `${v}%`;
    });
    win.body.addEventListener('change', (e) => {
        if (e.target.dataset?.input === 'dim') { setDim(e.target.value); return; }
        if (e.target.classList?.contains('sph-wall-file')) {
            const file = e.target.files?.[0];
            if (file) wallJob('Setting the wallpaper…', () => setWallpaperFromFile(file));
        }
    });
    return win;
}

export function openPhone(app) {
    if (app && (app === 'home' || APPS.some(a => a.id === app))) { screen = app; viewer = null; }
    win.open();
}

/** Redraws soon (several chat events often arrive together). */
export function scheduleRender() {
    if (!win?.isOpen) return;
    clearTimeout(renderTimer);
    renderTimer = setTimeout(render, 120);
}

/** Drops a loaded app's data so it's loaded again next time (e.g. after a lorebook change). */
export function forget(key) {
    if (cache[key]) { cache[key] = null; scheduleRender(); }
}

export function onChatChanged() {
    cache = { chatId: null, notes: null, gallery: null };
    viewer = null; selectedText = null; adding = false; lastDrawn = null; realMapData = null;
    resetRealMap();
    if (win?.isOpen) { render(); maybeSyncOnOpen(); }
}

function maybeSyncOnOpen() {
    if (!isSoloChat() || isRunning()) return;
    if (settings().syncOnOpen && settings().profileId && needsSync()) sync();
}

export async function refresh() {
    cache.notes = null;
    cache.gallery = null;
    render();
    if (isRunning()) return;
    if (!settings().profileId) { render(); return; }
    await sync();
}

// ---------- drawing ----------

function ensureCache() {
    const id = ctx().getCurrentChatId?.() || null;
    if (cache.chatId !== id) cache = { chatId: id, notes: null, gallery: null };
}

function load(key, fn) {
    if (cache[key]) return cache[key];
    cache[key] = { loading: true };
    fn().then(data => { cache[key] = { data }; }).catch(err => { cache[key] = { error: err?.message || String(err) }; }).finally(scheduleRenderAlways);
    return cache[key];
}
function scheduleRenderAlways() { if (win?.isOpen) render(); }

export function render() {
    if (!win) return;
    const ch = currentCharacter();
    win.setTitle('Phone', ch ? ch.name : '');
    const btn = win.extra.querySelector('.sph-refresh');
    btn.classList.toggle('sph-spin', isRunning());
    if (!win.isOpen) return;
    if (!isSoloChat()) {
        win.body.innerHTML = '<div class="sph-screen"><div class="sph-empty">Open a one-to-one chat to use the phone.</div></div>';
        return;
    }
    ensureCache();
    const scroll = lastDrawn === screen ? win.body.querySelector('.sph-scroll')?.scrollTop : undefined;
    lastDrawn = screen;
    const html = {
        home: homeScreen, settings: settingsScreen, pickwall: pickWallScreen, messages: messagesScreen, gallery: galleryScreen, map: mapScreen,
        timeline: timelineScreen, calendar: calendarScreen, notes: notesScreen, shots: shotsScreen,
    }[screen]?.() ?? homeScreen();
    const wall = screen === 'home' ? wallpaper() : null;
    const wallHtml = wall ? `<div class="sph-wall" style="background-image:url('${esc(encodeURI(wall.url))}')"></div><div class="sph-wall-dim" style="opacity:${wall.dim / 100}"></div>` : '';
    win.body.innerHTML = `<div class="sph-screen sph-app-${screen}${wall ? ' sph-has-wall' : ''}">${wallHtml}${statusBar()}${html}${viewer ? viewerHtml() : ''}</div>`;
    afterRender(scroll);
}

function afterRender(prevScroll) {
    const sc = win.body.querySelector('.sph-scroll');
    if (sc) {
        if (screen === 'messages' && prevScroll === undefined) sc.scrollTop = sc.scrollHeight;
        else if (prevScroll !== undefined) sc.scrollTop = prevScroll;
    }
    const holder = win.body.querySelector('[data-realmap]');
    if (holder && realMapData) {
        const data = realMapData;
        mountRealMap(holder, data, scheduleRender);
        queueSearches(data.buildings, scheduleRender);
    }
    // Screenshots: size each frame to its content (no scripts run inside).
    win.body.querySelectorAll('iframe.sph-shot-frame').forEach(f => {
        const fit = () => { try { f.style.height = `${Math.min(1400, f.contentDocument.documentElement.scrollHeight + 4)}px`; } catch { /* leave default */ } };
        f.addEventListener('load', fit, { once: true });
        if (f.contentDocument?.readyState === 'complete' && f.contentDocument.body?.childNodes.length) fit();
    });
}

function bar(title, right = '') {
    return `<div class="sph-bar"><button type="button" class="sph-back" data-act="home">‹ Home</button><div class="sph-bar-title">${esc(title)}</div><div class="sph-bar-right">${right}</div></div>`;
}

function statusLine({ home = false } = {}) {
    const st = getStatus();
    const unread = unreadIndexes(ctx().chat).length;
    if (st.state === 'reading') return `<div class="sph-status">Reading messages… ${st.done} of ${st.total} <button type="button" class="sph-link" data-act="stop">Stop</button></div>`;
    if (st.state === 'calendar') return '<div class="sph-status">Updating the calendar…</div>';
    if (st.state === 'places') return '<div class="sph-status">Sorting places into buildings…</div>';
    if (st.state === 'asking') return '<div class="sph-status">Waiting for your answer…</div>';
    if (st.state === 'error') return `<div class="sph-status sph-error">Refresh failed: ${esc(st.error)}</div>`;
    if (!settings().profileId) return '<div class="sph-status">Choose a model in Extensions → Shiro Phone to find texts and places. The other apps work without one.</div>';
    const note = st.note ? `${esc(st.note)} ` : '';
    if (unread) return `<div class="sph-status">${note}${unread} message${unread === 1 ? '' : 's'} not read yet. <button type="button" class="sph-link" data-act="refresh">Refresh</button></div>`;
    const last = chatMeta().lastSync;
    if (home && !note) return ''; // nothing worth saying over the wallpaper
    return `<div class="sph-status">${note}Up to date${last ? ` · ${esc(new Date(last).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }))}` : ''}</div>`;
}

function avatar(who, size = 36) {
    const { char, user } = names();
    const n = who === 'user' ? user : char;
    return `<div class="sph-avatar sph-av-${who}" style="width:${size}px;height:${size}px">${esc((n || '?').trim().charAt(0).toUpperCase())}</div>`;
}

function statusBar() {
    const now = storyNow();
    const clock = now ? clockOf(now.time) : '';
    const day = now ? shortDate(now.date) : '';
    return `<div class="sph-statusbar"><span class="sph-sb-time">${esc(clock || (now?.time || '').slice(0, 12))}</span>
        <span class="sph-sb-right">${day ? `<span class="sph-sb-day">${esc(day)}</span>` : ''}<span>${BATTERY_PERCENT}%</span>${BATTERY}</span></div>`;
}

function appButton(id, { label = true, size = 58 } = {}) {
    const a = APPS.find(x => x.id === id);
    const now = storyNow();
    const icon = id === 'calendar' ? ICONS.calendar(size, now ? dateParts(now.date) : {}) : ICONS[id](size);
    return `<button type="button" class="sph-app" data-act="open" data-app="${id}" aria-label="${a.name}">${icon}${label ? `<span class="sph-app-name">${a.name}</span>` : ''}</button>`;
}

function homeScreen() {
    const { char, user } = names();
    const now = storyNow();
    const texts = collectTexts(ctx().chat).filter(t => !t.hidden);
    const last = texts[texts.length - 1];
    const { people } = collectPlaces(ctx().chat);
    const here = people.user ? resolvePlace(people.user.place, chatMeta().places || {}) : null;
    const lastCard = last ? `
        <button type="button" class="sph-notif" data-act="open" data-app="messages">
            ${ICONS.messages(38)}
            <span class="sph-notif-body">
                <span class="sph-notif-top"><b>${esc(last.from === 'user' ? user : char)}</b><span>${esc(clockOf(last.time) || last.time)}</span></span>
                <span class="sph-notif-text">${esc(last.text || (last.photo ? `Photo: ${last.photo}` : ''))}</span>
            </span>
        </button>` : '';
    return `<div class="sph-home">
        <div class="sph-clock">
            <div class="sph-clock-day">${esc(now ? longDate(now.date) : char)}</div>
            <div class="sph-clock-time">${esc(now ? (clockOf(now.time) || now.time) : '')}</div>
            ${here ? `<div class="sph-clock-place">${esc([here.building, here.room].filter(Boolean).join(' · '))}</div>` : ''}
        </div>
        ${lastCard}
        <div class="sph-home-status">${statusLine({ home: true })}</div>
        <div class="sph-home-grid">${GRID.map(id => appButton(id)).join('')}</div>
        <div class="sph-dock">${DOCK.map(id => appButton(id, { label: false })).join('')}</div>
    </div>`;
}

// ---------- Settings (wallpaper) ----------

let wallBusy = '';
let wallError = '';

function settingsScreen() {
    const w = wallpaper();
    const preview = w
        ? `<div class="sph-wall-preview" style="background-image:url('${esc(encodeURI(w.url))}')"><div class="sph-wall-dim" style="opacity:${w.dim / 100}"></div></div>`
        : '<div class="sph-wall-preview sph-wall-none">No wallpaper</div>';
    return `${bar('Settings')}<div class="sph-scroll">
        <div class="sph-section-title">Wallpaper · this chat</div>
        <div class="sph-wall-row">
            ${preview}
            <div class="sph-wall-buttons">
                <button type="button" class="sph-btn" data-act="pick-wall"${wallBusy ? ' disabled' : ''}>Choose from Gallery</button>
                <button type="button" class="sph-btn" data-act="upload-wall"${wallBusy ? ' disabled' : ''}>Upload from computer</button>
                ${w ? `<button type="button" class="sph-btn sph-btn-quiet" data-act="remove-wall"${wallBusy ? ' disabled' : ''}>Remove</button>` : ''}
                <input type="file" accept="image/*" class="sph-wall-file" hidden>
            </div>
        </div>
        ${wallBusy ? `<div class="sph-hint">${esc(wallBusy)}</div>` : ''}
        ${wallError ? `<div class="sph-hint sph-error">${esc(wallError)}</div>` : ''}
        ${w ? `<label class="sph-range">Darken for readable text: <span class="sph-dim-value">${w.dim}%</span>
            <input type="range" min="0" max="80" step="5" value="${w.dim}" data-input="dim"></label>` : ''}
        <div class="sph-hint">Pictures are shrunk to phone size and saved in SillyTavern's images (a “Shiro Phone” folder), not in the chat file and not in the character's gallery.</div>
    </div>`;
}

function pickWallScreen() {
    const st = load('gallery', loadGallery);
    let body;
    if (st.loading) body = '<div class="sph-empty">Loading pictures…</div>';
    else if (st.error) body = `<div class="sph-empty sph-error">${esc(st.error)}</div>`;
    else {
        const items = st.data.items.filter(it => it.kind === 'image');
        body = items.length
            ? `<div class="sph-hint">Tap a picture to use it.</div><div class="sph-gallery">${items.map(it => `
                <button type="button" class="sph-tile" data-act="use-wall" data-url="${esc(it.url)}" aria-label="Use ${esc(it.file)}"><img src="${esc(it.url)}" loading="lazy" alt=""></button>`).join('')}</div>`
            : '<div class="sph-empty">No pictures in the Gallery yet.</div>';
    }
    return `<div class="sph-bar"><button type="button" class="sph-back" data-act="open" data-app="settings">‹ Settings</button><div class="sph-bar-title">Choose a wallpaper</div><div class="sph-bar-right"></div></div><div class="sph-scroll">${body}</div>`;
}

async function wallJob(label, fn) {
    wallBusy = label; wallError = '';
    screen = 'settings';
    render();
    try { await fn(); } catch (err) { wallError = err?.message || String(err); }
    wallBusy = '';
    render();
}

// ---------- Messages ----------

function messagesScreen() {
    const chat = ctx().chat;
    const all = collectTexts(chat);
    const hiddenCount = all.filter(t => t.hidden).length;
    const list = showHidden ? all : all.filter(t => !t.hidden);
    const right = `<button type="button" class="sph-icon-btn fa-solid fa-plus" data-act="add" title="Add a text" aria-label="Add a text"></button>`;
    let body = '';
    if (!list.length) {
        body = `<div class="sph-empty">${settings().profileId ? 'No texts found yet.' : 'Choose a model in Extensions → Shiro Phone, then Refresh, to find the texts in this chat.'}</div>`;
    } else {
        let lastDate = null;
        list.forEach((t, k) => {
            if (t.date !== lastDate) { body += `<div class="sph-day">${esc(t.date || 'No date')}</div>`; lastDate = t.date; }
            const sel = selectedText === `${t.index}:${t.manual ? 'a' : 't'}:${t.k}`;
            const content = `${t.photo ? `<span class="sph-photo-tile"><i class="fa-solid fa-image" aria-hidden="true"></i> ${esc(t.photo)}</span>` : ''}${t.text ? `<span class="sph-b-text">${esc(t.text)}</span>` : ''}`;
            body += `<button type="button" class="sph-bubble sph-from-${t.from}${t.hidden ? ' sph-hidden-text' : ''}${sel ? ' sph-selected' : ''}" data-act="text" data-key="${t.index}:${t.manual ? 'a' : 't'}:${t.k}">${content}</button>`;
            const next = list[k + 1];
            if (sel) {
                body += `<div class="sph-text-menu sph-from-${t.from}">
                    <button type="button" class="sph-chip" data-act="jump" data-index="${t.index}">Go to message ${t.index}</button>
                    ${t.manual
                        ? `<button type="button" class="sph-chip" data-act="delete-added" data-index="${t.index}" data-k="${t.k}">Delete</button>`
                        : `<button type="button" class="sph-chip" data-act="${t.hidden ? 'unhide' : 'hide'}" data-index="${t.index}" data-id="${t.id}">${t.hidden ? 'Show again' : 'Remove'}</button>`}
                </div>`;
            } else if (!next || next.index !== t.index || next.from !== t.from) {
                body += `<div class="sph-meta sph-from-${t.from}">${esc([t.time, `message ${t.index}`, t.manual ? 'added by you' : ''].filter(Boolean).join(' · '))}</div>`;
            }
        });
    }
    const unread = unreadIndexes(chat).length;
    const foot = [
        hiddenCount ? `<button type="button" class="sph-link" data-act="toggle-hidden">${showHidden ? 'Hide removed texts' : `Show ${hiddenCount} removed`}</button>` : '',
        unread && settings().profileId ? `<span>${unread} newer message${unread === 1 ? '' : 's'} not read. <button type="button" class="sph-link" data-act="refresh">Refresh</button></span>` : '',
    ].filter(Boolean).join(' · ');
    return `${bar(names().char, right)}
        <div class="sph-scroll sph-thread">${body}${foot ? `<div class="sph-foot">${foot}</div>` : ''}</div>
        ${adding ? addForm() : ''}`;
}

function addForm() {
    const { char, user } = names();
    const last = ctx().chat.length - 1;
    return `<form class="sph-add" data-form="add">
        <div class="sph-add-row">
            <label>Message <input type="number" name="index" min="0" max="${last}" value="${last}" required class="text_pole"></label>
            <label>From <select name="from" class="text_pole"><option value="char">${esc(char)}</option><option value="user">${esc(user)}</option></select></label>
        </div>
        <label class="sph-add-text">Text <textarea name="text" rows="2" required class="text_pole"></textarea></label>
        <div class="sph-add-row"><button type="submit" class="menu_button">Add</button><button type="button" class="menu_button" data-act="add-cancel">Cancel</button></div>
    </form>`;
}

// ---------- Gallery ----------

function galleryScreen() {
    const st = load('gallery', loadGallery);
    let body;
    if (st.loading) body = '<div class="sph-empty">Loading pictures…</div>';
    else if (st.error) body = `<div class="sph-empty sph-error">${esc(st.error)}</div>`;
    else if (!st.data.items.length) body = `<div class="sph-empty">No pictures in “${esc(st.data.folder)}” yet.</div>`;
    else {
        body = `<div class="sph-gallery-count">${st.data.items.length} in “${esc(st.data.folder)}”</div><div class="sph-gallery">${st.data.items.map((it, k) => `
            <button type="button" class="sph-tile" data-act="photo" data-k="${k}" aria-label="${esc(it.prompt ? it.prompt.slice(0, 80) : it.file)}">
                ${it.kind === 'video'
                    ? `<video src="${esc(it.url)}" preload="metadata" muted playsinline></video><i class="fa-solid fa-play sph-tile-badge" aria-hidden="true"></i>`
                    : `<img src="${esc(it.url)}" loading="lazy" alt="">`}
            </button>`).join('')}</div>`;
    }
    return `${bar('Gallery')}<div class="sph-scroll">${body}</div>`;
}

// ---------- Map ----------

function mapScreen() {
    const { people, known } = collectPlaces(ctx().chat);
    const book = chatMeta().places || {};
    const buildings = buildingsFrom(known, book);
    const at = { user: people.user && resolvePlace(people.user.place, book), char: people.char && resolvePlace(people.char.place, book) };
    const here = new Set([at.user?.key, at.char?.key].filter(Boolean));
    const real = chatMeta().mapStyle === 'real';
    const right = buildings.length ? `<button type="button" class="sph-chip" data-act="map-style">${real ? 'Drawn map' : 'Real map'}</button>` : '';
    const { char, user } = names();
    const card = (who, name) => {
        const p = people[who];
        if (!p) return `<div class="sph-card sph-person">${avatar(who, 32)}<div><b>${esc(name)}</b><div class="sph-sub">Not known yet</div></div></div>`;
        const r = at[who];
        const src = p.source === 'scene' ? 'from the scene line' : `message ${p.index}`;
        return `<button type="button" class="sph-card sph-person" data-act="jump" data-index="${p.index}">${avatar(who, 32)}<div><b>${esc(name)} · ${esc(r.building)}</b>${r.room ? `<div class="sph-sub">${esc(r.room)}</div>` : ''}<div class="sph-sub">${esc([[p.date, p.time].filter(Boolean).join(' '), src].filter(Boolean).join(' · '))}</div></div></button>`;
    };
    if (!buildings.length) {
        return `${bar('Map')}<div class="sph-scroll"><div class="sph-empty">No places yet. They come from the scene lines and, after a Refresh, from the texts and story.</div></div>`;
    }
    const unsorted = known.some(n => !book[placeKey(n)]);
    const sortNote = unsorted ? `<div class="sph-hint">Some rooms aren't grouped into buildings yet${settings().profileId ? '. Refresh to sort them.' : ': choose a model in Extensions → Shiro Phone.'}</div>` : '';
    let mapHtml;
    if (real) {
        const missing = buildings.filter(b => locate(b) === null);
        const st = searchState();
        mapHtml = `<div class="sph-realmap" data-realmap="1"></div>
            ${st.pending ? `<div class="sph-hint">Looking up ${st.pending} place${st.pending === 1 ? '' : 's'}…</div>` : ''}
            ${st.error ? `<div class="sph-hint sph-error">${esc(st.error)}</div>` : ''}
            ${mapErrorText() ? `<div class="sph-hint sph-error">${esc(mapErrorText())}</div>` : ''}
            ${missing.length ? `<div class="sph-hint">Not on the map: ${missing.map(b => esc(b.name)).join(', ')}</div>` : ''}`;
        realMapData = { buildings, people: { user: at.user && { key: at.user.key, letter: initial(user) }, char: at.char && { key: at.char.key, letter: initial(char) } }, here };
    } else {
        const spots = { ...(chatMeta().map || {}) };
        let added = false;
        const taken = buildings.map(b => spots[b.key]).filter(Boolean);
        for (const b of buildings) {
            if (!spots[b.key]) { spots[b.key] = autoPosition(b.name, taken); taken.push(spots[b.key]); added = true; }
        }
        if (added) setChatMeta({ map: spots });
        const pinAt = { user: at.user && spots[at.user.key], char: at.char && spots[at.char.key] };
        const same = pinAt.user && pinAt.char && pinAt.user === pinAt.char;
        const pin = (who) => {
            const p = pinAt[who];
            if (!p) return '';
            const dx = same ? (who === 'user' ? -4 : 4) : 0;
            return `<div class="sph-pin" style="left:${p.x + dx}%;top:${p.y}%">${avatar(who, 30)}</div>`;
        };
        const dots = buildings.map(b => {
            const p = spots[b.key];
            return `<div class="sph-dot${here.has(b.key) ? ' sph-dot-here' : ''}" data-place="${esc(b.key)}" style="left:${p.x}%;top:${p.y}%"><span class="sph-dot-mark"></span><span class="sph-dot-label">${esc(b.name)}</span></div>`;
        }).join('');
        mapHtml = `<div class="sph-map" data-map="1">${dots}${pin('user')}${pin('char')}</div>`;
    }
    return `${bar('Map', right)}<div class="sph-scroll">
        ${mapHtml}
        ${card('char', char)}${card('user', user)}
        ${sortNote}
        <div class="sph-hint">${real ? 'Places come from their addresses, looked up once on OpenStreetMap.' : 'Drag a place to move it. Places stay where you put them.'}</div>
    </div>`;
}

const initial = (n) => String(n || '?').trim().charAt(0).toUpperCase();
let realMapData = null;

let drag = null;
function onMapPointerDown(e) {
    const dot = e.target.closest('.sph-dot');
    const map = dot?.closest('.sph-map');
    if (!dot || !map || e.button !== 0) return;
    e.preventDefault();
    const r = map.getBoundingClientRect();
    drag = { dot, map, r, key: dot.dataset.place, moved: false };
    dot.setPointerCapture(e.pointerId);
    const move = (ev) => {
        if (!drag) return;
        const x = Math.min(96, Math.max(4, ((ev.clientX - r.left) / r.width) * 100));
        const y = Math.min(96, Math.max(4, ((ev.clientY - r.top) / r.height) * 100));
        drag.dot.style.left = `${x}%`; drag.dot.style.top = `${y}%`;
        drag.x = x; drag.y = y; drag.moved = true;
    };
    const up = () => {
        dot.removeEventListener('pointermove', move);
        dot.removeEventListener('pointerup', up);
        dot.removeEventListener('pointercancel', up);
        if (drag?.moved) {
            const spots = { ...(chatMeta().map || {}) };
            spots[drag.key] = { x: Math.round(drag.x * 10) / 10, y: Math.round(drag.y * 10) / 10 };
            setChatMeta({ map: spots });
        }
        drag = null;
        render();
    };
    dot.addEventListener('pointermove', move);
    dot.addEventListener('pointerup', up);
    dot.addEventListener('pointercancel', up);
}

// ---------- Timeline ----------

function timelineScreen() {
    const rows = collectTimeline(ctx().chat);
    if (!rows.length) return `${bar('Timeline')}<div class="sph-scroll"><div class="sph-empty">No scene lines in this chat yet.</div></div>`;
    const days = groupBy(rows, 'date').reverse();
    const body = days.map(d => `<div class="sph-day sph-day-left">${esc(d.key || 'No date')}</div>
        ${d.rows.slice().reverse().map(r => `<button type="button" class="sph-row" data-act="jump" data-index="${r.index}">
            <span class="sph-row-time">${esc(r.time)}</span>
            <span class="sph-row-main"><b>${esc(r.place)}</b>${r.weather ? `<span class="sph-sub">${esc(r.weather)}</span>` : ''}</span>
            <span class="sph-row-n">${r.index}</span></button>`).join('')}`).join('');
    return `${bar('Timeline')}<div class="sph-scroll">${body}</div>`;
}

// ---------- Calendar ----------

function fmtDate(iso) {
    const d = new Date(`${iso}T12:00:00`);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

function calendarScreen() {
    const cal = chatMeta().calendar;
    const src = calendarSource();
    const now = storyNow();
    const from = src.kind === 'notebook' ? 'your Notebook' : src.kind === 'tracker' ? 'the tracker’s IMPORTANT STRINGS' : '';
    let body = `<div class="sph-hint">${now ? `Story date: ${esc([now.date, now.time].filter(Boolean).join(', '))}` : 'No scene line yet.'}${from ? `<br>Plans from ${from}.` : ''}</div>`;
    const stale = cal && cal.key !== calendarKey(src.plans, now?.date);
    if (!src.plans.length) {
        body += '<div class="sph-empty">No plans or open threads found.</div>';
    } else if (!cal?.events && !cal?.undated) {
        body += `<div class="sph-empty">${settings().profileId ? 'Refresh to put these on dates.' : 'Choose a model in Extensions → Shiro Phone to put these on dates.'}</div>
            ${src.plans.map(p => `<div class="sph-card sph-plan">${esc(p)}</div>`).join('')}`;
    } else {
        if (stale) body += '<div class="sph-hint">Plans changed since the last Refresh.</div>';
        const groups = groupBy(cal.events || [], 'date');
        body += groups.length ? groups.map(g => `<div class="sph-day sph-day-left">${esc(fmtDate(g.key))}</div>
            ${g.rows.map(e => `<div class="sph-row sph-event"><span class="sph-row-time">${esc(e.time || 'All day')}</span><span class="sph-row-main"><b>${esc(e.title)}</b>${e.note ? `<span class="sph-sub">${esc(e.note)}</span>` : ''}</span></div>`).join('')}`).join('')
            : '<div class="sph-empty">Nothing on a date yet.</div>';
        if (cal.undated?.length) {
            body += `<div class="sph-day sph-day-left">No date yet</div>${cal.undated.map(e => `<div class="sph-row sph-event"><span class="sph-row-time">·</span><span class="sph-row-main"><b>${esc(e.title)}</b>${e.note ? `<span class="sph-sub">${esc(e.note)}</span>` : ''}</span></div>`).join('')}`;
        }
    }
    return `${bar('Calendar')}<div class="sph-scroll">${body}</div>`;
}

// ---------- Notes ----------

function notesScreen() {
    const st = load('notes', loadNotes);
    let body;
    if (st.loading) body = '<div class="sph-empty">Loading…</div>';
    else if (st.error) body = `<div class="sph-empty sph-error">${esc(st.error)}</div>`;
    else if (!st.data.book) body = '<div class="sph-empty">This chat has no memory lorebook yet.</div>';
    else if (!st.data.notes.length) body = `<div class="sph-empty">No summaries in “${esc(st.data.book)}” yet.</div>`;
    else {
        body = `<div class="sph-hint">From “${esc(st.data.book)}”, newest first.</div>${st.data.notes.map((n, k) => `
            <div class="sph-note">
                <div class="sph-note-head"><b>${esc(n.title || `Entry ${st.data.notes.length - k}`)}</b>
                ${n.start !== null ? `<button type="button" class="sph-link" data-act="jump" data-index="${n.start}">${n.end !== null && n.end !== n.start ? `Messages ${n.start}–${n.end}` : `Message ${n.start}`}</button>` : ''}</div>
                <div class="sph-note-text sph-clamp" data-act="expand">${esc(n.content)}</div>
            </div>`).join('')}`;
    }
    return `${bar('Notes')}<div class="sph-scroll">${body}</div>`;
}

// ---------- Screenshots ----------

const SHOT_BASE = '<style>html,body{margin:0;padding:6px;background:transparent;color:#e8e9ec;font-family:system-ui,sans-serif;font-size:14px;overflow:hidden}img{max-width:100%}</style>';

function shotsScreen() {
    const shots = collectShots();
    if (!shots.length) return `${bar('Screenshots')}<div class="sph-scroll"><div class="sph-empty">No HTML written in replies yet.</div></div>`;
    const body = shots.map((s, k) => `<div class="sph-shot">
        <div class="sph-shot-head"><span>${esc([s.date, s.time].filter(Boolean).join(' '))}</span>
            <span><button type="button" class="sph-link" data-act="shot" data-k="${k}">Full screen</button> · <button type="button" class="sph-link" data-act="jump" data-index="${s.index}">Message ${s.index}</button></span></div>
        <iframe class="sph-shot-frame" sandbox="allow-same-origin" loading="lazy" title="Screenshot from message ${s.index}" srcdoc="${esc(SHOT_BASE + s.html)}"></iframe>
    </div>`).join('');
    return `${bar('Screenshots')}<div class="sph-scroll">${body}</div>`;
}

// ---------- full-screen viewer ----------

function viewerHtml() {
    if (viewer.kind === 'photo') {
        const it = viewer.item;
        return `<div class="sph-viewer">
            <div class="sph-viewer-bar"><button type="button" class="sph-back" data-act="close-viewer">‹ Back</button></div>
            <div class="sph-viewer-media">${it.kind === 'video' ? `<video src="${esc(it.url)}" controls playsinline></video>` : `<img src="${esc(it.url)}" alt="">`}</div>
            <div class="sph-viewer-info">
                ${it.prompt ? `<div class="sph-viewer-prompt">${esc(it.prompt)}</div>` : ''}
                <div class="sph-sub">${esc(it.file)}</div>
                ${Number.isInteger(it.index) ? `<button type="button" class="menu_button" data-act="jump" data-index="${it.index}">Go to message ${it.index}</button>` : '<div class="sph-sub">Not in this chat.</div>'}
            </div></div>`;
    }
    const s = viewer.shot;
    return `<div class="sph-viewer">
        <div class="sph-viewer-bar"><button type="button" class="sph-back" data-act="close-viewer">‹ Back</button><button type="button" class="sph-link" data-act="jump" data-index="${s.index}">Message ${s.index}</button></div>
        <iframe class="sph-shot-full" sandbox="allow-same-origin" title="Screenshot from message ${s.index}" srcdoc="${esc(SHOT_BASE.replace('overflow:hidden', 'overflow:auto') + s.html)}"></iframe></div>`;
}

// ---------- actions ----------

async function jump(index) {
    const c = ctx();
    try {
        if (c.executeSlashCommandsWithOptions) { await c.executeSlashCommandsWithOptions(`/chat-jump ${Number(index)}`); return; }
    } catch { /* fall back to scrolling */ }
    document.querySelector(`#chat .mes[mesid="${Number(index)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function findText(key) {
    const [i, kind, k] = key.split(':');
    return { msg: ctx().chat[Number(i)], index: Number(i), kind, k: Number(k) };
}

async function onClick(e) {
    const el = e.target.closest('[data-act]');
    if (!el || !win.body.contains(el)) return;
    const act = el.dataset.act;
    const c = ctx();
    switch (act) {
        case 'home': screen = 'home'; viewer = null; adding = false; selectedText = null; break;
        case 'open': screen = el.dataset.app; viewer = null; selectedText = null; if (screen === 'map') retrySearches(); break;
        case 'refresh': refresh(); return;
        case 'stop': stopSync(); return;
        case 'jump': await jump(el.dataset.index); return;
        case 'text': selectedText = selectedText === el.dataset.key ? null : el.dataset.key; break;
        case 'hide': case 'unhide': {
            const msg = c.chat[Number(el.dataset.index)];
            if (!msg) break;
            const hidden = new Set(msg.extra?.[EXTRA]?.hidden || []);
            if (act === 'hide') hidden.add(el.dataset.id); else hidden.delete(el.dataset.id);
            patchRead(msg, { hidden: [...hidden] });
            await c.saveChat();
            selectedText = null;
            break;
        }
        case 'delete-added': {
            const msg = c.chat[Number(el.dataset.index)];
            if (!msg) break;
            const added = (msg.extra?.[EXTRA]?.added || []).filter((_, k) => k !== Number(el.dataset.k));
            patchRead(msg, { added });
            await c.saveChat();
            selectedText = null;
            break;
        }
        case 'toggle-hidden': showHidden = !showHidden; break;
        case 'add': adding = !adding; break;
        case 'add-cancel': adding = false; break;
        case 'photo': {
            const item = cache.gallery?.data?.items?.[Number(el.dataset.k)];
            if (item) viewer = { kind: 'photo', item };
            break;
        }
        case 'shot': {
            const shot = collectShots()[Number(el.dataset.k)];
            if (shot) viewer = { kind: 'shot', shot };
            break;
        }
        case 'close-viewer': viewer = null; break;
        case 'pick-wall': screen = 'pickwall'; break;
        case 'use-wall': wallJob('Setting the wallpaper…', () => setWallpaperFromUrl(el.dataset.url)); return;
        case 'upload-wall': win.body.querySelector('.sph-wall-file')?.click(); return;
        case 'remove-wall': wallJob('Removing…', () => removeWallpaper()); return;
        case 'map-style': setChatMeta({ mapStyle: chatMeta().mapStyle === 'real' ? 'drawn' : 'real' }); break;
        case 'expand': el.classList.toggle('sph-clamp'); return;
        default: return;
    }
    render();
}

async function onSubmit(e) {
    const form = e.target.closest('form[data-form="add"]');
    if (!form) return;
    e.preventDefault();
    const c = ctx();
    const fd = new FormData(form);
    const index = Number(fd.get('index'));
    const text = String(fd.get('text') || '').trim();
    const from = fd.get('from') === 'user' ? 'user' : 'char';
    const msg = c.chat[index];
    if (!text) return;
    if (!isStoryMessage(msg)) { toastr.warning(`Message ${index} isn't a story message.`); return; }
    patchRead(msg, { added: [...(msg.extra?.[EXTRA]?.added || []), { from, text, photo: '' }] });
    await c.saveChat();
    adding = false;
    render();
}

