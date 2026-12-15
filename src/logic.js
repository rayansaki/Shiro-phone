// Pure logic: no SillyTavern, no page. Everything here is covered by test/logic.test.mjs.

export const EXTRA = 'shiro_phone'; // key in each message's extra (and its swipe's extra)

// ---------- small helpers ----------

/** A short fingerprint of a text (FNV-1a, 32 bit). Used to tell whether a message changed since it was read. */
export function fingerprint(text) {
    let h = 0x811c9dc5;
    const s = String(text ?? '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
}

export const placeKey = (name) => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Finds the first JSON object in a model's answer (fences and chatter around it are ignored). */
export function extractJson(text) {
    if (text && typeof text === 'object') return text;
    const s = String(text || '').replace(/```(?:json)?/gi, '');
    const start = s.indexOf('{');
    if (start === -1) throw new Error('No JSON object in the reply.');
    let depth = 0, inStr = false, esc = false;
    for (let i = start; i < s.length; i++) {
        const c = s[i];
        if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}' && --depth === 0) return JSON.parse(s.slice(start, i + 1));
    }
    throw new Error('The JSON object in the reply is incomplete.');
}

// ---------- which messages count ----------

/**
 * A story message: a user turn or a reply with text. Hidden messages (Memory Books) still count;
 * SillyTavern's own system messages (help, narrator, comments) and empty holder messages don't.
 */
export function isStoryMessage(msg) {
    if (!msg || typeof msg.mes !== 'string' || !msg.mes.trim()) return false;
    if (msg.extra?.type) return false;
    return true;
}

/** A swipe that has been started but not written yet. */
export function isPendingSwipe(msg) {
    return !!msg && Array.isArray(msg.swipes) && typeof msg.swipe_id === 'number' && msg.swipe_id >= msg.swipes.length;
}

/** What the phone read from this message, if it still matches the message's current text. */
export function currentRead(msg) {
    const d = msg?.extra?.[EXTRA];
    if (!d || !d.fp || d.fp !== fingerprint(msg.mes)) return null;
    return d;
}

/** Messages the model still has to read: story messages with no read, or one made for another version. */
export function unreadIndexes(chat) {
    const out = [];
    chat.forEach((m, i) => { if (isStoryMessage(m) && !isPendingSwipe(m) && !currentRead(m)) out.push(i); });
    return out;
}

// ---------- the scene line ----------

/** Reads `<scene>day, date | time | location | weather</scene>`. Returns null when there's none. */
export function parseScene(mes) {
    const m = String(mes || '').match(/<scene>([\s\S]*?)<\/scene>/i);
    if (!m) return null;
    const parts = m[1].replace(/<[^>]+>/g, '').split('|').map(s => s.trim());
    if (!parts.some(Boolean)) return null;
    return { date: parts[0] || '', time: parts[1] || '', place: parts[2] || '', weather: parts.slice(3).join(' | ') };
}

// ---------- text sent to the model ----------

/**
 * The message as the model reads it: trackers, notebook blocks, styles and scripts removed,
 * the scene line kept as a short [Scene: …] note, HTML reduced to its words (a phone screen
 * written in HTML can hold texts).
 */
export function storyText(mes) {
    let t = String(mes || '');
    t = t.replace(/<details[\s\S]*?<\/details>/gi, ' ');
    t = t.replace(/<notebook>[\s\S]*?(?:<\/notebook>|$)/gi, ' ');
    t = t.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ');
    t = t.replace(/<scene>([\s\S]*?)<\/scene>/gi, (_, inner) => {
        const p = inner.split('|').map(s => s.trim());
        return `[Scene: ${[p[0], p[1], p[2]].filter(Boolean).join(' | ')}]\n`;
    });
    t = t.replace(/```[a-z]*\n?/gi, '\n');
    t = t.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d)>/gi, '\n');
    t = t.replace(/<[^>]+>/g, '');
    t = t.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, '\'');
    return t.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Splits the unread messages into batches of at most `size` messages and about `maxChars` characters. */
export function planBatches(items, size = 30, maxChars = 60000) {
    const batches = [];
    let cur = [], chars = 0;
    for (const it of items) {
        const len = (it.text || '').length;
        if (cur.length && (cur.length >= size || chars + len > maxChars)) { batches.push(cur); cur = []; chars = 0; }
        cur.push(it);
        chars += len;
    }
    if (cur.length) batches.push(cur);
    return batches;
}

