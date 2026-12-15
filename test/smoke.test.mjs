// Runs the whole extension against a pretend SillyTavern (needs jsdom: npm install --no-save jsdom).
// The story is made up (Mara and Sam).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let JSDOM;
try { ({ JSDOM } = await import('jsdom')); } catch { /* not installed */ }

const wait = (ms = 0) => new Promise(r => setTimeout(r, ms));

const TRACKER = '<details>\n\nTracker=\n[Mara : hoodie]\n\n[IMPORTANT STRINGS:\n- Dinner at Luca\'s on Friday at 19:00 (agreed)\n- Return the umbrella]\n</details>';
const PHONE_HTML = '<div style="background:#222;padding:8px"><p>Mara: already ate your chips</p></div>';

function makeST() {
    const dom = new JSDOM('<!doctype html><body><div id="extensionsMenu"></div><div id="extensions_settings2"></div><div id="chat"></div></body>', { pretendToBeVisual: true, url: 'http://localhost/' });
    const g = globalThis;
    for (const k of ['window', 'document', 'CustomEvent', 'HTMLElement', 'FormData', 'getComputedStyle']) g[k] = k === 'window' ? dom.window : dom.window[k];
    Object.defineProperty(g, 'localStorage', { value: dom.window.localStorage, configurable: true });
    const toasts = [];
    g.toastr = { success: (m) => toasts.push(['ok', m]), error: (m) => toasts.push(['err', m]), warning: (m) => toasts.push(['warn', m]) };
    const handlers = {};
    const names = ['CHAT_CHANGED', 'GENERATION_STARTED', 'GENERATION_STOPPED', 'MESSAGE_SWIPED', 'MESSAGE_DELETED', 'MESSAGE_EDITED', 'MESSAGE_UPDATED', 'MESSAGE_RECEIVED', 'MESSAGE_SENT', 'CHARACTER_MESSAGE_RENDERED', 'USER_MESSAGE_RENDERED', 'MORE_MESSAGES_LOADED', 'GENERATION_ENDED', 'WORLDINFO_UPDATED'];
    const eventTypes = Object.fromEntries(names.map(k => [k, k]));
    const eventSource = { on: (t, f) => (handlers[t] ||= []).push(f), emit: async (t, ...a) => { for (const f of handlers[t] || []) await f(...a); } };

    const reply = (mes, extra = {}) => ({ name: 'Mara', is_user: false, mes, swipes: [mes], swipe_id: 0, swipe_info: [{ extra: structuredClone(extra) }], extra });
    const chat = [
        reply('<scene>Tuesday, 3 December 2024 | 18:04 | Mara\'s flat | Rain, 7°C</scene>\nMara frowned at the empty stand and texted: "did you take my umbrella again"'),
        { name: 'Sam', is_user: true, mes: 'I text back: "borrowed. it\'s raining"', extra: {} },
        { ...reply('<scene>Tuesday, 3 December 2024 | 18:30 | Mara\'s flat | Rain, 7°C</scene>\nShe said out loud, "Unbelievable."'), is_system: true }, // hidden by Memory Books
        reply(`<scene>Thursday, 5 December 2024 | 23:05 | Lantern Café | Rain, 8°C</scene>\nShe sent a photo of the empty bowl.\n\`\`\`html\n${PHONE_HTML}\n\`\`\`\n${TRACKER}`, { media: [{ url: 'user/images/Mara/bowl_1.png', title: 'An empty bowl of chips' }] }),
        { name: 'SillyTavern System', is_user: false, is_system: true, mes: 'Help text', extra: { type: 'help' } },
    ];
    const requests = [];
    const st = {
        chat, chatMetadata: { world_info: 'Mara LTM' }, extensionSettings: {},
        characters: [{ name: 'Mara', avatar: 'mara.png' }], characterId: 0, groupId: null, name1: 'Sam', name2: 'Mara',
        getCurrentChatId: () => st.chatId, chatId: 'Mara - 2024-12-01',
        saveSettingsDebounced() {}, saveMetadataDebounced() { st.metaSaves++; }, async saveChat() { st.saves++; },
        saves: 0, metaSaves: 0, eventSource, eventTypes, requests, toasts, jumps: [], confirms: 0,
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
        async executeSlashCommandsWithOptions(cmd) { st.jumps.push(cmd); },
        Popup: { show: { confirm: async () => { st.confirms++; return true; } } },
        async loadWorldInfo(name) {
            assert.equal(name, 'Mara LTM');
            return { entries: {
                0: { uid: 0, comment: 'Umbrella war', content: 'On 3 December Mara accused Sam of taking her umbrella.', stmemorybooks: true, STMB_start: 0, STMB_end: 2 },
                1: { uid: 1, comment: 'Chips', content: 'On 5 December Mara ate Sam\'s chips.', stmemorybooks: true, STMB_start: 3, STMB_end: 3 },
                2: { uid: 2, comment: 'Pinned', content: '-----\nStanding facts (still true now, unless the story changes them):\nMara hates rain.' },
            } };
        },
        ConnectionManagerRequestService: {
            getSupportedProfiles: () => [{ id: 'p1', name: 'Phone Flash', model: 'flash-1' }],
            getProfile: (id) => ({ id }),
            validateProfile: () => ({ selected: 'openai' }),
            constructPrompt: (messages) => messages,
            async sendRequest(_id, prompt, _max, _opts, payload) {
                requests.push({ prompt, payload });
                const sys = prompt[0].content;
                if (/tidy the place names/.test(sys)) {
                    const asked = [...prompt[1].content.split('Place names to sort:')[1].matchAll(/^- (.+)$/gm)].map(m => m[1]);
                    const map = { "mara's flat": { building: "Mara's flat", room: '', address: '12 Forbes Road, Edinburgh', area: 'Bruntsfield, Edinburgh' },
                        'lantern café': { building: 'Lantern Café', room: '', address: '', area: 'Old Town, Edinburgh' },
                        'bus stop': { building: 'Bus stop', room: '', address: '', area: '' },
                        "mara's kitchen": { building: "Mara's flat", room: 'kitchen', address: '', area: '' } };
                    return JSON.stringify({ places: asked.map(n => ({ name: n, ...(map[n.toLowerCase()] || { building: n }) })) });
                }
                if (/calendar/.test(sys)) {
                    return JSON.stringify({ events: [{ date: '2024-12-06', time: '19:00', title: 'Dinner at Luca\'s', note: 'agreed' }], undated: [{ title: 'Return the umbrella' }] });
                }
                const nums = [...prompt[1].content.split('Messages to read:')[1].matchAll(/#(\d+) /g)].map(m => Number(m[1]));
                const out = [];
                for (const n of nums) {
                    const mes = st.chat[n]?.mes || '';
                    if (mes.includes('did you take my umbrella')) out.push({ n, texts: [{ from: 'char', text: 'did you take my umbrella again' }], places: [{ who: 'char', place: 'Mara\'s flat' }] });
                    if (mes.includes('borrowed')) out.push({ n, texts: [{ from: 'user', text: 'borrowed. it\'s raining' }], places: [{ who: 'user', place: 'Bus stop' }] });
                    if (mes.includes('empty bowl')) out.push({ n, texts: [{ from: 'char', text: '', photo: 'an empty bowl of chips' }], places: [{ who: 'char', place: 'Lantern Café' }] });
                    if (mes.includes('NEW SWIPE')) out.push({ n, texts: [{ from: 'char', text: 'swipe text' }] });
                }
                return `Here you go:\n\`\`\`json\n${JSON.stringify({ messages: out })}\n\`\`\``;
            },
        },
    };
    g.SillyTavern = { getContext: () => st };
    g.jQuery = (f) => f();
    g.fetch = async (url, opts = {}) => {
        const u = String(url);
        if (u.includes('/api/images/list')) return { ok: true, json: async () => ['bowl_1.png', 'old_selfie.jpg', 'clip.mp4', 'notes.txt'] };
        if (u.includes('/api/images/upload')) { st.uploads = (st.uploads || 0) + 1; return { ok: true, json: async () => ({ path: `user/images/Shiro Phone/wallpaper-${st.uploads}.jpg` }) }; }
        if (u.includes('/api/images/delete')) { (st.deleted ||= []).push(JSON.parse(opts.body).path); return { ok: true, json: async () => ({}) }; }
        if (u.includes('nominatim.openstreetmap.org')) {
            st.searches = (st.searches || 0) + 1;
            const q = decodeURIComponent(u.split('q=')[1]);
            return { ok: true, json: async () => (q.startsWith('12 Forbes Road') ? [{ lat: '55.935', lon: '-3.207' }] : q.startsWith('Old Town') ? [{ lat: '55.949', lon: '-3.19' }] : []) };
        }
        if (u.endsWith('manifest.json')) return { ok: true, json: async () => JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8')) };
        return { ok: false, status: 404, json: async () => ({}) };
    };
    return st;
}

async function untilIdle(sync) {
    for (let i = 0; i < 200 && sync.isRunning(); i++) await wait(5);
    await wait(150);
}

const body = () => document.querySelector('#sph_win_phone .sph-win-body');
const click = async (sel) => { const el = body().querySelector(sel); assert.ok(el, `missing ${sel}`); el.click(); await wait(10); };

test('the whole flow in a pretend SillyTavern', { skip: !JSDOM && 'jsdom not installed' }, async () => {
    const st = makeST();
    await import('../index.js');
    await wait(20);
    const sync = await import('../src/sync.js');
    const L = await import('../src/logic.js');
    const { openPhone } = await import('../src/ui/phone.js');

    // Settings drawer is there, with the profile list.
    assert.ok(document.getElementById('sph_settings'));
    assert.match(document.getElementById('sph_profile').innerHTML, /Phone Flash \(flash-1\)/);
    assert.equal(document.getElementById('sph_version').textContent, 'v0.3.2');

    // Without a model: free apps work, nothing is sent.
    await st.eventSource.emit('CHAT_CHANGED');
    openPhone();
    await wait(20);
    assert.match(body().textContent, /Choose a model/);
    assert.equal(st.requests.length, 0);

    // With a model and a low "ask before" limit: opening asks, then reads.
    st.extensionSettings.shiro_phone.profileId = 'p1';
    st.extensionSettings.shiro_phone.confirmOver = 2;
    document.querySelector('#sph_win_phone .sph-win-close').click();
    openPhone();
    await wait(5);
    await untilIdle(sync);
    assert.equal(st.confirms, 1, 'asked before reading 4 messages');
    const first = st.requests[0];
    assert.equal(first.payload.reasoning_effort, 'minimal');
    assert.match(first.prompt[1].content, /#2 Mara:/, 'the hidden message is read too');
    assert.doesNotMatch(first.prompt[1].content, /Tracker=|Help text|<div/);
    assert.match(first.prompt[1].content, /already ate your chips/, 'HTML reduced to its words');
    assert.equal(st.requests.length, 3, 'one batch, one places call and one calendar call');
    assert.equal(st.chatMetadata.shiro_phone.places["mara's flat"].address, '12 Forbes Road, Edinburgh');
    assert.ok(st.chat[0].extra.shiro_phone.fp, 'read saved on the message');
    assert.deepEqual(st.chat[0].swipe_info[0].extra.shiro_phone.texts, st.chat[0].extra.shiro_phone.texts, 'and on its swipe');
    assert.equal(st.chat[4].extra.shiro_phone, undefined, 'system messages skipped');
    assert.deepEqual(L.unreadIndexes(st.chat), []);

    // Home shows the newest text.
    assert.match(body().querySelector('.sph-notif').textContent, /an empty bowl of chips/);
    // Status bar and clock from the newest scene line; battery is a prop.
    assert.match(body().querySelector('.sph-statusbar').textContent, /23:05[\s\S]*Thu 5 Dec[\s\S]*80%/);
    assert.match(body().querySelector('.sph-clock').textContent, /Thursday 5 December[\s\S]*23:05[\s\S]*Bus stop/);
    assert.match(body().querySelector('[data-app="calendar"] svg').textContent, /THU\s*5/);
    assert.equal(body().querySelectorAll('.sph-dock .sph-app').length, 4);
    assert.doesNotMatch(body().textContent, /not read yet|Refresh failed/);

    // A second open reads nothing.
    await sync.sync();
    assert.equal(st.requests.length, 3);

    // Messages.
    await click('[data-app="messages"]');
    let bubbles = [...body().querySelectorAll('.sph-bubble')];
    assert.deepEqual(bubbles.map(b => b.className.match(/sph-from-(\w+)/)[1]), ['char', 'user', 'char']);
    assert.match(body().textContent, /Tuesday, 3 December 2024/);
    assert.match(body().textContent, /18:04 · message 0/);

    // Swipe the newest reply: its texts go at once; swiping back brings them back, no new call.
    const m3 = st.chat[3];
    const oldMes = m3.mes;
    m3.swipes.push(`<scene>Thursday, 5 December 2024 | 23:06 | Lantern Café | Rain</scene> NEW SWIPE\n${TRACKER}`); m3.swipe_id = 1; m3.mes = m3.swipes[1];
    m3.swipe_info.push({ extra: structuredClone(m3.extra) }); // SillyTavern copies the old extra first
    await st.eventSource.emit('MESSAGE_SWIPED', 3);
    await wait(200);
    assert.equal(body().querySelectorAll('.sph-bubble').length, 2);
    assert.match(body().textContent, /1 newer message not read/);
    // Refresh reads only that message.
    await click('[data-act="refresh"]');
    await untilIdle(sync);
    assert.equal(st.requests.length, 4, 'one message read; no new places, same plans and story day');
    assert.match(st.requests[3].prompt[1].content.split('Messages to read:')[1], /#3 Mara:[\s\S]*NEW SWIPE/);
    assert.match(body().textContent, /swipe text/);
    // Back to the first swipe: SillyTavern restores its extra.
    m3.swipe_id = 0; m3.mes = oldMes; m3.extra = structuredClone(m3.swipe_info[0].extra);
    await st.eventSource.emit('MESSAGE_SWIPED', 3);
    await wait(200);
    assert.match(body().textContent, /an empty bowl of chips/);
    assert.doesNotMatch(body().textContent, /swipe text/);

    // Remove a text, then show it again.
    await click('.sph-bubble.sph-from-user');
    await click('[data-act="hide"]');
    assert.equal(st.chat[1].extra.shiro_phone.hidden.length, 1);
    assert.equal(body().querySelectorAll('.sph-bubble').length, 2);
    await click('[data-act="toggle-hidden"]');
    await click('.sph-bubble.sph-hidden-text');
    await click('[data-act="unhide"]');
    assert.equal(st.chat[1].extra.shiro_phone.hidden.length, 0);

    // Add a missed text by hand.
    await click('[data-act="add"]');
    const form = body().querySelector('form[data-form="add"]');
    form.querySelector('[name="index"]').value = '2';
    form.querySelector('[name="text"]').value = 'unbelievable.';
    form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await wait(20);
    assert.deepEqual(st.chat[2].extra.shiro_phone.added, [{ from: 'char', text: 'unbelievable.', photo: '' }]);
    assert.match(body().textContent, /added by you/);

    // Go to message.
    await click('.sph-bubble.sph-from-char');
    await click('[data-act="jump"]');
    assert.equal(st.jumps.at(-1), '/chat-jump 0');

    // Map: both pins, spots saved, latest places.
    await click('[data-act="home"]');
    await click('[data-app="map"]');
    assert.equal(body().querySelectorAll('.sph-pin').length, 2);
    assert.ok(st.chatMetadata.shiro_phone.map['lantern café']);
    assert.match(body().textContent, /Mara · Lantern Café/);
    assert.match(body().textContent, /Sam · Bus stop/);
    // Rooms grouped into buildings: one dot per building.
    const labels = [...body().querySelectorAll('.sph-dot-label')].map(d => d.textContent);
    assert.equal(labels.filter(l => l === "Mara's flat").length, 1);
    // The real map: addresses looked up once, places with no address listed under it.
    await click('[data-act="map-style"]');
    assert.equal(st.chatMetadata.shiro_phone.mapStyle, 'real');
    assert.ok(body().querySelector('[data-realmap]'));
    await wait(1600);
    const geo = st.chatMetadata.shiro_phone.geo;
    assert.deepEqual(geo['12 forbes road, edinburgh'], { lat: 55.935, lon: -3.207 });
    assert.deepEqual(geo['old town, edinburgh'], { lat: 55.949, lon: -3.19 });
    assert.match(body().textContent, /Not on the map: Bus stop/);
    const searches = st.searches;
    await click('[data-act="home"]');
    await click('[data-app="map"]');
    await wait(50);
    assert.equal(st.searches, searches, 'saved, not searched again');
    await click('[data-act="map-style"]');

    // Timeline.
    await click('[data-act="home"]');
    await click('[data-app="timeline"]');
    assert.equal(body().querySelectorAll('.sph-row').length, 3);

    // Calendar: from the tracker, on dates.
    await click('[data-act="home"]');
    await click('[data-app="calendar"]');
    assert.match(body().textContent, /Dinner at Luca's/);
    assert.match(body().textContent, /Return the umbrella/);
    assert.match(body().textContent, /IMPORTANT STRINGS/);
    assert.match(st.requests[2].prompt[1].content, /Current story date and time: Thursday, 5 December 2024, 23:05/);

    // Notes: Memory Books entries only, newest first.
    await click('[data-act="home"]');
    await click('[data-app="notes"]');
    await wait(20);
    const notes = [...body().querySelectorAll('.sph-note b')].map(b => b.textContent);
    assert.deepEqual(notes, ['Chips', 'Umbrella war']);
    assert.doesNotMatch(body().textContent, /Standing facts/);

    // Gallery: the character's folder, linked to the chat where it can be.
    await click('[data-act="home"]');
    await click('[data-app="gallery"]');
    await wait(20);
    assert.equal(body().querySelectorAll('.sph-tile').length, 3);
    assert.equal(body().querySelectorAll('.sph-tile video').length, 1);
    await click('.sph-tile');
    assert.match(body().querySelector('.sph-viewer').textContent, /An empty bowl of chips/);
    await click('.sph-viewer [data-act="jump"]');
    assert.equal(st.jumps.at(-1), '/chat-jump 3');
    await click('[data-act="close-viewer"]');
    await click('.sph-tile:nth-child(2)');
    assert.match(body().querySelector('.sph-viewer').textContent, /Not in this chat/);
    await click('[data-act="close-viewer"]');

    // Screenshots: the reply's HTML, not the tracker.
    await click('[data-act="home"]');
    await click('[data-app="shots"]');
    const frames = body().querySelectorAll('iframe.sph-shot-frame');
    assert.equal(frames.length, 1);
    assert.match(frames[0].getAttribute('srcdoc'), /already ate your chips/);
    assert.equal(frames[0].getAttribute('sandbox'), 'allow-same-origin');

    // While a reply is being written, that message is left for later.
    await st.eventSource.emit('GENERATION_STARTED', 'normal', {}, false);
    st.chat.push({ name: 'Mara', is_user: false, mes: 'Half-written reply…', swipes: ['Half-written reply…'], swipe_id: 0, swipe_info: [{ extra: {} }], extra: {} });
    const before = st.requests.length;
    await sync.sync();
    assert.equal(st.requests.length, before, 'nothing else to read');
    assert.equal(st.chat.at(-1).extra.shiro_phone, undefined);
    await st.eventSource.emit('GENERATION_ENDED');

    // A failing model shows its error and keeps what was read.
    const send = st.ConnectionManagerRequestService.sendRequest;
    st.ConnectionManagerRequestService.sendRequest = async () => { throw new Error('Bad Request'); };
    st.chat.push({ name: 'Sam', is_user: true, mes: 'one more', extra: {} });
    await sync.sync();
    assert.equal(sync.getStatus().state, 'error');
    assert.match(sync.getStatus().error, /server log/);
    st.ConnectionManagerRequestService.sendRequest = send;

    // Wallpaper: from the Gallery, shrunk and saved under "Shiro Phone"; replacing deletes the old one.
    window.Image = class { set src(v) { this._src = v; this.naturalWidth = 2000; this.naturalHeight = 3000; setTimeout(() => this.onload?.()); } get src() { return this._src; } };
    window.HTMLCanvasElement.prototype.getContext = function () { return { drawImage: () => { st.drawn = [this.width, this.height]; } }; };
    window.HTMLCanvasElement.prototype.toDataURL = () => 'data:image/jpeg;base64,QUJD';
    globalThis.Image = window.Image;
    await click('[data-act="home"]');
    await click('[data-app="settings"]');
    await click('[data-act="pick-wall"]');
    assert.equal(body().querySelectorAll('[data-act="use-wall"]').length, 2, 'pictures only, no video');
    await click('[data-act="use-wall"]');
    await wait(50);
    assert.deepEqual(st.drawn, [853, 1280]);
    assert.equal(st.chatMetadata.shiro_phone.wallpaper.url, 'user/images/Shiro Phone/wallpaper-1.jpg');
    assert.ok(body().querySelector('.sph-wall-preview[style*="wallpaper-1.jpg"]'));
    const range = body().querySelector('[data-input="dim"]');
    range.value = '50';
    range.dispatchEvent(new window.Event('change', { bubbles: true }));
    assert.equal(st.chatMetadata.shiro_phone.wallpaper.dim, 50);
    await click('[data-act="pick-wall"]');
    await click('[data-act="use-wall"]');
    await wait(50);
    assert.equal(st.chatMetadata.shiro_phone.wallpaper.url, 'user/images/Shiro Phone/wallpaper-2.jpg');
    assert.equal(st.chatMetadata.shiro_phone.wallpaper.dim, 50, 'darkening kept');
    assert.deepEqual(st.deleted, ['user/images/Shiro Phone/wallpaper-1.jpg']);
    await click('[data-act="home"]');
    assert.ok(body().querySelector('.sph-screen.sph-has-wall .sph-wall[style*="wallpaper-2.jpg"]'));
    await click('[data-app="settings"]');
    await click('[data-act="remove-wall"]');
    await wait(20);
    assert.equal(st.chatMetadata.shiro_phone.wallpaper, null);
    assert.deepEqual(st.deleted.at(-1), 'user/images/Shiro Phone/wallpaper-2.jpg');

    // Group chats get a note instead.
    st.groupId = 'g1';
    await st.eventSource.emit('CHAT_CHANGED');
    await wait(20);
    assert.match(body().textContent, /one-to-one chat/);
    assert.deepEqual(st.toasts.filter(t => t[0] === 'err'), []);
});