const SYNC_SYSTEM = `You read a roleplay story and find two things in each numbered message.

1. Texts: messages typed and sent on a phone (SMS, WhatsApp, DMs and the like) between {{user}} and {{char}}. Only those two, in either direction. Not spoken words, not phone calls, not letters or notes on paper, not texts to or from anyone else. A text quoted or read out later counts only in the message where it was sent. Copy each text exactly as written, without quote marks. If a photo or picture was sent by text, add a short description in "photo" (and leave "text" empty if it had no words).
2. Places: where {{user}} and {{char}} are at the END of the message, when the message makes it clear (the [Scene: …] note gives the place of the scene). Report a person only when their place is new or changed in that message; when they are together, report both. Use short place names, and reuse a known place name when it's the same place.

Answer with JSON only, in this shape, leaving out messages with nothing to report:
{"messages": [{"n": 12, "texts": [{"from": "char", "text": "…", "photo": ""}], "places": [{"who": "user", "place": "…"}]}]}
"from" and "who" are "char" for {{char}} or "user" for {{user}}.`;

/**
 * Messages for one batch. `context` holds a few earlier messages for background only.
 * Each item: { n, name, text }.
 */
export function buildSyncMessages({ items, context = [], char, user, knownPlaces = [] }) {
    const sys = SYNC_SYSTEM.replaceAll('{{char}}', char).replaceAll('{{user}}', user);
    const line = (it) => `#${it.n} ${it.name}:\n${it.text}`;
    const parts = [];
    if (knownPlaces.length) parts.push(`Known places so far: ${knownPlaces.join('; ')}`);
    if (context.length) parts.push(`Earlier messages, for background only (don't report anything from these):\n\n${context.map(line).join('\n\n')}`);
    parts.push(`Messages to read:\n\n${items.map(line).join('\n\n')}`);
    return [
        { role: 'system', content: sys },
        { role: 'user', content: `${parts.join('\n\n---\n\n')}\n\nReply with JSON only.` },
    ];
}

const WHO = (v) => (String(v || '').toLowerCase() === 'user' ? 'user' : String(v || '').toLowerCase() === 'char' ? 'char' : null);

/** Keeps only well-formed results for messages that were in the batch. Returns Map n -> { texts, places }. */
export function cleanSyncResult(raw, numbers) {
    const allowed = new Set(numbers.map(Number));
    const out = new Map();
    for (const m of Array.isArray(raw?.messages) ? raw.messages : []) {
        const n = Number(m?.n);
        if (!allowed.has(n)) continue;
        const texts = (Array.isArray(m.texts) ? m.texts : [])
            .map(t => ({ from: WHO(t?.from), text: String(t?.text ?? '').trim().slice(0, 2000), photo: String(t?.photo ?? '').trim().slice(0, 300) }))
            .filter(t => t.from && (t.text || t.photo));
        const places = (Array.isArray(m.places) ? m.places : [])
            .map(p => ({ who: WHO(p?.who), place: String(p?.place ?? '').trim().slice(0, 80) }))
            .filter(p => p.who && p.place);
        const prev = out.get(n) || { texts: [], places: [] };
        out.set(n, { texts: [...prev.texts, ...texts], places: [...prev.places, ...places] });
    }
    return out;
}

/** The record saved on a message after it's read. Hand-made changes (hidden and added texts) are kept. */
export function makeRead(msg, found, fp) {
    const prev = msg?.extra?.[EXTRA] || {};
    return {
        fp,
        texts: found?.texts || [],
        places: found?.places || [],
        hidden: Array.isArray(prev.hidden) ? prev.hidden : [],
        added: Array.isArray(prev.added) ? prev.added : [],
        at: Date.now(),
    };
}

// ---------- building the apps from the chat ----------

/** All texts in story order, each with its message's scene date and time. */
export function collectTexts(chat) {
    const out = [];
    let scene = null;
    chat.forEach((m, i) => {
        if (!isStoryMessage(m)) return;
        scene = parseScene(m.mes) || scene;
        const d = m.extra?.[EXTRA];
        const cur = currentRead(m);
        const hidden = new Set(Array.isArray(d?.hidden) ? d.hidden : []);
        const add = (t, k, manual) => {
            const id = fingerprint(`${t.from}|${t.text}|${t.photo || ''}`);
            out.push({ index: i, k, id, from: t.from, text: t.text, photo: t.photo || '', manual, hidden: hidden.has(id), date: scene?.date || '', time: scene?.time || '' });
        };
        (cur?.texts || []).forEach((t, k) => add(t, k, false));
        (Array.isArray(d?.added) ? d.added : []).forEach((t, k) => add(t, k, true));
    });
    return out;
}

/**
 * Where each person is: the newest place the model reported. Messages not read yet fall back to
 * their scene line (both people at the scene's place). Also returns every place named so far.
 */
export function collectPlaces(chat) {
    const people = { user: null, char: null };
    const known = new Map();
    let scene = null;
    const note = (place) => { const k = placeKey(place); if (k && !known.has(k)) known.set(k, place.trim()); };
    chat.forEach((m, i) => {
        if (!isStoryMessage(m)) return;
        const s = parseScene(m.mes);
        if (s) scene = s;
        if (s?.place) note(s.place);
        const cur = currentRead(m);
        const at = { index: i, date: scene?.date || '', time: scene?.time || '' };
        if (cur) {
            for (const p of cur.places || []) { note(p.place); people[p.who] = { place: p.place, source: 'model', ...at }; }
        } else if (s?.place) {
            people.user = { place: s.place, source: 'scene', ...at };
            people.char = { place: s.place, source: 'scene', ...at };
        }
    });
    return { people, known: [...known.values()] };
}

/** One row per change of day, time or place in the scene lines. */
export function collectTimeline(chat) {
    const rows = [];
    let last = '';
    chat.forEach((m, i) => {
        if (!isStoryMessage(m)) return;
        const s = parseScene(m.mes);
        if (!s) return;
        const key = `${s.date}|${s.time}|${s.place}`;
        if (key === last) return;
        last = key;
        rows.push({ index: i, ...s });
    });
    return rows;
}

/** Groups rows by a field, keeping order: [{ key, rows }]. */
export function groupBy(rows, field) {
    const out = [];
    for (const r of rows) {
        const k = r[field] || '';
        if (!out.length || out[out.length - 1].key !== k) out.push({ key: k, rows: [] });
        out[out.length - 1].rows.push(r);
    }
    return out;
}

// ---------- calendar ----------

const DONE = /^(done|settled|dropped|crossed|ticked|kept|broken|cancel+ed|finished|over|closed|removed|resolved)$/i;

/** Open Notebook entries as lines (entries: { page, id, status, title, note }). */
export function notebookPlans(entries) {
    return (Array.isArray(entries) ? entries : [])
        .filter(e => e && e.title && !DONE.test(String(e.status || '').trim()))
        .map(e => `${e.title}${e.note ? ` — ${e.note}` : ''}${e.status ? ` (${e.status})` : ''}`);
}

/** The IMPORTANT STRINGS lines from a reply's tracker (Stitch), or []. */
export function importantStrings(mes) {
    const m = String(mes || '').match(/IMPORTANT STRINGS\s*:?\s*([\s\S]*?)(?:<\/details>|$)/i);
    if (!m) return [];
    return m[1].split('\n')
        .map(l => l.replace(/^[\s\-*•]+/, '').replace(/[\]\s]+$/, '').trim())
        .filter(l => l && !/^\[?\s*$/.test(l));
}

const CAL_SYSTEM = `You put a roleplay story's upcoming plans on a calendar. You get the story's current date and time and a list of plans, deals and open threads.
For each one that is planned for a time still to come, work out its date from the story's calendar (relative words like "tomorrow" or "Friday" count from the current story date). Leave out anything finished, past, or not a plan.
Answer with JSON only:
{"events": [{"date": "YYYY-MM-DD", "time": "19:00", "title": "short title", "note": "a few words"}], "undated": [{"title": "short title", "note": "a few words"}]}
"time" may be "" when no time is known. Put plans with no date known yet in "undated".`;

/**
 * What the calendar answer depends on: the plans and the story's day. The time of day is left out,
 * so the clock moving on between replies doesn't ask the model again.
 */
export const calendarKey = (plans, storyDate) => fingerprint(`${plans.join('\n')}|${String(storyDate || '').trim()}`);

export function buildCalendarMessages({ today, plans, char, user }) {
    return [
        { role: 'system', content: CAL_SYSTEM },
        { role: 'user', content: `The story is about ${char} and ${user}.\nCurrent story date and time: ${today || 'unknown'}\n\nPlans and open threads:\n${plans.map(p => `- ${p}`).join('\n')}\n\nReply with JSON only.` },
    ];
}

export function cleanCalendar(raw) {
    const ev = (Array.isArray(raw?.events) ? raw.events : [])
        .map(e => ({ date: String(e?.date || '').trim(), time: String(e?.time || '').trim().slice(0, 12), title: String(e?.title || '').trim().slice(0, 120), note: String(e?.note || '').trim().slice(0, 200) }))
        .filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date) && e.title)
        .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const undated = (Array.isArray(raw?.undated) ? raw.undated : [])
        .map(e => ({ title: String(e?.title || '').trim().slice(0, 120), note: String(e?.note || '').trim().slice(0, 200) }))
        .filter(e => e.title);
    return { events: ev, undated };
}

// ---------- map ----------

/** A spot for a new place: picked from its name (so it's stable), moved away from places already on the map. */
export function autoPosition(name, taken = []) {
    let h = parseInt(fingerprint(placeKey(name)), 16);
    let best = null, bestGap = -1;
    for (let attempt = 0; attempt < 24; attempt++) {
        const x = 12 + (h % 760) / 10;            // 12–88 %
        const y = 12 + ((h >>> 10) % 740) / 10;   // 12–86 %
        const gap = taken.length ? Math.min(...taken.map(p => Math.hypot(p.x - x, p.y - y))) : 100;
        if (gap > bestGap) { best = { x, y }; bestGap = gap; }
        if (gap >= 14) break;
        h = Math.imul(h ^ (h >>> 13), 0x5bd1e995) >>> 0;
    }
    return { x: Math.round(best.x * 10) / 10, y: Math.round(best.y * 10) / 10 };
}

// ---------- gallery and screenshots ----------

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v)$/i;
export const mediaKind = (file) => (VIDEO_EXT.test(file) ? 'video' : IMAGE_EXT.test(file) ? 'image' : null);

/** Every picture or video file named in the chat's messages: file name -> { index, prompt }. */
export function chatMediaIndex(chat) {
    const map = new Map();
    const fileOf = (url) => decodeURIComponent(String(url || '').split('?')[0].split('/').pop() || '');
    chat.forEach((m, i) => {
        const ex = m?.extra || {};
        const items = [];
        if (Array.isArray(ex.media)) for (const it of ex.media) items.push({ url: it?.url, title: it?.title });
        if (ex.image) items.push({ url: ex.image, title: ex.title });
        if (Array.isArray(ex.image_swipes)) for (const u of ex.image_swipes) items.push({ url: u, title: ex.title });
        for (const it of items) {
            const f = fileOf(it.url);
            if (f && !map.has(f)) map.set(f, { index: i, prompt: String(it.title || '') });
        }
    });
    return map;
}

/** Tags that are Stitch's own markup or plain formatting, never a "screenshot". */
const NOT_SHOTS = new Set(['details', 'summary', 'scene', 'notebook', 'subtext', 'tell', 'retract', 'style', 'script', 'br', 'p', 'span', 'b', 'i', 'em', 'strong', 'u', 's', 'small', 'font', 'q', 'a', 'img', 'hr', 'code', 'pre', 'sup', 'sub']);
const SHOT_TAGS = new Set(['div', 'table', 'section', 'article', 'aside', 'figure', 'center', 'svg', 'blockquote', 'ul', 'ol', 'header', 'footer', 'main', 'nav', 'form']);
export const isShotTag = (tag) => SHOT_TAGS.has(String(tag).toLowerCase()) && !NOT_SHOTS.has(String(tag).toLowerCase());

/** ```html fences in a message (their insides). Other blocks are found in the page (ui), since that needs a parser. */
export function htmlFences(mes) {
    const out = [];
    const re = /```html\s*\n?([\s\S]*?)```/gi;
    let m;
    while ((m = re.exec(String(mes || '')))) if (m[1].trim()) out.push(m[1].trim());
    return out;
}

/** Removes trackers and fences, leaving the raw text where top-level HTML blocks are looked for. */
export function textForShots(mes) {
    return String(mes || '')
        .replace(/<details[\s\S]*?<\/details>/gi, ' ')
        .replace(/<notebook>[\s\S]*?(?:<\/notebook>|$)/gi, ' ')
        .replace(/```[\s\S]*?```/g, ' ');
}

// ---------- place book: rooms grouped into buildings ----------

const PLACES_SYSTEM = `You tidy the place names of a roleplay story about {{char}} and {{user}} for a map.
Group the names into buildings or venues: rooms, floors and parts of one home or venue belong to the same building. For each name give:
- "building": a short name for the building or venue, the same for every name in it (e.g. "Rayan's flat"). Reuse a known building name when it's the same place. Leave out the city.
- "room": the room or part inside it ("living room", "kitchen"), or "" for the building as a whole or an outdoor place.
- "address": the street address with city when the name or the other names show it (e.g. "30 Forbes Road, Edinburgh"), else "".
- "area": the neighbourhood or district with city when known or very likely (e.g. "Marchmont, Edinburgh"), else just the city, else "".
A real public place (a park, a station, a well-known venue) gets its real name as "address" with the city.
Answer with JSON only: {"places": [{"name": "<the name exactly as given>", "building": "…", "room": "…", "address": "…", "area": "…"}]}`;

export function buildPlacesMessages({ names, buildings = [], char, user }) {
    const sys = PLACES_SYSTEM.replaceAll('{{char}}', char).replaceAll('{{user}}', user);
    const known = buildings.length ? `Known buildings so far:\n${buildings.map(b => `- ${b.name}${b.address ? ` (${b.address})` : b.area ? ` (${b.area})` : ''}`).join('\n')}\n\n` : '';
    return [
        { role: 'system', content: sys },
        { role: 'user', content: `${known}Place names to sort:\n${names.map(n => `- ${n}`).join('\n')}\n\nReply with JSON only.` },
    ];
}

/** Keeps answers for the names that were asked about: Map placeKey(name) -> { building, room, address, area }. */
export function cleanPlaces(raw, names) {
    const asked = new Map(names.map(n => [placeKey(n), n]));
    const out = new Map();
    for (const p of Array.isArray(raw?.places) ? raw.places : []) {
        const k = placeKey(p?.name);
        if (!asked.has(k)) continue;
        const building = String(p.building || '').trim().slice(0, 80);
        if (!building) continue;
        out.set(k, {
            building,
            room: String(p.room || '').trim().slice(0, 60),
            address: String(p.address || '').trim().slice(0, 160),
            area: String(p.area || '').trim().slice(0, 120),
        });
    }
    return out;
}

/** A place name as the map shows it. Without an entry in the book, the name is its own building. */
export function resolvePlace(name, book = {}) {
    const e = book[placeKey(name)];
    const building = e?.building || String(name || '').trim();
    return { building, key: placeKey(building), room: e?.room || '', address: e?.address || '', area: e?.area || '' };
}

/** One entry per building, in the order first named: [{ key, name, address, area }]. */
export function buildingsFrom(names, book = {}) {
    const out = new Map();
    for (const n of names) {
        const r = resolvePlace(n, book);
        if (!r.key) continue;
        const b = out.get(r.key) || { key: r.key, name: r.building, address: '', area: '' };
        b.address ||= r.address;
        b.area ||= r.area;
        out.set(r.key, b);
    }
    return [...out.values()];
}

/** Searches for a building on a real map, best first: its address, then its area. */
export function geoQueries(b) {
    return [...new Set([b.address, b.area].map(s => String(s || '').trim()).filter(Boolean))];
}

// ---------- status bar: the story's time and day ----------

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Afternoon 12:23" -> "12:23"; "7.05pm" -> "7:05 pm". Empty when the scene's time has no clock time. */
export function clockOf(time) {
    const m = String(time || '').match(/\b(\d{1,2})[:.](\d{2})\s*([ap]\.?m\.?)?/i);
    if (!m) return '';
    return `${m[1]}:${m[2]}${m[3] ? ` ${m[3].replace(/\./g, '').toLowerCase()}` : ''}`;
}

/** Weekday, day and month found in a scene date, in any order: { weekday, day, month } (names in full, lower case). */
export function dateParts(date) {
    const s = String(date || '').toLowerCase();
    const word = (list) => list.find(w => new RegExp(`\\b${w.slice(0, 3)}(?:${w.slice(3)})?\\b`).test(s)) || '';
    const weekday = word(WEEKDAYS);
    let month = word(MONTHS);
    // "may" is also an ordinary word; only count it next to a day number.
    if (month === 'may' && !/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?may\b|\bmay\s+\d{1,2}\b/.test(s)) month = '';
    const dm = s.replace(/\b\d{1,2}[:.]\d{2}\b/g, ' ').match(/\b(\d{1,2})(?:st|nd|rd|th)?\b(?!\d)/);
    const day = dm && Number(dm[1]) >= 1 && Number(dm[1]) <= 31 ? String(Number(dm[1])) : '';
    return { weekday, day, month };
}

/** "Sunday, October 18" -> "Sun 18 Oct" (status bar). Falls back to the first 16 characters. */
export function shortDate(date) {
    const p = dateParts(date);
    if (!p.weekday && !p.month) return String(date || '').trim().slice(0, 16);
    return [p.weekday && cap(p.weekday.slice(0, 3)), p.day, p.month && cap(p.month.slice(0, 3))].filter(Boolean).join(' ');
}

/** "Sunday, October 18" -> "Sunday 18 October" (home screen clock). */
export function longDate(date) {
    const p = dateParts(date);
    if (!p.weekday && !p.month) return String(date || '').trim();
    return [p.weekday && cap(p.weekday), p.day, p.month && cap(p.month)].filter(Boolean).join(' ');
}
